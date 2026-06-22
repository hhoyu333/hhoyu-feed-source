// nerve_canal_detect.rs — Rust FFI for ITK nerve canal detection
//
// Frangi vesselness + centerline extraction for IAN canal detection.

use std::ffi::{c_char, CStr};

#[repr(C)]
struct CHhoyuPoint3D { x: f64, y: f64, z: f64 }

#[repr(C)]
struct CHhoyuCanalSpline {
    points: *mut CHhoyuPoint3D,
    count: i32,
    radius: f64,
    side: [c_char; 16],
    error: *mut c_char,
}

#[repr(C)]
struct CHhoyuNerveCanals {
    left: CHhoyuCanalSpline,
    right: CHhoyuCanalSpline,
    error: *mut c_char,
}

extern "C" {
    fn itk_detect_nerve_canals(
        data: *const i16, dims: *const i32, spacing: *const f64,
        arch_curve: *const CHhoyuPoint3D, arch_count: i32,
    ) -> *mut CHhoyuNerveCanals;

    fn itk_free_nerve_canals(canals: *mut CHhoyuNerveCanals);
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct CanalPoint { pub x: f64, pub y: f64, pub z: f64 }

#[derive(Debug, Clone, serde::Serialize)]
pub struct CanalSpline {
    pub points: Vec<CanalPoint>,
    pub side: String,
    pub radius: f64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct NerveCanalsResult {
    pub left: CanalSpline,
    pub right: CanalSpline,
    pub error: Option<String>,
}

fn c_str(ptr: *mut c_char) -> String {
    if ptr.is_null() { return String::new(); }
    unsafe { CStr::from_ptr(ptr) }.to_string_lossy().to_string()
}

fn c_arr(arr: &[c_char]) -> String {
    let end = arr.iter().position(|&c| c == 0).unwrap_or(arr.len());
    String::from_utf8_lossy(&arr[..end].iter().map(|&c| c as u8).collect::<Vec<_>>()).to_string()
}

fn read_spline(s: &CHhoyuCanalSpline) -> CanalSpline {
    let points = if s.count > 0 && !s.points.is_null() {
        unsafe {
            std::slice::from_raw_parts(s.points, s.count as usize)
        }.iter().map(|p| CanalPoint { x: p.x, y: p.y, z: p.z }).collect()
    } else {
        vec![]
    };
    let side = c_arr(&s.side);
    let err = if s.error.is_null() { None } else { Some(c_str(s.error)) };
    CanalSpline { points, side, radius: s.radius, error: err }
}

pub fn detect_nerve_canals(
    data: &[i16], dims: (i32, i32, i32), spacing: (f64, f64, f64),
) -> NerveCanalsResult {
    let d = [dims.0, dims.1, dims.2];
    let s = [spacing.0, spacing.1, spacing.2];

    let result_ptr = unsafe {
        itk_detect_nerve_canals(data.as_ptr(), d.as_ptr(), s.as_ptr(),
                                std::ptr::null(), 0)
    };

    if result_ptr.is_null() {
        return NerveCanalsResult {
            left: CanalSpline { points: vec![], side: "left".into(), radius: 0.0, error: None },
            right: CanalSpline { points: vec![], side: "right".into(), radius: 0.0, error: None },
            error: Some("null result".into()),
        };
    }

    let result = unsafe { &*result_ptr };
    let left = read_spline(&result.left);
    let right = read_spline(&result.right);
    let err = if result.error.is_null() { None } else { Some(c_str(result.error)) };

    unsafe { itk_free_nerve_canals(result_ptr); }

    NerveCanalsResult { left, right, error: err }
}
