// ── Cornerstone3D MPR System ──
//
// Medical-grade MPR using Cornerstone3D Volume + StackViewport + ResliceCursor.
// ALL state is world coordinate (mm). NO sliceIndex math.
//
// RuntimeGraphRouter hook: emit('mpr.scroll') on slice changes.

import type { Types as CsTypes } from '@cornerstonejs/core'
import type { Enums as CsEnums } from '@cornerstonejs/core'
import { computeWorldCenter } from '../../imaging/core/imagingCoordinateService'

export interface MprConfig {
  renderingEngineId: string
  volumeId: string
  viewportIds: {
    axial: string
    coronal: string
    sagittal: string
    volume: string
  }
  mprToolGroupId: string
  volumeToolGroupId: string
  /** VOI range [lower, upper] */
  voiRange: { lower: number; upper: number }
}

export async function createMprSystem(
  config: MprConfig,
  runtime: { core: typeof import('@cornerstonejs/core'); tools: typeof import('@cornerstonejs/tools') },
  elements: { axial: HTMLDivElement; coronal: HTMLDivElement; sagittal: HTMLDivElement; volume: HTMLDivElement },
) {
  const { core, tools } = runtime
  const { renderingEngineId, volumeId, viewportIds, mprToolGroupId, volumeToolGroupId, voiRange } = config

  // ── Rendering Engine ──
  const renderingEngine = new core.RenderingEngine(renderingEngineId)
  renderingEngine.setViewports([
    {
      viewportId: viewportIds.axial,
      type: core.Enums.ViewportType.ORTHOGRAPHIC,
      element: elements.axial,
      defaultOptions: { orientation: core.Enums.OrientationAxis.AXIAL, background: [0, 0, 0] },
    },
    {
      viewportId: viewportIds.coronal,
      type: core.Enums.ViewportType.ORTHOGRAPHIC,
      element: elements.coronal,
      defaultOptions: { orientation: core.Enums.OrientationAxis.CORONAL, background: [0, 0, 0] },
    },
    {
      viewportId: viewportIds.sagittal,
      type: core.Enums.ViewportType.ORTHOGRAPHIC,
      element: elements.sagittal,
      defaultOptions: { orientation: core.Enums.OrientationAxis.SAGITTAL, background: [0, 0, 0] },
    },
    {
      viewportId: viewportIds.volume,
      type: core.Enums.ViewportType.VOLUME_3D,
      element: elements.volume,
      defaultOptions: { background: [0, 0, 0] },
    },
  ])

  // ── Tool Groups ──
  const mprToolGroup = tools.ToolGroupManager.createToolGroup(mprToolGroupId)
  if (!mprToolGroup) throw new Error('Failed to create MPR tool group')
  ;[tools.WindowLevelTool, tools.PanTool, tools.ZoomTool, tools.StackScrollTool].forEach(tc => {
    mprToolGroup.addTool(tc.toolName)
  })
  ;[viewportIds.axial, viewportIds.coronal, viewportIds.sagittal].forEach(vid => {
    mprToolGroup.addViewport(vid, renderingEngineId)
  })
  mprToolGroup.setToolActive(tools.WindowLevelTool.toolName, {
    bindings: [{ mouseButton: tools.Enums.MouseBindings.Primary }],
  })
  mprToolGroup.setToolActive(tools.PanTool.toolName, {
    bindings: [{ mouseButton: tools.Enums.MouseBindings.Auxiliary }],
  })
  mprToolGroup.setToolActive(tools.ZoomTool.toolName, {
    bindings: [{ mouseButton: tools.Enums.MouseBindings.Secondary }],
  })
  mprToolGroup.setToolActive(tools.StackScrollTool.toolName, {
    bindings: [{ mouseButton: tools.Enums.MouseBindings.Wheel }],
  })

  const volumeToolGroup = tools.ToolGroupManager.createToolGroup(volumeToolGroupId)
  if (!volumeToolGroup) throw new Error('Failed to create volume tool group')
  ;[tools.TrackballRotateTool, tools.PanTool, tools.ZoomTool].forEach(tc => {
    volumeToolGroup.addTool(tc.toolName)
  })
  volumeToolGroup.addViewport(viewportIds.volume, renderingEngineId)
  volumeToolGroup.setToolActive(tools.TrackballRotateTool.toolName, {
    bindings: [{ mouseButton: tools.Enums.MouseBindings.Primary }],
  })
  volumeToolGroup.setToolActive(tools.PanTool.toolName, {
    bindings: [{ mouseButton: tools.Enums.MouseBindings.Auxiliary }],
  })
  volumeToolGroup.setToolActive(tools.ZoomTool.toolName, {
    bindings: [{ mouseButton: tools.Enums.MouseBindings.Secondary }],
  })

  // ── Volume + Viewport binding (delay until volume is loaded by caller) ──
  // The caller (CornerstoneMprViewer) calls setVolumesForViewports after acquireCornerstoneVolume.
  ;[viewportIds.axial, viewportIds.coronal, viewportIds.sagittal].forEach(vid => {
    renderingEngine.getViewport(vid).setProperties({ voiRange })
  })

  const volumeViewport = renderingEngine.getViewport(viewportIds.volume) as any
  volumeViewport.setProperties({ preset: 'CT-Bone' })
  const { applyCbctRenderingStyle, resetCbctCameraToFront } = await import('./cbctVolumeRendering')
  applyCbctRenderingStyle(volumeViewport, 'clinical')
  ;[viewportIds.axial, viewportIds.coronal, viewportIds.sagittal].forEach(vid => {
    renderingEngine.getViewport(vid).resetCamera()
  })
  resetCbctCameraToFront(volumeViewport)

  // ── ResliceCursor — single source of truth for crosshair ──
  let resliceCursorInitialized = false
  let lastWorldPos: [number, number, number] | null = null
  let renderFrame = 0
  let destroyed = false

  async function initResliceCursor(volume: any): Promise<void> {
    if (resliceCursorInitialized) return
    resliceCursorInitialized = true

    // Use computeWorldCenter (full 3x3 direction matrix, handles non-orthogonal)
    const { dimensions, direction, spacing, origin } = volume
    const centerWorld = computeWorldCenter({ dimensions, spacing, origin, direction } as any)
    lastWorldPos = [...centerWorld] as [number, number, number]
  }

  /**
   * Get current crosshair world position from any of the three viewports.
   * Uses the ORTHOGRAPHIC viewport's camera focal point which is in world space.
   */
  function getCrosshairWorld(): [number, number, number] | null {
    try {
      const vp = renderingEngine.getViewport(viewportIds.axial)
      if (!vp) return lastWorldPos
      const camera = vp.getCamera()
      return [camera.focalPoint[0], camera.focalPoint[1], camera.focalPoint[2]]
    } catch {
      return lastWorldPos
    }
  }

  /**
   * Move crosshair to a new world position.
   * Updates all 3 ORTHOGRAPHIC viewports' camera focal points.
   */
  function moveCrosshairTo(worldPos: [number, number, number]): void {
    lastWorldPos = worldPos
    for (const vid of [viewportIds.axial, viewportIds.coronal, viewportIds.sagittal]) {
      const vp = renderingEngine.getViewport(vid)
      if (!vp) continue
      const cam = vp.getCamera()
      cam.focalPoint = [...worldPos]
      vp.setCamera(cam)
    }
    // RuntimeGraphRouter hook
    import('../../../src/imaging/event-bus/RuntimeGraphRouter').then(({ emit }) => {
      emit('mpr.scroll', { x: worldPos[0], y: worldPos[1], z: worldPos[2] }, 'CornerstoneMprSystem')
    }).catch(() => {})
  }

  /**
   * Render all viewports.
   */
  function render(): void {
    if (destroyed) return
    if (typeof window === 'undefined' || !window.requestAnimationFrame) {
      renderingEngine.renderViewports(Object.values(viewportIds))
      return
    }
    if (renderFrame) return
    renderFrame = window.requestAnimationFrame(() => {
      renderFrame = 0
      if (destroyed) return
      renderingEngine.renderViewports(Object.values(viewportIds))
    })
  }

  /**
   * Destroy the system.
   */
  function destroy(): void {
    destroyed = true
    if (renderFrame && typeof window !== 'undefined') {
      window.cancelAnimationFrame(renderFrame)
      renderFrame = 0
    }
    tools.ToolGroupManager.destroyToolGroup(mprToolGroupId)?.catch?.(() => {})
    tools.ToolGroupManager.destroyToolGroup(volumeToolGroupId)?.catch?.(() => {})
    renderingEngine.destroy()
  }

  return {
    renderingEngine,
    mprToolGroup,
    volumeToolGroup,
    initResliceCursor,
    getCrosshairWorld,
    moveCrosshairTo,
    render,
    destroy,
  }
}
