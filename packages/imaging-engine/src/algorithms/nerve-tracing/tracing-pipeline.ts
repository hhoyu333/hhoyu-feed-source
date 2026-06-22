// ── Nerve Tracing — Full Pipeline ──
//
// buildGraph → findPath → smoothSpline → tubeDescriptor
// With interactive correction support and fallback strategies.

import type { VoxelGrid, GraphBuildConfig, VoxelGraph } from './graph-builder'
import { buildVoxelGraph } from './graph-builder'
import { findPath, type PathfindResult } from './pathfinder'
import { catmullRom, cleanPoints } from '../spline'
import { curveLengthMm } from '../curve-math'

export interface NerveTracingInput {
  /** Density grid */
  grid: VoxelGrid
  /** Start point in world coordinates (mandibular foramen) */
  startWorld: [number, number, number]
  /** End point in world coordinates (mental foramen) */
  endWorld: [number, number, number]
  /** Optional control points for interactive correction */
  controlPoints?: Array<[number, number, number]>
  /** Graph build configuration */
  graphConfig?: Partial<GraphBuildConfig>
  /** Tube radius (mm) */
  tubeRadius?: number
}

export interface NerveTracingResult {
  ok: boolean
  /** Smoothed centerline points (world coords) */
  centerline: Array<{ x: number; y: number; z: number }>
  /** Raw path nodes from A* */
  rawPath: PathfindResult
  /** Pipeline stats */
  stats: {
    graphNodes: number
    graphEdges: number
    pathLengthNodes: number
    pathLengthMm: number
    smoothPoints: number
    method: string
    totalMs: number
  }
  /** Tube rendering parameters */
  tube: {
    radius: number
    numberOfSides: number
    capping: boolean
  }
  /** Error details */
  error?: string
}

const DEFAULT_TUBE_RADIUS = 1.0  // mm

/**
 * Full nerve tracing pipeline.
 */
export function traceNerveCanal(input: NerveTracingInput): NerveTracingResult {
  const startedAt = Date.now()
  const radius = input.tubeRadius ?? DEFAULT_TUBE_RADIUS

  // ── Phase 1: Build graph ──
  const graph = buildVoxelGraph(input.grid, input.graphConfig)

  // ── Phase 2: Find paths ──
  let rawPath: PathfindResult

  if (input.controlPoints && input.controlPoints.length > 0) {
    // Interactive mode: multi-segment path with control points
    const allPaths: PathfindResult[] = []
    const waypoints = [input.startWorld, ...input.controlPoints, input.endWorld]

    for (let i = 0; i < waypoints.length - 1; i++) {
      const segResult = findPath(graph, waypoints[i], waypoints[i + 1])
      if (!segResult.ok) {
        return buildError(graph, segResult, `Path segment ${i} failed: ${segResult.error}`, startedAt, radius)
      }
      allPaths.push(segResult)
    }

    // Stitch segments together
    const mergedPath: number[] = []
    for (let i = 0; i < allPaths.length; i++) {
      const seg = allPaths[i].path
      // Skip the first node of segment N (it's the same as the last of segment N-1)
      const start = i === 0 ? 0 : 1
      for (let j = start; j < seg.length; j++) mergedPath.push(seg[j])
    }

    rawPath = {
      ok: true,
      path: mergedPath,
      totalCost: allPaths.reduce((sum, s) => sum + s.totalCost, 0),
      nodesExplored: allPaths.reduce((sum, s) => sum + s.nodesExplored, 0),
      method: allPaths[0].method,
    }
  } else {
    // Standard mode: single start → end path
    rawPath = findPath(graph, input.startWorld, input.endWorld)
  }

  if (!rawPath.ok) {
    // ── Fallback: relax constraints and retry ──
    console.warn('[NerveTracing] A* failed, retrying with relaxed constraints...')
    const relaxedConfig: GraphBuildConfig = {
      ...DEFAULT_GRAPH_CONFIG,
      expandRadiusVoxels: 4,
      weights: { density: 0.20, curvature: 0.15, distance: 0.50, anatomical: 0.15 },
    }
    const relaxedGraph = buildVoxelGraph(input.grid, relaxedConfig)
    rawPath = findPath(relaxedGraph, input.startWorld, input.endWorld, 'dijkstra')
  }

  if (!rawPath.ok) {
    return buildError(graph, rawPath, rawPath.error ?? 'All pathfinding strategies failed', startedAt, radius)
  }

  // ── Phase 3: Extract world-coord points ──
  const worldPoints = rawPath.path.map(i => ({
    x: graph.nodes[i].world[0],
    y: graph.nodes[i].world[1],
    z: graph.nodes[i].world[2],
  }))

  // ── Phase 4: Downsample + clean ──
  // Keep every Nth point for large paths
  const stride = Math.max(1, Math.floor(worldPoints.length / 50))
  const downsampled = worldPoints.filter((_, i) => i % stride === 0)

  // Ensure start + end are always included
  if (downsampled.length >= 2 && downsampled[downsampled.length - 1] !== worldPoints[worldPoints.length - 1]) {
    downsampled.push(worldPoints[worldPoints.length - 1])
  }

  const cleaned = cleanPoints(downsampled, 0.1)

  // ── Phase 5: Catmull-Rom smoothing ──
  const smoothed = catmullRom(cleaned, 8)
  const lengthMm = curveLengthMm(smoothed)

  return {
    ok: true,
    centerline: smoothed,
    rawPath,
    stats: {
      graphNodes: graph.nodes.length,
      graphEdges: graph.edges.length,
      pathLengthNodes: rawPath.path.length,
      pathLengthMm: lengthMm,
      smoothPoints: smoothed.length,
      method: rawPath.method,
      totalMs: Date.now() - startedAt,
    },
    tube: {
      radius,
      numberOfSides: 24,
      capping: true,
    },
  }
}

const DEFAULT_GRAPH_CONFIG: GraphBuildConfig = {
  boneThreshold: 200,
  canalDensityMax: 600,
  weights: { density: 0.40, curvature: 0.25, distance: 0.25, anatomical: 0.10 },
  expandRadiusVoxels: 2,
}

function buildError(
  graph: VoxelGraph,
  pathResult: PathfindResult,
  message: string,
  startedAt: number,
  radius: number,
): NerveTracingResult {
  return {
    ok: false,
    centerline: [],
    rawPath: pathResult,
    stats: {
      graphNodes: graph.nodes.length,
      graphEdges: graph.edges.length,
      pathLengthNodes: 0,
      pathLengthMm: 0,
      smoothPoints: 0,
      method: pathResult.method,
      totalMs: Date.now() - startedAt,
    },
    tube: { radius, numberOfSides: 24, capping: true },
    error: message,
  }
}
