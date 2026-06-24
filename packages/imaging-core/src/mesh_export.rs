use std::ffi::{CStr, CString};
use std::fs;
use std::os::raw::c_char;

use crate::types::StlExportResult;

// ── Mesh refine FFI ──

#[repr(C)]
#[derive(Debug, Clone, Copy)]
struct RefineMetrics {
    points_before: i32,
    points_after: i32,
    polys_before: i32,
    polys_after: i32,
    bounds_before: [f64; 6],
    bounds_after: [f64; 6],
    clean_ms: f64,
    fill_holes_ms: f64,
    normals_ms: f64,
    total_ms: f64,
    error: i32,
}

#[repr(C)]
#[derive(Debug, Clone, Copy)]
struct RefineOptions {
    clean: i32,
    fill_holes: i32,
    hole_size: f64,
    recompute_normals: i32,
}

extern "C" {
    fn vtk_refine_mesh_polydata(
        points_in: *const f32,
        polys_in: *const i32,
        point_count: i32,
        polys_length: i32,
        options: RefineOptions,
        points_out: *mut *mut f32,
        polys_out: *mut *mut i32,
        points_out_count: *mut i32,
        polys_out_count: *mut i32,
        metrics: *mut RefineMetrics,
    ) -> i32;

    fn vtk_free_refine_result(points: *mut f32, polys: *mut i32);

    fn vtk_extract_labelmap_mesh(
        labels: *const u8,
        dims: *const i32,
        spacing: *const f64,
        origin: *const f64,
        direction: *const f64,
        segment_index: i32,
        smoothing_iterations: i32,
        points_out: *mut *mut f32,
        polys_out: *mut *mut i32,
        points_out_count: *mut i32,
        polys_out_count: *mut i32,
        metrics: *mut RefineMetrics,
    ) -> i32;
}

#[derive(serde::Serialize)]
pub struct MeshRefineResult {
    pub ok: bool,
    pub points: Vec<f32>,
    pub polys: Vec<i32>,
    pub metrics: serde_json::Value,
}

pub fn extract_labelmap_mesh_ffi(
    labels: &[u8], dims: [i32; 3], spacing: [f64; 3], origin: [f64; 3],
    direction: [f64; 9], segment_index: i32, smoothing_iterations: i32,
) -> napi::Result<MeshRefineResult> {
    let expected = dims.iter().try_fold(1usize, |total, &value| {
        if value < 2 { None } else { total.checked_mul(value as usize) }
    }).ok_or_else(|| napi::Error::from_reason("invalid labelmap dimensions"))?;
    if labels.len() != expected {
        return Err(napi::Error::from_reason(format!("labelmap length mismatch: expected {}, got {}", expected, labels.len())));
    }
    let mut out_points = std::ptr::null_mut();
    let mut out_polys = std::ptr::null_mut();
    let mut point_count = 0;
    let mut poly_count = 0;
    let mut metrics: RefineMetrics = unsafe { std::mem::zeroed() };
    let code = unsafe { vtk_extract_labelmap_mesh(
        labels.as_ptr(), dims.as_ptr(), spacing.as_ptr(), origin.as_ptr(), direction.as_ptr(),
        segment_index, smoothing_iterations.clamp(0, 50), &mut out_points, &mut out_polys,
        &mut point_count, &mut poly_count, &mut metrics,
    ) };
    if code != 0 {
        return Err(napi::Error::from_reason(match code {
            2 => "selected labelmap segment is empty".to_string(),
            _ => format!("native labelmap mesh extraction failed ({})", code),
        }));
    }
    // SAFETY FIX (2026-06-21 audit): out_points/out_polys were allocated with
    // malloc() on the C++ side (see vtk_mesh_refine.cpp). They must NOT be
    // adopted into a Rust Vec via Vec::from_raw_parts — that hands them to
    // Rust's global allocator's `dealloc`, which is a different allocator
    // than malloc/free (guaranteed mismatch on Windows; UB and allocator-
    // dependent on Linux/macOS). Instead, copy the data into freshly
    // Rust-allocated Vecs and free the original buffers with the matching
    // C++ free function, mirroring the pattern already used correctly in
    // nerve_canal_detect.rs and panoramic.rs.
    let points = if point_count > 0 && !out_points.is_null() {
        unsafe { std::slice::from_raw_parts(out_points, point_count as usize) }.to_vec()
    } else {
        Vec::new()
    };
    let polys = if poly_count > 0 && !out_polys.is_null() {
        unsafe { std::slice::from_raw_parts(out_polys, poly_count as usize) }.to_vec()
    } else {
        Vec::new()
    };
    unsafe { vtk_free_refine_result(out_points, out_polys) };
    Ok(MeshRefineResult {
        ok: true, points, polys,
        metrics: serde_json::json!({
            "pointsBefore": metrics.points_before, "pointsAfter": metrics.points_after,
            "polysBefore": metrics.polys_before, "polysAfter": metrics.polys_after,
            "boundsBefore": metrics.bounds_before, "boundsAfter": metrics.bounds_after,
            "totalMs": metrics.total_ms, "source": "labelmap-native-vtk"
        }),
    })
}

