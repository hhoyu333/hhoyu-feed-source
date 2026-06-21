# DICOM Workspace Architecture

## Canonical workspace

`/dicom` is the only supported dental imaging workspace. New imaging UI work must
extend `src/pages/dicom/DicomPage.jsx` and `src/components/dicom`.

The retired `/imaging/import`, `/imaging/viewer`, and `/imaging/workstation`
workspace must not be reintroduced.

## Desktop scan pipeline

The Electron `imaging:scan-folder` IPC channel has one handler. Its fallback
order is:

1. ITK/GDCM bridge for broad transfer syntax support.
2. Native Rust parser.
3. JavaScript header parser.

Keep this order in one handler so desktop imports behave consistently.

## Rendering policy

The professional MPR and internal inspection 3D modes load the full original
slice set. Do not add automatic downsampling to these modes until the product
team approves a visual-quality tradeoff.

Desktop VTK and CPU renderers remain experimental local backends behind the
canonical `/dicom` workspace. They are not separate workspaces and must not be
exposed in the production UI until their interaction contracts and packaged
native exports pass end-to-end tests.
