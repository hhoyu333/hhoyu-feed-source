export type CornerstoneRuntime = {
  core: typeof import('@cornerstonejs/core')
  tools: typeof import('@cornerstonejs/tools')
}

let runtimePromise: Promise<CornerstoneRuntime> | null = null

export async function getCornerstoneRuntime(): Promise<CornerstoneRuntime> {
  if (!runtimePromise) {
    runtimePromise = Promise.all([
      import('@cornerstonejs/core'),
      import('@cornerstonejs/tools'),
      import('@cornerstonejs/dicom-image-loader'),
    ]).then(async ([core, tools, dicomLoader]) => {
      await core.init()
      core.cache.setMaxCacheSize(2048 * 1024 * 1024)
      dicomLoader.init({
        beforeSend: async xhr => {
          if (xhr) xhr.withCredentials = true
          return {}
        },
      })
      await tools.init()
      ;[
        tools.PanTool,
        tools.ZoomTool,
        tools.WindowLevelTool,
        tools.StackScrollTool,
        tools.LengthTool,
        tools.AngleTool,
        tools.TrackballRotateTool,
        tools.BrushTool,
        tools.CircleScissorsTool,
        tools.RectangleScissorsTool,
      ].forEach(toolClass => tools.addTool(toolClass))
      return { core, tools }
    }).catch(error => {
      runtimePromise = null
      throw error
    })
  }
  return runtimePromise
}

export function createWadoImageIds(
  slices: Array<{ fileUrl: string }> | undefined,
) {
  return (slices || []).filter(slice => Boolean(slice?.fileUrl)).map(slice => {
    const url = new URL(slice.fileUrl, window.location.origin).toString()
    return `wadouri:${url}`
  })
}
