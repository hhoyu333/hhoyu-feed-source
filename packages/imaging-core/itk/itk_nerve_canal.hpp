#ifndef HHOYU_ITK_NERVE_CANAL_HPP
#define HHOYU_ITK_NERVE_CANAL_HPP

#include <cstdint>
#include <cstddef>

#ifdef __cplusplus
extern "C" {
#endif

// ── Point type ──
typedef struct {
    double x, y, z;
} HhoyuPoint3D;

// ── Canal spline ──
typedef struct {
    HhoyuPoint3D* points;
    int           count;
    double        radius;        // estimated canal radius (mm)
    char          side[16];      // "left" or "right"
    char*         error;
} HhoyuCanalSpline;

// ── Detection result ──
typedef struct {
    HhoyuCanalSpline left;
    HhoyuCanalSpline right;
    char*            error;
} HhoyuNerveCanals;

// ── API ──

/// Detect inferior alveolar nerve canals in the mandible.
///
/// Pipeline:
///   1. Restrict ROI to mandible (lower half of volume, central region)
///   2. Compute Frangi vesselness (multi-scale Hessian) — enhances tubular structures
///   3. Threshold vesselness → binary mask
///   4. Connected component analysis → filter by size/length
///   5. Centerline extraction via skeletonization
///   6. Left/right classification by X position
///
/// Input:
///   data       — flat i16 3D array
///   dims       — [cols, rows, slices]
///   spacing    — [sx, sy, sz] mm
///   arch_curve — detected arch curve (for ROI guidance, can be null)
///   arch_count — number of arch curve points (0 = no ROI guidance)
///
/// Returns detected canals (caller must free via itk_free_nerve_canals).
HhoyuNerveCanals* itk_detect_nerve_canals(
    const int16_t*    data,
    const int         dims[3],
    const double      spacing[3],
    const HhoyuPoint3D* arch_curve,
    int               arch_count
);

/// Free nerve canal detection result.
void itk_free_nerve_canals(HhoyuNerveCanals* canals);

#ifdef __cplusplus
}
#endif

#endif // HHOYU_ITK_NERVE_CANAL_HPP
