use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use napi::bindgen_prelude::*;
use napi_derive::napi;
use crate::types::*;

const MAX_ISOTROPIC_VOXELS: usize = 160 * 1024 * 1024;

// ── Global volume store ──
pub static VOLUMES: std::sync::LazyLock<RwLock<HashMap<String, Arc<VolumeData>>>> =
    std::sync::LazyLock::new(|| RwLock::new(HashMap::new()));

pub fn get_volume(handle_id: &str) -> napi::Result<Arc<VolumeData>> {
    VOLUMES
        .read()
        .unwrap()
        .get(handle_id)
        .cloned()
        .ok_or_else(|| napi::Error::from_reason("volume not found"))
}

pub fn insert_volume(handle_id: String, volume: VolumeData) {
    VOLUMES.write().unwrap().insert(handle_id, Arc::new(volume));
}

#[napi(object)]
pub struct NativeVolumeStats {
    pub handle_count: u32,
    pub estimated_bytes: f64,
}

#[derive(Clone)]
pub struct VolumeData {
    pub dims: (usize, usize, usize), // (cols, rows, slices)
    pub spacing: (f64, f64, f64),
    pub origin: [f64; 3],
    pub direction: [f64; 9],         // row-major voxel-axis to patient-space matrix
    pub data: Vec<i16>,              // flat 3D array, row-major within each slice
    pub bits_allocated: u16,
}

impl VolumeData {
    pub fn voxel_to_patient(&self, voxel: [f64; 3]) -> [f64; 3] {
        let scaled = [
            voxel[0] * self.spacing.0,
            voxel[1] * self.spacing.1,
            voxel[2] * self.spacing.2,
        ];
        [
            self.origin[0] + self.direction[0] * scaled[0] + self.direction[1] * scaled[1] + self.direction[2] * scaled[2],
            self.origin[1] + self.direction[3] * scaled[0] + self.direction[4] * scaled[1] + self.direction[5] * scaled[2],
            self.origin[2] + self.direction[6] * scaled[0] + self.direction[7] * scaled[1] + self.direction[8] * scaled[2],
        ]
    }

    pub fn patient_to_voxel(&self, patient: [f64; 3]) -> Option<[f64; 3]> {
        let inverse = invert_3x3(self.direction)?;
        let offset = [
            patient[0] - self.origin[0],
            patient[1] - self.origin[1],
            patient[2] - self.origin[2],
        ];
        let scaled = [
            inverse[0] * offset[0] + inverse[1] * offset[1] + inverse[2] * offset[2],
            inverse[3] * offset[0] + inverse[4] * offset[1] + inverse[5] * offset[2],
            inverse[6] * offset[0] + inverse[7] * offset[1] + inverse[8] * offset[2],
        ];
        Some([
            scaled[0] / self.spacing.0,
            scaled[1] / self.spacing.1,
            scaled[2] / self.spacing.2,
        ])
    }

    pub fn resample_isotropic(&self, target_spacing: f64) -> napi::Result<Self> {
        if !target_spacing.is_finite() || target_spacing <= 0.0 {
            return Err(napi::Error::from_reason("target spacing must be positive"));
        }

        let (sx, sy, sz) = self.spacing;
        let (dx, dy, dz) = self.dims;
        let output_dims = (
            (((dx.saturating_sub(1)) as f64 * sx / target_spacing).round() as usize) + 1,
            (((dy.saturating_sub(1)) as f64 * sy / target_spacing).round() as usize) + 1,
            (((dz.saturating_sub(1)) as f64 * sz / target_spacing).round() as usize) + 1,
        );
        let output_voxels = output_dims.0
            .checked_mul(output_dims.1)
            .and_then(|value| value.checked_mul(output_dims.2))
            .ok_or_else(|| napi::Error::from_reason("isotropic resampling dimensions overflow"))?;
        if output_voxels > MAX_ISOTROPIC_VOXELS {
            return Err(napi::Error::from_reason(format!(
                "isotropic resampling would create {} voxels; limit is {}",
                output_voxels, MAX_ISOTROPIC_VOXELS
            )));
        }
        let mut output = vec![0i16; output_voxels];

        for z in 0..output_dims.2 {
            for y in 0..output_dims.1 {
                for x in 0..output_dims.0 {
                    let source = [
                        x as f64 * target_spacing / sx,
                        y as f64 * target_spacing / sy,
                        z as f64 * target_spacing / sz,
                    ];
                    output[z * output_dims.0 * output_dims.1 + y * output_dims.0 + x] =
                        sample_trilinear(self, source);
                }
            }
        }

        Ok(Self {
            dims: output_dims,
            spacing: (target_spacing, target_spacing, target_spacing),
            origin: self.origin,
            direction: self.direction,
            data: output,
            bits_allocated: self.bits_allocated,
        })
    }
}

