import { parentPort, workerData } from 'worker_threads'

const mod = require(workerData.addonPath)

const handlers: Record<string, (args: any[]) => any> = {
  init: ([width, height]) => mod.vtkRendererInit(width, height),
  setVolume: ([handleId]) => mod.vtkRendererSetVolume(handleId),
  setMode: ([mode]) => mod.vtkRendererSetMode(mode),
  setSlice: ([plane, index]) => mod.vtkRendererSetSlice(plane, index),
  setWindowLevel: ([window, level]) => mod.vtkRendererSetWindowLevel(window, level),
  setPreset: ([preset]) => mod.vtkRendererSetPreset(preset),
  setCamera: ([pos, focal, up]) => mod.vtkRendererSetCamera(...pos, ...focal, ...up),
  setClip: ([origin, normal]) => mod.vtkRendererSetClip(true, ...origin, ...normal),
  addCanalPoint: ([side, x, y, z]) => mod.vtkRendererAddCanalPoint(side, x, y, z),
  clearCanal: ([side]) => mod.vtkRendererClearCanal(side),
  setCanalSide: ([side]) => mod.vtkRendererSetCanalSide(side),
  setCanalPoints: ([side, points, radius, visible]) => mod.vtkRendererSetCanalPoints(side, points, radius, visible),
  setImplants: ([values]) => mod.vtkRendererSetImplants(values),
  render: ([width, height]) => mod.vtkRendererRender(width, height),
  resize: ([width, height]) => mod.vtkRendererResize(width, height),
  destroy: () => mod.vtkRendererDestroy(),
}

parentPort?.on('message', ({ id, command, args }: { id: number; command: string; args: any[] }) => {
  try {
    const handler = handlers[command]
    if (!handler) throw new Error(`Unknown VTK worker command: ${command}`)
    parentPort?.postMessage({ id, result: handler(args) })
  } catch (error: any) {
    parentPort?.postMessage({ id, error: error?.message || String(error) })
  }
})
