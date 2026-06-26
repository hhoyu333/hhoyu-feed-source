# CBCT Local Mesh And Asset Log 2026-06-26

## Scope

This checkpoint records the June 26 desktop CBCT updates around 3D bone surface assets, ROI local tooth-root mesh, and local material preview behavior.

## Implemented Behavior

- 3D bone surface save writes a local mesh package plus binary STL instead of large ASCII STL strings.
- Local material library image and medical communication screenshot items open in an enlarged preview.
- Local material library video items open in a playable preview.
- Local mesh and STL items are distinguishable in the library UI.
- Local mesh package items can be opened into the 3D bone surface viewer without requiring a new DICOM generation pass.
- STL-only items can be previewed with the local 3D modal and opened in the 3D bone surface viewer.
- ROI local tooth-root mesh generation from internal observation 3D switches to the 3D bone surface view without triggering full-jaw mesh generation.
- ROI local tooth-root mesh is generated in a bounded fast path to avoid long UI stalls.
- ROI local tooth-root mesh display hides the main volume and global full-jaw mesh layers, so local teeth/root layers are not visually buried in the jaw volume.
- The lower-right 3D bone surface controls appear for both full-jaw mesh and ROI local mesh.

## Button Contracts

- **打开 Mesh**: read a saved local mesh/STL asset from the local material library and mount it into the 3D bone surface viewer. Do not auto-regenerate full-jaw mesh.
- **骨面观察**: switch the viewer into the 3D bone surface workspace. It should preserve temporary state while the same DICOM case remains active.
- **生成局部牙根 Mesh**: process only the current local observation ROI. It must not invoke the full-jaw 3D bone surface extraction path.
- **就地生成 3D骨面**: generate the full-jaw/native 3D bone surface only when explicitly clicked in the 3D bone surface view.
- **保存 Mesh**: save the currently displayed full-jaw mesh or ROI-only local mesh into the local material library. ROI-only saves must still produce a mesh package and STL.
- **显示/隐藏**: for ROI local mesh, toggle the ROI local actors and restore the volume only while the local actors are hidden. For full-jaw mesh, toggle the full-jaw bone surface and keep volume visibility synchronized.
- **删除**: for ROI local mesh, clear only local ROI actors/state and restore the appropriate background. For full-jaw mesh, remove the full-jaw mesh layers.

## Performance Notes

- ROI local mesh uses `fast` quality by default, with a `96^3` sub-volume cap.
- Fast ROI local mesh skips WindowedSinc smoothing.
- ROI local mesh generation is de-duplicated by request id and delayed one frame so the UI can paint the running state.
- A watchdog and cancel button prevent the UI from staying indefinitely in a running state.

## Verification

- `npm run build`
- `git diff --check`

