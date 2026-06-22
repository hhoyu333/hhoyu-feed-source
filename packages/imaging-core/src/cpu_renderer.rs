// cpu_renderer.rs — CPU-based medical image rendering (no GPU/OpenGL needed)
//
// Performs window/level mapping (int16 → uint8 RGBA), slice extraction,
// MPR orthogonal reslice, and MIP projection — all on CPU.
// Designed as the default backend when VTK GPU rendering is unavailable.
//
// RenderService trait defines the abstraction so we can swap in an
// IPC-based child-process GPU renderer later without changing the frontend.

use std::sync::Mutex;
use crate::volume::{get_volume, VolumeData};

// ═══════════════════════════════════════════════
// RenderService — abstraction for swappable backends
// ═══════════════════════════════════════════════

/// A single rendered frame (RGBA pixels + dimensions).
#[derive(Debug, Clone)]
pub struct RgbaFrame {
    pub data: Vec<u8>,      // RGBA, row-major (top-left origin)
    pub width: u32,
    pub height: u32,
}

/// Rendering mode — matches the 6 viewer modes.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum RenderMode {
    StackAxial = 0,
    Mpr = 1,
    Volume3d = 2,    // MIP / composite (CPU = MIP)
    VolumeClip = 3,  // not supported on CPU → falls back to MIP
    Panoramic = 4,
    NerveCanal = 5,
}

/// Plane for slice extraction.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Plane {
    Axial = 0,
    Coronal = 1,
    Sagittal = 2,
}

/// Parameters for a render frame call.
#[derive(Debug, Clone)]
pub struct RenderParams {
    pub mode: RenderMode,
    pub plane: Plane,          // for stack / nerve canal
    pub slice_index: u32,
    pub window: f64,           // window width (HU)
    pub level: f64,            // window center (HU)
    pub output_width: u32,
    pub output_height: u32,
    // MPR triple
    pub mpr_center: Option<(f64, f64, f64)>, // center point in voxel coords
    pub mpr_output_px: Option<u32>,
}

impl Default for RenderParams {
    fn default() -> Self {
        Self {
            mode: RenderMode::StackAxial,
            plane: Plane::Axial,
            slice_index: 0,
            window: 2000.0,
            level: 400.0,
            output_width: 512,
            output_height: 512,
            mpr_center: None,
            mpr_output_px: None,
        }
    }
}

/// Trait that any rendering backend must implement.
/// CPU implementation below; IPC child-process impl reserved for future.
pub trait RenderService: Send + Sync {
    fn render_frame(&self, handle_id: &str, params: &RenderParams) -> Result<RgbaFrame, String>;
    fn render_mpr_triple(&self, handle_id: &str, center: (f64, f64, f64), output_px: u32, window: f64, level: f64) -> Result<[RgbaFrame; 3], String>;
}

// ═══════════════════════════════════════════════
// CpuRenderService — pure Rust CPU rendering
// ═══════════════════════════════════════════════

pub struct CpuRenderService;

impl CpuRenderService {
    pub fn new() -> Self { Self }

    /// Map int16 HU value → RGBA using window/level.
    /// Output: [0, 255] grayscale where 0=below window, 255=above window.
    fn map_window_level(value: i16, window: f64, level: f64) -> u8 {
        let low = level - window * 0.5;
        let high = level + window * 0.5;
        if value as f64 <= low {
            0
        } else if value as f64 >= high {
            255
        } else {
            (((value as f64 - low) / window) * 255.0) as u8
        }
    }

    /// Extract a 2D slice from the volume at the given plane + index,
    /// apply window/level, return RGBA.
    fn extract_slice(
        vol: &VolumeData,
        plane: Plane,
        index: u32,
        window: f64,
        level: f64,
    ) -> RgbaFrame {
        let (cw, rh, sd) = vol.dims; // cols, rows, slices
        let idx = index as usize;

        let (w, h, pixels): (usize, usize, Vec<u8>) = match plane {
            Plane::Axial => {
                let z = idx.min(sd.saturating_sub(1));
                let start = z * cw * rh;
                let slice: Vec<i16> = vol.data[start..start + cw * rh].to_vec();
                let rgba: Vec<u8> = slice.iter()
                    .flat_map(|&v| {
                        let g = Self::map_window_level(v, window, level);
                        [g, g, g, 255u8]
                    })
                    .collect();
                (cw, rh, rgba)
            }
            Plane::Coronal => {
                let y = idx.min(rh.saturating_sub(1));
                let mut rgba = Vec::with_capacity(cw * sd * 4);
                for z in 0..sd {
                    for x in 0..cw {
                        let v = vol.data[z * cw * rh + y * cw + x];
                        let g = Self::map_window_level(v, window, level);
                        rgba.extend_from_slice(&[g, g, g, 255]);
                    }
                }
                (cw, sd, rgba)
            }
            Plane::Sagittal => {
                let x = idx.min(cw.saturating_sub(1));
                let mut rgba = Vec::with_capacity(rh * sd * 4);
                for z in 0..sd {
                    for y in 0..rh {
                        let v = vol.data[z * cw * rh + y * cw + x];
                        let g = Self::map_window_level(v, window, level);
                        rgba.extend_from_slice(&[g, g, g, 255]);
                    }
                }
                (rh, sd, rgba)
            }
        };

        RgbaFrame {
            data: pixels,
            width: w as u32,
            height: h as u32,
        }
    }

