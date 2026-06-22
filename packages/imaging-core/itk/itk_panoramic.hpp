#ifndef HHOYU_ITK_PANORAMIC_HPP
#define HHOYU_ITK_PANORAMIC_HPP

#include <cstdint>
#include <cstddef>

#ifdef __cplusplus
extern "C" {
#endif

// ── Point type ──
typedef struct {
    double x;  // physical mm
    double y;
    double z;
} HhoyuPoint3D;

// ── Arch curve ──
typedef struct {
    HhoyuPoint3D* points;  // array of [count] points along the arch
    int            count;
    int            used_image_assistance;  // 1=image-assisted proposal, 0=geometric fallback
    double         confidence;  // engineering confidence score in [0, 1]
    char*          error;   // null-terminated error, or nullptr
} HhoyuArchCurve;

// ── Panoramic image ──
typedef struct {
    uint8_t* data;       // RGBA pixel data, row-major
    int      width;      // pixels (along arch)
    int      height;     // pixels (vertical)
    double   pixel_width_mm;   // mm per horizontal pixel
    double   pixel_height_mm;  // mm per vertical pixel
    double   slice_range_min;  // mm (bottom of image)
    double   slice_range_max;  // mm (top of image)
    double   arch_length_mm;   // total arch curve length
    char*    error;
} HhoyuPanoramicImage;

// ── API ──

/// Propose a dental arch curve from a CBCT volume.
/// Uses an axial high-density projection and smooth local fitting around a
/// conservative U-shaped prior. Falls back to the prior when signal is weak.
///
/// Input:
///   data       — flat i16 3D array (X fastest, then Y, then Z)
///   dims       — [cols, rows, slices]
///   spacing    — [sx, sy, sz] mm per voxel
///
/// Returns an arch curve (caller must free via itk_free_arch_curve).
HhoyuArchCurve* itk_detect_arch_curve(
    const int16_t* data,
    const int      dims[3],
    const double   spacing[3],
    const double   origin[3],
    const double   direction[9]
);

/// Compute a panoramic projection along a user-defined or auto-detected curve.
///
/// For each point on the arch curve, a vertical line is extracted from the
/// volume (all Z slices at that (x,y) location, with trilinear interpolation).
/// The resulting strips are assembled into a panoramic image.
///
///   data       — flat i16 3D array
///   dims       — [cols, rows, slices]
///   spacing    — [sx, sy, sz]
///   curve      — array of points along the arch (in physical mm)
///   curve_count — number of points in curve
///   strip_width — number of samples in the projection slab, spaced in physical mm
///   surface_offset_mm — signed offset along the curve normal in physical mm
///   cross_section_line_angle_deg — CPR vertical sampling angle in the cross-section plane
///   output_height — vertical pixel count (default = dims[2])
///   projection_mode — 0 for MIP, 1 for average projection
///
/// Returns RGBA panoramic image (caller must free via itk_free_panoramic).
HhoyuPanoramicImage* itk_compute_panoramic(
    const int16_t*    data,
    const int         dims[3],
    const double      spacing[3],
    const double      origin[3],
    const double      direction[9],
    const HhoyuPoint3D* curve,
    int               curve_count,
    int               strip_width,
    double            surface_offset_mm,
    double            cross_section_line_angle_deg,
    int               output_height,
    int               projection_mode
);

/// Free an arch curve.
void itk_free_arch_curve(HhoyuArchCurve* curve);

/// Free a panoramic image.
void itk_free_panoramic(HhoyuPanoramicImage* img);

#ifdef __cplusplus
}
#endif

#endif // HHOYU_ITK_PANORAMIC_HPP
