// AI Core — Unified Router
// Single entry point for ALL AI features.
// Exposes: task management, workflow execution, and status queries.

const { authRequired } = require('../middleware')
const { createTask, getTask, listTasks, updateTaskStatus, cancelTask } = require('./tasks/taskService')

// Workflow executor registry — populated lazily by workflows
const workflowRunners = {}

function registerWorkflow(name, runner) {
  workflowRunners[name] = runner
}

async function runWorkflow(name, input) {
  const runner = workflowRunners[name]
  if (!runner) throw Object.assign(new Error(`未知 Workflow: ${name}`), { code: 'WORKFLOW_NOT_FOUND', status: 404 })
  return runner(input)
}

module.exports = function (app) {
  // ── Task API ──

  // List tasks
  app.get('/api/ai/tasks', authRequired, (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 20, 100)
    const offset = Number(req.query.offset) || 0
    const tasks = listTasks(req.user.id, limit, offset)
    res.json(tasks)
  })

  // Get task status
  app.get('/api/ai/tasks/:id', authRequired, (req, res) => {
    const task = getTask(Number(req.params.id), req.user.id)
    if (!task) return res.status(404).json({ error: '任务不存在' })
    // Parse stored JSON fields
    try { task.input = JSON.parse(task.input) } catch {}
    if (task.output) { try { task.output = JSON.parse(task.output) } catch {} }
    res.json(task)
  })

  // Cancel task
  app.post('/api/ai/tasks/:id/cancel', authRequired, (req, res) => {
    const task = cancelTask(Number(req.params.id), req.user.id)
    if (!task) return res.status(404).json({ error: '无法取消，任务不在等待状态' })
    res.json(task)
  })

  // ── Workflow Execution API ──

  // Execute a workflow (synchronous, with task tracking)
  app.post('/api/ai/workflows/run', authRequired, async (req, res) => {
    const { workflow, input } = req.body
    if (!workflow) return res.status(400).json({ error: '缺少 workflow 参数' })

    // Create task record
    const task = createTask(req.user.id, workflow, input || {})
    res.status(202).json(task)

    // Execute asynchronously in background
    setImmediate(async () => {
      try {
        updateTaskStatus(task.id, 'running')
        const output = await runWorkflow(workflow, { userId: req.user.id, ...(input || {}) })
        updateTaskStatus(task.id, 'success', { output })
      } catch (err) {
        updateTaskStatus(task.id, 'failed', { error: err.message || '未知错误' })
      }
    })
  })

  // Retry a failed/cancelled task
  app.post('/api/ai/tasks/:id/retry', authRequired, async (req, res) => {
    const taskId = Number(req.params.id)
    const existing = getTask(taskId, req.user.id)
    if (!existing) return res.status(404).json({ error: '任务不存在' })
    if (existing.status !== 'failed' && existing.status !== 'cancelled') {
      return res.status(400).json({ error: '只能重试失败或已取消的任务' })
    }

    const { retryTask } = require('./tasks/taskService')
    retryTask(taskId, req.user.id)

    // Re-run
    res.status(202).json({ id: taskId, status: 'pending' })
    setImmediate(async () => {
      try {
        updateTaskStatus(taskId, 'running')
        let input = {}
        try { input = JSON.parse(existing.input || '{}') } catch {}
        const output = await runWorkflow(existing.workflow, { userId: req.user.id, ...input })
        updateTaskStatus(taskId, 'success', { output })
      } catch (err) {
        updateTaskStatus(taskId, 'failed', { error: err.message || '未知错误' })
      }
    })
  })
}

module.exports.registerWorkflow = registerWorkflow
module.exports.runWorkflow = runWorkflow
