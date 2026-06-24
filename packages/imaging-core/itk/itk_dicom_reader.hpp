#ifndef HHOYU_ITK_DICOM_READER_HPP
#define HHOYU_ITK_DICOM_READER_HPP

#include <cstdint>
#include <cstddef>

#ifdef __cplusplus
extern "C" {
#endif

// ── Volume output structure ──
// Allocated by C++, freed by itk_free_volume()
typedef struct {
    int16_t* data;          // flat 3D array: row-major within each slice, slice-major overall
    uint32_t dim_x;         // columns (fastest-varying within a row)
    uint32_t dim_y;         // rows
    uint32_t dim_z;         // slices
    double   spacing_x;     // mm/pixel (column)
    double   spacing_y;     // mm/pixel (row)
    double   spacing_z;     // mm/pixel (slice gap)
    double   origin_x;
    double   origin_y;
    double   origin_z;
    double   direction[9];  // 3x3 row-major matrix
    char*    error;         // null-terminated error string, or nullptr
    uint32_t slice_count;   // number of slices loaded
    uint32_t bits_allocated;
    uint32_t bits_stored;
    char     modality[16];
    char     series_description[128];
    char     series_uid[128];
    char     study_uid[128];
    char     patient_name[128];
} HhoyuVolume;

// ── Series scan entry ──
typedef struct {
    char     series_uid[128];
    char     series_description[128];
    char     modality[16];
    uint32_t file_count;
    char**   file_paths;    // null-terminated array of file path strings
    uint64_t total_size_bytes;
} HhoyuSeriesEntry;

// ── Series scan result ──
typedef struct {
    HhoyuSeriesEntry* series;
    uint32_t series_count;
    uint32_t total_files;
    uint64_t total_size_bytes;
    char*   error;
} HhoyuScanResult;

// ── API Functions ──

/// Scan a folder for DICOM files and group by SeriesInstanceUID.
/// Uses ITK's GDCMSeriesFileNames for proper DICOM grouping.
/// Returns nullptr on fatal error (check error field).
HhoyuScanResult* itk_scan_dicom_folder(const char* folder_path);

/// Read a single DICOM series into a 3D volume.
/// Uses ITK ImageSeriesReader + GDCMImageIO — handles all transfer syntaxes
/// including JPEG baseline, JPEG-LS, JPEG2000, RLE, etc.
/// Slices are sorted by ImagePositionPatient automatically.
/// Returns nullptr on fatal error (check error field).
HhoyuVolume* itk_read_dicom_series(const char* folder_path, const char* series_uid);

/// Read a series from a pre-filtered file list (avoids re-scanning).
HhoyuVolume* itk_read_dicom_files(const char** file_paths, uint32_t file_count);

/// Free a volume structure and its pixel data.
void itk_free_volume(HhoyuVolume* vol);

/// Free a scan result structure.
void itk_free_scan_result(HhoyuScanResult* result);

#ifdef __cplusplus
}
#endif

#endif // HHOYU_ITK_DICOM_READER_HPP
