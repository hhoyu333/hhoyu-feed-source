// HHOYU Imaging Core — Rust napi-rs native addon
//
// Architecture:
//   lib.rs            Entry point + napi module init
//   types.rs          Shared type definitions
//   dicom/            DICOM I/O and metadata parsing
//   volume/           Volume building and resampling
//   mpr/              Multi-planar reconstruction
//   measurements/     Length, angle, ROI calculations
//   nerve_canal/      Nerve canal interpolation and distance
//   export/           Screenshot compression and asset generation

pub mod types;
pub mod dicom;
pub mod volume;
pub mod mpr;
pub mod measurements;
pub mod nerve_canal;
pub mod export;
pub mod itk_bridge;
pub mod vtk_bridge;
pub mod panoramic;
pub mod nerve_canal_detect;
pub mod cpu_renderer;
pub mod mesh_export;
pub mod gpu_info;

use napi_derive::napi;
use crate::types::*;

// ── ITK bridge napi exports ──

#[napi(object)]
pub struct ItkLoadSeriesResult {
    pub handle_id: String,
    pub volume: VolumePreviewResult,
}

#[napi]
pub fn itk_scan_dicom_folder(folder_path: String) -> napi::Result<SeriesScanResult> {
    itk_bridge::scan_dicom_folder(&folder_path)
}

#[napi]
pub fn itk_load_series_from_folder(
    folder_path: String,
    series_uid: String,
) -> napi::Result<ItkLoadSeriesResult> {
    let (handle_id, volume) = itk_bridge::load_series_from_folder(&folder_path, &series_uid)?;
    Ok(ItkLoadSeriesResult { handle_id, volume })
}

#[napi]
pub fn itk_load_series_from_files(
    file_paths: Vec<String>,
) -> napi::Result<ItkLoadSeriesResult> {
    let (handle_id, volume) = itk_bridge::load_series_from_files(&file_paths)?;
    Ok(ItkLoadSeriesResult { handle_id, volume })
}

// ── VTK volume renderer napi exports ──

#[napi(object)]
pub struct VtkRenderResult {
    pub data: napi::bindgen_prelude::Buffer,
    pub width: i32,
    pub height: i32,
}

#[napi] pub fn vtk_renderer_init(w: i32, h: i32) -> napi::Result<()> { vtk_bridge::ensure_init(w, h) }

#[napi] pub fn vtk_renderer_set_volume(handle_id: String) -> napi::Result<()> {
    vtk_bridge::load_volume_from_store(&handle_id)
}

/// 0=stack_axial, 1=mpr, 2=volume_3d, 3=volume_clip, 4=panoramic, 5=nerve_canal
#[napi] pub fn vtk_renderer_set_mode(mode: i32) { vtk_bridge::set_mode(mode); }

/// plane: 0=axial, 1=coronal, 2=sagittal
#[napi] pub fn vtk_renderer_set_slice(plane: i32, index: i32) { vtk_bridge::set_slice(plane, index); }

#[napi] pub fn vtk_renderer_set_window_level(window: f64, level: f64) { vtk_bridge::set_window_level(window, level); }

#[napi] pub fn vtk_renderer_set_preset(preset: i32) { vtk_bridge::set_preset(preset); }

#[napi]
pub fn vtk_renderer_set_camera(px: f64, py: f64, pz: f64, fx: f64, fy: f64, fz: f64, ux: f64, uy: f64, uz: f64) {
    vtk_bridge::set_camera([px, py, pz], [fx, fy, fz], [ux, uy, uz]);
}

#[napi]
pub fn vtk_renderer_set_clip(active: bool, ox: f64, oy: f64, oz: f64, nx: f64, ny: f64, nz: f64) {
    vtk_bridge::set_clip(active, [ox, oy, oz], [nx, ny, nz]);
}

#[napi] pub fn vtk_renderer_add_canal_point(side: i32, x: f64, y: f64, z: f64) { vtk_bridge::add_canal_point(side, x, y, z); }
#[napi] pub fn vtk_renderer_clear_canal(side: i32) { vtk_bridge::clear_canal(side); }
#[napi] pub fn vtk_renderer_set_canal_side(side: i32) { vtk_bridge::set_canal_active_side(side); }
#[napi] pub fn vtk_renderer_set_canal_points(side: i32, points: Vec<f64>, radius: f64, visible: bool) -> napi::Result<()> {
    vtk_bridge::set_canal_points(side, &points, radius, visible)
}
#[napi] pub fn vtk_renderer_set_implants(values: Vec<f64>) -> napi::Result<()> { vtk_bridge::set_implants(&values) }

#[napi] pub fn vtk_renderer_render(width: i32, height: i32) -> napi::Result<VtkRenderResult> {
    let data = vtk_bridge::render_frame(width, height)?;
    Ok(VtkRenderResult { data, width, height })
}

#[napi] pub fn vtk_renderer_resize(w: i32, h: i32) { vtk_bridge::resize(w, h); }
#[napi] pub fn vtk_renderer_destroy() { vtk_bridge::destroy(); }

#[napi(object)]
pub struct MeshRefineNapiResult {
    pub ok: bool,
    pub points: napi::bindgen_prelude::Buffer,
    pub polys: Vec<i32>,
    pub metrics: serde_json::Value,
    pub metal_points: napi::bindgen_prelude::Buffer,
    pub metal_polys: Vec<i32>,
}

// ── Layered Mesh Payload (stable binary contract) ──
// Bone + metal are identical NativeMeshPayload structs so the Worker/renderer
// can read pointsBuffer/polysBuffer symmetrically.  Polys are binary Int32
// (not Vec<i32>) to survive Electron IPC structured clone without field loss.

#[napi(object)]
pub struct NativeMeshPayload {
    pub points: napi::bindgen_prelude::Buffer,
    pub polys: napi::bindgen_prelude::Buffer,
    pub point_count: u32,
    pub triangle_count: u32,
    pub bounds: Vec<f64>,
}

