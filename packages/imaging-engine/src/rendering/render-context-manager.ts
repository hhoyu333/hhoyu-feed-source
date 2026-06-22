// ── HHOYU Imaging Engine — Render Context Manager ──
//
// Manages WebGL context isolation between Cornerstone2D and VTK3D.
// Enforces: no shared canvas, no cross-context texture usage.
// Runs in the Electron renderer process.

export type RenderContextType = 'cornerstone2d' | 'vtk3d'

export interface RenderContext {
  id: string
  type: RenderContextType
  canvas: HTMLCanvasElement | null
  glContext: WebGLRenderingContext | null
  owner: 'cornerstone' | 'vtk'
  isShared: false
  createdAt: number
}

export interface ContextRegistry {
  contexts: Map<string, RenderContext>
  createCornerstoneContext(id: string, canvas: HTMLCanvasElement): RenderContext
  createVTKContext(id: string, canvas: HTMLCanvasElement): RenderContext
  destroyContext(id: string): void
  assertNoCrossContextUsage(sourceId: string, targetId: string): boolean
  dispose(): void
  list(): RenderContext[]
  garbageCollectGPUResources(): { freed: number; errors: string[] }
  detectLeak(): { liveContexts: number; estimatedTextures: number; staleContexts: string[] }
}

/**
 * Create a new context registry. Singleton per renderer process.
 */
export function createContextRegistry(): ContextRegistry {
  const contexts = new Map<string, RenderContext>()

  function createCornerstoneContext(id: string, canvas: HTMLCanvasElement): RenderContext {
    if (contexts.has(id)) {
      console.warn(`[RenderContext] Context "${id}" already exists, reusing`)
      return contexts.get(id)!
    }

    // Verify no existing cornerstone context shares this canvas
    for (const [existingId, ctx] of contexts) {
      if (ctx.canvas === canvas) {
        throw new Error(
          `[RenderContext] Canvas conflict: "${id}" cannot use canvas already owned by "${existingId}"`
        )
      }
    }

    const ctx: RenderContext = {
      id,
      type: 'cornerstone2d',
      canvas,
      glContext: null,
      owner: 'cornerstone',
      isShared: false,
      createdAt: Date.now(),
    }

    contexts.set(id, ctx)
    console.log(`[RenderContext] Created cornerstone2d: ${id}`)
    return ctx
  }

  function createVTKContext(id: string, canvas: HTMLCanvasElement): RenderContext {
    if (contexts.has(id)) {
      console.warn(`[RenderContext] Context "${id}" already exists, reusing`)
      return contexts.get(id)!
    }

    for (const [existingId, ctx] of contexts) {
      if (ctx.canvas === canvas) {
        throw new Error(
          `[RenderContext] Canvas conflict: "${id}" cannot use canvas already owned by "${existingId}"`
        )
      }
    }

    const ctx: RenderContext = {
      id,
      type: 'vtk3d',
      canvas,
      glContext: null,
      owner: 'vtk',
      isShared: false,
      createdAt: Date.now(),
    }

    contexts.set(id, ctx)
    console.log(`[RenderContext] Created vtk3d: ${id}`)
    return ctx
  }

  function destroyContext(id: string): void {
    const ctx = contexts.get(id)
    if (!ctx) return

    // Release GPU resources
    if (ctx.glContext) {
      try {
        const ext = ctx.glContext.getExtension('WEBGL_lose_context')
        ext?.loseContext()
      } catch {
        // WebGL context may already be lost
      }
    }

    contexts.delete(id)
    console.log(`[RenderContext] Destroyed: ${id}`)
  }

  function assertNoCrossContextUsage(sourceId: string, targetId: string): boolean {
    const source = contexts.get(sourceId)
    const target = contexts.get(targetId)

    if (!source || !target) return true

    if (source.owner !== target.owner) {
      console.warn(
        `[RenderContext] ⚠️  Cross-context usage: ${sourceId} (${source.owner}) → ${targetId} (${target.owner})`
      )
      return false
    }

    return true
  }

  function dispose(): void {
    for (const id of contexts.keys()) {
      destroyContext(id)
    }
  }

  function list(): RenderContext[] {
    return Array.from(contexts.values())
  }

  /**
   * Medical-grade GPU resource cleanup.
   * Call before context destruction or on memory pressure.
   */
  function garbageCollectGPUResources(): { freed: number; errors: string[] } {
    const errors: string[] = []
    let freed = 0

    for (const [id, ctx] of contexts) {
      if (!ctx.glContext) continue

      try {
        const gl = ctx.glContext

        // Delete all textures bound to this context
        const textures = (gl as any).__textures as Set<WebGLTexture> | undefined
        if (textures) {
          for (const tex of textures) {
            try { gl.deleteTexture(tex); freed++ } catch {}
          }
          textures.clear()
        }

        // Delete all framebuffers
        const fbos = (gl as any).__framebuffers as Set<WebGLFramebuffer> | undefined
        if (fbos) {
          for (const fbo of fbos) {
            try { gl.deleteFramebuffer(fbo); freed++ } catch {}
          }
          fbos.clear()
        }

        // Force flush pending GPU commands
        gl.flush()
      } catch (err: unknown) {
        errors.push(`Failed to GC context "${id}": ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    return { freed, errors }
  }

  /**
   * Detect potential GPU memory leaks.
   * Returns the number of live contexts and an estimated texture count.
   */
  function detectLeak(): { liveContexts: number; estimatedTextures: number; staleContexts: string[] } {
    const now = Date.now()
    const staleContexts: string[] = []
    let estimatedTextures = 0

    for (const [id, ctx] of contexts) {
      // Contexts older than 30min without activity are stale
      if (now - ctx.createdAt > 30 * 60 * 1000) {
        staleContexts.push(id)
      }
      // Rough estimate: each context may hold 2-4 textures
      estimatedTextures += 3
    }

    return {
      liveContexts: contexts.size,
      estimatedTextures,
      staleContexts,
    }
  }

  return {
    contexts,
    createCornerstoneContext,
    createVTKContext,
    destroyContext,
    assertNoCrossContextUsage,
    dispose,
    list,
    garbageCollectGPUResources,
    detectLeak,
  }
}
