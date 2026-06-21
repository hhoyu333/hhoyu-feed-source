# Windows Native Imaging Roadmap and Session Log

Last updated: 2026-06-01

## Objective

Build the Electron dental imaging workstation around a reliable physical-coordinate
model and a packaged Windows ITK/VTK native engine. Keep Cornerstone3D as the
interactive DICOM workspace while progressively adding native-quality rendering,
CPR, nerve canal workflows, segmentation, and STL export.

The canonical UI remains `/dicom`. Do not create a separate imaging workspace.

## Current State

### Completed foundation

- Electron desktop shell and imaging IPC bridge exist.
- Cornerstone3D stack viewer is available with window/level, pan, zoom, scrolling,
  length measurement, angle measurement, and annotation persistence.
- Cornerstone3D full-resolution MPR and internal-inspection 3D modes exist.
- ITK/GDCM folder scanning and series loading are exposed through Rust/N-API.
- Rust native helpers exist for MPR, measurements, image export, CPU rendering,
  nerve canal interpolation, and distance-to-canal calculations.
- Windows ITK/VTK dependencies are installed through vcpkg:
  - `itk:x64-windows` `5.4.4#2`
  - `vtk:x64-windows` `9.3.0-pv5.12.1#16`
- Windows native addon build succeeds:
  - `packages/imaging-core/target/release/hhoyu_imaging_core.node`
  - `packages/imaging-core/target/release/hhoyu_itk_bridge.dll`
  - `packages/imaging-core/target/release/hhoyu_itk_bridge.lib`
- Node loads the addon successfully and reports 39 exports.
- `cargo test --release` passes: 5 tests passed, 0 failed.

### Windows build fixes applied

- `packages/imaging-core/itk/CMakeLists.txt`
  - Added MSVC `/utf-8` because UTF-8 comments were misread under code page 936.
  - Enabled `WINDOWS_EXPORT_ALL_SYMBOLS` for the bridge DLL.
- `packages/imaging-core/build.rs`
  - Fails immediately when the CMake bridge build fails.
  - Copies the Windows import library beside the Rust addon before linking.
  - Tracks panoramic and nerve canal bridge sources for rebuilds.
- `packages/imaging-core/itk/itk_panoramic.cpp`
  - Added explicit C ABI placeholders returning `not implemented` errors.
- `packages/imaging-core/itk/itk_nerve_canal.cpp`
  - Added explicit C ABI placeholders returning `not implemented` errors.

## Known Gaps

### Physical coordinates

Not complete. Before high-quality rendering or clinical workflows, add one
canonical patient-space volume model that preserves:

- direction matrix
- origin
- pixel spacing
- slice spacing derived from image geometry
- patient-space voxel-to-world and world-to-voxel transforms
- optional isotropic resampling with documented output spacing

All CPR points, nerve canal points, measurements, segmentation labels, clipping
planes, and STL geometry must use real millimeter coordinates.

### 3D rendering

The Windows VTK renderer compiles and is exposed through IPC, but remains an
experimental backend. It has not yet passed packaged Electron end-to-end visual
verification.

Required production work:

- VTK GPU ray casting
- interactive low-quality sampling while rotating
- refined sampling after mouse release
- Composite, MIP, and MinIP modes
- bone, soft tissue, high-density dental, and implant-artifact-reduction presets
- gradient opacity, lighting, clipping box, cutting plane, and light denoising
- device-adjustable preset storage instead of hard-coded thresholds
- evaluate VTK adaptive sampling, jittering, masking, cropping, and blend modes

### Panoramic reconstruction

The current UI `PanoramicViewer.tsx` is a coronal MIP quick preview. It is not
clinical dental CPR and must not be presented as the final panoramic workflow.

Required CPR workflow:

1. Auto-suggest a dental arch on the axial view.
2. Allow control-point editing.
3. Fit an arch spline in patient-space millimeters.
4. Sample along the arch normal with adjustable thickness.
5. Generate synchronized panoramic, cross-sectional, and axial locator views.
6. Support average projection and MIP, offset, thickness, and window/level.
7. Display all distances in millimeters.

### Nerve canal workflow

The UI currently contains a manual marking prototype, and Rust contains
interpolation and shortest-distance helpers. Automatic native detection remains
a placeholder.

Required clinical workflow:

- manage left and right canals separately
- select center points in panoramic and arch cross-sectional views
- store points only in 3D patient coordinates
- generate editable spline centerlines and adjustable-radius tubes
- synchronize overlays across axial, MPR, panoramic, cross-sectional, and 3D views
- support undo, drag correction, visibility toggles, and radius adjustment
- show implant-to-canal shortest-distance warnings
- treat future Frangi, MONAI Label, or nnU-Net output only as doctor-confirmed suggestions

### Segmentation and STL

Not implemented. STL must never be exported directly from the current rendered
volume image.

Required pipeline:

```text
raw volume
-> threshold / region growing / manual correction / optional AI initialization
-> editable labelmap
-> Flying Edges or Marching Cubes surface extraction
-> cleanup, smoothing, moderate decimation, normal correction
-> watertight mesh validation
-> binary STL
```

Save labelmaps as editable source data. Treat STL as a derived artifact. Export
mandible, maxilla, teeth, implants, and nerve canals separately by default.

### Rust task infrastructure

Not implemented as a unified subsystem:

- background task queue
- progress events
- cancellation
- cache lifecycle policy
- long-running operation status surfaced consistently to Electron

## Delivery Order

1. Finish Windows native VTK/ITK build integration, dependency packaging, and
   the unified physical-coordinate layer.
2. Ship real dental-arch CPR with synchronized cross-sectional views.
3. Rework nerve canal data structures and the doctor-assisted 3D workflow.
4. Add segmentation editor, editable labelmaps, mesh processing, and STL export.
5. Complete high-quality 3D presets, device configuration, and optional AI assistance.

Each milestone should visibly improve the existing Electron `/dicom` workspace.

## Immediate Next Step

Implement the unified physical-coordinate volume layer before extending VTK
rendering or CPR. Start from ITK-loaded volume metadata and add tests for:

- non-identity direction matrices
- non-zero origins
- anisotropic source spacing
- slice ordering from patient geometry
- world-to-voxel and voxel-to-world round trips
- isotropic resampling dimensions and spacing

Then run a packaged Windows Electron smoke test that loads one real CBCT series
and exercises ITK scan, ITK load, VTK init, VTK volume upload, and one rendered frame.

## Verification Snapshot

Verified on 2026-06-01:

```text
Windows native build script: passed
Node addon load: passed
Node export count: 39
Rust release tests: 5 passed, 0 failed
Runtime DLLs copied beside addon: 266
```

Build command:

```powershell
$env:VCPKG_ROOT = 'C:\Users\zlx-pc\vcpkg'
.\packages\imaging-core\scripts\build-windows.ps1
```

## Reference Material

- Cornerstone3D segmentation representations
- VTK GPU volume rendering
- VTK `vtkFlyingEdges3D`
- VTK `vtkImageReslice`
- VTK `vtkSTLWriter`
- 3D Slicer Segment Editor
- MONAI Label
- nnU-Net

## Resume Checklist

After a restart or in a new thread:

1. Read this file and `docs/DICOM_WORKSPACE_ARCHITECTURE.md`.
2. Verify `VCPKG_ROOT` points to `C:\Users\zlx-pc\vcpkg`.
3. Confirm `packages/imaging-core/target/release/hhoyu_imaging_core.node` exists.
4. Re-run the Windows build script if native sources changed.
5. Continue with the unified physical-coordinate volume layer.

