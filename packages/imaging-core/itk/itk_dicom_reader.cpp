// HHOYU ITK DICOM Reader — C++ implementation
//
// Uses ITK 5.x ImageSeriesReader + GDCMImageIO for:
//   - Automatic DICOM series grouping (GDCMSeriesFileNames)
//   - All transfer syntaxes (JPEG baseline, JPEG-LS, JPEG2000, RLE, etc.)
//   - Automatic slice ordering by ImagePositionPatient
//   - 16-bit signed short output (int16_t) for CBCT volumes

#include "itk_dicom_reader.hpp"

// ITK headers
#include <itkImage.h>
#include <itkImageSeriesReader.h>
#include <itkGDCMImageIO.h>
#include <itkGDCMSeriesFileNames.h>
#include <itkImageFileReader.h>
#include <itkRescaleIntensityImageFilter.h>

#include <cstring>
#include <string>
#include <vector>
#include <algorithm>
#include <array>
#include <cmath>
#include <sstream>

// ── ITK type aliases ──
using PixelType   = signed short;
using ImageType   = itk::Image<PixelType, 3>;
using Image2DType = itk::Image<PixelType, 2>;
using ReaderType  = itk::ImageSeriesReader<ImageType>;
using Reader2DType = itk::ImageFileReader<Image2DType>;
using GDCMIOType  = itk::GDCMImageIO;

// ── Helpers ──

static char* copy_string(const std::string& src) {
    if (src.empty()) return nullptr;
    char* dst = new char[src.size() + 1];
    std::memcpy(dst, src.c_str(), src.size() + 1);
    return dst;
}

static void set_string(char* dst, size_t max_len, const std::string& src) {
    if (!dst || max_len <= 0) return;
    size_t len = std::min(src.size(), max_len - 1);
    std::memcpy(dst, src.c_str(), len);
    dst[len] = '\0';
}

static bool parse_dicom_vector(const std::string& text, double* values, size_t count) {
    std::stringstream stream(text);
    std::string item;
    size_t index = 0;
    while (std::getline(stream, item, '\\') && index < count) {
        try {
            values[index++] = std::stod(item);
        } catch (...) {
            return false;
        }
    }
    return index == count;
}

static std::array<double, 3> normalized_slice_normal(const std::string& orientation) {
    double axes[6];
    if (!parse_dicom_vector(orientation, axes, 6)) {
        return {0.0, 0.0, 1.0};
    }
    std::array<double, 3> normal = {
        axes[1] * axes[5] - axes[2] * axes[4],
        axes[2] * axes[3] - axes[0] * axes[5],
        axes[0] * axes[4] - axes[1] * axes[3],
    };
    const double length = std::sqrt(
        normal[0] * normal[0] + normal[1] * normal[1] + normal[2] * normal[2]
    );
    if (length < 1e-12) {
        return {0.0, 0.0, 1.0};
    }
    for (double& value : normal) value /= length;
    return normal;
}

static std::vector<std::string> sort_files_by_patient_geometry(
    const std::vector<std::string>& file_paths
) {
    if (file_paths.size() < 2) return file_paths;

    std::array<double, 3> normal = {0.0, 0.0, 1.0};
    bool have_normal = false;
    std::vector<std::pair<double, std::string>> sorted;
    sorted.reserve(file_paths.size());

    for (size_t index = 0; index < file_paths.size(); ++index) {
        double position[3] = {0.0, 0.0, static_cast<double>(index)};
        try {
            auto io = GDCMIOType::New();
            io->SetFileName(file_paths[index]);
            io->ReadImageInformation();
            const auto& dict = io->GetMetaDataDictionary();
            std::string text;
            if (!have_normal && itk::ExposeMetaData<std::string>(dict, "0020|0037", text)) {
                normal = normalized_slice_normal(text);
                have_normal = true;
            }
            if (itk::ExposeMetaData<std::string>(dict, "0020|0032", text)) {
                parse_dicom_vector(text, position, 3);
            }
        } catch (...) {
            // Keep stable input ordering when a header cannot be probed.
        }
        const double projection =
            position[0] * normal[0] + position[1] * normal[1] + position[2] * normal[2];
        sorted.push_back({projection, file_paths[index]});
    }

    std::stable_sort(sorted.begin(), sorted.end(),
        [](const auto& left, const auto& right) { return left.first < right.first; });
    std::vector<std::string> result;
    result.reserve(sorted.size());
    for (const auto& item : sorted) result.push_back(item.second);
    return result;
}

// ── scan_dicom_folder ──