fn invert_3x3(m: [f64; 9]) -> Option<[f64; 9]> {
    let det = m[0] * (m[4] * m[8] - m[5] * m[7])
        - m[1] * (m[3] * m[8] - m[5] * m[6])
        + m[2] * (m[3] * m[7] - m[4] * m[6]);
    if det.abs() < 1e-12 {
        return None;
    }
    let inv_det = 1.0 / det;
    Some([
        (m[4] * m[8] - m[5] * m[7]) * inv_det,
        (m[2] * m[7] - m[1] * m[8]) * inv_det,
        (m[1] * m[5] - m[2] * m[4]) * inv_det,
        (m[5] * m[6] - m[3] * m[8]) * inv_det,
        (m[0] * m[8] - m[2] * m[6]) * inv_det,
        (m[2] * m[3] - m[0] * m[5]) * inv_det,
        (m[3] * m[7] - m[4] * m[6]) * inv_det,
        (m[1] * m[6] - m[0] * m[7]) * inv_det,
        (m[0] * m[4] - m[1] * m[3]) * inv_det,
    ])
}

fn sample_trilinear(vol: &VolumeData, voxel: [f64; 3]) -> i16 {
    let (dx, dy, dz) = vol.dims;
    let x = voxel[0].clamp(0.0, dx.saturating_sub(1) as f64);
    let y = voxel[1].clamp(0.0, dy.saturating_sub(1) as f64);
    let z = voxel[2].clamp(0.0, dz.saturating_sub(1) as f64);
    let (x0, y0, z0) = (x.floor() as usize, y.floor() as usize, z.floor() as usize);
    let (x1, y1, z1) = ((x0 + 1).min(dx - 1), (y0 + 1).min(dy - 1), (z0 + 1).min(dz - 1));
    let (xd, yd, zd) = (x - x0 as f64, y - y0 as f64, z - z0 as f64);
    let at = |xi: usize, yi: usize, zi: usize| vol.data[zi * dx * dy + yi * dx + xi] as f64;
    let c00 = at(x0, y0, z0) * (1.0 - xd) + at(x1, y0, z0) * xd;
    let c10 = at(x0, y1, z0) * (1.0 - xd) + at(x1, y1, z0) * xd;
    let c01 = at(x0, y0, z1) * (1.0 - xd) + at(x1, y0, z1) * xd;
    let c11 = at(x0, y1, z1) * (1.0 - xd) + at(x1, y1, z1) * xd;
    let c0 = c00 * (1.0 - yd) + c10 * yd;
    let c1 = c01 * (1.0 - yd) + c11 * yd;
    (c0 * (1.0 - zd) + c1 * zd).round() as i16
}

/// Load a series of DICOM files into a 3D volume. Returns a handle string.
#[napi]
pub fn load_series(file_paths: Vec<String>) -> napi::Result<String> {
    if file_paths.is_empty() {
        return Err(napi::Error::from_reason("empty file list"));
    }

    // Read metadata + pixel data from first file to get dimensions
    let first = &file_paths[0];
    let (rows, cols, bits, _pixel_off_first) = read_dicom_pixel_info(first)?;
    // Read DICOM geometry from first slice (origin, orientation, pixel spacing)
    let first_geo = read_dicom_geometry(first)?;

    let slice_count = file_paths.len();
    let mut volume = vec![0i16; rows as usize * cols as usize * slice_count];

    for (z, path) in file_paths.iter().enumerate() {
        let pixel_data = read_pixel_data(path, rows, cols, bits)?;
        let offset = z * (rows as usize) * (cols as usize);
        let len = pixel_data.len().min(volume.len() - offset);
        volume[offset..offset + len].copy_from_slice(&pixel_data[..len]);
    }

    // Compute z-spacing from last slice position projected onto slice normal
    let z_spacing = if slice_count > 1 {
        let last = &file_paths[slice_count - 1];
        if let Ok(last_geo) = read_dicom_geometry(last) {
            let dx = last_geo.origin[0] - first_geo.origin[0];
            let dy = last_geo.origin[1] - first_geo.origin[1];
            let dz = last_geo.origin[2] - first_geo.origin[2];
            // Project onto slice normal
            let dot = dx * first_geo.normal[0] + dy * first_geo.normal[1] + dz * first_geo.normal[2];
            (dot.abs() / (slice_count - 1) as f64).max(0.01)
        } else {
            first_geo.spacing[2]
        }
    } else {
        first_geo.spacing[2]
    };

    let handle_id = format!("vol-{}", uuid_simple());
    insert_volume(handle_id.clone(), VolumeData {
        dims: (cols as usize, rows as usize, slice_count),
        spacing: (first_geo.spacing[0], first_geo.spacing[1], z_spacing),
        origin: first_geo.origin,
        direction: first_geo.direction,
        data: volume,
        bits_allocated: bits,
    });

    Ok(handle_id)
}

