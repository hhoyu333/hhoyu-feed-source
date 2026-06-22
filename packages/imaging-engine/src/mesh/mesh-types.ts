// ── HHOYU Imaging Engine — Mesh Types ──
//
// VTK-compatible geometry descriptors.
// NO VTK.js import — these are pure data structs.
// The renderer creates actual vtkActor/vtkMapper from these.

export type MeshType = 'polyline' | 'surface' | 'point-cloud'

export type MeshSource = 'nerve-canal' | 'cpr-arch' | 'implant' | 'roi-box' | 'volume-surface'

export interface MeshDescriptor {
  /** Geometry type */
  type: MeshType
  /** Semantic source */
  source: MeshSource
  /** Vertex positions (flat: [x0,y0,z0, x1,y1,z1, ...]) */
  vertices: number[]
  /** Number of vertices */
  vertexCount: number
  /** Optional triangle indices (flat: [i0,i1,i2, ...]) */
  indices?: number[]
  /** Optional vertex normals */
  normals?: number[]
  /** Bounding box [xMin,xMax, yMin,yMax, zMin,zMax] */
  bounds: [number, number, number, number, number, number]
}

export type VtkRenderMode = 'surface' | 'wireframe' | 'points'

export interface ActorDescriptor {
  /** Unique actor identifier */
  actorId: string
  /** Mesh data */
  mesh: MeshDescriptor
  /** Diffuse color [r, g, b] 0-1 */
  color: [number, number, number]
  /** Opacity 0-1 */
  opacity: number
  /** Render mode */
  renderMode: VtkRenderMode
  /** Line width (for polyline mode) */
  lineWidth?: number
  /** Whether the actor is visible */
  visible: boolean
  /** Optional label for UI */
  label?: string
}

/** Result from mesh builder */
export interface MeshBuilderResult {
  ok: boolean
  actor?: ActorDescriptor
  mesh?: MeshDescriptor
  error?: { code: string; message: string }
}
