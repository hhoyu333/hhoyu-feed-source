// ── HHOYU Imaging Engine — MPR Binder ──
//
// Produces MPR (axial/coronal/sagittal) slice descriptors from VolumeModel.
// The renderer uses these to display 2D crosshair slices.

import type { VolumeModel } from '../io/volume-model'
import type { VtkCameraState } from './vtk-descriptors'

export interface MprSliceDescriptor {
  plane: 'axial' | 'coronal' | 'sagittal'
  /** Slice index in voxel space */
  sliceIndex: number
  /** World-space origin of the slice */
  origin: [number, number, number]
  /** Normal vector pointing toward viewer */
  normal: [number, number, number]
  /** View-up vector */
  viewUp: [number, number, number]
  /** Pixel dimensions */
  dimensions: [number, number]
  /** Pixel spacing */
  spacing: [number, number]
}

export interface MprTripleDescriptor {
  axial: MprSliceDescriptor
  coronal: MprSliceDescriptor
  sagittal: MprSliceDescriptor
  /** Recommended camera for initial 3D view */
  initialCamera: VtkCameraState
}

/**
 * Build a triple MPR descriptor from VolumeModel.
 * Slices are centered on the volume midpoint.
 */
export function buildMprDescriptor(model: VolumeModel): MprTripleDescriptor {
  const dims = model.geometry.dimensions
  const spacing = model.geometry.spacing
  const origin = model.geometry.origin
  const cx = Math.floor(dims[0] / 2)
  const cy = Math.floor(dims[1] / 2)
  const cz = Math.floor(dims[2] / 2)

  const worldCenter: [number, number, number] = [
    origin[0] + cx * spacing[0],
    origin[1] + cy * spacing[1],
    origin[2] + cz * spacing[2],
  ]

  const sliceOrigin = (axis: number, dim1: number, dim2: number, height: number): [number, number, number] => {
    const p: [number, number, number] = [...origin] as [number, number, number]
    p[axis] = worldCenter[axis]
    return p
  }

  return {
    axial: {
      plane: 'axial',
      sliceIndex: cz,
      origin: sliceOrigin(2, dims[0], dims[1], cz),
      normal: [0, 0, 1],
      viewUp: [0, -1, 0],
      dimensions: [dims[0], dims[1]],
      spacing: [spacing[0], spacing[1]],
    },
    coronal: {
      plane: 'coronal',
      sliceIndex: cy,
      origin: sliceOrigin(1, dims[0], dims[2], cy),
      normal: [0, 1, 0],
      viewUp: [0, 0, 1],
      dimensions: [dims[0], dims[2]],
      spacing: [spacing[0], spacing[2]],
    },
    sagittal: {
      plane: 'sagittal',
      sliceIndex: cx,
      origin: sliceOrigin(0, dims[1], dims[2], cx),
      normal: [-1, 0, 0],
      viewUp: [0, 0, 1],
      dimensions: [dims[1], dims[2]],
      spacing: [spacing[1], spacing[2]],
    },
    initialCamera: {
      position: [worldCenter[0], worldCenter[1] - 100, worldCenter[2] + 20],
      focalPoint: worldCenter,
      viewUp: [0, 0, 1],
      parallelProjection: true,
    },
  }
}