/// Resample a loaded volume to isotropic spacing and return a new handle.
#[napi]
pub fn resample_isotropic_volume(handle_id: String, target_spacing: f64) -> napi::Result<String> {
    let vol = get_volume(&handle_id)?;
    let resampled = vol.resample_isotropic(target_spacing)?;
    let output_handle = format!("iso-{}", uuid_simple());
    insert_volume(output_handle.clone(), resampled);
    Ok(output_handle)
}

/// Release a native volume after active readers have completed.
///
/// Readers hold an Arc clone, so removal is immediate while in-flight tasks
/// keep the underlying voxel buffer alive until they complete.
#[napi]
pub fn release_volume(handle_id: String) -> NativeVolumeStats {
    let mut store = VOLUMES.write().unwrap();
    store.remove(&handle_id);
    volume_stats_from_store(&store)
}

#[napi]
pub fn get_native_volume_stats() -> NativeVolumeStats {
    let store = VOLUMES.read().unwrap();
    volume_stats_from_store(&store)
}

fn volume_stats_from_store(store: &HashMap<String, Arc<VolumeData>>) -> NativeVolumeStats {
    let estimated_bytes = store
        .values()
        .map(|volume| volume.data.len().saturating_mul(std::mem::size_of::<i16>()))
        .sum::<usize>();
    NativeVolumeStats {
        handle_count: store.len() as u32,
        estimated_bytes: estimated_bytes as f64,
    }
}

/// Create a downsampled preview volume for fast rendering.
#[napi]
pub fn create_preview_volume(handle_id: String, quality: VolumeQuality) -> napi::Result<VolumePreviewResult> {
    let vol = get_volume(&handle_id)?;

    let factor = match quality {
        VolumeQuality::Fast => 4,
        VolumeQuality::Standard => 2,
        VolumeQuality::High => 1,
    };

    let (cw, rh, sd) = vol.dims;
    let dw = (cw / factor).max(1);
    let dh = (rh / factor).max(1);
    let dd = (sd / factor).max(1);

    let mut downsampled = vec![0i16; dw * dh * dd];
    for z in 0..dd {
        for y in 0..dh {
            for x in 0..dw {
                let mut sum: i64 = 0;
                let mut count: i64 = 0;
                for sz in (z * factor)..((z + 1) * factor).min(sd) {
                    for sy in (y * factor)..((y + 1) * factor).min(rh) {
                        let base = sz * cw * rh + sy * cw + (x * factor);
                        let end = base + factor.min(cw - x * factor);
                        for idx in base..end {
                            sum += vol.data[idx] as i64;
                            count += 1;
                        }
                    }
                }
                downsampled[z * dw * dh + y * dw + x] = if count > 0 { (sum / count) as i16 } else { 0 };
            }
        }
    }

    let buf = unsafe {
        let bytes: &[u8] = std::slice::from_raw_parts(
            downsampled.as_ptr() as *const u8,
            downsampled.len() * 2,
        );
        Buffer::from(bytes.to_vec())
    };

    Ok(VolumePreviewResult {
        dim_x: dw as i32, dim_y: dh as i32, dim_z: dd as i32,
        spacing_x: vol.spacing.0 * factor as f64,
        spacing_y: vol.spacing.1 * factor as f64,
        spacing_z: vol.spacing.2 * factor as f64,
        origin_x: vol.origin[0],
        origin_y: vol.origin[1],
        origin_z: vol.origin[2],
        direction: vol.direction.to_vec(),
        data: buf,
        bits_allocated: vol.bits_allocated as i32,
    })
}

