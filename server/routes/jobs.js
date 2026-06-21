const { authRequired, roleRequired, permissionRequired } = require('../middleware')
const auth = require('../auth')
const db = require('../db')

module.exports = function jobsRoutes(app) {
  // ── Job Routes ──
  app.get('/api/jobs', (req, res) => {
    const { search, type, page = 1, limit = 20 } = req.query
    let query = 'SELECT j.*, u.display_name as poster_display FROM jobs j LEFT JOIN users u ON j.poster_id = u.id WHERE j.status = ?'
    const params = ['open']

    if (search) { query += ' AND (j.title LIKE ? OR j.company LIKE ? OR j.description LIKE ?)'; params.push(`%${search}%`, `%${search}%`, `%${search}%`) }
    if (type) { query += ' AND j.type = ?'; params.push(type) }

    query += ' ORDER BY j.created_at DESC LIMIT ? OFFSET ?'
    params.push(Number(limit), (Number(page) - 1) * Number(limit))

    const jobs = db.prepare(query).all(...params)
    const total = db.prepare('SELECT COUNT(*) as count FROM jobs WHERE status = ?').get('open').count
    res.json({ jobs, total, page: Number(page), totalPages: Math.ceil(total / Number(limit)) })
  })

  app.get('/api/jobs/:id', (req, res) => {
    const job = db.prepare('SELECT j.*, u.display_name as poster_display FROM jobs j LEFT JOIN users u ON j.poster_id = u.id WHERE j.id = ?').get(req.params.id)
    if (!job) return res.status(404).json({ error: '职位不存在' })
    const applications = db.prepare('SELECT * FROM job_applications WHERE job_id = ? ORDER BY created_at DESC').all(req.params.id)
    res.json({ ...job, applications })
  })

  app.post('/api/jobs', authRequired, permissionRequired('canPostJob'), roleRequired('city'), (req, res) => {
    const { title, company, location, salary, type, description, requirements, contact } = req.body
    if (!title || !company) return res.status(400).json({ error: '标题和公司不能为空' })
    const info = db.prepare(
      `INSERT INTO jobs (title, company, location, salary, type, description, requirements, contact, poster_id, poster_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(title, company, location || '', salary || '', type || '全职', description || '', requirements || '', contact || '', req.user.id, req.user.displayName || req.user.username)
    res.json({ id: info.lastInsertRowid, ...req.body })
  })

  app.put('/api/jobs/:id', authRequired, roleRequired('city'), (req, res) => {
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id)
    if (!job) return res.status(404).json({ error: '职位不存在' })
    if (job.poster_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: '只能编辑自己的职位' })
    const { title, company, location, salary, type, description, requirements, contact, status } = req.body
    db.prepare(`UPDATE jobs SET title=?, company=?, location=?, salary=?, type=?, description=?, requirements=?, contact=?, status=?, updated_at=datetime('now','localtime') WHERE id=?`)
      .run(title || job.title, company || job.company, location || job.location, salary || job.salary, type || job.type, description || job.description, requirements || job.requirements, contact || job.contact, status || job.status, req.params.id)
    res.json({ success: true })
  })

  app.delete('/api/jobs/:id', authRequired, roleRequired('city'), (req, res) => {
    const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id)
    if (!job) return res.status(404).json({ error: '职位不存在' })
    if (job.poster_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: '只能删除自己的职位' })
    db.prepare('DELETE FROM job_applications WHERE job_id = ?').run(req.params.id)
    db.prepare('DELETE FROM jobs WHERE id = ?').run(req.params.id)
    res.json({ success: true })
  })

  app.post('/api/jobs/:id/apply', authRequired, permissionRequired('canApply'), (req, res) => {
    const job = db.prepare('SELECT * FROM jobs WHERE id = ? AND status = ?').get(req.params.id, 'open')
    if (!job) return res.status(404).json({ error: '职位不存在或已关闭' })
    const existing = db.prepare('SELECT id FROM job_applications WHERE job_id = ? AND applicant_id = ?').get(req.params.id, req.user.id)
    if (existing) return res.status(400).json({ error: '你已经申请过该职位' })
    db.prepare('INSERT INTO job_applications (job_id, applicant_id, applicant_name, message) VALUES (?, ?, ?, ?)')
      .run(req.params.id, req.user.id, req.user.displayName || req.user.username, req.body.message || '')
    res.json({ success: true })
  })

  // ── Talent Routes (tech job seekers visible to institutions) ──
  app.get('/api/talents', (req, res) => {
    const { search } = req.query
    let query = `SELECT id, username, display_name, province, city, user_type, avatar, job_seek 
      FROM users WHERE user_type = 'tech' AND is_active = 1 AND job_seek IS NOT NULL AND job_seek != '{}' AND job_seek != 'null'`
    const params = []
    if (search) {
      query += ` AND (display_name LIKE ? OR job_seek LIKE ?)`
      params.push(`%${search}%`, `%${search}%`)
    }
    query += ' ORDER BY updated_at DESC LIMIT 100'
    
    const users = db.prepare(query).all(...params)
    const talents = users.map(u => {
      let jobSeek = {}
      try { jobSeek = JSON.parse(u.job_seek || '{}') } catch {}
      return {
        id: u.id,
        username: u.username,
        display_name: u.display_name,
        province: u.province,
        city: u.city,
        user_type: u.user_type,
        avatar: u.avatar,
        job_title: jobSeek.title || '',
        skills: jobSeek.skills || '',
        experience: jobSeek.experience || '',
        education: jobSeek.education || '',
        salary: jobSeek.salary || '',
        job_type: jobSeek.type || '全职',
        visible: jobSeek.visible !== false,
      }
    }).filter(t => t.visible && t.job_title)
    
    res.json({ talents })
  })
}
