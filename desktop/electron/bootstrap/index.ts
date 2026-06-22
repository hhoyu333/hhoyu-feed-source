// ── HHOYU Desktop — Bootstrap Barrel ──
export { bootstrap, type BootstrapResult } from './app-bootstrap'
export { startEngine, stopEngine, isEngineReady, getEngineError, resolveEnginePath } from './engine-bootstrap'
export { startHeartbeat, stopHeartbeat, tryRestart, getStats } from './process-manager'
export { checkRuntime, verifySubsystem } from './runtime-checker'
