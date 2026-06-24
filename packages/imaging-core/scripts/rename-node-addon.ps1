# Rename hhoyu_imaging_core.dll → hhoyu_imaging_core.node
# Run AFTER "cargo build --release" completes successfully.
# Rust builds a cdylib .dll; napi expects .node extension.
# build.rs can't do this because the dll doesn't exist yet at build time.

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$targetDir = Join-Path (Resolve-Path (Join-Path $PSScriptRoot "..")) "target\release"
$dllPath = Join-Path $targetDir "hhoyu_imaging_core.dll"
$nodePath = Join-Path $targetDir "hhoyu_imaging_core.node"

if (-not (Test-Path $dllPath)) {
    Write-Error "Source not found: $dllPath — run 'cargo build --release' first"
    exit 1
}

Copy-Item -Force $dllPath $nodePath
Write-Host "✓ $nodePath created from $dllPath"
Write-Host "  Size: $((Get-Item $nodePath).Length) bytes"
