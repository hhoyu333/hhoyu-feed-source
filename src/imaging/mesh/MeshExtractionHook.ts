// ── Mesh Extraction Hook — Full Pipeline ──
//
// Now delegates to MeshPipelineController for actual mesh extraction.
// Defines the ROI interface and triggers the full pipeline:
//   ROI → ImageMarchingCubes → Normals → Smooth → Decimate → PolyData

import type { RoiRegion, MeshExtractionRequest } from '../state/ImagingState'
import { setRoi } from '../state/ImagingState'
import { createMeshController, type MeshPipelineHandle } from './MeshPipelineController'
import { createMeshActor, type MeshActorResult, type BoneColorPreset } from './vtk/VtkJsMeshActorFactory'
import type { MeshExtractInput, MeshQualityMode } from './vtk/VtkNativeMeshExtractor'

export interface MeshHookApi {
  registerROI(roi: RoiRegion): void
  setThreshold(value: number): void
  requestMeshExtraction(volumeId: string, imageData?: any): Promise<MeshActorResult | null>
  getLastRequest(): MeshExtractionRequest | null
  getController(): MeshPipelineHandle
}

let currentRoi: RoiRegion | null = null
let currentThreshold = 300
let controller: MeshPipelineHandle | null = null

function getController(): MeshPipelineHandle {
  if (!controller) controller = createMeshController()
  return controller
}

export function createMeshHook(): MeshHookApi {
  return {
    registerROI(roi: RoiRegion): void {
      currentRoi = roi
      setRoi(roi)
      if (import.meta.env.DEV) console.log('[MeshHook] ROI registered:', roi)
    },

    setThreshold(value: number): void {
      currentThreshold = Math.max(0, Math.min(3000, value))
      if (import.meta.env.DEV) console.log('[MeshHook] threshold set:', currentThreshold)
    },

    async requestMeshExtraction(
      volumeId: string,
      imageData?: any,
      opts?: { quality?: MeshQualityMode; preset?: BoneColorPreset },
    ): Promise<MeshActorResult | null> {
      if (!currentRoi || !currentRoi.enabled) {
        console.warn('[MeshHook] Cannot request extraction — no ROI registered')
        return null
      }
      if (!imageData) {
        console.warn('[MeshHook] Cannot request extraction — no imageData provided')
        return null
      }

      const ctrl = getController()
      const roiVoxel: [number, number, number, number, number, number] = [
        currentRoi.center[0] - currentRoi.size[0] / 2,
        currentRoi.center[0] + currentRoi.size[0] / 2,
        currentRoi.center[1] - currentRoi.size[1] / 2,
        currentRoi.center[1] + currentRoi.size[1] / 2,
        currentRoi.center[2] - currentRoi.size[2] / 2,
        currentRoi.center[2] + currentRoi.size[2] / 2,
      ]

      const input: MeshExtractInput = {
        imageData,
        roi: roiVoxel,
        spacing: imageData.getSpacing?.() as [number, number, number] | undefined,
        threshold: currentThreshold,
        targetTriangles: 80000,
        smoothPasses: 20,
        quality: opts?.quality ?? 'balanced',
      }

      const result = await ctrl.extractMesh(volumeId, input)

      const actorResult = createMeshActor(result.polyData, {
        color: [0.894, 0.843, 0.710],
        opacity: 0.90,
        preset: opts?.preset ?? 'clinical',
      })

      return actorResult
    },

    getLastRequest(): MeshExtractionRequest | null {
      return null  // reads from ImagingState
    },

    getController,
  }
}
