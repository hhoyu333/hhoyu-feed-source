// ── ROI Volume Cropping ──
//
// Crops a vtkImageData to ROI bounds before MarchingCubes extraction.
// Input: full imageData + ROI bounds [xMin, xMax, yMin, yMax, zMin, zMax]
// Output: cropped vtkImageData with preserved origin/spacing/direction.

import vtkImageCropFilter from '@kitware/vtk.js/Filters/General/ImageCropFilter'
import { patientToVoxel } from '../../core/imagingCoordinateService'

export interface CropResult {
  imageData: any
  originalDims: [number, number, number]
  croppedDims: [number, number, number]
  roi: [number, number, number, number, number, number]
}

export function cropImageDataToROI(
  fullImageData: any,
  roi: [number, number, number, number, number, number],
): CropResult {
  const extent = fullImageData.getExtent?.() ?? [0, 511, 0, 511, 0, 449]
  const spacing = fullImageData.getSpacing?.() ?? [0.3, 0.3, 0.3]
  const origin = fullImageData.getOrigin?.() ?? [0, 0, 0]
  const direction = fullImageData.getDirection?.() ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]

  const fullDims: [number, number, number] = [
    extent[1] - extent[0] + 1,
    extent[3] - extent[2] + 1,
    extent[5] - extent[4] + 1,
  ]

  // Transform all eight patient-space ROI corners. A two-corner conversion is
  // insufficient when the DICOM direction matrix is oblique or reflected.
  const geometry = { dimensions: fullDims, spacing, origin, direction }
  const corners = [roi[0], roi[1]].flatMap(x =>
    [roi[2], roi[3]].flatMap(y =>
      [roi[4], roi[5]].map(z => patientToVoxel({ x, y, z }, geometry as any))))
  const xs = corners.map(point => point.x)
  const ys = corners.map(point => point.y)
  const zs = corners.map(point => point.z)
  const xMinVox = Math.max(extent[0], Math.floor(Math.min(...xs)))
  const xMaxVox = Math.min(extent[1], Math.ceil(Math.max(...xs)))
  const yMinVox = Math.max(extent[2], Math.floor(Math.min(...ys)))
  const yMaxVox = Math.min(extent[3], Math.ceil(Math.max(...ys)))
  const zMinVox = Math.max(extent[4], Math.floor(Math.min(...zs)))
  const zMaxVox = Math.min(extent[5], Math.ceil(Math.max(...zs)))

  const cropExtent: [number, number, number, number, number, number] = [
    xMinVox, xMaxVox, yMinVox, yMaxVox, zMinVox, zMaxVox,
  ]

  // Check if cropping is meaningful (>= 3 voxels per dimension)
  const cropW = xMaxVox - xMinVox + 1
  const cropH = yMaxVox - yMinVox + 1
  const cropD = zMaxVox - zMinVox + 1

  if (cropW < 3 || cropH < 3 || cropD < 3) {
    console.warn('[MeshROI] ROI too small for cropping — using full volume')
    return {
      imageData: fullImageData,
      originalDims: fullDims,
      croppedDims: fullDims,
      roi,
    }
  }

  console.log('[MeshROI] cropping volume:', {
    original: fullDims,
    cropped: [cropW, cropH, cropD],
    extent: cropExtent,
  })

  const cropFilter = vtkImageCropFilter.newInstance()
  cropFilter.setCroppingPlanes(...cropExtent)
  cropFilter.setInputData(fullImageData)

  const croppedImageData = cropFilter.getOutputData()

  return {
    imageData: croppedImageData,
    originalDims: fullDims,
    croppedDims: [cropW, cropH, cropD],
    roi,
  }
}