/// Extract a 2D slice from a loaded volume at the given plane and index.
#[napi]
pub fn get_slice(handle_id: String, plane: String, index: i32) -> napi::Result<SliceBufferResult> {
    let vol = get_volume(&handle_id)?;

    let (cw, rh, sd) = vol.dims;
    let idx = index.max(0) as usize;
    let (w, h, slice_data): (usize, usize, Vec<i16>) = match plane.as_str() {
        "axial" => {
            let z = idx.min(sd - 1);
            let start = z * cw * rh;
            (cw, rh, vol.data[start..start + cw * rh].to_vec())
        }
        "coronal" => {
            let y = idx.min(rh - 1);
            let mut data = vec![0i16; cw * sd];
            for z in 0..sd {
                for x in 0..cw {
                    data[z * cw + x] = vol.data[z * cw * rh + y * cw + x];
                }
            }
            (cw, sd, data)
        }
        "sagittal" => {
            let x = idx.min(cw - 1);
            let mut data = vec![0i16; rh * sd];
            for z in 0..sd {
                for y in 0..rh {
                    data[z * rh + y] = vol.data[z * cw * rh + y * cw + x];
                }
            }
            (rh, sd, data)
        }
        _ => return Err(napi::Error::from_reason(format!("unknown plane: {}", plane))),
    };

    let buf = unsafe {
        let bytes: &[u8] = std::slice::from_raw_parts(
            slice_data.as_ptr() as *const u8,
            slice_data.len() * 2,
        );
        Buffer::from(bytes.to_vec())
    };

    let position_voxel = match plane.as_str() {
        "axial" => [0.0, 0.0, idx.min(sd - 1) as f64],
        "coronal" => [0.0, idx.min(rh - 1) as f64, 0.0],
        "sagittal" => [idx.min(cw - 1) as f64, 0.0, 0.0],
        _ => [0.0, 0.0, 0.0],
    };
    let position_patient = vol.voxel_to_patient(position_voxel);

    Ok(SliceBufferResult {
        plane,
        index,
        role: None,
        request_id: None,
        width: w as i32,
        height: h as i32,
        pixel_data: buf,
        bits_allocated: vol.bits_allocated as i32,
        window_center: 0.0,
        window_width: 4096.0,
        position: Point3D { x: position_patient[0], y: position_patient[1], z: position_patient[2] },
        spacing_row: vol.spacing.0,
        spacing_col: vol.spacing.1,
    })
}

// ── DICOM geometry reader ──

struct DicomGeometry {
    origin: [f64; 3],
    direction: [f64; 9],
    spacing: [f64; 3],
    normal: [f64; 3],
}

/// Parse DICOM Decimal String (DS) values: backslash-separated floats.
fn parse_ds_values(bytes: &[u8]) -> Vec<f64> {
    let s = String::from_utf8_lossy(bytes).trim().to_string();
    s.split('\\')
        .filter_map(|v| v.trim().parse::<f64>().ok())
        .collect()
}

