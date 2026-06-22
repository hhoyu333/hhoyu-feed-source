// Shared types for the Rust imaging core — napi-rs v2 compatible
use napi_derive::napi;
use serde::{Deserialize, Serialize};

// ── 3D geometry ──

#[napi(object)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Point3D {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

#[napi(object)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Vector3D {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

// ── DICOM metadata (use i64 instead of u64 for napi compat) ──

#[napi(object)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DicomSeriesMetadata {
    pub series_instance_uid: String,
    pub series_number: String,
    pub series_description: String,
    pub modality: String,
    pub manufacturer: String,
    pub rows: i32,
    pub columns: i32,
    pub bits_allocated: i32,
    pub bits_stored: i32,
    pub pixel_representation: i32,
    pub slice_count: i32,
    pub spacing_row: f64,
    pub spacing_col: f64,
    pub slice_thickness: f64,
    pub image_orientation: Vec<f64>,
    pub image_position: Vec<f64>,
    pub volume_size_bytes: f64,
    pub estimated_memory_mb: f64,
}

// ── Scan results (i64 instead of u64) ──

#[napi(object)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SeriesScanEntry {
    pub series_instance_uid: String,
    pub series_number: String,
    pub series_description: String,
    pub modality: String,
    pub slice_count: i32,
    pub file_paths: Vec<String>,
    pub total_size_bytes: f64,
}

#[napi(object)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SeriesScanResult {
    pub series: Vec<SeriesScanEntry>,
    pub total_files: i32,
    pub total_size_bytes: f64,
    pub errors: Vec<String>,
}

// ── Loaded series handle ──

#[napi(object)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoadedSeriesHandle {
    pub handle_id: String,
    pub slice_count: i32,
    pub rows: i32,
    pub columns: i32,
}

// ── Slice buffer (no Debug derive for Buffer) ──

#[napi(object)]
#[derive(Clone)]
pub struct SliceBufferResult {
    pub plane: String,
    pub index: i32,
    pub role: Option<String>,
    pub request_id: Option<i32>,
    pub width: i32,
    pub height: i32,
    pub pixel_data: napi::bindgen_prelude::Buffer,
    pub bits_allocated: i32,
    pub window_center: f64,
    pub window_width: f64,
    pub position: Point3D,
    pub spacing_row: f64,
    pub spacing_col: f64,
}

// ── MPR enum (remove Clone from derive since #[napi] adds it) ──

#[napi]
#[derive(Debug, Serialize, Deserialize)]
pub enum MprPlane {
    Axial,
    Coronal,
    Sagittal,
}

impl MprPlane {
    pub fn as_str(&self) -> &'static str {
        match self {
            MprPlane::Axial => "axial",
            MprPlane::Coronal => "coronal",
            MprPlane::Sagittal => "sagittal",
        }
    }
}

// ── Volume quality enum ──

#[napi]
#[derive(Debug, Serialize, Deserialize)]
pub enum VolumeQuality {
    Fast,
    Standard,
    High,
}

#[napi(object)]
#[derive(Clone)]
pub struct VolumePreviewResult {
    pub dim_x: i32,
    pub dim_y: i32,
    pub dim_z: i32,
    pub spacing_x: f64,
    pub spacing_y: f64,
    pub spacing_z: f64,
    pub origin_x: f64,
    pub origin_y: f64,
    pub origin_z: f64,
    pub direction: Vec<f64>,
    pub data: napi::bindgen_prelude::Buffer,
    pub bits_allocated: i32,
}

// ── Measurement type enum ──

#[napi]
#[derive(Debug, Serialize, Deserialize)]
pub enum MeasurementType {
    Length,
    Angle,
    RoiArea,
}

#[napi(object)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MeasurementResult {
    pub measurement_type: MeasurementType,
    pub value: f64,
    pub unit: String,
    pub points: Vec<Point3D>,
}

// ── Nerve Canal ──

#[napi(object)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NerveCanalPointData {
    pub position: Point3D,
    pub slice_index: i32,
    pub radius: f64,
}

#[napi(object)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NerveCanalCurveData {
    pub side: String,
    pub points: Vec<NerveCanalPointData>,
    pub interpolated_points: Vec<Point3D>,
}

#[napi(object)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DistanceResultData {
    pub distance: f64,
    pub closest_point: Point3D,
    pub warning: bool,
}

// ── Export ──

#[napi(object)]
#[derive(Clone)]
pub struct ExportResult {
    pub data: napi::bindgen_prelude::Buffer,
    pub width: i32,
    pub height: i32,
    pub format: String,
    pub size_bytes: i32,
}

#[napi(object)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StlExportResult {
    pub output_path: String,
    pub point_count: i32,
    pub triangle_count: i32,
    pub file_size_bytes: f64,
    pub threshold: f64,
    pub smoothing_iterations: i32,
    pub decimation_reduction: f64,
}
