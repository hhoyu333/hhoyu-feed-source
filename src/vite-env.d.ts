import 'vite/client'

declare global {
  interface Window {
    electronAPI?: {
      imaging?: {
        extractAutoBoneMesh: (handleId: string, options: any) => Promise<any>
        extractLabelmapMesh: (handleId: string, segmentIndex: number, smoothingIterations: number) => Promise<any>
        [key: string]: any
      }
      fs?: {
        loadJson: (path: string) => Promise<any>
        saveJson: (path: string, data: any) => Promise<void>
        [key: string]: any
      }
      [key: string]: any
    }
  }
}