fn cross3(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

/// Read DICOM geometry tags from a single slice: ImagePositionPatient (0020,0032),
/// ImageOrientationPatient (0020,0037), PixelSpacing (0028,0030).
fn read_dicom_geometry(path: &str) -> napi::Result<DicomGeometry> {
    let data = std::fs::read(path).map_err(|e| napi::Error::from_reason(e.to_string()))?;
    let b = &data[..65536.min(data.len())];
    let off = if b.len() >= 132 && &b[128..132] == b"DICM" {
        132
    } else if b.len() >= 4 && &b[0..4] == b"DICM" {
        4
    } else {
        return Err(napi::Error::from_reason("not DICOM"));
    };
    let mut o = off;
    let mut origin = [0.0f64; 3];
    let mut orientation = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]; // row(3) + col(3)
    let mut pixel_spacing = [1.0f64, 1.0];
    let mut has_origin = false;
    let mut has_orientation = false;
    let mut _has_spacing = false;

    while o + 8 <= b.len() {
        let grp = u16::from_le_bytes([b[o], b[o + 1]]);
        let elm = u16::from_le_bytes([b[o + 2], b[o + 3]]);
        let vr = std::str::from_utf8(&b[o + 4..o + 6]).unwrap_or("??");
        o += 6;
        // SAFETY FIX (2026-06-21 audit): guard the 4-byte length read against
        // truncated OB/OW/OF/SQ/UN elements — see matching note in dicom.rs.
        let len: usize = if ["OB", "OW", "OF", "SQ", "UN"].contains(&vr) {
            o += 2;
            if o + 4 > b.len() { break }
            u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as usize
        } else {
            u16::from_le_bytes([b[o], b[o + 1]]) as usize
        };
        o += 2;
        if len == 0 || o + len > b.len() {
            break;
        }
        match (grp, elm) {
            (0x0020, 0x0032) => {
                // ImagePositionPatient — 3 DS values
                let vals = parse_ds_values(&b[o..o + len]);
                if vals.len() >= 3 {
                    origin = [vals[0], vals[1], vals[2]];
                    has_origin = true;
                }
            }
            (0x0020, 0x0037) => {
                // ImageOrientationPatient — 6 DS values (row_x,row_y,row_z,col_x,col_y,col_z)
                let vals = parse_ds_values(&b[o..o + len]);
                if vals.len() >= 6 {
                    orientation = [vals[0], vals[1], vals[2], vals[3], vals[4], vals[5]];
                    has_orientation = true;
                }
            }
            (0x0028, 0x0030) => {
                // PixelSpacing — 2 DS values (row, col)
                let vals = parse_ds_values(&b[o..o + len]);
                if vals.len() >= 2 {
                    pixel_spacing = [vals[0], vals[1]];
                    _has_spacing = true;
                }
            }
            _ => {}
        }
        o += len;
    }

    if !has_origin || !has_orientation {
        return Err(napi::Error::from_reason(
            "DICOM missing required geometry tags (0020,0032) or (0020,0037)",
        ));
    }

    // Build full 3x3 direction matrix: row direction (3), column direction (3),
    // slice normal = row × column
    let row = [orientation[0], orientation[1], orientation[2]];
    let col = [orientation[3], orientation[4], orientation[5]];
    let normal = cross3(row, col);
    let direction = [
        row[0], row[1], row[2],
        col[0], col[1], col[2],
        normal[0], normal[1], normal[2],
    ];

    Ok(DicomGeometry {
        origin,
        direction,
        spacing: [pixel_spacing[0], pixel_spacing[1], 1.0], // z computed from slices
        normal,
    })
}

// ── DICOM pixel data helpers ──

fn read_dicom_pixel_info(path: &str) -> napi::Result<(u16, u16, u16, usize)> {
    let data = std::fs::read(path).map_err(|e| napi::Error::from_reason(e.to_string()))?;
    let b = &data[..65536.min(data.len())];
    let off = if b.len() >= 132 && &b[128..132] == b"DICM" { 132 } else if b.len() >= 4 && &b[0..4] == b"DICM" { 4 } else { return Err(napi::Error::from_reason("not DICOM")) };
    let mut o = off;
    let (mut rows, mut cols, mut bits, mut pixel_off) = (512u16, 512u16, 16u16, 0usize);
    while o + 8 <= b.len() {
        let grp = u16::from_le_bytes([b[o], b[o+1]]);
        let elm = u16::from_le_bytes([b[o+2], b[o+3]]);
        let vr = std::str::from_utf8(&b[o+4..o+6]).unwrap_or("??"); o += 6;
        let len: usize = if ["OB","OW","OF","SQ","UN"].contains(&vr) { o += 2; if o + 4 > b.len() { break } u32::from_le_bytes([b[o],b[o+1],b[o+2],b[o+3]]) as usize } else { u16::from_le_bytes([b[o],b[o+1]]) as usize };
        o += 2;
        if len == 0 || o + len > b.len() { break }
        match (grp, elm) {
            (0x0028, 0x0010) => rows = parse_u16(&b[o..o+len]).unwrap_or(512),
            (0x0028, 0x0011) => cols = parse_u16(&b[o..o+len]).unwrap_or(512),
            (0x0028, 0x0100) => bits = parse_u16(&b[o..o+len]).unwrap_or(16),
            _ => {}
        }
        if grp == 0x7FE0 && elm == 0x0010 { pixel_off = o; break }
        o += len;
    }
    if pixel_off == 0 {
        return Err(napi::Error::from_reason("pixel data not found in header"));
    }
    Ok((rows, cols, bits, pixel_off))
}

