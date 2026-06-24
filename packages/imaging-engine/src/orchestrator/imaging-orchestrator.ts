// ── HHOYU Imaging Engine — Imaging Orchestrator ──
//
// Clinical-grade central imaging state coordinator.
// Single source of truth for: MPR position, 3D camera, crosshair, selection.
//
// Architecture:
//   UI events → orchestrator.dispatch() → engine compute → updated state → UI read

import type { VolumeGeometry } from '../geometry/coordinate-transform'
import { worldToVoxel, voxelToWorld } from '../geometry/coordinate-transform'

// ── State types ──

export type SelectedStructure = 'nerve' | 'implant' | 'bone' | 'none'

export interface ImagingState {
  /** Volume identifier */
  volumeId: string

  /** Volume geometry (from EngineState) */
  geometry: VolumeGeometry

  /** World-space focal position (mm) — shared by MPR + 3D */
  worldPosition: [number, number, number]

  /** Slice indices (computed from worldPosition) */
  axialIndex: number
  sagittalIndex: number
  coronalIndex: number

  /** Currently selected anatomical structure */
  selectedStructure: SelectedStructure

  /** Whether crosshair synchronization is locked */
  crosshairLocked: boolean

  /** Whether interaction is active (forces fast rendering) */
  interactionActive: boolean

  /** Timestamp of last state update */
  updatedAt: number
}

export interface StateUpdate {
  /** Which fields changed */
  changed: string[]
  /** Previous state (for diff) */
  previous: Partial<ImagingState>
  /** New state */
  current: ImagingState
}

// ── Factory ──

export function createImagingState(
  volumeId: string,
  geometry: VolumeGeometry,
): ImagingState {
  const dims = geometry.dimensions
  const centerVoxel = {
    x: Math.floor(dims[0] / 2),
    y: Math.floor(dims[1] / 2),
    z: Math.floor(dims[2] / 2),
  }
  const centerWorld = voxelToWorld(centerVoxel, geometry)

  return {
    volumeId,
    geometry,
    worldPosition: [centerWorld.x, centerWorld.y, centerWorld.z],
    axialIndex: centerVoxel.z,
    sagittalIndex: centerVoxel.x,
    coronalIndex: centerVoxel.y,
    selectedStructure: 'none',
    crosshairLocked: true,
    interactionActive: false,
    updatedAt: Date.now(),
  }
}

// ── State transitions ──

/**
 * Move crosshair to a new world position.
 * Automatically recomputes all 3 slice indices.
 */
export function moveCrosshair(
  state: ImagingState,
  worldPos: [number, number, number],
): StateUpdate {
  const previous = { ...state }
  const voxel = worldToVoxel(
    { x: worldPos[0], y: worldPos[1], z: worldPos[2] },
    state.geometry,
  )

  state.worldPosition = worldPos
  state.axialIndex = clampIndex(Math.round(voxel.z), state.geometry.dimensions[2])
  state.sagittalIndex = clampIndex(Math.round(voxel.x), state.geometry.dimensions[0])
  state.coronalIndex = clampIndex(Math.round(voxel.y), state.geometry.dimensions[1])
  state.updatedAt = Date.now()

  return {
    changed: diffKeys(previous, state),
    previous: previous as Partial<ImagingState>,
    current: { ...state },
  }
}

/**
 * Scroll a specific MPR plane by delta slices.
 * Updates world position to maintain consistency.
 */
export function scrollPlane(
  state: ImagingState,
  plane: 'axial' | 'sagittal' | 'coronal',
  delta: number,
): StateUpdate {
  const voxel = worldToVoxel(
    { x: state.worldPosition[0], y: state.worldPosition[1], z: state.worldPosition[2] },
    state.geometry,
  )

  if (plane === 'axial') voxel.z += delta
  else if (plane === 'sagittal') voxel.x += delta
  else voxel.y += delta

  const world = voxelToWorld(voxel, state.geometry)
  return moveCrosshair(state, [world.x, world.y, world.z])
}

/**
 * Set absolute slice index for a plane.
 */
export function setSlice(
  state: ImagingState,
  plane: 'axial' | 'sagittal' | 'coronal',
  index: number,
): StateUpdate {
  const voxel = worldToVoxel(
    { x: state.worldPosition[0], y: state.worldPosition[1], z: state.worldPosition[2] },
    state.geometry,
  )

  if (plane === 'axial') voxel.z = index
  else if (plane === 'sagittal') voxel.x = index
  else voxel.y = index

  const world = voxelToWorld(voxel, state.geometry)
  return moveCrosshair(state, [world.x, world.y, world.z])
}

/**
 * Update from 3D pick (VTK cell picker → world coordinate).
 */
export function updateFrom3DPick(
  state: ImagingState,
  worldPos: [number, number, number],
): StateUpdate {
  state.selectedStructure = 'bone'
  return moveCrosshair(state, worldPos)
}

/**
 * Select a structure type.
 */
export function selectStructure(
  state: ImagingState,
  structure: SelectedStructure,
): StateUpdate {
  const previous = { selectedStructure: state.selectedStructure }
  state.selectedStructure = structure
  state.updatedAt = Date.now()
  return {
    changed: ['selectedStructure'],
    previous,
    current: { ...state },
  }
}

/**
 * Toggle crosshair lock.
 */
export function toggleCrosshairLock(state: ImagingState): StateUpdate {
  state.crosshairLocked = !state.crosshairLocked
  return {
    changed: ['crosshairLocked'],
    previous: { crosshairLocked: !state.crosshairLocked },
    current: { ...state },
  }
}

// ── Helpers ──

function clampIndex(v: number, max: number): number {
  return Math.max(0, Math.min(max - 1, v))
}

function diffKeys(a: object, b: object): string[] {
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  const keys = new Set([...ka, ...kb])
  return Array.from(keys).filter(k => (a as any)[k] !== (b as any)[k])
}
