// ── Clinical Snapshot Commit Layer ──
// All state changes → accumulated snapshot → atomic commit → single render.
// No intermediate render state ever exposed to the GPU.

import { subscribeClinicalState, getClinicalState, type ClinicalState } from './clinicalState'

// ── Snapshot: mirrors ClinicalState at commit time ──
interface Snapshot {
  roiReady: boolean; roiBox: any; roiEnabled: boolean
  bonePreset: string; qualityPreset: string
  cameraView: string | null
  meshVisible: boolean; ghostVisible: boolean; ghostOpacity: number
}

interface VtkContext {
  renderer: any; renderWindow: any; mapper: any; meshActor: any; ghostActor: any
  applyBonePreset: (preset: string) => void
  applyQualityPreset: (quality: string) => void
  applyRoi: (box: any, enabled: boolean) => void
  focusCamera: (center: [number,number,number], size: [number,number,number]) => void
  setMeshVisible: (v: boolean) => void
  setGhostVisible: (v: boolean, o: number) => void
}

let ctx: VtkContext | null = null
let pending: Partial<Snapshot> = {}
let commitTimer: any = null
let committedSnap: Snapshot | null = null
let renderCount = 0

// ── State Timeline ──
const MAX_HISTORY = 50
const history: { ts: number; snap: Snapshot }[] = []
const bookmarks: { label: string; snap: Snapshot }[] = []

let initialMount = true

function commitNow() {
  if (!ctx || !committedSnap) return
  const s = committedSnap
  if (s.roiReady) { ctx.applyRoi(s.roiBox, s.roiEnabled); if (s.roiBox) ctx.focusCamera(s.roiBox.centerWorld || s.roiBox.center, s.roiBox.halfSizeWorld || s.roiBox.size) }
  // Skip bonePreset on initial mount — volume init already applied TF
  if (!initialMount) ctx.applyBonePreset(s.bonePreset)
  ctx.applyQualityPreset(s.qualityPreset)
  ctx.setMeshVisible(s.meshVisible)
  ctx.setGhostVisible(s.ghostVisible, s.ghostOpacity)
  ctx.renderWindow?.render?.()
  renderCount++
  history.push({ ts: performance.now(), snap: { ...s } })
  if (history.length > MAX_HISTORY) history.shift()
  initialMount = false
}

// ── Replay ──
export function replayState(index: number) {
  if (index < 0 || index >= history.length || !ctx) return false
  committedSnap = history[index].snap
  commitNow()
  return true
}

export function bookmarkState(label: string) {
  if (!committedSnap) return
  bookmarks.push({ label, snap: { ...committedSnap } })
}

export function restoreBookmark(label: string) {
  const bm = bookmarks.find(b => b.label === label)
  if (!bm || !ctx) return false
  committedSnap = bm.snap
  commitNow()
  return true
}

;(window as any).debugClinicalTimeline = () => ({
  historyLength: history.length,
  bookmarks: bookmarks.map(b => b.label),
  renderCount,
  replayState,
  bookmarkState,
  restoreBookmark,
})

function scheduleCommit() {
  if (commitTimer) return
  commitTimer = setTimeout(() => {
    commitTimer = null
    const state = getClinicalState()
    committedSnap = {
      roiReady: true, roiBox: state.roiBox, roiEnabled: state.roiEnabled,
      bonePreset: state.bonePreset, qualityPreset: state.qualityPreset,
      cameraView: state.cameraView,
      meshVisible: state.meshVisible,
      ghostVisible: state.ghostVisible, ghostOpacity: state.ghostOpacity,
    }
    pending = {}
    commitNow()
  }, 8) // 8ms = ~120fps ceiling, merges rapid changes into one commit
}

export function mountOrchestrator(c: VtkContext) {
  ctx = c; renderCount = 0
  // Initial commit
  const state = getClinicalState()
  committedSnap = {
    roiReady: true, roiBox: state.roiBox, roiEnabled: state.roiEnabled,
    bonePreset: state.bonePreset, qualityPreset: state.qualityPreset,
    cameraView: state.cameraView,
    meshVisible: state.meshVisible,
    ghostVisible: state.ghostVisible, ghostOpacity: state.ghostOpacity,
  }
  commitNow()

  subscribeClinicalState(() => {
    if (!ctx) return
    scheduleCommit()
  })
}

export function unmountOrchestrator() {
  ctx = null
  if (commitTimer) { clearTimeout(commitTimer); commitTimer = null }
}

;(window as any).debugClinicalSnapshot = () => ({
  pending,
  committed: committedSnap,
  renderCount,
  hasPendingCommit: commitTimer !== null,
})