HhoyuScanResult* itk_scan_dicom_folder(const char* folder_path) {
    auto* result = new HhoyuScanResult();
    std::memset(result, 0, sizeof(HhoyuScanResult));

    try {
        auto names_generator = itk::GDCMSeriesFileNames::New();
        names_generator->SetInputDirectory(folder_path);
        names_generator->SetUseSeriesDetails(true);
        names_generator->SetRecursive(true);
        names_generator->SetGlobalWarningDisplay(false);

        const auto& series_map = names_generator->GetSeriesUIDs();

        if (series_map.empty()) {
            result->error = copy_string("No DICOM series found in folder");
            return result;
        }

        result->series_count = static_cast<uint32_t>(series_map.size());
        result->series = new HhoyuSeriesEntry[result->series_count];
        std::memset(result->series, 0, result->series_count * sizeof(HhoyuSeriesEntry));

        uint32_t idx = 0;
        uint64_t total_size = 0;
        uint32_t total_files = 0;

        // Read first file of each series to get metadata
        auto gdcm_io = GDCMIOType::New();
        auto reader2d = Reader2DType::New();
        reader2d->SetImageIO(gdcm_io);

        for (const auto& uid : series_map) {
            const auto& file_names = names_generator->GetFileNames(uid);
            if (file_names.empty()) continue;

            auto& entry = result->series[idx];
            set_string(entry.series_uid, 128, uid);
            total_files += static_cast<uint32_t>(file_names.size());
            entry.file_count = static_cast<uint32_t>(file_names.size());

            // Copy file paths
            entry.file_paths = new char*[file_names.size() + 1];
            for (size_t i = 0; i < file_names.size(); ++i) {
                entry.file_paths[i] = copy_string(file_names[i]);
                entry.total_size_bytes += 0; // not computing individual sizes here
            }
            entry.file_paths[file_names.size()] = nullptr;

            // Try to read first file for metadata
            try {
                reader2d->SetFileName(file_names[0]);
                reader2d->Update();
                auto* image = reader2d->GetOutput();

                // Get metadata from DICOM dictionary
                using DictionaryType = itk::MetaDataDictionary;
                const auto& dict = image->GetMetaDataDictionary();

                std::string tag_value;
                if (itk::ExposeMetaData<std::string>(dict, "0008|0060", tag_value)) {
                    set_string(entry.modality, 16, tag_value);
                }
                if (itk::ExposeMetaData<std::string>(dict, "0008|103e", tag_value)) {
                    set_string(entry.series_description, 128, tag_value);
                }
            } catch (...) {
                // metadata read failed — keep defaults
            }

            ++idx;
        }

        result->series_count = idx;
        result->total_files = total_files;
        result->total_size_bytes = total_size;

    } catch (const std::exception& e) {
        result->error = copy_string(e.what());
    } catch (...) {
        result->error = copy_string("Unknown error during DICOM scan");
    }

    return result;
}

