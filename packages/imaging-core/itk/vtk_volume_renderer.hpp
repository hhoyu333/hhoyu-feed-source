#ifndef HHOYU_VTK_VOLUME_RENDERER_HPP
#define HHOYU_VTK_VOLUME_RENDERER_HPP

#include <cstdint>
#include <cstddef>

#ifdef __cplusplus
extern "C" {
#endif

// ── Transfer function presets for dental CBCT ──
// Values are in raw i16 intensity (not HU — caller should pass RescaleSlope/Intercept)
typedef enum {
    VTK_PRESET_BONE = 0,        // emphasizes cortical/trabecular bone
    VTK_PRESET_SOFT_TISSUE = 1, // soft tissue window
    VTK_PRESET_IMPLANT = 2,     // high-density materials (implants, enamel, restorations)
    VTK_PRESET_FULL = 3,        // full range with rainbow
    VTK_PRESET_CUSTOM = 4,      // user-defined via API
} VtkPreset;

// ── API ──

/// Initialize the offscreen volume renderer.
/// width/height: viewport size in pixels. The renderer is headless (no window).
/// Returns 0 on success, -1 on error.
int vtk_init_renderer(int width, int height);

/// Set the volume data. Takes ownership of nothing (caller keeps data).
/// data: flat i16 3D array, dims[0]=X(fastest), dims[1]=Y, dims[2]=Z
/// spacing: physical spacing in mm (x, y, z)
/// origin: patient-space origin in mm
/// direction: row-major 3x3 voxel-axis to patient-space matrix
/// data_range: [min, max] intensity values for normalization
void vtk_set_volume(const int16_t* data, const int dims[3], const double spacing[3],
                     const double origin[3], const double direction[9],
                     int16_t data_min, int16_t data_max);

/// Set the transfer function from a preset.
void vtk_set_preset(int preset);

/// Set transfer function explicitly via opacities and colors.
/// opacities: pairs of [intensity, opacity] — flat array, n_opacity pairs
/// colors: quadruplets of [intensity, r, g, b] — flat array, n_color quads
/// Each color/opacity intensity value should be in [0, 1] normalized.
void vtk_set_transfer_function(
    const double* opacities, int n_opacity_pairs,
    const double* colors, int n_color_quads);

/// Set camera. position/focal/view_up are 3-element arrays in world coordinates.
void vtk_set_camera(const double position[3], const double focal[3], const double view_up[3]);

/// Replace one side of the nerve canal with a patient-space centerline.
/// points_xyz contains count triplets in millimeters. Radius is in millimeters.
void vtk_set_canal_points(int side, const double* points_xyz, int count, double radius, int visible);

/// Replace planned implant cylinders. Each item is:
/// entry xyz, apex xyz, diameter_mm, visible.
void vtk_set_implants(const double* values, int count);

/// Add/update a clipping plane. Pass nullptr normal to disable clipping.
void vtk_set_clipping_plane(const double origin[3], const double normal[3]);

/// Render one frame into a pre-allocated RGBA buffer.
/// output_buf must be at least width * height * 4 bytes.
/// buf_size is the total byte size for bounds checking.
/// Returns 0 on success.
int vtk_render_frame(uint8_t* output_buf, int buf_size);

/// Free all VTK resources. Call when done.
void vtk_destroy_renderer();

#ifdef __cplusplus
}
#endif

#endif // HHOYU_VTK_VOLUME_RENDERER_HPP
