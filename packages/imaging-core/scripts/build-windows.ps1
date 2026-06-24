$ErrorActionPreference = 'Stop'

function Require-Command([string] $Name) {
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        throw "Missing required command: $Name"
    }
}

Require-Command cargo
Require-Command cmake

if (-not $env:VCPKG_ROOT) {
    throw 'Set VCPKG_ROOT to a vcpkg checkout before building the Windows imaging core.'
}

$vcpkg = Join-Path $env:VCPKG_ROOT 'vcpkg.exe'
if (-not (Test-Path $vcpkg)) {
    throw "vcpkg.exe not found: $vcpkg"
}

$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$releaseDir = Join-Path $root 'target\release'
$runtimeDir = Join-Path $env:VCPKG_ROOT 'installed\x64-windows\bin'

& $vcpkg install 'itk:x64-windows' 'vtk[opengl]:x64-windows'
if ($LASTEXITCODE -ne 0) {
    throw 'vcpkg dependency installation failed.'
}

Push-Location $root
try {
    cargo build --release
    if ($LASTEXITCODE -ne 0) {
        throw 'Cargo build failed.'
    }
} finally {
    Pop-Location
}

$addonDll = Join-Path $releaseDir 'hhoyu_imaging_core.dll'
$addonNode = Join-Path $releaseDir 'hhoyu_imaging_core.node'
if (-not (Test-Path $addonDll)) {
    throw "Native addon was not produced: $addonDll"
}
Copy-Item -Force $addonDll $addonNode

if (Test-Path $runtimeDir) {
    Copy-Item -Force (Join-Path $runtimeDir '*.dll') $releaseDir
}

Write-Host "Windows imaging core ready: $addonNode"
