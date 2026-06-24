// panoramic.rs — Rust FFI bindings to ITK panoramic reconstruction
//
// itk_panoramic.cpp: auto-detect dental arch + panoramic projection.

use std::ffi::{c_char, CStr};

// ── C structs ──

#[repr(C)]
struct CHhoyuPoint3D {
    x: f64, y: f64, z: f64,
}

#[repr(C)]
struct CHhoyuArchCurve {
    points: *mut CHhoyuPoint3D,
    count: i32,
    used_image_assistance: i32,
    confidence: f64,
    error: *mut c_char,
}

#[repr(C)]
struct CHhoyuPanoramicImage {
    data: *mut u8,
    width: i32,
    height: i32,
    pixel_width_mm: f64,
    pixel_height_mm: f64,
    slice_range_min: f64,
    slice_range_max: f64,
    arch_length_mm: f64,
    error: *mut c_char,
}

// ── FFI declarations ──

extern "C" {
    fn itk_detect_arch_curve(
        data: *const i16, dims: *const i32, spacing: *const f64,
        origin: *const f64, direction: *const f64,
    ) -> *mut CHhoyuArchCurve;

    fn itk_compute_panoramic(
        data: *const i16, dims: *const i32, spacing: *const f64,
        origin: *const f64, direction: *const f64,
        curve: *const CHhoyuPoint3D, curve_count: i32,
        strip_width: i32, surface_offset_mm: f64, cross_section_line_angle_deg: f64, output_height: i32, projection_mode: i32,
    ) -> *mut CHhoyuPanoramicImage;

    fn itk_free_arch_curve(curve: *mut CHhoyuArchCurve);
    fn itk_free_panoramic(img: *mut CHhoyuPanoramicImage);
}

// ── Safe wrappers ──

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct ArchCurvePoint {
    pub x: f64, pub y: f64, pub z: f64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct ArchCurveResult {
    pub points: Vec<ArchCurvePoint>,
    pub proposal_method: String,
    pub confidence: f64,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct PanoramicResult {
    pub data: Vec<u8>,
    pub width: i32,
    pub height: i32,
    pub pixel_width_mm: f64,
    pub pixel_height_mm: f64,
    pub slice_range_min: f64,
    pub slice_range_max: f64,
    pub arch_length_mm: f64,
    pub error: Option<String>,
}

fn c_char_to_string(ptr: *mut c_char) -> Option<String> {
    if ptr.is_null() { return None; }
    let s = unsafe { CStr::from_ptr(ptr) }.to_string_lossy().to_string();
    if s.is_empty() { None } else { Some(s) }
}

/// Auto-detect dental arch curve from a loaded volume.
pub fn detect_arch_curve(
    data: &[i16], dims: (i32, i32, i32), spacing: (f64, f64, f64),
    origin: [f64; 3], direction: [f64; 9],
) -> ArchCurveResult {
    let d = [dims.0, dims.1, dims.2];
    let s = [spacing.0, spacing.1, spacing.2];
    let voxels = dims.0 as usize * dims.1 as usize * dims.2 as usize;

    eprintln!("[ITK] detect_arch_curve dims={}x{}x{} spacing={:.3}x{:.3}x{:.3} voxels={}",
        d[0], d[1], d[2], s[0], s[1], s[2], voxels);

    if data.len() < voxels {
        eprintln!("[ITK] detect_arch_curve FAIL: buffer too small ({} < {})", data.len(), voxels);
        return ArchCurveResult {
            points: vec![],
            proposal_method: "buffer-error".into(),
            confidence: 0.0,
            error: Some(format!("buffer too small: {} < {}", data.len(), voxels)),
        };
    }

    let result_ptr = unsafe {
        itk_detect_arch_curve(data.as_ptr(), d.as_ptr(), s.as_ptr(), origin.as_ptr(), direction.as_ptr())
    };

    if result_ptr.is_null() {
        return ArchCurveResult {
            points: vec![],
            proposal_method: "geometric-fallback".into(),
            confidence: 0.0,
            error: Some("null result".into()),
        };
    }

    let result = unsafe { &*result_ptr };

    let points: Vec<ArchCurvePoint> = if result.count > 0 && !result.points.is_null() {
        unsafe {
            std::slice::from_raw_parts(result.points, result.count as usize)
        }.iter().map(|p| ArchCurvePoint { x: p.x, y: p.y, z: p.z }).collect()
    } else {
        vec![]
    };

    let err = c_char_to_string(result.error);
    let proposal_method = if result.used_image_assistance == 1 { "image-assisted" } else { "geometric-fallback" }.into();
    let confidence = result.confidence;

    eprintln!("[ITK] detect_arch_curve RESULT: points={} method={} confidence={:.3} err={:?}",
        points.len(), proposal_method, confidence, err);
    unsafe { itk_free_arch_curve(result_ptr); }

    ArchCurveResult {
        points,
        proposal_method,
        confidence,
        error: err,
    }
}

/// Compute panoramic projection along an arch curve.
pub fn compute_panoramic(
    data: &[i16], dims: (i32, i32, i32), spacing: (f64, f64, f64),
    origin: [f64; 3], direction: [f64; 9],
    curve: &[ArchCurvePoint], strip_width: i32, surface_offset_mm: f64, cross_section_line_angle_deg: f64, output_height: i32, projection_mode: i32,
) -> PanoramicResult {
    let d = [dims.0, dims.1, dims.2];
    let s = [spacing.0, spacing.1, spacing.2];

    let c_points: Vec<CHhoyuPoint3D> = curve.iter()
        .map(|p| CHhoyuPoint3D { x: p.x, y: p.y, z: p.z })
        .collect();

    let result_ptr = unsafe {
        itk_compute_panoramic(
            data.as_ptr(), d.as_ptr(), s.as_ptr(),
            origin.as_ptr(), direction.as_ptr(),
            c_points.as_ptr(), c_points.len() as i32,
            strip_width, surface_offset_mm, cross_section_line_angle_deg, output_height, projection_mode,
        )
    };

    if result_ptr.is_null() {
        return PanoramicResult {
            data: vec![], width: 0, height: 0,
            pixel_width_mm: 0.0, pixel_height_mm: 0.0,
            slice_range_min: 0.0, slice_range_max: 0.0,
            arch_length_mm: 0.0,
            error: Some("null result".into()),
        };
    }

    let result = unsafe { &*result_ptr };
    let err = c_char_to_string(result.error);

    let pixel_data = if result.width > 0 && result.height > 0 && !result.data.is_null() {
        let len = (result.width * result.height * 4) as usize;
        unsafe { std::slice::from_raw_parts(result.data, len).to_vec() }
    } else {
        vec![]
    };

    let r = PanoramicResult {
        data: pixel_data,
        width: result.width,
        height: result.height,
        pixel_width_mm: result.pixel_width_mm,
        pixel_height_mm: result.pixel_height_mm,
        slice_range_min: result.slice_range_min,
        slice_range_max: result.slice_range_max,
        arch_length_mm: result.arch_length_mm,
        error: err,
    };

    unsafe { itk_free_panoramic(result_ptr); }
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blank_volume_uses_geometric_arch_fallback() {
        let dims = (64, 64, 32);
        let data = vec![0_i16; (dims.0 * dims.1 * dims.2) as usize];
        let result = detect_arch_curve(
            &data,
            dims,
            (0.5, 0.5, 0.5),
            [0.0, 0.0, 0.0],
            [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0],
        );

        assert_eq!(result.proposal_method, "geometric-fallback");
        assert_eq!(result.confidence, 0.0);
        assert_eq!(result.points.len(), 161);
        assert!(result.error.is_none());
    }
}
