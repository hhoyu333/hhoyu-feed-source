const { authRequired, roleRequired } = require('../middleware')
const auth = require('../auth')
const db = require('../db')
const { sendPushToUser } = require('../services/pushService')

let broadcastToUser = () => {}

module.exports = function usersRoutes(app, deps = {}) {
  if (deps.broadcastToUser) broadcastToUser = deps.broadcastToUser

  // ── User profile: public fields always visible, sensitive fields only to owner ──
  // Optional auth: logged-in users get full profile; anonymous visitors get public fields only
  app.get('/api/users/:id/profile', (req, res) => {
    // Try to extract user from token/cookie, but don't reject if absent
    let reqUser = null
    try {
      const token = req.cookies?.token || (req.headers.authorization || '').replace('Bearer ', '')
      if (token) {
        const payload = auth.verifyToken(token)
        if (payload) reqUser = { id: payload.id, role: payload.role }
      }
    } catch {}
    
    const isOwnProfile = reqUser && Number(req.params.id) === reqUser.id
    const user = db.prepare(
      `SELECT id, username, display_name, role, user_type, province, city, bio, avatar,
       ${isOwnProfile ? 'phone, resume, institution_info, show_resume, show_hiring, job_seek, recruit_post,' : ''}
       created_at FROM users WHERE id = ? AND is_active = 1`
    ).get(req.params.id)
    if (!user) return res.status(404).json({ error: '用户不存在' })
    let resume = {}, instInfo = {}, jobSeek = null, recruitPost = null
    if (isOwnProfile) {
      try { resume = JSON.parse(user.resume || '{}') } catch {}
      try { instInfo = JSON.parse(user.institution_info || '{}') } catch {}
      try { jobSeek = JSON.parse(user.job_seek || 'null') } catch {}
      try { recruitPost = JSON.parse(user.recruit_post || 'null') } catch {}
    }
    res.json({ ...user, resume, institutionInfo: instInfo, job_seek: jobSeek, recruitPost, roleLabel: auth.ROLE_LABELS[user.role], isOwn: isOwnProfile })
  })

  // ── User Management: Admin list (city+) ──
  app.get('/api/users', authRequired, roleRequired('city'), (req, res) => {
    const users = auth.listUsers(req.user.role)
    res.json(users.map(u => {
      let perms = {}
      try { perms = JSON.parse(u.permissions || '{}') } catch {}
      return { ...u, roleLabel: auth.ROLE_LABELS[u.role], permissions: perms }
    }))
  })

  // ── User Management: Change role (city+, lower-level accounts only) ──
  app.put('/api/users/:id/role', authRequired, roleRequired('city'), (req, res) => {
    const { role } = req.body
    const target = db.prepare('SELECT role FROM users WHERE id = ?').get(req.params.id)
    if (!target) return res.status(404).json({ error: '用户不存在' })
    if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: '不能修改自己的角色' })
    if (!auth.canManageRole(req.user.role, target.role)) return res.status(403).json({ error: '无法修改同级或上级用户' })
    if (!auth.canManageRole(req.user.role, role)) return res.status(403).json({ error: '不能设置同级或上级角色' })

    let expiresAt = null
    if (role === 'provincial' || role === 'city') {
      const oneYear = new Date()
      oneYear.setFullYear(oneYear.getFullYear() + 1)
      expiresAt = oneYear.toISOString().replace('T', ' ').slice(0, 19)
    }

    db.prepare("UPDATE users SET role = ?, expires_at = ?, updated_at = datetime('now','localtime') WHERE id = ?")
      .run(role, expiresAt, req.params.id)
    res.json({ success: true, expiresAt })
  })

  // ── User Management: Edit user (city+, lower-level accounts only) ──
  app.put('/api/users/:id', authRequired, roleRequired('city'), (req, res) => {
    const target = db.prepare('SELECT role FROM users WHERE id = ?').get(req.params.id)
    if (!target) return res.status(404).json({ error: '用户不存在' })
    if (Number(req.params.id) === req.user.id || !auth.canManageRole(req.user.role, target.role))
      return res.status(403).json({ error: '无法编辑同级或上级用户' })

    const { displayName, phone, province, city, bio } = req.body
    const updates = {}
    if (displayName !== undefined) updates.display_name = displayName
    if (phone !== undefined) updates.phone = phone
    if (province !== undefined) updates.province = province
    if (city !== undefined) updates.city = city
    if (bio !== undefined) updates.bio = bio

    if (Object.keys(updates).length === 0) return res.status(400).json({ error: '没有要更新的字段' })

    const sets = Object.keys(updates).map(k => `${k} = ?`).join(', ')
    const values = Object.values(updates)
    db.prepare(`UPDATE users SET ${sets}, updated_at = datetime('now','localtime') WHERE id = ?`)
      .run(...values, req.params.id)
    res.json({ success: true })
  })

  // ── User Management: Edit permissions (city+, lower-level accounts only) ──
  app.put('/api/users/:id/permissions', authRequired, roleRequired('city'), (req, res) => {
    const target = db.prepare('SELECT role, permissions FROM users WHERE id = ?').get(req.params.id)
    if (!target) return res.status(404).json({ error: '用户不存在' })
    if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: '不能修改自己的权限' })
    if (!auth.canManageRole(req.user.role, target.role)) return res.status(403).json({ error: '无法管理同级或上级用户' })
    let perms = {}
    try { perms = JSON.parse(target.permissions || '{}') } catch {}
    const updated = { ...perms, ...req.body }
    db.prepare("UPDATE users SET permissions = ?, updated_at = datetime('now','localtime') WHERE id = ?")
      .run(JSON.stringify(updated), req.params.id)
    res.json({ success: true, permissions: updated })
  })

  // ── User Management: Delete user (city+, lower-level accounts only) ──
  app.delete('/api/users/:id', authRequired, roleRequired('city'), (req, res) => {
    const target = db.prepare('SELECT role FROM users WHERE id = ?').get(req.params.id)
    if (!target) return res.status(404).json({ error: '用户不存在' })
    if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: '不能删除自己' })
    if (!auth.canManageRole(req.user.role, target.role)) return res.status(403).json({ error: '无权删除同级或上级用户' })
    // 软删除 — 保留记录但标记禁用，避免外键关联查询崩溃
    db.prepare("UPDATE users SET is_active = 0, updated_at = datetime('now','localtime') WHERE id = ?").run(req.params.id)
    // 清理孤儿数据 — 用户已不可见，关联记录一并清理
    db.prepare('DELETE FROM messages WHERE sender_id = ? OR receiver_id = ?').run(req.params.id, req.params.id)
    db.prepare('DELETE FROM job_applications WHERE applicant_id = ?').run(req.params.id)
    db.prepare('DELETE FROM jobs WHERE poster_id = ?').run(req.params.id)
    // ☆ 合规：用户帖子软删除而非物理删除（保留内容用于审计）
    const postsToArchive = db.prepare('SELECT id, content, images FROM posts WHERE user_id = ? AND is_deleted = 0').all(req.params.id)
    db.prepare("UPDATE posts SET is_deleted = 1, deleted_at = datetime('now','localtime') WHERE user_id = ?").run(req.params.id)
    db.prepare("UPDATE post_replies SET is_deleted = 1 WHERE user_id = ? OR post_id IN (SELECT id FROM posts WHERE user_id = ?)").run(req.params.id, req.params.id)

    // 审计日志
    const { logAction } = require('../audit')
    logAction({
      userId: req.user.id,
      action: 'user.delete',
      targetType: 'user',
      targetId: parseInt(req.params.id),
      ip: req.ip,
      userAgent: req.headers['user-agent'] || '',
      metadata: { deletedBy: req.user.username, cascade: 'posts,replies,messages' }
    })
    for (const post of postsToArchive) {
      logAction({
        userId: req.user.id,
        action: 'post.delete',
        targetType: 'post',
        targetId: post.id,
        contentSnapshot: post.content,
        ip: req.ip,
        userAgent: req.headers['user-agent'] || '',
        metadata: { deletedBy: req.user.username, reason: 'user_account_deleted', images: post.images }
      })
    }
    db.prepare('DELETE FROM notifications WHERE user_id = ? OR from_user_id = ?').run(req.params.id, req.params.id)
    db.prepare('DELETE FROM video_projects WHERE created_by = ?').run(req.params.id)
    db.prepare('DELETE FROM user_coins WHERE user_id = ?').run(req.params.id)
    db.prepare('DELETE FROM coin_transactions WHERE user_id = ?').run(req.params.id)
    db.prepare('DELETE FROM recharge_orders WHERE user_id = ?').run(req.params.id)
    res.json({ success: true, deleted: true, message: '用户已被禁用，所有关联数据已清理' })
  })

  // ── User Search ──
  app.get('/api/users/search', authRequired, (req, res) => {
    const q = (req.query.q || '').trim()
    if (!q || q.length < 1) return res.json([])
    const users = db.prepare(
      'SELECT id, username, display_name, role, user_type, avatar FROM users WHERE id != ? AND (username LIKE ? OR display_name LIKE ?) AND is_active = 1 ORDER BY display_name LIMIT 10'
    ).all(req.user.id, `%${q}%`, `%${q}%`)
    res.json(users)
  })

  // ── 推荐关注 — 同城 > 同省 > 共同关注 > 活跃用户 ──
  // Optional auth — returns generic suggestions for unauthenticated users
  app.get('/api/users/suggestions', (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 5, 20)
    const userId = req.user?.id

    if (!userId) {
      // Not logged in: return active users only
      const rows = db.prepare(
        `SELECT id, username, display_name, avatar, user_type, role FROM users
         WHERE is_active = 1 ORDER BY RANDOM() LIMIT ?`
      ).all(limit)
      return res.json({ suggestions: rows.map(u => ({
        id: 'u' + u.id, name: u.display_name || u.username, handle: '@' + u.username,
        avatar: u.avatar, role: u.role, userType: u.user_type
      })) })
    }
    const currentUser = db.prepare('SELECT province, city FROM users WHERE id = ?').get(userId)
    const followed = new Set(db.prepare('SELECT following_id FROM follows WHERE follower_id = ?').all(userId).map(r => r.following_id))
    followed.add(userId)

    let suggestions = []
    const addUsers = (query, params, max) => {
      if (suggestions.length >= max) return
      const excludeIds = new Set([...followed, ...suggestions.map(s => s.id)])
      if (excludeIds.size === 0) return
      const rows = db.prepare(
        `${query} AND id NOT IN (${[...excludeIds].map(() => '?').join(',')}) AND is_active = 1 ORDER BY RANDOM() LIMIT ?`
      ).all(...params, ...[...excludeIds], max - suggestions.length)
      suggestions.push(...rows)
    }

    // Tier 1: 同城
    if (currentUser?.city) addUsers('SELECT id, username, display_name, avatar, user_type, role FROM users WHERE city = ?', [currentUser.city], limit)
    // Tier 2: 同省
    if (currentUser?.province) addUsers('SELECT id, username, display_name, avatar, user_type, role FROM users WHERE province = ?', [currentUser.province], limit)
    // Tier 3: 共同关注
    if (followed.size > 1) addUsers(
      `SELECT DISTINCT u.id, u.username, u.display_name, u.avatar, u.user_type, u.role FROM users u JOIN follows f ON u.id = f.following_id WHERE f.follower_id IN (${[...followed].map(() => '?').join(',')})`,
      [...followed], limit)
    // Tier 4: 活跃用户（按发帖数排序）
    if (suggestions.length < limit) {
      const excludeIds = new Set([...followed, ...suggestions.map(s => s.id)])
      const rest = db.prepare(
        `SELECT u.id, u.username, u.display_name, u.role, u.user_type, u.avatar,
          (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id) as post_count
         FROM users u WHERE u.id NOT IN (${[...excludeIds].map(() => '?').join(',')}) AND u.is_active = 1
         ORDER BY post_count DESC LIMIT ?`
      ).all(...[...excludeIds], limit - suggestions.length)
      suggestions.push(...rest)
    }

    res.json({ suggestions: suggestions.slice(0, limit).map(u => ({
      id: 'u' + u.id, name: u.display_name || u.username, handle: '@' + u.username,
      avatar: u.avatar, userType: u.user_type, role: u.role, postCount: u.post_count,
    })) })
  })

  // ── Follow / Unfollow ──
  app.post('/api/users/:id/follow', authRequired, (req, res) => {
    const targetId = parseInt(req.params.id)
    if (targetId === req.user.id) return res.status(400).json({ error: '不能关注自己' })

    // Check target user exists
    const target = db.prepare('SELECT id, display_name FROM users WHERE id = ? AND is_active = 1').get(targetId)
    if (!target) return res.status(404).json({ error: '用户不存在' })

    // Check if already following
    const existing = db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?').get(req.user.id, targetId)
    if (existing) {
      // Unfollow
      db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?').run(req.user.id, targetId)
      return res.json({ following: false })
    }

    // Follow
    db.prepare('INSERT INTO follows (follower_id, following_id) VALUES (?, ?)').run(req.user.id, targetId)

    // Create notification for the followed user
    db.prepare('INSERT INTO notifications (user_id, from_user_id, type) VALUES (?, ?, ?)')
      .run(targetId, req.user.id, 'follow')

    // Push real-time notification via WebSocket
    broadcastToUser(targetId, { type: 'new_notification' })
    sendPushToUser(targetId, { title: '👤 新的关注', body: `${req.user.username} 关注了你` })

    res.json({ following: true })
  })

  // ── Check following status ──
  app.get('/api/users/:id/following/check', authRequired, (req, res) => {
    const following = db.prepare('SELECT following_id FROM follows WHERE follower_id = ?').all(req.user.id).map(r => r.following_id)
    res.json({ following })
  })
}
