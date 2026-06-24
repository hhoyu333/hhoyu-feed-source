// mpr.rs — Multi-Planar Reconstruction with trilinear interpolation
//
// Takes a loaded volume (via handle_id) and a cutting plane defined by
// an origin point (in mm) and a normal vector. Returns a 2D slice buffer
// with the intersection of the plane through the volume.
//
// Also retains fast axial/coronal/sagittal extraction for the common case.

use napi_derive::napi;
use crate::types::*;
use crate::volume;

#[napi(object)]
pub struct ArbitrarySliceRequest {
    pub origin: Point3D,
    pub normal: Vector3D,
    pub role: Option<String>,
    pub curve_index: Option<i32>,
    pub request_id: Option<i32>,
}

/// Extract a slice from an arbitrary plane through the volume.
///
/// Parameters:
///   handle_id    — volume handle from itk_load_series / load_series
///   origin       — 3D point on the cutting plane (in physical mm coordinates)
///   normal       — plane normal vector (in physical mm)
///   size_mm      — extent of the output image in mm (typically volume extent)
///   output_px    — output image size in pixels (e.g. 512)
///
/// Returns a SliceBufferResult with the resampled pixel data.
#[napi]
pub fn get_arbitrary_slice(
    handle_id: String,
    origin: Point3D,
    normal: Vector3D,
    size_mm: f64,
    output_px: i32,
) -> napi::Result<SliceBufferResult> {
    let vol = volume::get_volume(&handle_id)?;
    get_arbitrary_slice_from_volume(&vol, origin, normal, size_mm, output_px)
}

/// Extract several arbitrary slices while holding the volume only once.
#[napi]
pub fn get_arbitrary_slices_batch(
    handle_id: String,
    requests: Vec<ArbitrarySliceRequest>,
    size_mm: f64,
    output_px: i32,
) -> napi::Result<Vec<SliceBufferResult>> {
    let vol = volume::get_volume(&handle_id)?;
    requests.into_iter()
        .map(|request| {
            let role = request.role;
            let curve_index = request.curve_index;
            let request_id = request.request_id;
            let mut slice = get_arbitrary_slice_from_volume(
                &vol,
                request.origin,
                request.normal,
                size_mm,
                output_px,
            )?;
            slice.role = role;
            slice.index = curve_index.unwrap_or(0);
            slice.request_id = request_id;
            Ok(slice)
        })
        .collect()
}

fn get_arbitrary_slice_from_volume(
    vol: &volume::VolumeData,
    origin: Point3D,
    normal: Vector3D,
    size_mm: f64,
    output_px: i32,
) -> napi::Result<SliceBufferResult> {
    let (cw, rh, sd) = vol.dims; // (cols, rows, slices)

    // Normalize the normal vector
    let n_len = (normal.x * normal.x + normal.y * normal.y + normal.z * normal.z).sqrt();
    if n_len < 1e-10 {
        return Err(napi::Error::from_reason("zero-length normal vector"));
    }
    let (nx, ny, nz) = (normal.x / n_len, normal.y / n_len, normal.z / n_len);

    // Dental cross-sections should always display patient superior at the top.
    // Project the patient-space superior axis onto the plane, then use its
    // opposite as the raster row direction because image rows increase down.
    let superior_dot_normal = nz;
    let (sx, sy, sz) = (
        -superior_dot_normal * nx,
        -superior_dot_normal * ny,
        1.0 - superior_dot_normal * nz,
    );
    let superior_len = (sx * sx + sy * sy + sz * sz).sqrt();
    let (ux, uy, uz, vx, vy, vz) = if superior_len > 1e-10 {
        let (sx, sy, sz) = (sx / superior_len, sy / superior_len, sz / superior_len);
        // Horizontal screen axis = normal × superior.
        (
            ny * sz - nz * sy,
            nz * sx - nx * sz,
            nx * sy - ny * sx,
            -sx,
            -sy,
            -sz,
        )
    } else {
        // Fallback for the uncommon case where the cutting plane is horizontal.
        let (ax, ay, az) = if nx.abs() < 0.9 {
            (0.0, -nz, ny)
        } else {
            (nz, 0.0, -nx)
        };
        let a_len = (ax * ax + ay * ay + az * az).sqrt();
        let (ux, uy, uz) = (ax / a_len, ay / a_len, az / a_len);
        (
            ux,
            uy,
            uz,
            ny * uz - nz * uy,
            nz * ux - nx * uz,
            nx * uy - ny * ux,
        )
    };

    let out_px = output_px as usize;
    let total_mm = size_mm;
    let step = total_mm / (out_px as f64);

    let background = vol.data.iter().copied().min().unwrap_or(-1024).min(-1024);
    let mut pixels = vec![background; out_px * out_px];
    let mut stats = SliceStats::default();

    for row in 0..out_px {
        for col in 0..out_px {
            // World coordinate of this pixel on the plane
            let px = origin.x + (col as f64 - out_px as f64 * 0.5) * step * ux
                              + (row as f64 - out_px as f64 * 0.5) * step * vx;
            let py = origin.y + (col as f64 - out_px as f64 * 0.5) * step * uy
                              + (row as f64 - out_px as f64 * 0.5) * step * vy;
            let pz = origin.z + (col as f64 - out_px as f64 * 0.5) * step * uz
                              + (row as f64 - out_px as f64 * 0.5) * step * vz;

            // Convert patient-space millimeters to voxel indices.
            let voxel = vol.patient_to_voxel([px, py, pz]).unwrap_or([0.0, 0.0, 0.0]);
            if voxel[0] < 0.0 || voxel[0] > (cw - 1) as f64
                || voxel[1] < 0.0 || voxel[1] > (rh - 1) as f64
                || voxel[2] < 0.0 || voxel[2] > (sd - 1) as f64
            {
                continue;
            }

            // Trilinear interpolation
            let val = trilinear_interpolate(vol, voxel[0], voxel[1], voxel[2], cw, rh, sd);

            // Track stats for auto windowing
            if val < stats.min_val { stats.min_val = val; }
            if val > stats.max_val { stats.max_val = val; }
            stats.sum += val as f64;
            stats.count += 1;

            pixels[row * out_px + col] = val;
        }
    }

    let buf = unsafe {
        let bytes: &[u8] = std::slice::from_raw_parts(
            pixels.as_ptr() as *const u8,
            pixels.len() * 2,
        );
        napi::bindgen_prelude::Buffer::from(bytes.to_vec())
    };

    let mean = if stats.count > 0 { stats.sum / stats.count as f64 } else { 0.0 };
    let half_range = ((stats.max_val - stats.min_val) as f64 * 0.5).max(1.0);

    Ok(SliceBufferResult {
        plane: format!("arbitrary({:.2},{:.2},{:.2})", nx, ny, nz),
        index: 0,
        role: None,
        request_id: None,
        width: output_px,
        height: output_px,
        pixel_data: buf,
        bits_allocated: vol.bits_allocated as i32,
        window_center: mean,
        window_width: half_range * 2.0,
        position: origin,
        spacing_row: step,
        spacing_col: step,
    })
}