// ── read_dicom_series ──
// Internal: read from file list
static HhoyuVolume* read_volume_from_files(const std::vector<std::string>& file_paths) {
    auto* vol = new HhoyuVolume();
    std::memset(vol, 0, sizeof(HhoyuVolume));

    if (file_paths.empty()) {
        vol->error = copy_string("Empty file list");
        return vol;
    }

    try {
        auto gdcm_io = GDCMIOType::New();
        gdcm_io->SetGlobalWarningDisplay(false);

        auto reader = ReaderType::New();
        reader->SetImageIO(gdcm_io);
        reader->SetFileNames(sort_files_by_patient_geometry(file_paths));

        // Force single component (grayscale)
        reader->Update();

        auto* image = reader->GetOutput();
        if (!image) {
            vol->error = copy_string("ITK reader produced null image");
            return vol;
        }

        const auto& region = image->GetLargestPossibleRegion();
        const auto& size   = region.GetSize();
        const auto& spacing = image->GetSpacing();
        const auto& origin  = image->GetOrigin();
        const auto& dir     = image->GetDirection();

        vol->dim_x = static_cast<uint32_t>(size[0]);
        vol->dim_y = static_cast<uint32_t>(size[1]);
        vol->dim_z = static_cast<uint32_t>(size[2]);
        vol->slice_count = vol->dim_z;

        vol->spacing_x = spacing[0];
        vol->spacing_y = spacing[1];
        vol->spacing_z = spacing[2];

        vol->origin_x = origin[0];
        vol->origin_y = origin[1];
        vol->origin_z = origin[2];

        for (int r = 0; r < 3; ++r)
            for (int c = 0; c < 3; ++c)
                vol->direction[r * 3 + c] = dir(r, c);

        // Copy pixel data — ITK Image buffer is contiguous
        size_t num_pixels = static_cast<size_t>(vol->dim_x) *
                            static_cast<size_t>(vol->dim_y) *
                            static_cast<size_t>(vol->dim_z);
        vol->data = new int16_t[num_pixels];

        // ITK's GetBufferPointer() returns a pointer to the pixel data
        const PixelType* src = image->GetBufferPointer();
        if (src) {
            std::memcpy(vol->data, src, num_pixels * sizeof(int16_t));
        } else {
            delete[] vol->data;
            vol->data = nullptr;
            vol->error = copy_string("ITK GetBufferPointer returned null after successful read");
            delete vol;
            return nullptr;
        }

        // Extract metadata
        const auto& dict = image->GetMetaDataDictionary();
        std::string tag_value;

        if (itk::ExposeMetaData<std::string>(dict, "0028|0100", tag_value))
            vol->bits_allocated = static_cast<uint32_t>(std::stoi(tag_value));
        else vol->bits_allocated = 16;

        if (itk::ExposeMetaData<std::string>(dict, "0028|0101", tag_value))
            vol->bits_stored = static_cast<uint32_t>(std::stoi(tag_value));
        else vol->bits_stored = 12;

        if (itk::ExposeMetaData<std::string>(dict, "0008|0060", tag_value))
            set_string(vol->modality, 16, tag_value);

        if (itk::ExposeMetaData<std::string>(dict, "0008|103e", tag_value))
            set_string(vol->series_description, 128, tag_value);

        if (itk::ExposeMetaData<std::string>(dict, "0020|000e", tag_value))
            set_string(vol->series_uid, 128, tag_value);

        if (itk::ExposeMetaData<std::string>(dict, "0020|000d", tag_value))
            set_string(vol->study_uid, 128, tag_value);

        if (itk::ExposeMetaData<std::string>(dict, "0010|0010", tag_value))
            set_string(vol->patient_name, 128, tag_value);

    } catch (const std::exception& e) {
        vol->error = copy_string(e.what());
    } catch (...) {
        vol->error = copy_string("Unknown error during DICOM read");
    }

    return vol;
}

HhoyuVolume* itk_read_dicom_series(const char* folder_path, const char* series_uid) {
    try {
        auto names_generator = itk::GDCMSeriesFileNames::New();
        names_generator->SetInputDirectory(folder_path);
        names_generator->SetUseSeriesDetails(true);
        names_generator->SetRecursive(true);
        names_generator->SetGlobalWarningDisplay(false);

        // If series_uid is provided, get files for that series
        std::vector<std::string> file_names;
        if (series_uid && series_uid[0] != '\0') {
            file_names = names_generator->GetFileNames(series_uid);
        } else {
            // Get first series
            const auto& uids = names_generator->GetSeriesUIDs();
            if (!uids.empty()) {
                file_names = names_generator->GetFileNames(uids[0]);
            }
        }

        if (file_names.empty()) {
            auto* vol = new HhoyuVolume();
            std::memset(vol, 0, sizeof(HhoyuVolume));
            vol->error = copy_string("No DICOM files found for series");
            return vol;
        }

        return read_volume_from_files(file_names);
    } catch (const std::exception& e) {
        auto* vol = new HhoyuVolume();
        std::memset(vol, 0, sizeof(HhoyuVolume));
        vol->error = copy_string(e.what());
        return vol;
    }
}

HhoyuVolume* itk_read_dicom_files(const char** file_paths, uint32_t file_count) {
    std::vector<std::string> paths;
    paths.reserve(file_count);
    for (uint32_t i = 0; i < file_count; ++i) {
        paths.push_back(std::string(file_paths[i]));
    }
    return read_volume_from_files(paths);
}

// ── Cleanup ──

void itk_free_volume(HhoyuVolume* vol) {
    if (!vol) return;
    delete[] vol->data;
    delete[] vol->error;
    delete vol;
}

void itk_free_scan_result(HhoyuScanResult* result) {
    if (!result) return;
    for (uint32_t i = 0; i < result->series_count; ++i) {
        auto& entry = result->series[i];
        if (entry.file_paths) {
            for (uint32_t j = 0; entry.file_paths[j] != nullptr; ++j)
                delete[] entry.file_paths[j];
            delete[] entry.file_paths;
        }
    }
    delete[] result->series;
    delete[] result->error;
    delete result;
}
