# 用户设置模块 - 修改密码实现计划

> **执行方式：** 分步实现，先后端再前端

**目标：** 给所有用户添加修改密码的入口，在个人资料页面增加"账号设置"Tab，包含修改密码功能

**架构：** 
- 后端新增 `PUT /api/profile/password` 路由（验证旧密码 → 新密码哈希 → 更新数据库）
- 前端在 Profile 组件内添加 Tab 切换：个人资料 / 账号设置
- 账号设置内包含修改密码表单（当前密码、新密码、确认新密码）

**技术栈：** Node.js + Express + SQLite (后端) | React 18 + Tailwind CSS (前端)

---

### Task 1: 后端新增修改密码 API

**Objective:** 添加修改密码的后端接口，所有已登录用户可用

**Files:**
- Modify: `server/index.js`（在 Profile Routes 区域新增路由）

**实现：**
在 `PUT /api/profile` 路由后面添加：

```js
app.put('/api/profile/password', authRequired, (req, res) => {
  const { currentPassword, newPassword } = req.body
  if (!currentPassword || !newPassword) 
    return res.status(400).json({ error: '当前密码和新密码不能为空' })
  if (newPassword.length < 6) 
    return res.status(400).json({ error: '新密码至少 6 个字符' })

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)
  if (!user) return res.status(404).json({ error: '用户不存在' })

  if (!auth.verifyPassword(currentPassword, user.password_hash))
    return res.status(403).json({ error: '当前密码不正确' })

  const hash = auth.hashPassword(newPassword)
  db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now','localtime') WHERE id = ?")
    .run(hash, req.user.id)

  res.json({ success: true, message: '密码修改成功' })
})
```

**验证：**
1. 用 curl 测试：`curl -X PUT http://localhost:3000/api/profile/password -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"currentPassword":"xxx","newPassword":"new123456"}'`
2. 确认旧密码不能登录，新密码可以登录

---

### Task 2: 前端 - Profile 组件添加 Tab 切换

**Objective:** 在 Profile 页面的编辑区域添加 Tab，区分"个人资料"和"账号设置"

**Files:**
- Modify: `src/components/Profile.jsx`

**改动点：**
1. 在 `EditProfilePanel` 的基础上，把编辑面板改为 Tab 形式
2. 已有 Tab（帖子/点赞/收藏/关注）保持不变
3. 在编辑区下方加一个新 Tab 行：📝 个人资料 | 🔐 账号设置

**核心逻辑：**
- 保持现有编辑面板（EditProfilePanel）为"个人资料"Tab
- 新建 SettingsPanel 组件为"账号设置"Tab
- 用 `settingsTab` state 控制切换

---

### Task 3: 前端 - 实现 SettingsPanel 修改密码组件

**Objective:** 新建 SettingsPanel 组件，包含修改密码表单

**Files:**
- Modify: `src/components/Profile.jsx`（在文件末尾添加 SettingsPanel 组件）

**实现要点：**
- 三个输入框：当前密码、新密码、确认新密码
- 新密码强度校验（复用 authSchemas 中的规则）
- 提交时调用 `PUT /api/profile/password`
- 成功提示 + 清空表单
- 密码输入使用 `type="password"`

```jsx
function SettingsPanel({ apiCall, onDone }) {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')

  const save = async () => {
    setMsg(''); setError('')
    if (!form.currentPassword || !form.newPassword) { setError('请填写所有字段'); return }
    if (form.newPassword.length < 6) { setError('新密码至少 6 个字符'); return }
    if (form.newPassword !== form.confirmPassword) { setError('两次密码输入不一致'); return }

    try {
      await apiCall('/api/profile/password', {
        method: 'PUT', body: JSON.stringify({
          currentPassword: form.currentPassword,
          newPassword: form.newPassword
        })
      })
      setMsg('✅ 密码修改成功')
      setForm({ currentPassword: '', newPassword: '', confirmPassword: '' })
    } catch (e) { setError(e.message) }
  }

  return (
    <div className="w-full mt-3 space-y-2">
      {msg && <div className="px-3 py-2 bg-green-50 text-green-700 text-sm rounded-lg">{msg}</div>}
      {error && <div className="px-3 py-2 bg-red-50 text-red-600 text-sm rounded-lg">{error}</div>}
      <input type="password" value={form.currentPassword}
        onChange={e => setForm(p => ({...p, currentPassword: e.target.value}))}
        placeholder="当前密码" className="w-full px-3 py-1.5 border rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" />
      <input type="password" value={form.newPassword}
        onChange={e => setForm(p => ({...p, newPassword: e.target.value}))}
        placeholder="新密码（至少6位）" className="w-full px-3 py-1.5 border rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" />
      <input type="password" value={form.confirmPassword}
        onChange={e => setForm(p => ({...p, confirmPassword: e.target.value}))}
        placeholder="确认新密码" className="w-full px-3 py-1.5 border rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" />
      <button onClick={save}
        className="w-full py-2.5 bg-blue-500 hover:bg-blue-600 text-white font-bold rounded-full transition-colors">
        修改密码
      </button>
    </div>
  )
}
```

---

### Task 4: 在 Profile 组件中集成 Tab 切换

在 `Profile.jsx` 中：

1. 添加 state: `const [settingsTab, setSettingsTab] = useState('profile')`
2. 在编辑区域（`isOwn` 条件下），将 Tab 切换 UI 放在编辑面板上方
3. 根据 settingsTab 渲染 EditProfilePanel 或 SettingsPanel

```jsx
{isOwn && (
  <>
    {/* Settings tab switcher */}
    <div className="flex border-b border-gray-200 mt-3">
      <button onClick={() => setSettingsTab('profile')}
        className={`flex-1 py-2 text-sm font-medium text-center border-b-2 transition-colors ${
          settingsTab === 'profile' ? 'border-blue-500 text-blue-600' : 'border-transparent text-gray-500'
        }`}>📝 个人资料</button>
      <button onClick={() => setSettingsTab('settings')}
        className={`flex-1 py-2 text-sm font-medium text-center border-b-2 transition-colors ${
          settingsTab === 'settings' ? 'border-blue-500 text-blue-600' : 'border-transparent text-gray-500'
        }`}>🔐 账号设置</button>
    </div>
    
    {settingsTab === 'profile' && <EditProfilePanel ... />}
    {settingsTab === 'settings' && <SettingsPanel ... />}
  </>
)}
```

---

### 最终验证

1. 启动开发服务器：`npm run dev`
2. 登录任意用户（user1/123456）
3. 点击个人资料页面
4. 看到"个人资料"和"账号设置"两个 Tab
5. 切换到"账号设置"
6. 输入当前密码 + 新密码，点击修改
7. 成功提示后，用新密码重新登录确认
8. 用旧密码登录，确认被拒绝
