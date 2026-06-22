// ── GPU memory observation via DXGI ──
//
// Uses IDXGIAdapter3::QueryVideoMemoryInfo on Windows to read calling-process
// local video-memory usage and budget. On non-Windows platforms, returns
// `available: false` — the caller should degrade gracefully.
//
// Important caveats (per audit review, 2026-06-19):
//  1. Only measures the calling process (this native addon). The Chromium GPU
//     subprocess (separate PID) is NOT included, so total app GPU usage is
//     under-reported.
//  2. `Budget` is the OS-assigned per-process budget, NOT the physical VRAM
//     total. It can fluctuate as other apps allocate/deallocate GPU memory.
//  3. GPU load percentage (utilisation) requires PDH counters, which are not
//     implemented here — they need counter localisation, dual sampling, and
//     per-PID aggregation on GPU Engine instances.

#[cfg(windows)]
mod imp {
    use windows::core::ComInterface;
    use windows::Win32::Graphics::Dxgi::*;

    /// Returns (CurrentUsage_bytes, Budget_bytes) for the first hardware adapter,
    /// or None if DXGI is unavailable or no hardware adapter is found.
    pub fn query_video_memory() -> Option<(u64, u64)> {
        unsafe {
            let factory: IDXGIFactory4 = CreateDXGIFactory2(0).ok()?;

            for i in 0u32..4u32 {
                let adapter = factory.EnumAdapters1(i).ok()?;
                let mut desc = std::mem::zeroed();
                adapter.GetDesc1(&mut desc).ok()?;

                // Skip software adapters (Microsoft Basic Render Driver, WARP).
                if (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0 {
                    continue;
                }

                let adapter3: IDXGIAdapter3 = adapter.cast().ok()?;
                let mut info = std::mem::zeroed();
                adapter3.QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &mut info).ok()?;

                return Some((info.CurrentUsage, info.Budget));
            }
            None
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn query_video_memory() -> Option<(u64, u64)> {
        None
    }
}

use napi_derive::napi;

#[napi(object)]
pub struct GpuMemoryUsage {
    /// true when the query succeeded; false means the caller should not rely on
    /// the numeric fields (they are None / meaningless).
    pub available: bool,

    /// Process-local video memory currently in use, in bytes.
    pub used_bytes: Option<f64>,

    /// OS-assigned per-process video memory budget, in bytes. NOT total VRAM.
    pub budget_bytes: Option<f64>,
}

/// Query GPU video memory usage for the calling process.
///
/// Returns `{ available: true, used_bytes, budget_bytes }` on success, or
/// `{ available: false }` when the query is not supported (non-Windows, VM,
/// driver issues). The caller must check `available` before interpreting the
/// numeric fields.
#[napi]
pub fn gpu_memory_usage() -> GpuMemoryUsage {
    match imp::query_video_memory() {
        Some((used, budget)) => GpuMemoryUsage {
            available: true,
            used_bytes: Some(used as f64),
            budget_bytes: Some(budget as f64),
        },
        None => GpuMemoryUsage {
            available: false,
            used_bytes: None,
            budget_bytes: None,
        },
    }
}
