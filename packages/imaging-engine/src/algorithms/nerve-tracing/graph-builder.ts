// ── Nerve Tracing — 3D Voxel Graph Builder ──
//
// Converts a bone mask density grid into a weighted 3D graph.
// 26-neighbor connectivity. Cost function encodes anatomical prior
// (prefer low-density paths = mandibular canal).

export interface VoxelGrid {
  /** Flat density array, dimensions[0]*dimensions[1]*dimensions[2] */
  data: Float32Array | Int16Array | Uint8Array
  /** Grid dimensions [dx, dy, dz] */
  dimensions: [number, number, number]
  /** Voxel spacing [sx, sy, sz] mm */
  spacing: [number, number, number]
  /** Origin in world coords */
  origin: [number, number, number]
}

export interface GraphNode {
  /** Flat index into grid.data */
  index: number
  /** Voxel position [x, y, z] */
  pos: [number, number, number]
  /** World position (mm) */
  world: [number, number, number]
  /** Density value at this voxel */
  density: number
  /** Whether this node is inside the bone mask */
  inMask: boolean
}

export interface GraphEdge {
  from: number
  to: number
  /** Edge weight (cost) */
  cost: number
}

export interface VoxelGraph {
  nodes: GraphNode[]
  edges: GraphEdge[]
  nodeIndex: Map<number, number>  // flat index → nodes array index
  grid: VoxelGrid
}

export interface GraphBuildConfig {
  /** HU threshold for bone mask */
  boneThreshold: number
  /** Max density to consider as canal (prefer low values) */
  canalDensityMax: number
  /** Cost weights */
  weights: {
    density: number      // prefer low-density paths
    curvature: number    // penalize sharp turns
    distance: number     // distance cost
    anatomical: number   // anatomical prior bias
  }
  /** Search radius expansion for fallback */
  expandRadiusVoxels: number
}

const DEFAULT_CONFIG: GraphBuildConfig = {
  boneThreshold: 200,
  canalDensityMax: 600,
  weights: { density: 0.40, curvature: 0.25, distance: 0.25, anatomical: 0.10 },
  expandRadiusVoxels: 2,
}

// 26-neighbor offsets
const NEIGHBOR_OFFSETS: [number, number, number][] = []
for (let dx = -1; dx <= 1; dx++)
  for (let dy = -1; dy <= 1; dy++)
    for (let dz = -1; dz <= 1; dz++)
      if (dx !== 0 || dy !== 0 || dz !== 0)
        NEIGHBOR_OFFSETS.push([dx, dy, dz])

function flatIndex(x: number, y: number, z: number, dims: [number, number, number]): number {
  return z * dims[0] * dims[1] + y * dims[0] + x
}

function inBounds(x: number, y: number, z: number, dims: [number, number, number]): boolean {
  return x >= 0 && x < dims[0] && y >= 0 && y < dims[1] && z >= 0 && z < dims[2]
}

function voxelToWorld(pos: [number, number, number], origin: [number, number, number], spacing: [number, number, number]): [number, number, number] {
  return [origin[0] + pos[0] * spacing[0], origin[1] + pos[1] * spacing[1], origin[2] + pos[2] * spacing[2]]
}

function isInMask(density: number, threshold: number): boolean {
  return density >= threshold
}

/**
 * Build a 3D voxel graph from a density grid.
 * Only includes voxels within or near the bone mask.
 */
export function buildVoxelGraph(grid: VoxelGrid, config: Partial<GraphBuildConfig> = {}): VoxelGraph {
  const cfg = { ...DEFAULT_CONFIG, ...config }
  const [dx, dy, dz] = grid.dimensions
  const nodes: GraphNode[] = []
  const nodeIndex = new Map<number, number>()

  // Phase 1: Create nodes for all bone-mask voxels + their immediate neighbors
  for (let z = 0; z < dz; z++) {
    for (let y = 0; y < dy; y++) {
      for (let x = 0; x < dx; x++) {
        const fi = flatIndex(x, y, z, grid.dimensions)
        const density = grid.data[fi]

        // Check if this voxel OR any neighbor is in bone mask
        let include = false
        for (const [ox, oy, oz] of NEIGHBOR_OFFSETS) {
          const nx = x + ox, ny = y + oy, nz = z + oz
          if (inBounds(nx, ny, nz, grid.dimensions)) {
            const ni = flatIndex(nx, ny, nz, grid.dimensions)
            if (isInMask(grid.data[ni], cfg.boneThreshold)) {
              include = true
              break
            }
          }
        }
        if (isInMask(density, cfg.boneThreshold)) include = true

        if (include) {
          nodeIndex.set(fi, nodes.length)
          nodes.push({
            index: fi,
            pos: [x, y, z],
            world: voxelToWorld([x, y, z], grid.origin, grid.spacing),
            density,
            inMask: isInMask(density, cfg.boneThreshold),
          })
        }
      }
    }
  }

  // Phase 2: Create edges
  const edges: GraphEdge[] = []
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    const [x, y, z] = node.pos

    for (const [ox, oy, oz] of NEIGHBOR_OFFSETS) {
      const nx = x + ox, ny = y + oy, nz = z + oz
      if (!inBounds(nx, ny, nz, grid.dimensions)) continue

      const nfi = flatIndex(nx, ny, nz, grid.dimensions)
      const toIdx = nodeIndex.get(nfi)
      if (toIdx === undefined) continue

      const target = nodes[toIdx]
      const edgeDist = Math.hypot(ox * grid.spacing[0], oy * grid.spacing[1], oz * grid.spacing[2])

      // Cost = w_density * density penalty + w_distance * edge distance
      const densityPenalty = Math.max(0, target.density / cfg.canalDensityMax)

      const cost =
        cfg.weights.density * densityPenalty * 100 +
        cfg.weights.distance * edgeDist +
        cfg.weights.anatomical * (target.inMask ? 0 : 15)

      edges.push({ from: i, to: toIdx, cost })
    }
  }

  return { nodes, edges, nodeIndex, grid }
}
