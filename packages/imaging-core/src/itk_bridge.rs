// itk_bridge.rs — Rust FFI bindings to ITK C++ wrapper
//
// Calls itk_dicom_reader.cpp functions via the C ABI.
// All unsafe FFI is encapsulated here — callers get safe Result<> types.

use std::ffi::{c_char, CStr, CString};

use crate::types::*;

// ── C struct definitions (mirrored from itk_dicom_reader.hpp) ──

#[repr(C)]
struct CHhoyuVolume {
    data: *mut i16,
    dim_x: u32,
    dim_y: u32,
    dim_z: u32,
    spacing_x: f64,
    spacing_y: f64,
    spacing_z: f64,
    origin_x: f64,
    origin_y: f64,
    origin_z: f64,
    direction: [f64; 9],
    error: *mut c_char,
    slice_count: u32,
    bits_allocated: u32,
    bits_stored: u32,
    modality: [c_char; 16],
    series_description: [c_char; 128],
    series_uid: [c_char; 128],
    study_uid: [c_char; 128],
    patient_name: [c_char; 128],
}

#[repr(C)]
struct CHhoyuSeriesEntry {
    series_uid: [c_char; 128],
    series_description: [c_char; 128],
    modality: [c_char; 16],
    file_count: u32,
    file_paths: *mut *mut c_char,
    total_size_bytes: u64,
}

#[repr(C)]
struct CHhoyuScanResult {
    series: *mut CHhoyuSeriesEntry,
    series_count: u32,
    total_files: u32,
    total_size_bytes: u64,
    error: *mut c_char,
}

// ── FFI declarations ──

extern "C" {
    fn itk_scan_dicom_folder(folder_path: *const c_char) -> *mut CHhoyuScanResult;
    fn itk_read_dicom_series(folder_path: *const c_char, series_uid: *const c_char) -> *mut CHhoyuVolume;
    fn itk_read_dicom_files(file_paths: *const *const c_char, file_count: u32) -> *mut CHhoyuVolume;
    fn itk_free_volume(vol: *mut CHhoyuVolume);
    fn itk_free_scan_result(result: *mut CHhoyuScanResult);
}

// ── Safe wrappers ──

fn c_str_to_string(ptr: *const c_char) -> String {
    if ptr.is_null() {
        return String::new();
    }
    unsafe { CStr::from_ptr(ptr) }.to_string_lossy().to_string()
}

fn c_arr_to_string(arr: &[c_char], max: usize) -> String {
    let len = arr.iter().position(|&c| c == 0).unwrap_or(max);
    let bytes: Vec<u8> = arr[..len].iter().map(|&c| c as u8).collect();
    String::from_utf8_lossy(&bytes).to_string()
}