pub fn refine_mesh_polydata_ffi(
    points: &[f32],
    polys: &[i32],
    clean: bool,
    fill_holes: bool,
    hole_size: f64,
    recompute_normals: bool,
) -> MeshRefineResult {
    let options = RefineOptions {
        clean: clean as i32,
        fill_holes: fill_holes as i32,
        hole_size,
        recompute_normals: recompute_normals as i32,
    };

    let mut out_points: *mut f32 = std::ptr::null_mut();
    let mut out_polys: *mut i32 = std::ptr::null_mut();
    let mut out_pt_count: i32 = 0;
    let mut out_poly_count: i32 = 0;
    let mut metrics = RefineMetrics {
        points_before: 0, points_after: 0, polys_before: 0, polys_after: 0,
        bounds_before: [0.0; 6], bounds_after: [0.0; 6],
        clean_ms: 0.0, fill_holes_ms: 0.0, normals_ms: 0.0, total_ms: 0.0, error: 0,
    };

    let code = unsafe {
        vtk_refine_mesh_polydata(
            points.as_ptr(),
            polys.as_ptr(),
            points.len() as i32,
            polys.len() as i32,
            options,
            &mut out_points,
            &mut out_polys,
            &mut out_pt_count,
            &mut out_poly_count,
            &mut metrics,
        )
    };

    if code != 0 {
        return MeshRefineResult {
            ok: false,
            points: vec![],
            polys: vec![],
            metrics: serde_json::json!({ "error": code, "native_error": metrics.error }),
        };
    }

    // SAFETY FIX (2026-06-21 audit): see matching comment in
    // extract_labelmap_mesh_ffi — copy, don't adopt, malloc'd buffers.
    let refined_points = if out_pt_count > 0 && !out_points.is_null() {
        unsafe { std::slice::from_raw_parts(out_points, out_pt_count as usize) }.to_vec()
    } else {
        Vec::new()
    };
    let refined_polys = if out_poly_count > 0 && !out_polys.is_null() {
        unsafe { std::slice::from_raw_parts(out_polys, out_poly_count as usize) }.to_vec()
    } else {
        Vec::new()
    };
    unsafe { vtk_free_refine_result(out_points, out_polys) };

    MeshRefineResult {
        ok: true,
        points: refined_points,
        polys: refined_polys,
        metrics: serde_json::json!({
            "pointsBefore": metrics.points_before, "pointsAfter": metrics.points_after,
            "polysBefore": metrics.polys_before, "polysAfter": metrics.polys_after,
            "boundsBefore": metrics.bounds_before, "boundsAfter": metrics.bounds_after,
            "boundsDelta": [
                (metrics.bounds_before[0] - metrics.bounds_after[0]).abs(),
                (metrics.bounds_before[1] - metrics.bounds_after[1]).abs(),
                (metrics.bounds_before[2] - metrics.bounds_after[2]).abs(),
                (metrics.bounds_before[3] - metrics.bounds_after[3]).abs(),
                (metrics.bounds_before[4] - metrics.bounds_after[4]).abs(),
                (metrics.bounds_before[5] - metrics.bounds_after[5]).abs(),
            ],
            "cleanMs": metrics.clean_ms, "fillHolesMs": metrics.fill_holes_ms,
            "normalsMs": metrics.normals_ms, "totalMs": metrics.total_ms,
        }),
    }
}

extern "C" {
    fn vtk_export_threshold_stl(
        data: *const i16,
        dims: *const i32,
        spacing: *const f64,
        origin: *const f64,
        direction: *const f64,
        threshold: f64,
        smoothing_iterations: i32,
        decimation_reduction: f64,
        output_path: *const c_char,
        point_count: *mut i32,
        triangle_count: *mut i32,
        error_buffer: *mut c_char,
        error_buffer_len: i32,
    ) -> i32;
}