/// Get an axial/coronal/sagittal slice — fast direct indexing (no interpolation).
#[napi]
pub fn get_orthogonal_slice(
    handle_id: String,
    plane: MprPlane,
    index: i32,
) -> napi::Result<SliceBufferResult> {
    volume::get_slice(handle_id, plane.as_str().to_string(), index)
}

/// Compute three orthogonal MPR slices through the given point.
/// Returns [axial, coronal, sagittal] for display in a 3-panel MPR view.
#[napi]
pub fn get_mpr_triple(
    handle_id: String,
    center: Point3D,
    _output_px: i32,
) -> napi::Result<Vec<SliceBufferResult>> {
    let vol = volume::get_volume(&handle_id)?;

    let voxel = vol.patient_to_voxel([center.x, center.y, center.z])
        .ok_or_else(|| napi::Error::from_reason("invalid volume direction matrix"))?;
    let cx = voxel[0].round() as i32;
    let cy = voxel[1].round() as i32;
    let cz = voxel[2].round() as i32;

    let mut results = Vec::with_capacity(3);

    // Axial (XY plane, through center Z)
    results.push(volume::get_slice(handle_id.clone(), "axial".into(), cz)?);
    // Coronal (XZ plane, through center Y)
    results.push(volume::get_slice(handle_id.clone(), "coronal".into(), cy)?);
    // Sagittal (YZ plane, through center X)
    results.push(volume::get_slice(handle_id, "sagittal".into(), cx)?);

    Ok(results)
}

// ── Trilinear interpolation ──

#[derive(Default)]
struct SliceStats {
    min_val: i16,
    max_val: i16,
    sum: f64,
    count: usize,
}

fn trilinear_interpolate(
    vol: &volume::VolumeData,
    x: f64, y: f64, z: f64,
    cw: usize, rh: usize, sd: usize,
) -> i16 {
    // Clamp to valid range
    let x_clamped = x.max(0.0).min((cw - 1) as f64);
    let y_clamped = y.max(0.0).min((rh - 1) as f64);
    let z_clamped = z.max(0.0).min((sd - 1) as f64);

    let x0 = (x_clamped.floor() as usize).min(cw - 1);
    let y0 = (y_clamped.floor() as usize).min(rh - 1);
    let z0 = (z_clamped.floor() as usize).min(sd - 1);
    let x1 = (x0 + 1).min(cw - 1);
    let y1 = (y0 + 1).min(rh - 1);
    let z1 = (z0 + 1).min(sd - 1);

    let xd = x_clamped - x0 as f64;
    let yd = y_clamped - y0 as f64;
    let zd = z_clamped - z0 as f64;

    macro_rules! idx { ($x:expr, $y:expr, $z:expr) => { $z * cw * rh + $y * cw + $x } }

    let c000 = vol.data[idx!(x0, y0, z0)] as f64;
    let c100 = vol.data[idx!(x1, y0, z0)] as f64;
    let c010 = vol.data[idx!(x0, y1, z0)] as f64;
    let c110 = vol.data[idx!(x1, y1, z0)] as f64;
    let c001 = vol.data[idx!(x0, y0, z1)] as f64;
    let c101 = vol.data[idx!(x1, y0, z1)] as f64;
    let c011 = vol.data[idx!(x0, y1, z1)] as f64;
    let c111 = vol.data[idx!(x1, y1, z1)] as f64;

    // Interpolate along X
    let c00 = c000 * (1.0 - xd) + c100 * xd;
    let c01 = c001 * (1.0 - xd) + c101 * xd;
    let c10 = c010 * (1.0 - xd) + c110 * xd;
    let c11 = c011 * (1.0 - xd) + c111 * xd;

    // Interpolate along Y
    let c0 = c00 * (1.0 - yd) + c10 * yd;
    let c1 = c01 * (1.0 - yd) + c11 * yd;

    // Interpolate along Z
    let result = c0 * (1.0 - zd) + c1 * zd;

    result.round() as i16
}