    /// Maximum Intensity Projection along a direction.
    /// direction: 0=X (sagittal), 1=Y (coronal), 2=Z (axial)
    fn compute_mip(
        vol: &VolumeData,
        direction: u32,
        window: f64,
        level: f64,
    ) -> RgbaFrame {
        let (cw, rh, sd) = vol.dims;
        let (w, h, mip_data) = match direction {
            0 => { // Sagittal MIP (project along X)
                let mut rgba = vec![0u8; rh * sd * 4];
                for z in 0..sd {
                    for y in 0..rh {
                        let mut mip: i16 = i16::MIN;
                        for x in 0..cw {
                            let v = vol.data[z * cw * rh + y * cw + x];
                            if v > mip { mip = v; }
                        }
                        let g = Self::map_window_level(mip, window, level);
                        let off = (z * rh + y) * 4;
                        rgba[off] = g;
                        rgba[off + 1] = g;
                        rgba[off + 2] = g;
                        rgba[off + 3] = 255;
                    }
                }
                (rh as u32, sd as u32, rgba)
            }
            1 => { // Coronal MIP (project along Y)
                let mut rgba = vec![0u8; cw * sd * 4];
                for z in 0..sd {
                    for x in 0..cw {
                        let mut mip: i16 = i16::MIN;
                        for y in 0..rh {
                            let v = vol.data[z * cw * rh + y * cw + x];
                            if v > mip { mip = v; }
                        }
                        let g = Self::map_window_level(mip, window, level);
                        let off = (z * cw + x) * 4;
                        rgba[off] = g;
                        rgba[off + 1] = g;
                        rgba[off + 2] = g;
                        rgba[off + 3] = 255;
                    }
                }
                (cw as u32, sd as u32, rgba)
            }
            _ => { // Axial MIP (project along Z)
                let mut rgba = vec![0u8; cw * rh * 4];
                for y in 0..rh {
                    for x in 0..cw {
                        let mut mip: i16 = i16::MIN;
                        for z in 0..sd {
                            let v = vol.data[z * cw * rh + y * cw + x];
                            if v > mip { mip = v; }
                        }
                        let g = Self::map_window_level(mip, window, level);
                        let off = (y * cw + x) * 4;
                        rgba[off] = g;
                        rgba[off + 1] = g;
                        rgba[off + 2] = g;
                        rgba[off + 3] = 255;
                    }
                }
                (cw as u32, rh as u32, rgba)
            }
        };

        RgbaFrame { data: mip_data, width: w, height: h }
    }
}

impl RenderService for CpuRenderService {
    fn render_frame(&self, handle_id: &str, params: &RenderParams) -> Result<RgbaFrame, String> {
        let vol = get_volume(handle_id).map_err(|e| e.to_string())?;

        match params.mode {
            RenderMode::StackAxial | RenderMode::NerveCanal => {
                Ok(Self::extract_slice(&vol, params.plane, params.slice_index, params.window, params.level))
            }
            RenderMode::Volume3d | RenderMode::VolumeClip => {
                // CPU fallback: axial MIP
                Ok(Self::compute_mip(&vol, 2, params.window, params.level))
            }
            RenderMode::Mpr => {
                // Single-slice mode: just extract the requested plane
                Ok(Self::extract_slice(&vol, params.plane, params.slice_index, params.window, params.level))
            }
            RenderMode::Panoramic => {
                // Panoramic is handled by the C++ ITK bridge (panoramic.rs)
                // Return an empty frame here — frontend should call panoramicCompute directly
                Ok(RgbaFrame { data: vec![], width: 0, height: 0 })
            }
        }
    }

    fn render_mpr_triple(
        &self, handle_id: &str,
        center: (f64, f64, f64),
        _output_px: u32,
        window: f64, level: f64,
    ) -> Result<[RgbaFrame; 3], String> {
        let vol = get_volume(handle_id).map_err(|e| e.to_string())?;

        let (cw, rh, sd) = vol.dims;
        let voxel = vol.patient_to_voxel([center.0, center.1, center.2])
            .ok_or_else(|| "invalid volume direction matrix".to_string())?;
        let cx = (voxel[0].round().max(0.0) as usize).min(cw.saturating_sub(1));
        let cy = (voxel[1].round().max(0.0) as usize).min(rh.saturating_sub(1));
        let cz = (voxel[2].round().max(0.0) as usize).min(sd.saturating_sub(1));

        let axial = Self::extract_slice(&vol, Plane::Axial, cz as u32, window, level);
        let coronal = Self::extract_slice(&vol, Plane::Coronal, cy as u32, window, level);
        let sagittal = Self::extract_slice(&vol, Plane::Sagittal, cx as u32, window, level);

        Ok([axial, coronal, sagittal])
    }
}

// ═══════════════════════════════════════════════
// Global singleton (lazy init) — switchable backend
// ═══════════════════════════════════════════════

static RENDER_SERVICE: std::sync::LazyLock<Mutex<Box<dyn RenderService>>> =
    std::sync::LazyLock::new(|| Mutex::new(Box::new(CpuRenderService::new())));

/// Switch to a different render backend at runtime (reserved for IPC subprocess).
#[allow(dead_code)]
pub fn set_render_service(service: Box<dyn RenderService>) {
    if let Ok(mut guard) = RENDER_SERVICE.lock() {
        *guard = service;
    }
}

pub fn with_render_service<F, R>(f: F) -> Result<R, String>
where F: FnOnce(&dyn RenderService) -> Result<R, String>
{
    let guard = RENDER_SERVICE.lock().map_err(|e| e.to_string())?;
    f(guard.as_ref())
}
