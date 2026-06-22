// ── Nerve Tracing — A* Pathfinder ──
//
// Finds the shortest path between mandibular foramen and mental foramen
// through the 3D voxel graph. Falls back to Dijkstra on failure.

import type { VoxelGraph, GraphNode } from './graph-builder'

export interface PathfindResult {
  ok: boolean
  /** Ordered array of node indices forming the path */
  path: number[]
  /** Total cost of the found path */
  totalCost: number
  /** Number of nodes explored */
  nodesExplored: number
  /** Method used */
  method: 'astar' | 'dijkstra' | 'failed'
  /** Error message if failed */
  error?: string
}

interface QueueEntry {
  nodeIndex: number
  cost: number     // g = actual cost from start
  priority: number  // f = g + h (for A*)
}

function heuristic(a: GraphNode, b: GraphNode): number {
  return Math.hypot(
    a.world[0] - b.world[0],
    a.world[1] - b.world[1],
    a.world[2] - b.world[2],
  ) * 0.5  // weight heuristic lower to prefer A* over greedy
}

/**
 * A* search through the voxel graph.
 * Falls back to Dijkstra if A* fails to find a path.
 */
export function findPath(
  graph: VoxelGraph,
  startWorld: [number, number, number],
  endWorld: [number, number, number],
  method: 'astar' | 'dijkstra' = 'astar',
): PathfindResult {
  // Find nearest graph nodes to start/end world positions
  let startIdx = -1
  let endIdx = -1
  let startDist = Infinity
  let endDist = Infinity

  for (let i = 0; i < graph.nodes.length; i++) {
    const n = graph.nodes[i]
    const sd = Math.hypot(n.world[0] - startWorld[0], n.world[1] - startWorld[1], n.world[2] - startWorld[2])
    const ed = Math.hypot(n.world[0] - endWorld[0], n.world[1] - endWorld[1], n.world[2] - endWorld[2])
    if (sd < startDist) { startDist = sd; startIdx = i }
    if (ed < endDist) { endDist = ed; endIdx = i }
  }

  if (startIdx === -1 || endIdx === -1) {
    return { ok: false, path: [], totalCost: 0, nodesExplored: 0, method: 'failed', error: 'Start or end node not found in graph' }
  }
  if (startIdx === endIdx) {
    return { ok: true, path: [startIdx], totalCost: 0, nodesExplored: 0, method }
  }

  // ── Build adjacency list from edges ──
  const adj = new Map<number, Array<{ to: number; cost: number }>>()
  for (const edge of graph.edges) {
    if (!adj.has(edge.from)) adj.set(edge.from, [])
    adj.get(edge.from)!.push({ to: edge.to, cost: edge.cost })
  }

  const target = graph.nodes[endIdx]
  const useHeuristic = method === 'astar'

  // ── A* / Dijkstra ──
  const openSet: QueueEntry[] = []
  const cameFrom = new Map<number, number>()
  const gScore = new Map<number, number>()
  const closedSet = new Set<number>()

  gScore.set(startIdx, 0)
  openSet.push({ nodeIndex: startIdx, cost: 0, priority: useHeuristic ? heuristic(graph.nodes[startIdx], target) : 0 })

  let explored = 0

  while (openSet.length > 0) {
    // Sort by priority (simple approach; a binary heap would be faster)
    openSet.sort((a, b) => a.priority - b.priority)
    const current = openSet.shift()!
    explored++

    if (current.nodeIndex === endIdx) {
      // Reconstruct path
      const path: number[] = []
      let node = endIdx
      while (node !== startIdx) {
        path.unshift(node)
        node = cameFrom.get(node)!
      }
      path.unshift(startIdx)
      return {
        ok: true,
        path,
        totalCost: gScore.get(endIdx) ?? Infinity,
        nodesExplored: explored,
        method,
      }
    }

    if (closedSet.has(current.nodeIndex)) continue
    closedSet.add(current.nodeIndex)

    const neighbors = adj.get(current.nodeIndex) || []
    for (const { to, cost } of neighbors) {
      if (closedSet.has(to)) continue

      const tentativeG = (gScore.get(current.nodeIndex) ?? Infinity) + cost
      if (tentativeG < (gScore.get(to) ?? Infinity)) {
        cameFrom.set(to, current.nodeIndex)
        gScore.set(to, tentativeG)
        const h = useHeuristic ? heuristic(graph.nodes[to], target) : 0
        openSet.push({ nodeIndex: to, cost: tentativeG, priority: tentativeG + h })
      }
    }
  }

  // If A* failed and we used A*, fall back to Dijkstra
  if (method === 'astar') {
    return findPath(graph, startWorld, endWorld, 'dijkstra')
  }

  return { ok: false, path: [], totalCost: 0, nodesExplored: explored, method: 'failed', error: 'No path found' }
}