fn read_pixel_data(path: &str, rows: u16, cols: u16, bits: u16) -> napi::Result<Vec<i16>> {
    let data = std::fs::read(path).map_err(|e| napi::Error::from_reason(e.to_string()))?;
    // Find pixel data (7FE0,0010) in the full file
    let mut o = if data.len() >= 132 && &data[128..132] == b"DICM" { 132 } else if data.len() >= 4 && &data[0..4] == b"DICM" { 4 } else { 0 };
    let mut pixel_start = 0usize;
    let mut pixel_len = 0usize;
    while o + 8 <= data.len() {
        let grp = u16::from_le_bytes([data[o], data[o+1]]);
        let elm = u16::from_le_bytes([data[o+2], data[o+3]]);
        let vr = std::str::from_utf8(&data[o+4..o+6]).unwrap_or("??"); o += 6;
        let len: usize = if ["OB","OW","OF","SQ","UN"].contains(&vr) { o += 2; if o + 4 > data.len() { break } u32::from_le_bytes([data[o],data[o+1],data[o+2],data[o+3]]) as usize } else { u16::from_le_bytes([data[o],data[o+1]]) as usize };
        o += 2;
        if grp == 0x7FE0 && elm == 0x0010 { pixel_start = o; pixel_len = len; break }
        if len == 0 || o + len > data.len() { break }
        o += len;
    }
    if pixel_start == 0 || pixel_len == 0 {
        return Err(napi::Error::from_reason("pixel data not found"));
    }
    let expected = (rows as usize) * (cols as usize);
    let pixel_end = pixel_start + pixel_len.min(data.len() - pixel_start);
    let px = &data[pixel_start..pixel_end];

    if bits <= 8 {
        let out: Vec<i16> = px[..expected.min(px.len())].iter().map(|&v| v as i16).collect();
        Ok(out)
    } else {
        let count = (px.len() / 2).min(expected);
        let mut out = vec![0i16; expected];
        for i in 0..count {
            out[i] = i16::from_le_bytes([px[i*2], px[i*2+1]]);
        }
        Ok(out)
    }
}

fn parse_u16(bytes: &[u8]) -> Option<u16> {
    let s = String::from_utf8_lossy(bytes).trim().to_string();
    s.parse().ok()
}

fn uuid_simple() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let t = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    format!("{:x}", t)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_volume() -> VolumeData {
        VolumeData {
            dims: (2, 2, 2),
            spacing: (0.5, 1.0, 2.0),
            origin: [10.0, 20.0, 30.0],
            direction: [0.0, -1.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0],
            data: vec![0, 10, 20, 30, 40, 50, 60, 70],
            bits_allocated: 16,
        }
    }

    #[test]
    fn patient_voxel_round_trip_preserves_rotated_geometry() {
        let vol = test_volume();
        let voxel = [1.0, 1.0, 1.0];
        let patient = vol.voxel_to_patient(voxel);
        assert_eq!(patient, [9.0, 20.5, 32.0]);
        let restored = vol.patient_to_voxel(patient).unwrap();
        for index in 0..3 {
            assert!((restored[index] - voxel[index]).abs() < 1e-9);
        }
    }

    #[test]
    fn isotropic_resampling_preserves_origin_direction_and_extent() {
        let vol = test_volume();
        let iso = vol.resample_isotropic(0.5).unwrap();
        assert_eq!(iso.dims, (2, 3, 5));
        assert_eq!(iso.spacing, (0.5, 0.5, 0.5));
        assert_eq!(iso.origin, vol.origin);
        assert_eq!(iso.direction, vol.direction);
        assert_eq!(iso.data[0], 0);
        assert_eq!(*iso.data.last().unwrap(), 70);
    }

    #[test]
    fn isotropic_resampling_rejects_oversized_output() {
        let vol = VolumeData {
            dims: (4096, 4096, 64),
            spacing: (1.0, 1.0, 1.0),
            origin: [0.0, 0.0, 0.0],
            direction: [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0],
            data: vec![],
            bits_allocated: 16,
        };
        let error = vol.resample_isotropic(0.5).err().unwrap();
        assert!(error.reason.contains("limit"));
    }

    #[test]
    fn releasing_handle_keeps_in_flight_reader_alive() {
        let handle = format!("test-arc-release-{}", uuid_simple());
        insert_volume(handle.clone(), test_volume());
        let reader = get_volume(&handle).unwrap();

        release_volume(handle.clone());

        assert!(get_volume(&handle).is_err());
        assert_eq!(reader.data, vec![0, 10, 20, 30, 40, 50, 60, 70]);
    }
}