#[napi(object)]
pub struct LayeredMeshNapiResult {
    pub bone: NativeMeshPayload,
    pub metal: NativeMeshPayload,
    pub metrics_json: String,
    pub airway: Option<NativeMeshPayload>,
    pub mandible: Option<NativeMeshPayload>,
    pub teeth: Option<NativeMeshPayload>,
}

/// Convert Vec<i32> (triangle indices) to binary Buffer of little-endian i32 bytes.
/// Otsu 阈值计算：从体数据采样中自动确定骨/软组织分割阈值
fn otsu_threshold(samples: &[i16], num_bins: usize) -> f64 {
    if samples.is_empty() {
        return 200.0;
    }
    let min_val = *samples.iter().min().unwrap_or(&-1024) as f64;
    let max_val = *samples.iter().max().unwrap_or(&3071) as f64;
    if (max_val - min_val) < 1.0 {
        return 200.0;
    }
    let bins = num_bins.max(32).min(1024);
    let bin_width = (max_val - min_val) / bins as f64;
    let mut hist = vec![0u64; bins];
    for &v in samples {
        let idx = ((v as f64 - min_val) / bin_width).floor() as usize;
        if idx < bins {
            hist[idx] += 1;
        }
    }
    let total: u64 = hist.iter().sum();
    if total == 0 {
        return 200.0;
    }
    let _total_weight = total as f64;
    // 最大化组间方差
    let mut best_threshold = 200.0;
    let mut best_variance = 0.0f64;
    let mut sum_b = 0u64;  // 前景积分
    let mut w_b = 0u64;    // 前景权重
    let sum_total: u64 = hist.iter().enumerate().map(|(i, &c)| c * i as u64).sum();
    for t in 0..bins.saturating_sub(1) {
        w_b += hist[t];
        if w_b == 0 {
            continue;
        }
        let w_f = total - w_b;
        if w_f == 0 {
            break;
        }
        sum_b += hist[t] * t as u64;
        let mean_b = sum_b as f64 / w_b as f64;
        let mean_f = (sum_total - sum_b) as f64 / w_f as f64;
        let diff = mean_b - mean_f;
        let variance = (w_b as f64) * (w_f as f64) * diff * diff;
        if variance > best_variance {
            best_variance = variance;
            best_threshold = min_val + (t as f64 + 0.5) * bin_width;
        }
    }
    best_threshold
}

fn i32_polys_to_buffer(polys: &[i32]) -> napi::bindgen_prelude::Buffer {
    if polys.is_empty() {
        return napi::bindgen_prelude::Buffer::from(vec![]);
    }
    let bytes = unsafe {
        std::slice::from_raw_parts(polys.as_ptr() as *const u8, polys.len() * 4)
    };
    napi::bindgen_prelude::Buffer::from(bytes.to_vec())
}