fn check_c_error(error_ptr: *mut c_char) -> Option<String> {
    if error_ptr.is_null() {
        return None;
    }
    let s = c_str_to_string(error_ptr);
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

/// Scan a folder for DICOM files using ITK's GDCM.
/// Returns all series found, grouped by SeriesInstanceUID.
pub fn scan_dicom_folder(folder_path: &str) -> napi::Result<SeriesScanResult> {
    let c_path = CString::new(folder_path)
        .map_err(|e| napi::Error::from_reason(format!("invalid path: {}", e)))?;

    let result_ptr = unsafe { itk_scan_dicom_folder(c_path.as_ptr()) };

    if result_ptr.is_null() {
        return Err(napi::Error::from_reason("ITK scan returned null"));
    }

    let result = unsafe { &*result_ptr };

    if let Some(err) = check_c_error(result.error) {
        unsafe { itk_free_scan_result(result_ptr) };
        return Err(napi::Error::from_reason(format!("ITK scan error: {}", err)));
    }

    let mut series_list: Vec<SeriesScanEntry> = Vec::with_capacity(result.series_count as usize);
    let mut errors: Vec<String> = Vec::new();

    for i in 0..result.series_count as usize {
        unsafe {
            let entry = &*result.series.add(i);
            let uid = c_arr_to_string(&entry.series_uid, 128);
            let desc = c_arr_to_string(&entry.series_description, 128);
            let moda = c_arr_to_string(&entry.modality, 16);

            let mut file_paths: Vec<String> = Vec::with_capacity(entry.file_count as usize);
            if !entry.file_paths.is_null() {
                let mut j = 0;
                loop {
                    let fp = *entry.file_paths.add(j);
                    if fp.is_null() { break; }
                    file_paths.push(c_str_to_string(fp));
                    j += 1;
                }
            }

            if uid.is_empty() {
                errors.push(format!("series {}: no UID", i));
                continue;
            }

            series_list.push(SeriesScanEntry {
                series_instance_uid: uid.clone(),
                series_number: String::new(),
                series_description: desc,
                modality: moda,
                slice_count: file_paths.len() as i32,
                file_paths,
                total_size_bytes: entry.total_size_bytes as f64,
            });
        }
    }

    let total_files = series_list.iter().map(|s| s.slice_count).sum();
    unsafe { itk_free_scan_result(result_ptr) };

    Ok(SeriesScanResult {
        series: series_list,
        total_files,
        total_size_bytes: 0.0,
        errors,
    })
}

/// Load a DICOM series into a 3D volume buffer (i16).
/// Returns (handle_id, VolumePreviewResult) compatible with existing volume store.
pub fn load_series_from_folder(
    folder_path: &str,
    series_uid: &str,
) -> napi::Result<(String, VolumePreviewResult)> {
    let c_path = CString::new(folder_path)
        .map_err(|e| napi::Error::from_reason(format!("invalid path: {}", e)))?;
    let c_uid = CString::new(series_uid)
        .map_err(|e| napi::Error::from_reason(format!("invalid UID: {}", e)))?;

    let vol_ptr = unsafe {
        itk_read_dicom_series(c_path.as_ptr(), c_uid.as_ptr())
    };

    if vol_ptr.is_null() {
        return Err(napi::Error::from_reason("ITK read returned null"));
    }

    let vol = unsafe { &*vol_ptr };

    if let Some(err) = check_c_error(vol.error) {
        unsafe { itk_free_volume(vol_ptr) };
        return Err(napi::Error::from_reason(format!("ITK read error: {}", err)));
    }

    let num_pixels = vol.dim_x as usize * vol.dim_y as usize * vol.dim_z as usize;
    if vol.data.is_null() || num_pixels == 0 {
        unsafe { itk_free_volume(vol_ptr) };
        return Err(napi::Error::from_reason("ITK returned empty volume"));
    }

    // Copy pixel data into a Vec<i16> before freeing the C allocation
    let pixel_data: Vec<i16> = unsafe {
        std::slice::from_raw_parts(vol.data, num_pixels).to_vec()
    };

    let handle_id = format!("itk-{}", uuid_simple());

    // Store in the global volume store (same as volume.rs)
    crate::volume::insert_volume(handle_id.clone(), crate::volume::VolumeData {
        dims: (vol.dim_x as usize, vol.dim_y as usize, vol.dim_z as usize),
        spacing: (vol.spacing_x, vol.spacing_y, vol.spacing_z),
        origin: [vol.origin_x, vol.origin_y, vol.origin_z],
        direction: vol.direction,
        data: pixel_data.clone(),
        bits_allocated: vol.bits_allocated as u16,
    });

    // Create Buffer from pixel data
    let buf = unsafe {
        let bytes: &[u8] = std::slice::from_raw_parts(
            pixel_data.as_ptr() as *const u8,
            pixel_data.len() * 2,
        );
        napi::bindgen_prelude::Buffer::from(bytes.to_vec())
    };

    let result = VolumePreviewResult {
        dim_x: vol.dim_x as i32,
        dim_y: vol.dim_y as i32,
        dim_z: vol.dim_z as i32,
        spacing_x: vol.spacing_x,
        spacing_y: vol.spacing_y,
        spacing_z: vol.spacing_z,
        origin_x: vol.origin_x,
        origin_y: vol.origin_y,
        origin_z: vol.origin_z,
        direction: vol.direction.to_vec(),
        data: buf,
        bits_allocated: vol.bits_allocated as i32,
    };

    unsafe { itk_free_volume(vol_ptr) };

    Ok((handle_id, result))
}

/// Load a series from explicit file paths (bypasses folder re-scan).
pub fn load_series_from_files(
    file_paths: &[String],
) -> napi::Result<(String, VolumePreviewResult)> {
    // Convert Rust strings to C strings
    let c_strings: Vec<CString> = file_paths
        .iter()
        .map(|s| CString::new(s.as_str()).unwrap_or_default())
        .collect();
    let c_ptrs: Vec<*const c_char> = c_strings.iter().map(|s| s.as_ptr()).collect();

    let vol_ptr = unsafe {
        itk_read_dicom_files(c_ptrs.as_ptr(), c_ptrs.len() as u32)
    };

    if vol_ptr.is_null() {
        return Err(napi::Error::from_reason("ITK read returned null"));
    }

    let vol = unsafe { &*vol_ptr };

    if let Some(err) = check_c_error(vol.error) {
        unsafe { itk_free_volume(vol_ptr) };
        return Err(napi::Error::from_reason(format!("ITK read error: {}", err)));
    }

    let num_pixels = vol.dim_x as usize * vol.dim_y as usize * vol.dim_z as usize;
    if vol.data.is_null() || num_pixels == 0 {
        unsafe { itk_free_volume(vol_ptr) };
        return Err(napi::Error::from_reason("ITK returned empty volume"));
    }

    let pixel_data: Vec<i16> = unsafe {
        std::slice::from_raw_parts(vol.data, num_pixels).to_vec()
    };

    let handle_id = format!("itk-{}", uuid_simple());

    crate::volume::insert_volume(handle_id.clone(), crate::volume::VolumeData {
        dims: (vol.dim_x as usize, vol.dim_y as usize, vol.dim_z as usize),
        spacing: (vol.spacing_x, vol.spacing_y, vol.spacing_z),
        origin: [vol.origin_x, vol.origin_y, vol.origin_z],
        direction: vol.direction,
        data: pixel_data.clone(),
        bits_allocated: vol.bits_allocated as u16,
    });

    let buf = unsafe {
        let bytes: &[u8] = std::slice::from_raw_parts(
            pixel_data.as_ptr() as *const u8,
            pixel_data.len() * 2,
        );
        napi::bindgen_prelude::Buffer::from(bytes.to_vec())
    };

    let result = VolumePreviewResult {
        dim_x: vol.dim_x as i32,
        dim_y: vol.dim_y as i32,
        dim_z: vol.dim_z as i32,
        spacing_x: vol.spacing_x,
        spacing_y: vol.spacing_y,
        spacing_z: vol.spacing_z,
        origin_x: vol.origin_x,
        origin_y: vol.origin_y,
        origin_z: vol.origin_z,
        direction: vol.direction.to_vec(),
        data: buf,
        bits_allocated: vol.bits_allocated as i32,
    };

    unsafe { itk_free_volume(vol_ptr) };

    Ok((handle_id, result))
}

fn uuid_simple() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let t = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!("{:x}", t)
}
