// ── React ErrorBoundary for Interactive 3D ──
// Catches render-phase errors that window.onerror misses.
// Logs exact stack + component state to Console.

import { Component, type ReactNode } from 'react'

interface Props { children: ReactNode; onError?: (msg: string) => void; resetKey?: string }
interface State { error: Error | null }

export class Interactive3DErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error) { return { error } }

  componentDidUpdate(prevProps: Props) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null })
    }
  }

  componentDidCatch(error: Error, info: any) {
    console.error('[3D React Crash]', {
      message: error.message,
      stack: error.stack,
      componentStack: info?.componentStack,
    })
    console.error('[3D React Crash] Current data:', {
      hasImageIds: !!(window as any).__vtkRef?.(),
      hasRenderData: !!(window as any).__vtkRef?.()?.imagingVolume?.renderData,
    })
    this.props.onError?.(`3D 渲染异常: ${error.message}`)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex-1 flex items-center justify-center bg-black text-gray-400 text-sm">
          3D 渲染异常<br />
          <span className="text-gray-600 text-xs mt-1">{this.state.error.message}</span>
          <br />
          <span className="text-gray-600 text-xs">清除缓存再试</span>
        </div>
      )
    }
    return this.props.children
  }
}
