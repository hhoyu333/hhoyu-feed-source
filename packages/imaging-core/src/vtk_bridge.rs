// vtk_bridge.rs — Rust FFI to VTK multi-viewport renderer
//
// Maps napi calls to C ABI functions in vtk_volume_renderer.cpp.
// Thread-safe: C++ uses std::mutex internally.

extern "C" {
    fn vtk_init_renderer(width: i32, height: i32) -> i32;
    fn vtk_set_volume(
        data: *const i16,
        dims: *const i32,
        spacing: *const f64,
        origin: *const f64,
        direction: *const f64,
        data_min: i16,
        data_max: i16,
    );
    fn vtk_set_mode(mode: i32);
    fn vtk_set_slice(plane: i32, index: i32);
    fn vtk_set_window_level(window: f64, level: f64);
    fn vtk_set_preset(preset: i32);
    fn vtk_set_camera(pos: *const f64, focal: *const f64, up: *const f64);
    fn vtk_set_clip(active: i32, origin: *const f64, normal: *const f64);
    fn vtk_add_canal_point(side: i32, x: f64, y: f64, z: f64);
    fn vtk_clear_canal(side: i32);
    fn vtk_set_canal_active_side(side: i32);
    fn vtk_set_canal_points(side: i32, points: *const f64, count: i32, radius: f64, visible: i32);
    fn vtk_set_implants(values: *const f64, count: i32);
    fn vtk_render_frame(buf: *mut u8, buf_size: i32) -> i32;
    fn vtk_resize(w: i32, h: i32);
    fn vtk_destroy_renderer();
}

use std::sync::Once;
static INIT: Once = Once::new();

pub fn ensure_init(w: i32, h: i32) -> napi::Result<()> {
    let mut r = Ok(());
    INIT.call_once(|| {
        if unsafe { vtk_init_renderer(w, h) } != 0 {
            r = Err(napi::Error::from_reason("VTK init failed"));
        }
    });
    r
}

pub fn load_volume_from_store(handle_id: &str) -> napi::Result<()> {
    let vol = crate::volume::get_volume(handle_id)
        .map_err(|_| napi::Error::from_reason(format!("volume not found: {}", handle_id)))?;
    let dims = [vol.dims.0 as i32, vol.dims.1 as i32, vol.dims.2 as i32];
    let spacing = [vol.spacing.0, vol.spacing.1, vol.spacing.2];
    let (min, max) = vol.data.iter().fold((i16::MAX, i16::MIN), |(mn, mx), &v| (mn.min(v), mx.max(v)));
    unsafe {
        vtk_set_volume(
            vol.data.as_ptr(),
            dims.as_ptr(),
            spacing.as_ptr(),
            vol.origin.as_ptr(),
            vol.direction.as_ptr(),
            min,
            max,
        );
    }
    Ok(())
}

pub fn set_mode(mode: i32) { unsafe { vtk_set_mode(mode); } }
pub fn set_slice(plane: i32, idx: i32) { unsafe { vtk_set_slice(plane, idx); } }
pub fn set_window_level(w: f64, l: f64) { unsafe { vtk_set_window_level(w, l); } }
pub fn set_preset(p: i32) { unsafe { vtk_set_preset(p); } }

pub fn set_camera(pos: [f64; 3], focal: [f64; 3], up: [f64; 3]) {
    unsafe { vtk_set_camera(pos.as_ptr(), focal.as_ptr(), up.as_ptr()); }
}

pub fn set_clip(active: bool, origin: [f64; 3], normal: [f64; 3]) {
    unsafe { vtk_set_clip(active as i32, origin.as_ptr(), normal.as_ptr()); }
}

pub fn add_canal_point(side: i32, x: f64, y: f64, z: f64) {
    unsafe { vtk_add_canal_point(side, x, y, z); }
}

pub fn clear_canal(side: i32) { unsafe { vtk_clear_canal(side); } }
pub fn set_canal_active_side(side: i32) { unsafe { vtk_set_canal_active_side(side); } }
pub fn set_canal_points(side: i32, points: &[f64], radius: f64, visible: bool) -> napi::Result<()> {
    if points.len() % 3 != 0 {
        return Err(napi::Error::from_reason("nerve canal points must be xyz triplets"));
    }
    unsafe {
        vtk_set_canal_points(side, points.as_ptr(), (points.len() / 3) as i32, radius, visible as i32);
    }
    Ok(())
}
pub fn set_implants(values: &[f64]) -> napi::Result<()> {
    if values.len() % 8 != 0 {
        return Err(napi::Error::from_reason("implant values must be entry xyz, apex xyz, diameter, visible"));
    }
    unsafe { vtk_set_implants(values.as_ptr(), (values.len() / 8) as i32); }
    Ok(())
}

pub fn render_frame(w: i32, h: i32) -> napi::Result<napi::bindgen_prelude::Buffer> {
    if w <= 0 || h <= 0 {
        return Err(napi::Error::from_reason("VTK render dimensions must be positive"));
    }
    let sz = (w as usize)
        .checked_mul(h as usize)
        .and_then(|pixels| pixels.checked_mul(4))
        .ok_or_else(|| napi::Error::from_reason("VTK render dimensions overflow"))?;
    if sz > i32::MAX as usize {
        return Err(napi::Error::from_reason("VTK render buffer is too large"));
    }
    let mut buf = vec![0u8; sz];
    let ret = unsafe { vtk_render_frame(buf.as_mut_ptr(), sz as i32) };
    if ret != 0 {
        return Err(napi::Error::from_reason(format!("VTK render failed: {}", ret)));
    }
    Ok(napi::bindgen_prelude::Buffer::from(buf))
}

pub fn resize(w: i32, h: i32) { unsafe { vtk_resize(w, h); } }
pub fn destroy() { unsafe { vtk_destroy_renderer(); } }
