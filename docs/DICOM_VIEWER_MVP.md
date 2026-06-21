# DICOM Viewer MVP

## Entry

- Creator workspace: open `创作者` and select `医学影像`.
- Direct route: `/dicom`.
- Authentication is required before any DICOM upload or file read.

## Current Capabilities

- Upload one or multiple `.dcm` files, or one `.zip` containing DICOM slices.
- Save files in temporary protected sessions under `server/tmp/dicom_sessions/<sessionId>`.
- Parse DICOM metadata and group slices by series.
- Display masked patient name and patient identifier only.
- Display study date, modality, series description, slice thickness, and pixel spacing.
- Render basic uncompressed 8-bit or 16-bit DICOM slices in the browser.
- Change slice, window center, window width, zoom, and pan.
- Create, update, and restore Cornerstone length and angle measurements within the protected temporary session.
- Build a client-side Cornerstone3D quick 3D preview from the protected parsed DICOM series, with explicitly labelled downsampled rendering for large CBCT volumes.
- Provide a professional MPR workspace with axial, coronal, sagittal, and 3D reference viewports backed by the complete original slice volume.
- Provide a full-volume interactive bone-window 3D canvas with an adjustable six-plane local crop box for isolating selected jaw regions.
- Apply CBCT-specific shaded transfer functions for bone, soft tissue, enamel/high-density restoration review, with gradient-opacity edge enhancement for improved depth perception.
- Generate protected `preview.nii.gz` derivative volumes after parsing, retaining voxel spacing and RAS orientation for AI, MPR, volume rendering, and segmentation workflows.
- Generate cropped ROI NIfTI derivative volumes from voxel-space crop requests.
- Keep metadata, quality-mode selection, and AI content generation in an on-demand inspector drawer so the diagnostic viewport retains the main screen area.

## API

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/dicom/upload` | Upload `.dcm` or `.zip`; returns a protected `sessionId`. |
| `POST` | `/api/dicom/parse` | Parse the uploaded session and return masked series metadata. |
| `GET` | `/api/dicom/session/:sessionId/metadata` | Read sanitized parsed metadata. |
| `GET` | `/api/dicom/session/:sessionId/file/:fileId` | Read one source slice for the authorized session owner. |
| `GET/PUT` | `/api/dicom/session/:sessionId/annotations` | Read or save length and angle measurements for the authorized session owner. |
| `POST` | `/api/dicom/session/:sessionId/volume` | Check whether a parsed session is available for client-side volume preview. |
| `GET` | `/api/dicom/session/:sessionId/nifti/preview` | Generate if needed and download protected `preview.nii.gz`. |
| `GET` | `/api/dicom/session/:sessionId/nifti/metadata` | Read NIfTI dimensions, spacing, orientation, and ROI metadata. |
| `POST` | `/api/dicom/session/:sessionId/nifti/roi` | Generate `roi-preview.nii.gz` using voxel-space `x/y/z/width/height/depth`. |
| `GET` | `/api/dicom/session/:sessionId/nifti/roi` | Download the latest protected ROI NIfTI derivative. |
| `DELETE` | `/api/dicom/session/:sessionId` | Remove all temporary files for the session. |

## Privacy And Safety

- DICOM endpoints are authenticated.
- `sessionId` values are UUIDs and sessions are bound to their upload owner.
- Patient name and patient ID are masked before they reach the browser.
- Raw metadata is not logged.
- The displayed series identifier is hashed instead of exposing the DICOM Series Instance UID.
- Upload limits are `500MB` per file, `500MB` and `5000` DICOM slices per session after ZIP extraction.
- ZIP entry paths are normalized and rejected if they attempt path traversal.
- Temporary sessions older than 24 hours are deleted during subsequent uploads.
- DICOM and generated 3D asset extensions are excluded by `.gitignore`.

## Phase Two

The viewer uses `dicom-parser` for protected session metadata and Cornerstone3D for stack viewing, measurement annotations, quick volume rendering, and full-volume MPR review. Further work should extend it with:

1. Add configurable cache, progressive-loading, and device-capability controls for very large CBCT volumes.
2. Extend the existing length/angle measurement storage with dental-region annotations and review workflow in the MPR workspace.
3. Add CPR/panoramic reconstruction and mandibular canal annotation for implant-planning workflows.
4. Build a segmented jaw/teeth volume pipeline; export surface meshes as STL only after an explicit user action.

For a larger professional imaging product, OHIF's extension and mode architecture is the preferred reference for workflow composition rather than replacing the current social application shell.