fn compute_bounds_f32(points: &[f32]) -> Vec<f64> {
    if points.len() < 3 {
        return vec![0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
    }
    let min_x = points.iter().step_by(3).map(|&v| v as f64).fold(f64::MAX, f64::min);
    let max_x = points.iter().step_by(3).map(|&v| v as f64).fold(f64::MIN, f64::max);
    let min_y = points.iter().skip(1).step_by(3).map(|&v| v as f64).fold(f64::MAX, f64::min);
    let max_y = points.iter().skip(1).step_by(3).map(|&v| v as f64).fold(f64::MIN, f64::max);
    let min_z = points.iter().skip(2).step_by(3).map(|&v| v as f64).fold(f64::MAX, f64::min);
    let max_z = points.iter().skip(2).step_by(3).map(|&v| v as f64).fold(f64::MIN, f64::max);
    vec![min_x, min_y, min_z, max_x, max_y, max_z]
}

/// Native C++ VTK mesh refinement: CleanPolyData + FillHoles + Normals.
/// Input points/polys are float arrays (cast to f32 in C++ FFI).
/// Returns points as Buffer (Float32 bytes) — no f64 serialization overhead.
#[napi]
pub fn native_refine_mesh_polydata(
    points: Vec<f64>,
    polys: Vec<f64>,
    clean: Option<bool>,
    fill_holes: Option<bool>,
    hole_size: Option<f64>,
    recompute_normals: Option<bool>,
) -> MeshRefineNapiResult {
    let points_f32: Vec<f32> = points.iter().map(|&v| v as f32).collect();
    let polys_i32: Vec<i32> = polys.iter().map(|&v| v as i32).collect();
    let result = mesh_export::refine_mesh_polydata_ffi(
        &points_f32, &polys_i32,
        clean.unwrap_or(true),
        fill_holes.unwrap_or(true),
        hole_size.unwrap_or(2.0),
        recompute_normals.unwrap_or(true),
    );
    // Convert f32 Vec to raw bytes → Buffer (zero-copy to JS Float32Array)
    let f32_slice = &result.points;
    let bytes = unsafe {
        std::slice::from_raw_parts(
            f32_slice.as_ptr() as *const u8,
            f32_slice.len() * 4,
        )
    };
    MeshRefineNapiResult {
        ok: result.ok,
        points: napi::bindgen_prelude::Buffer::from(bytes.to_vec()),
        polys: result.polys,
        metrics: result.metrics,
        metal_points: napi::bindgen_prelude::Buffer::from(vec![]),
        metal_polys: vec![],
    }
}

#[napi]
pub fn native_extract_labelmap_mesh(
    labels: napi::bindgen_prelude::Buffer,
    dimensions: Vec<i32>,
    spacing: Vec<f64>,
    origin: Vec<f64>,
    direction: Vec<f64>,
    segment_index: i32,
    smoothing_iterations: Option<i32>,
) -> napi::Result<MeshRefineNapiResult> {
    if dimensions.len() != 3 || spacing.len() != 3 || origin.len() != 3 || direction.len() != 9 {
        return Err(napi::Error::from_reason("invalid labelmap geometry"));
    }
    let result = mesh_export::extract_labelmap_mesh_ffi(
        labels.as_ref(),
        [dimensions[0], dimensions[1], dimensions[2]],
        [spacing[0], spacing[1], spacing[2]],
        [origin[0], origin[1], origin[2]],
        direction.as_slice().try_into().unwrap(),
        segment_index,
        smoothing_iterations.unwrap_or(20),
    )?;
    let bytes = unsafe { std::slice::from_raw_parts(result.points.as_ptr() as *const u8, result.points.len() * 4) };
    Ok(MeshRefineNapiResult {
        ok: result.ok,
        points: napi::bindgen_prelude::Buffer::from(bytes.to_vec()),
        polys: result.polys,
        metrics: result.metrics,
        metal_points: napi::bindgen_prelude::Buffer::from(vec![]),
        metal_polys: vec![],
    })
}

/// Create a transient binary bone labelmap from the loaded volume, then run
/// the same direction-aware native VTK labelmap pipeline used by saved edits.
#[napi]
pub fn native_extract_auto_bone_mesh(
    handle_id: String,
    threshold: Option<f64>,
    smoothing_iterations: Option<i32>,
    crop_margin_voxel: Option<i32>,
    keep_largest_components: Option<i32>,
    min_component_voxel_count: Option<i32>,
    metal_threshold: Option<f64>,
    airway_threshold: Option<f64>,
) -> napi::Result<LayeredMeshNapiResult> {
    let volume = volume::get_volume(&handle_id)?;
    if volume.data.is_empty() {
        return Err(napi::Error::from_reason("volume is empty"));
    }

    // ── 各向同性重采样：若 spacing 各向异性，重采样到最小间距 ──
    let (sx, sy, sz) = volume.spacing;
    let min_sp = sx.min(sy).min(sz);
    let max_sp = sx.max(sy).max(sz);
    let volume: std::sync::Arc<crate::volume::VolumeData> = if max_sp > 0.0 && max_sp / min_sp > 1.5 {
        let resampled = volume.resample_isotropic(min_sp)?;
        println!("[Mesh Extraction] isotropic resample: spacing ({},{},{}) → {} (all)", sx, sy, sz, min_sp);
        std::sync::Arc::new(resampled)
    } else {
        println!("[Mesh Extraction] skip resample: spacing ({},{},{}) ratio={:.2}", sx, sy, sz, max_sp / min_sp.max(1e-6));
        volume
    };

    let mut effective_metal_threshold = metal_threshold.filter(|v| v.is_finite()).unwrap_or(2500.0);
    // ── Bone threshold: adaptive (data-driven) primary, vendor hint as prior/guard (P1) ──
    // Derive the threshold from THIS volume's own histogram so it is robust across
    // vendors and un-calibrated CBCT, and keep it consistent with the volume-rendering
    // transfer function (also percentile-driven). The vendor hint is only a sanity prior.
    let vendor_bone_prior = threshold.filter(|value| value.is_finite());
    let adaptive_threshold = {
        let step = (volume.data.len() / 500_000).max(1);
        let mut sample: Vec<i16> = volume.data.iter().step_by(step).copied().collect();
        sample.sort_unstable();
        let at = |q: f64| sample[((sample.len() - 1) as f64 * q).round() as usize] as f64;
        let p20 = at(0.20);
        let p50 = at(0.50);
        let p95 = at(0.95);
        let percentile_threshold = (p50 + 0.45 * (p95 - p50)).max(p20);
        let otsu_val = otsu_threshold(&sample, 256);
        let avg = (percentile_threshold + otsu_val) / 2.0;
        let diff_ratio = if avg > 1.0 { (percentile_threshold - otsu_val).abs() / avg } else { 0.0 };
        if diff_ratio > 0.50 { avg } else { percentile_threshold }
    };
    let effective_threshold = match vendor_bone_prior {
        Some(prior) if prior > 0.0 => {
            if adaptive_threshold <= 0.0 || adaptive_threshold > prior * 4.0 || adaptive_threshold < prior * 0.25 {
                let blended = (adaptive_threshold.max(0.0) + prior) / 2.0;
                println!("[Mesh Extraction] adaptive bone {:.1} implausible vs vendor prior {:.1} - blending to {:.1}", adaptive_threshold, prior, blended);
                blended
            } else {
                adaptive_threshold
            }
        }
        _ => adaptive_threshold,
    };
    println!("[Mesh Extraction] bone threshold: adaptive={:.1} vendor_prior={:?} effective={:.1}", adaptive_threshold, vendor_bone_prior, effective_threshold);

    // ── Scalar range diagnostics ──
    let scalar_min = *volume.data.iter().min().unwrap_or(&0);
    let scalar_max = *volume.data.iter().max().unwrap_or(&0);
    let configured_metal = effective_metal_threshold;
    // Adaptive metal: floor = max(bone+600, 1200), 不做上界压低以防植体阈值被压低到骨质范围
    let adaptive_metal = configured_metal
        .max((effective_threshold + 600.0).max(1200.0));
    effective_metal_threshold = adaptive_metal;
    println!("[Mesh Extraction] scalar range min={} max={}", scalar_min, scalar_max);
    println!("[Mesh Extraction] bone threshold={} configured_metal={} adaptive_metal={}",
        effective_threshold, configured_metal, effective_metal_threshold);

    // ── Channel 1: Bone labels (threshold .. metal_threshold) ──
    let bone_labels: Vec<u8> = volume.data.iter()
        .map(|&value| {
            let v = value as f64;
            if v >= effective_threshold && v < effective_metal_threshold { 1 } else { 0 }
        })
        .collect();
    let bone_foreground = bone_labels.iter().filter(|&&v| v == 1).count();

    // ── Channel 2: Metal labels (>= metal_threshold) ──
    let metal_labels: Vec<u8> = volume.data.iter()
        .map(|&value| if (value as f64) >= effective_metal_threshold { 1 } else { 0 })
        .collect();
    let metal_foreground = metal_labels.iter().filter(|&&v| v == 1).count();

    // ── Cross-check: voxels >= metal that would have been in bone ──
    let excluded_from_bone = volume.data.iter()
        .filter(|&&value| {
            let v = value as f64;
            v >= effective_threshold && v >= effective_metal_threshold
        })
        .count();

    println!("[Mesh Extraction] mask counts bone={} metal={} excludedFromBone={}",
        bone_foreground, metal_foreground, excluded_from_bone);
    if metal_foreground == 0 {
        println!("[Mesh Extraction] WARNING: metal mask empty; lower metalThreshold or inspect scalar calibration");
    }

    let (dx, dy, dz) = (volume.dims.0 as usize, volume.dims.1 as usize, volume.dims.2 as usize);
    let crop = (crop_margin_voxel.unwrap_or(0)).max(0) as usize;

    // Helper: crop + CC filter
    let filter_channel = |labels: &[u8], crop_override: Option<i32>, keep_override: Option<i32>, min_override: Option<i32>, channel_name: &str| -> napi::Result<Vec<u8>> {
        let c = crop_override.unwrap_or(crop as i32).max(0) as usize;
        let cropped: Vec<u8> = if c > 0 {
            labels.iter().enumerate().map(|(i, &v)| {
                let x = i % dx;
                let y = (i / dx) % dy;
                let z = i / (dx * dy);
                if x < c || x >= dx.saturating_sub(c)
                    || y < c || y >= dy.saturating_sub(c)
                    || z < c || z >= dz.saturating_sub(c)
                { 0 } else { v }
            }).collect()
        } else { labels.to_vec() };

        let keep_n = keep_override.unwrap_or(0).max(0) as usize;
        let min_vox = min_override.unwrap_or(0).max(0) as usize;
        if keep_n > 0 || min_vox > 0 {
            let components = mesh_export::connected_components_3d(&cropped, dx, dy, dz);
            let mut sorted: Vec<(usize, usize)> = components.iter()
                .enumerate().filter(|(_, &count)| count >= min_vox)
                .map(|(idx, &count)| (idx, count))
                .collect();
            sorted.sort_by(|a, b| b.1.cmp(&a.1));
            let keep_ids: std::collections::HashSet<usize> = sorted.iter()
                .take(if keep_n > 0 { keep_n } else { sorted.len() })
                // component_sizes is index k -> component id (k+1); component_map
                // stores 1-based ids. Add 1 so keep_ids matches the map, otherwise
                // the off-by-one keeps the wrong (tiny) components and the bone/
                // airway surface comes out nearly empty.
                .map(|(idx, _)| *idx + 1)
                .collect();
            let component_map = mesh_export::compute_component_map(&cropped, dx, dy, dz, &components);
            let total_before = components.len();
            let kept = keep_ids.len();
            let removed = total_before.saturating_sub(kept);
            println!("[Mesh Extraction] {} components total={} kept={} removed={}", channel_name, total_before, kept, removed);
            Ok(cropped.iter().enumerate().map(|(i, &v)| {
                if v == 0 { 0 } else {
                    if keep_ids.contains(&component_map[i]) { 1 } else { 0 }
                }
            }).collect())
        } else {
            Ok(cropped)
        }
    };

    let bone_filtered = filter_channel(&bone_labels, None, keep_largest_components, min_component_voxel_count, "bone")?;
    if bone_filtered.iter().filter(|&&v| v == 1).count() == 0 {
        return Err(napi::Error::from_reason("bone labelmap empty after cleanup"));
    }

    // ── Teeth (crown+root) separated from bone via the PDL gap (Q4) ──
    // The periodontal ligament is a thin low-density gap around the root. A 1-voxel
    // erosion opens that gap so teeth become connected components distinct from bone;
    // components containing a high-density enamel seed are teeth, reconstructed by
    // dilating back twice. Computed first so it can be subtracted from bone/mandible.
    let teeth_mask: Option<Vec<u8>> = {
        let enamel_thr = (effective_metal_threshold * 0.80).max(effective_threshold + 350.0);
        // Marker-controlled region growing: grow from enamel crown seeds through the bone
        // band, stopping at a sharp local density drop (the tooth/bone interface ~ the PDL
        // ridge). The LOCAL gradient catches even a partially-resolved PDL, unlike a global
        // threshold — this is the implementable core of marker-controlled watershed.
        let grad_barrier = ((effective_metal_threshold - effective_threshold) * 0.18).max(180.0);
        let mut tmask: Vec<u8> = vec![0u8; bone_filtered.len()];
        let mut queue: std::collections::VecDeque<usize> = std::collections::VecDeque::new();
        for i in 0..bone_filtered.len() {
            if bone_filtered[i] != 0 {
                let f = volume.data[i] as f64;
                if f >= enamel_thr && f < effective_metal_threshold { tmask[i] = 1; queue.push_back(i); }
            }
        }
        let seed_count = queue.len();
        if seed_count == 0 {
            println!("[Mesh Extraction] teeth: no enamel crown seeds (enamel_thr={:.0})", enamel_thr);
            None
        } else {
            while let Some(i) = queue.pop_front() {
                let x = i % dx; let y = (i / dx) % dy; let z = i / (dx * dy);
                let fi = volume.data[i] as f64;
                let mut nb: [Option<usize>; 6] = [None; 6];
                if x > 0 { nb[0] = Some(i - 1); }
                if x + 1 < dx { nb[1] = Some(i + 1); }
                if y > 0 { nb[2] = Some(i - dx); }
                if y + 1 < dy { nb[3] = Some(i + dx); }
                if z > 0 { nb[4] = Some(i - dx * dy); }
                if z + 1 < dz { nb[5] = Some(i + dx * dy); }
                for opt in nb.iter() {
                    if let Some(ni) = *opt {
                        if tmask[ni] == 0 && bone_filtered[ni] != 0 {
                            let fnb = volume.data[ni] as f64;
                            if (fi - fnb).abs() < grad_barrier { tmask[ni] = 1; queue.push_back(ni); }
                        }
                    }
                }
            }
            let fg = tmask.iter().filter(|&&v| v == 1).count();
            let bone_fg = bone_filtered.iter().filter(|&&v| v == 1).count().max(1);
            let grab_ratio = fg as f64 / bone_fg as f64;
            println!("[Mesh Extraction] teeth: crown seeds={} grown voxels={} ({:.0}% of bone) enamel_thr={:.0} grad_barrier={:.0}", seed_count, fg, 100.0 * grab_ratio, enamel_thr, grad_barrier);
            // Guard: if the "teeth" grabbed a large fraction of the bone, the PDL gap was
            // not resolved at this resolution and the component is really bone+teeth fused.
            // Reject it so the bone is kept intact instead of being shredded.
            if fg > 500 && grab_ratio < 0.35 {
                Some(tmask)
            } else {
                if grab_ratio >= 0.35 {
                    println!("[Mesh Extraction] teeth REJECTED (grabbed {:.0}% of bone, PDL unresolved) — bone kept intact", 100.0 * grab_ratio);
                }
                None
            }
        }
    };

    // ── Split bone into mutually-exclusive layers: maxilla / mandible (Q2 + Q4 v2) ──
    // Mandible = second-largest connected component; teeth are subtracted from both so
    // the layers never overlap (no z-fighting, each is a clean separate surface).
    let (bone_primary, mandible_mask): (Vec<u8>, Option<Vec<u8>>) = {
        let comps = mesh_export::connected_components_3d(&bone_filtered, dx, dy, dz);
        let mut order: Vec<(usize, usize)> = comps.iter().enumerate().map(|(i, &c)| (i, c)).collect();
        order.sort_by(|a, b| b.1.cmp(&a.1));
        let is_tooth = |i: usize| matches!(&teeth_mask, Some(t) if t[i] != 0);
        // Only treat the 2nd-largest component as the mandible if it is a substantial
        // fraction of the largest (jaws are comparable in size). A small separate block
        // — typically the cervical spine in a dental FOV — is excluded so it is not
        // mis-coloured as mandible; in that case the bone is kept whole.
        let split_ok = order.len() >= 2 && order[1].1 >= 5000 && order[1].1 * 100 >= order[0].1 * 30;
        if order.len() >= 2 && !split_ok {
            println!("[Mesh Extraction] jaw split skipped: 2nd component {} = {:.0}% of largest {} (likely spine, not mandible)",
                order[1].1, 100.0 * order[1].1 as f64 / order[0].1.max(1) as f64, order[0].1);
        }
        if split_ok {
            let cmap = mesh_export::compute_component_map(&bone_filtered, dx, dy, dz, &[]);
            let mand_id = order[1].0 + 1; // component ids are 1-based (idx+1)
            let primary: Vec<u8> = bone_filtered.iter().enumerate()
                .map(|(i, &v)| if v != 0 && cmap[i] != mand_id && !is_tooth(i) { 1u8 } else { 0u8 }).collect();
            let mandible: Vec<u8> = bone_filtered.iter().enumerate()
                .map(|(i, &v)| if v != 0 && cmap[i] == mand_id && !is_tooth(i) { 1u8 } else { 0u8 }).collect();
            println!("[Mesh Extraction] jaw split: mandible component voxels={}", order[1].1);
            (primary, Some(mandible))
        } else {
            let primary: Vec<u8> = bone_filtered.iter().enumerate()
                .map(|(i, &v)| if v != 0 && !is_tooth(i) { 1u8 } else { 0u8 }).collect();
            (primary, None)
        }
    };

    // ── Bone mesh (primary = maxilla + skull) ──
    let mut bone_result = mesh_export::extract_labelmap_mesh_ffi(
        &bone_primary,
        [dx as i32, dy as i32, dz as i32],
        [volume.spacing.0, volume.spacing.1, volume.spacing.2],
        volume.origin,
        volume.direction,
        1,
        smoothing_iterations.unwrap_or(20),
    )?;
    bone_result.metrics["source"] = serde_json::json!("transient-auto-labelmap-native-vtk-bone");
    bone_result.metrics["threshold"] = serde_json::json!(effective_threshold);
    bone_result.metrics["metalExclusionThreshold"] = serde_json::json!(effective_metal_threshold);
    bone_result.metrics["cropMarginVoxel"] = serde_json::json!(crop);
    bone_result.metrics["scalarMin"] = serde_json::json!(scalar_min);
    bone_result.metrics["scalarMax"] = serde_json::json!(scalar_max);
    bone_result.metrics["configuredMetalThreshold"] = serde_json::json!(configured_metal);
    bone_result.metrics["adaptiveMetalThreshold"] = serde_json::json!(effective_metal_threshold);
    bone_result.metrics["boneForegroundVoxels"] = serde_json::json!(bone_foreground);
    bone_result.metrics["metalForegroundVoxels"] = serde_json::json!(metal_foreground);
    bone_result.metrics["excludedFromBoneVoxels"] = serde_json::json!(excluded_from_bone);

    let bone_bytes = unsafe {
        std::slice::from_raw_parts(bone_result.points.as_ptr() as *const u8, bone_result.points.len() * 4)
    };

    // ── Metal mesh (if any metal voxels) ──
    let (metal_points, metal_polys, metal_point_count, metal_triangle_count, metal_bounds) = if metal_foreground > 0 {
        // Use gentler cleanup for metal: no border crop, keep more components
        let metal_filtered = filter_channel(&metal_labels, Some(0), Some(20), Some(20), "metal")?;
        let metal_fg_after = metal_filtered.iter().filter(|&&v| v == 1).count();
        bone_result.metrics["metalForegroundAfterCropFilter"] = serde_json::json!(metal_fg_after);
        if metal_fg_after > 0 {
            match mesh_export::extract_labelmap_mesh_ffi(
                &metal_filtered,
                [dx as i32, dy as i32, dz as i32],
                [volume.spacing.0, volume.spacing.1, volume.spacing.2],
                volume.origin,
                volume.direction,
                1,
                smoothing_iterations.unwrap_or(20).min(5),
            ) {
                Ok(metal_result) => {
                    let metal_bytes = unsafe {
                        std::slice::from_raw_parts(metal_result.points.as_ptr() as *const u8, metal_result.points.len() * 4)
                    };
                    let pc = (metal_result.points.len() / 3) as u32;
                    let tc = (metal_result.polys.len() / 3) as u32;
                    let bo = compute_bounds_f32(&metal_result.points);
                    println!("[Mesh Extraction] metal mesh: {} points, {} polys", pc, tc);
                    bone_result.metrics["metalMeshPoints"] = serde_json::json!(pc);
                    bone_result.metrics["metalMeshPolys"] = serde_json::json!(tc);
                    (
                        napi::bindgen_prelude::Buffer::from(metal_bytes.to_vec()),
                        i32_polys_to_buffer(&metal_result.polys),
                        pc, tc, bo,
                    )
                }
                Err(e) => {
                    let msg = format!("{}", e);
                    println!("[Mesh Extraction] metal mesh failed: {}", msg);
                    bone_result.metrics["metalMeshError"] = serde_json::json!(msg);
                    (napi::bindgen_prelude::Buffer::from(vec![]), napi::bindgen_prelude::Buffer::from(vec![]), 0u32, 0u32, vec![0.0; 6])
                }
            }
        } else {
            (napi::bindgen_prelude::Buffer::from(vec![]), napi::bindgen_prelude::Buffer::from(vec![]), 0u32, 0u32, vec![0.0; 6])
        }
    } else {
        (napi::bindgen_prelude::Buffer::from(vec![]), napi::bindgen_prelude::Buffer::from(vec![]), 0u32, 0u32, vec![0.0; 6])
    };

    // ── Build NativeMeshPayload for bone ──
    let bone_point_count = (bone_result.points.len() / 3) as u32;
    let bone_triangle_count = (bone_result.polys.len() / 3) as u32;
    let bone_bounds = compute_bounds_f32(&bone_result.points);
    let bone = NativeMeshPayload {
        points: napi::bindgen_prelude::Buffer::from(bone_bytes.to_vec()),
        polys: i32_polys_to_buffer(&bone_result.polys),
        point_count: bone_point_count,
        triangle_count: bone_triangle_count,
        bounds: bone_bounds,
    };

    let metal = NativeMeshPayload {
        points: metal_points,
        polys: metal_polys,
        point_count: metal_point_count,
        triangle_count: metal_triangle_count,
        bounds: metal_bounds,
    };

    // ── Channel 3: Airway (HU < airway_threshold, e.g. -500) ──
    let airway = if let Some(aw_threshold) = airway_threshold.filter(|v| v.is_finite() && *v < 0.0) {
        let aw_labels: Vec<u8> = volume.data.iter()
            .map(|&value| if (value as f64) < aw_threshold { 1 } else { 0 })
            .collect();
        let aw_foreground = aw_labels.iter().filter(|&&v| v == 1).count();
        println!("[Mesh Extraction] airway foreground voxels: {}", aw_foreground);
        // Remove external air: any air component touching the volume boundary is the
        // air *around* the patient (a huge box), not the internal airway lumen. Drop
        // boundary-connected components so only the internal airway remains.
        let aw_internal: Vec<u8> = {
            let cmap = mesh_export::compute_component_map(&aw_labels, dx, dy, dz, &[]);
            let mut boundary_ids: std::collections::HashSet<usize> = std::collections::HashSet::new();
            for z in 0..dz {
                for y in 0..dy {
                    for x in 0..dx {
                        if x == 0 || x == dx - 1 || y == 0 || y == dy - 1 || z == 0 || z == dz - 1 {
                            let i = z * dx * dy + y * dx + x;
                            if cmap[i] != 0 { boundary_ids.insert(cmap[i]); }
                        }
                    }
                }
            }
            aw_labels.iter().enumerate()
                .map(|(i, &v)| if v != 0 && !boundary_ids.contains(&cmap[i]) { 1u8 } else { 0u8 })
                .collect()
        };
        let aw_internal_fg = aw_internal.iter().filter(|&&v| v == 1).count();
        println!("[Mesh Extraction] airway internal voxels (external air removed): {}", aw_internal_fg);
        let aw_filtered = filter_channel(&aw_internal, Some(2), Some(1), Some(200), "airway")?;
        if aw_filtered.iter().filter(|&&v| v == 1).count() > 0 {
            let mut aw_result = mesh_export::extract_labelmap_mesh_ffi(
                &aw_filtered,
                [dx as i32, dy as i32, dz as i32],
                [volume.spacing.0, volume.spacing.1, volume.spacing.2],
                volume.origin,
                volume.direction,
                1,
                2,
            )?;
            aw_result.metrics["source"] = serde_json::json!("airway-channel");
            let aw_point_count = (aw_result.points.len() / 3) as u32;
            let aw_triangle_count = (aw_result.polys.len() / 3) as u32;
            let aw_bounds = compute_bounds_f32(&aw_result.points);
            let aw_bytes = unsafe {
                std::slice::from_raw_parts(aw_result.points.as_ptr() as *const u8, aw_result.points.len() * 4)
            };
            println!("[Mesh Extraction] airway mesh: {} pts, {} tris", aw_point_count, aw_triangle_count);
            Some(NativeMeshPayload {
                points: napi::bindgen_prelude::Buffer::from(aw_bytes.to_vec()),
                polys: i32_polys_to_buffer(&aw_result.polys),
                point_count: aw_point_count,
                triangle_count: aw_triangle_count,
                bounds: aw_bounds,
            })
        } else {
            println!("[Mesh Extraction] airway mesh empty — skipping");
            None
        }
    } else {
        None
    };

    // ── Mandible mesh (Q2) ──
    let mandible = if let Some(mand_mask) = mandible_mask {
        match mesh_export::extract_labelmap_mesh_ffi(
            &mand_mask,
            [dx as i32, dy as i32, dz as i32],
            [volume.spacing.0, volume.spacing.1, volume.spacing.2],
            volume.origin, volume.direction, 1,
            smoothing_iterations.unwrap_or(20),
        ) {
            Ok(m) => {
                let pc = (m.points.len() / 3) as u32;
                let tc = (m.polys.len() / 3) as u32;
                let bo = compute_bounds_f32(&m.points);
                let bytes = unsafe { std::slice::from_raw_parts(m.points.as_ptr() as *const u8, m.points.len() * 4) };
                println!("[Mesh Extraction] mandible mesh: {} pts, {} tris", pc, tc);
                Some(NativeMeshPayload {
                    points: napi::bindgen_prelude::Buffer::from(bytes.to_vec()),
                    polys: i32_polys_to_buffer(&m.polys),
                    point_count: pc, triangle_count: tc, bounds: bo,
                })
            }
            Err(e) => { println!("[Mesh Extraction] mandible mesh failed: {}", e); None }
        }
    } else { None };

    // ── Teeth mesh (Q4 v2: meshes the precomputed, bone-subtracted teeth mask) ──
    let teeth = if let Some(tmask) = teeth_mask {
        match mesh_export::extract_labelmap_mesh_ffi(
            &tmask,
            [dx as i32, dy as i32, dz as i32],
            [volume.spacing.0, volume.spacing.1, volume.spacing.2],
            volume.origin, volume.direction, 1,
            smoothing_iterations.unwrap_or(20),
        ) {
            Ok(t) => {
                let pc = (t.points.len() / 3) as u32;
                let tc = (t.polys.len() / 3) as u32;
                let bo = compute_bounds_f32(&t.points);
                let bytes = unsafe { std::slice::from_raw_parts(t.points.as_ptr() as *const u8, t.points.len() * 4) };
                println!("[Mesh Extraction] teeth mesh: {} pts, {} tris", pc, tc);
                Some(NativeMeshPayload {
                    points: napi::bindgen_prelude::Buffer::from(bytes.to_vec()),
                    polys: i32_polys_to_buffer(&t.polys),
                    point_count: pc, triangle_count: tc, bounds: bo,
                })
            }
            Err(e) => { println!("[Mesh Extraction] teeth mesh failed: {}", e); None }
        }
    } else { None };

    let metrics_json = serde_json::to_string(&bone_result.metrics)
        .unwrap_or_else(|_| "{}".to_string());

    println!("[Mesh Native] bone payload: {} pts, {} tris, {} bounds",
        bone_point_count, bone_triangle_count, bone.bounds.len());
    println!("[Mesh Native] metal payload: {} pts, {} tris",
        metal_point_count, metal_triangle_count);
    println!("[Mesh Native] metrics_json length: {}", metrics_json.len());

    Ok(LayeredMeshNapiResult { bone, metal, metrics_json, airway, mandible, teeth })
}

#[napi]
pub fn export_threshold_stl(
    handle_id: String,
    output_path: String,
    threshold: f64,
    smoothing_iterations: i32,
    decimation_reduction: f64,
) -> napi::Result<StlExportResult> {
    mesh_export::export_threshold_stl(
        &handle_id,
        &output_path,
        threshold,
        smoothing_iterations,
        decimation_reduction,
    )
}

// ── Panoramic reconstruction napi exports ──

#[napi(object)]
pub struct ArchCurveNapi {
    pub points: Vec<serde_json::Value>,  // [{x,y,z}, ...]
    pub proposal_method: String,
    pub confidence: f64,
    pub error: Option<String>,
}

#[napi(object)]
pub struct PanoramicNapi {
    pub data: napi::bindgen_prelude::Buffer,
    pub width: i32,
    pub height: i32,
    pub pixel_width_mm: f64,
    pub pixel_height_mm: f64,
    pub arch_length_mm: f64,
    pub error: Option<String>,
}

/// Auto-detect dental arch curve from a loaded volume.
#[napi]
pub fn panoramic_detect_arch(handle_id: String) -> napi::Result<ArchCurveNapi> {
    let vol = volume::get_volume(&handle_id)?;
    let dims = (vol.dims.0 as i32, vol.dims.1 as i32, vol.dims.2 as i32);
    let spacing = (vol.spacing.0, vol.spacing.1, vol.spacing.2);

    let result = panoramic::detect_arch_curve(&vol.data, dims, spacing, vol.origin, vol.direction);
    Ok(ArchCurveNapi {
        points: result.points.iter().map(|p| {
            serde_json::json!({"x": p.x, "y": p.y, "z": p.z})
        }).collect(),
        proposal_method: result.proposal_method,
        confidence: result.confidence,
        error: result.error,
    })
}

/// Compute panoramic projection along an arch curve.
#[napi]
pub fn panoramic_compute(
    handle_id: String,
    curve_points: Vec<serde_json::Value>,
    strip_width: i32,
    output_height: i32,
    projection_mode: Option<String>,
    surface_offset_mm: Option<f64>,
    cross_section_line_angle_deg: Option<f64>,
) -> napi::Result<PanoramicNapi> {
    let vol = volume::get_volume(&handle_id)?;
    let dims = (vol.dims.0 as i32, vol.dims.1 as i32, vol.dims.2 as i32);
    let spacing = (vol.spacing.0, vol.spacing.1, vol.spacing.2);

    let curve: Vec<panoramic::ArchCurvePoint> = curve_points.iter().map(|v| {
        panoramic::ArchCurvePoint {
            x: v["x"].as_f64().unwrap_or(0.0),
            y: v["y"].as_f64().unwrap_or(0.0),
            z: v["z"].as_f64().unwrap_or(0.0),
        }
    }).collect();

    let projection_mode = if projection_mode.as_deref() == Some("average") { 1 } else { 0 };
    let result = panoramic::compute_panoramic(
        &vol.data,
        dims,
        spacing,
        vol.origin,
        vol.direction,
        &curve,
        strip_width,
        surface_offset_mm.unwrap_or(0.0),
        cross_section_line_angle_deg.unwrap_or(0.0),
        output_height,
        projection_mode,
    );

    let buf = napi::bindgen_prelude::Buffer::from(result.data);

    Ok(PanoramicNapi {
        data: buf,
        width: result.width,
        height: result.height,
        pixel_width_mm: result.pixel_width_mm,
        pixel_height_mm: result.pixel_height_mm,
        arch_length_mm: result.arch_length_mm,
        error: result.error,
    })
}

// ── Nerve canal detection napi exports ──

#[napi(object)]
pub struct CanalSplineNapi {
    pub points: Vec<serde_json::Value>,
    pub side: String,
    pub radius: f64,
    pub error: Option<String>,
}

#[napi(object)]
pub struct NerveCanalsNapi {
    pub left: CanalSplineNapi,
    pub right: CanalSplineNapi,
    pub error: Option<String>,
}

/// Detect inferior alveolar nerve canals using Frangi vesselness filter.
#[napi]
pub fn nerve_canal_detect(handle_id: String) -> napi::Result<NerveCanalsNapi> {
    let vol = volume::get_volume(&handle_id)?;
    let dims = (vol.dims.0 as i32, vol.dims.1 as i32, vol.dims.2 as i32);
    let spacing = (vol.spacing.0, vol.spacing.1, vol.spacing.2);

    let result = nerve_canal_detect::detect_nerve_canals(&vol.data, dims, spacing);

    let to_napi = |s: &nerve_canal_detect::CanalSpline| CanalSplineNapi {
        points: s.points.iter().map(|p| {
            serde_json::json!({"x": p.x, "y": p.y, "z": p.z})
        }).collect(),
        side: s.side.clone(),
        radius: s.radius,
        error: s.error.clone(),
    };

    Ok(NerveCanalsNapi {
        left: to_napi(&result.left),
        right: to_napi(&result.right),
        error: result.error,
    })
}

// ═══════════════════════════════════════════════
// CPU Renderer napi exports (RenderService backend)
// ═══════════════════════════════════════════════

#[napi(object)]
pub struct CpuRenderFrame {
    pub data: napi::bindgen_prelude::Buffer,
    pub width: u32,
    pub height: u32,
}

#[napi(object)]
pub struct CpuMprTriple {
    pub axial: CpuRenderFrame,
    pub coronal: CpuRenderFrame,
    pub sagittal: CpuRenderFrame,
}

/// Render a single frame (stack, MPR single plane, MIP for 3D modes).
/// mode: 0=stack_axial, 1=mpr, 2=volume_3d(MIP), 3=volume_clip(MIP), 4=panoramic, 5=nerve_canal
/// plane: 0=axial, 1=coronal, 2=sagittal
#[napi]
pub fn cpu_render_frame(
    handle_id: String,
    mode: i32,
    plane: i32,
    slice_index: i32,
    window: f64,
    level: f64,
) -> napi::Result<CpuRenderFrame> {
    let mode = match mode {
        0 => cpu_renderer::RenderMode::StackAxial,
        1 => cpu_renderer::RenderMode::Mpr,
        2 => cpu_renderer::RenderMode::Volume3d,
        3 => cpu_renderer::RenderMode::VolumeClip,
        4 => cpu_renderer::RenderMode::Panoramic,
        5 => cpu_renderer::RenderMode::NerveCanal,
        _ => return Err(napi::Error::from_reason("invalid mode")),
    };
    let plane = match plane {
        0 => cpu_renderer::Plane::Axial,
        1 => cpu_renderer::Plane::Coronal,
        2 => cpu_renderer::Plane::Sagittal,
        _ => cpu_renderer::Plane::Axial,
    };

    let params = cpu_renderer::RenderParams {
        mode, plane,
        slice_index: slice_index as u32,
        window, level,
        ..Default::default()
    };

    let frame = cpu_renderer::with_render_service(|svc| svc.render_frame(&handle_id, &params))
        .map_err(|e| napi::Error::from_reason(e))?;

    let buf = napi::bindgen_prelude::Buffer::from(frame.data);
    Ok(CpuRenderFrame { data: buf, width: frame.width, height: frame.height })
}

/// Render MPR triple (axial + coronal + sagittal) at a center point.
#[napi]
pub fn cpu_render_mpr_triple(
    handle_id: String,
    cx: f64, cy: f64, cz: f64,
    output_px: i32,
    window: f64, level: f64,
) -> napi::Result<CpuMprTriple> {
    let frames = cpu_renderer::with_render_service(|svc| {
        svc.render_mpr_triple(&handle_id, (cx, cy, cz), output_px as u32, window, level)
    }).map_err(|e| napi::Error::from_reason(e))?;

    let to_frame = |f: &cpu_renderer::RgbaFrame| -> CpuRenderFrame {
        let buf = napi::bindgen_prelude::Buffer::from(f.data.clone());
        CpuRenderFrame { data: buf, width: f.width, height: f.height }
    };

    Ok(CpuMprTriple {
        axial: to_frame(&frames[0]),
        coronal: to_frame(&frames[1]),
        sagittal: to_frame(&frames[2]),
    })
}

// ── Volume Data Export (for shared ArrayBuffer integration) ──
/// Export raw volume data as Buffer (copies data — zero-copy Arc<Vec> planned for future)
#[napi]
pub fn get_volume_raw_buffer(handle_id: String) -> napi::Result<napi::bindgen_prelude::Buffer> {
    let vol = crate::volume::get_volume(&handle_id)?;
    // i16 → u8 byte slice → Buffer (one copy, safer than external buffer)
    let byte_slice = unsafe {
        std::slice::from_raw_parts(
            vol.data.as_ptr() as *const u8,
            vol.data.len() * 2,
        )
    };
    Ok(napi::bindgen_prelude::Buffer::from(byte_slice.to_vec()))
}

#[napi(object)]
pub struct VolumeInfoResult {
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
    pub bits_allocated: i32,
}

#[napi]
pub fn get_volume_info(handle_id: String) -> napi::Result<VolumeInfoResult> {
    let vol = crate::volume::get_volume(&handle_id)?;
    Ok(VolumeInfoResult {
        dim_x: vol.dims.0 as i32,
        dim_y: vol.dims.1 as i32,
        dim_z: vol.dims.2 as i32,
        spacing_x: vol.spacing.0,
        spacing_y: vol.spacing.1,
        spacing_z: vol.spacing.2,
        origin_x: vol.origin[0],
        origin_y: vol.origin[1],
        origin_z: vol.origin[2],
        direction: vol.direction.to_vec(),
	    bits_allocated: vol.bits_allocated as i32,
	  })
}

// ── GPU memory observation (P3) ──
pub use gpu_info::{gpu_memory_usage, GpuMemoryUsage};
