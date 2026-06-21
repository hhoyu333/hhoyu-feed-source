// AI Core — Task Service
// Manages the lifecycle of AI tasks (pending → running → success/failed/cancelled)

const db = require('../../db')

function createTask(userId, workflow, input = {}) {
  const info = db.prepare(
    'INSERT INTO ai_tasks (user_id, workflow, input) VALUES (?, ?, ?)'
  ).run(userId, workflow, JSON.stringify(input))
  return db.prepare('SELECT * FROM ai_tasks WHERE id = ?').get(info.lastInsertRowid)
}

function getTask(taskId, userId) {
  return db.prepare('SELECT * FROM ai_tasks WHERE id = ? AND user_id = ?').get(taskId, userId)
}

function listTasks(userId, limit = 20, offset = 0) {
  return db.prepare(
    'SELECT * FROM ai_tasks WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?'
  ).all(userId, limit, offset)
}

function updateTaskStatus(taskId, status, result = {}) {
  const updates = { status }
  if (status === 'running') updates.started_at = "datetime('now','localtime')"
  if (status === 'success' || status === 'failed') updates.completed_at = "datetime('now','localtime')"
  if (result.output !== undefined) updates.output = JSON.stringify(result.output)
  if (result.error !== undefined) updates.error = result.error
  if (result.progress !== undefined) updates.progress = result.progress

  const sets = Object.keys(updates).map(k => {
    if (k === 'started_at' || k === 'completed_at') return `${k} = datetime('now','localtime')`
    return `${k} = ?`
  }).join(', ')
  const values = Object.entries(updates).filter(([k]) => k !== 'started_at' && k !== 'completed_at').map(([, v]) => v)

  db.prepare(`UPDATE ai_tasks SET ${sets} WHERE id = ?`).run(...values, taskId)
  return db.prepare('SELECT * FROM ai_tasks WHERE id = ?').get(taskId)
}

function cancelTask(taskId, userId) {
  const task = db.prepare('SELECT * FROM ai_tasks WHERE id = ? AND user_id = ? AND status = ?').get(taskId, userId, 'pending')
  if (!task) return null
  return updateTaskStatus(taskId, 'cancelled')
}

function retryTask(taskId, userId) {
  const task = db.prepare('SELECT * FROM ai_tasks WHERE id = ? AND user_id = ? AND status IN (?, ?)').get(taskId, userId, 'failed', 'cancelled')
  if (!task) return null
  return db.prepare("UPDATE ai_tasks SET status = 'pending', output = NULL, error = NULL, progress = 0, started_at = NULL, completed_at = NULL WHERE id = ?").run(taskId)
}

module.exports = { createTask, getTask, listTasks, updateTaskStatus, cancelTask, retryTask }