pub fn export_threshold_stl(
    handle_id: &str,
    output_path: &str,
    threshold: f64,
    smoothing_iterations: i32,
    decimation_reduction: f64,
) -> napi::Result<StlExportResult> {
    if output_path.trim().is_empty() {
        return Err(napi::Error::from_reason("STL output path is empty"));
    }
    if !threshold.is_finite() {
        return Err(napi::Error::from_reason("STL threshold must be finite"));
    }

    let output = CString::new(output_path)
        .map_err(|_| napi::Error::from_reason("STL output path contains an invalid null byte"))?;

    let volume = crate::volume::get_volume(handle_id)
        .map_err(|_| napi::Error::from_reason(format!("volume not found: {}", handle_id)))?;
    let dims = [volume.dims.0 as i32, volume.dims.1 as i32, volume.dims.2 as i32];
    let spacing = [volume.spacing.0, volume.spacing.1, volume.spacing.2];
    let origin = volume.origin;
    let direction = volume.direction;

    let mut point_count = 0i32;
    let mut triangle_count = 0i32;
    let mut error_buffer = vec![0i8; 1024];
    let code = unsafe {
        vtk_export_threshold_stl(
            volume.data.as_ptr(),
            dims.as_ptr(),
            spacing.as_ptr(),
            origin.as_ptr(),
            direction.as_ptr(),
            threshold,
            smoothing_iterations.clamp(0, 50),
            decimation_reduction.clamp(0.0, 0.75),
            output.as_ptr(),
            &mut point_count,
            &mut triangle_count,
            error_buffer.as_mut_ptr(),
            error_buffer.len() as i32,
        )
    };
    if code != 0 {
        let message = unsafe { CStr::from_ptr(error_buffer.as_ptr()) }
            .to_string_lossy()
            .trim()
            .to_string();
        return Err(napi::Error::from_reason(if message.is_empty() {
            format!("VTK STL export failed with code {}", code)
        } else {
            message
        }));
    }

    let file_size = fs::metadata(output_path).map(|meta| meta.len() as f64).unwrap_or(0.0);
    Ok(StlExportResult {
        output_path: output_path.to_string(),
        point_count,
        triangle_count,
        file_size_bytes: file_size,
        threshold,
        smoothing_iterations: smoothing_iterations.clamp(0, 50),
        decimation_reduction: decimation_reduction.clamp(0.0, 0.75),
    })
}

// ── Connected component analysis for binary labelmap ──

/// Label connected components in a 3D binary volume using 6-connectivity.
/// Returns a Vec where index = component_id, value = voxel count.
/// Component 0 is background (not counted).
pub fn connected_components_3d(labels: &[u8], dx: usize, dy: usize, dz: usize) -> Vec<usize> {
    let mut component_ids: Vec<usize> = vec![0; labels.len()];
    let mut component_sizes: Vec<usize> = vec![];
    let mut next_id: usize = 1;
    let mut stack: Vec<usize> = vec![];

    for z in 0..dz {
        for y in 0..dy {
            for x in 0..dx {
                let i = z * dx * dy + y * dx + x;
                if labels[i] == 0 || component_ids[i] != 0 {
                    continue;
                }
                component_ids[i] = next_id;
                let mut count: usize = 1;
                stack.push(i);
                while let Some(idx) = stack.pop() {
                    let cx = idx % dx;
                    let cy = (idx / dx) % dy;
                    let cz = idx / (dx * dy);
                    // 6-connected neighbors
                    let neighbors: [(isize, isize, isize); 6] = [
                        (-1, 0, 0), (1, 0, 0),
                        (0, -1, 0), (0, 1, 0),
                        (0, 0, -1), (0, 0, 1),
                    ];
                    for (nx, ny, nz) in neighbors {
                        let ax = cx as isize + nx;
                        let ay = cy as isize + ny;
                        let az = cz as isize + nz;
                        if ax < 0 || ax >= dx as isize || ay < 0 || ay >= dy as isize || az < 0 || az >= dz as isize {
                            continue;
                        }
                        let ni = az as usize * dx * dy + ay as usize * dx + ax as usize;
                        if labels[ni] != 0 && component_ids[ni] == 0 {
                            component_ids[ni] = next_id;
                            count += 1;
                            stack.push(ni);
                        }
                    }
                }
                component_sizes.push(count);
                next_id += 1;
            }
        }
    }
    component_sizes
}

/// Build a per-voxel component ID map (index → component_id).
/// Useful for filtering: for each voxel at index i, check component_map[i]
/// against the keep set.
pub fn compute_component_map(labels: &[u8], dx: usize, dy: usize, dz: usize, _component_sizes: &[usize]) -> Vec<usize> {
    let mut component_ids: Vec<usize> = vec![0; labels.len()];
    let mut next_id: usize = 1;
    let mut stack: Vec<usize> = vec![];

    for z in 0..dz {
        for y in 0..dy {
            for x in 0..dx {
                let i = z * dx * dy + y * dx + x;
                if labels[i] == 0 || component_ids[i] != 0 {
                    continue;
                }
                component_ids[i] = next_id;
                stack.push(i);
                while let Some(idx) = stack.pop() {
                    let cx = idx % dx;
                    let cy = (idx / dx) % dy;
                    let cz = idx / (dx * dy);
                    let neighbors: [(isize, isize, isize); 6] = [
                        (-1, 0, 0), (1, 0, 0),
                        (0, -1, 0), (0, 1, 0),
                        (0, 0, -1), (0, 0, 1),
                    ];
                    for (nx, ny, nz) in neighbors {
                        let ax = cx as isize + nx;
                        let ay = cy as isize + ny;
                        let az = cz as isize + nz;
                        if ax < 0 || ax >= dx as isize || ay < 0 || ay >= dy as isize || az < 0 || az >= dz as isize {
                            continue;
                        }
                        let ni = az as usize * dx * dy + ay as usize * dx + ax as usize;
                        if labels[ni] != 0 && component_ids[ni] == 0 {
                            component_ids[ni] = component_ids[idx];
                            stack.push(ni);
                        }
                    }
                }
                next_id += 1;
            }
        }
    }
    component_ids
}
