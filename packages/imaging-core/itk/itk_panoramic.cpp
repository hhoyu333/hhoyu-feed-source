// itk_panoramic.cpp - Patient-space curved planar reconstruction for dental CBCT.

#include "itk_panoramic.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>
#include <vector>

namespace {

char* copy_error(const char* message) {
    const auto size = std::strlen(message) + 1;
    auto* result = new char[size];
    std::memcpy(result, message, size);
    return result;
}

HhoyuPoint3D voxel_to_patient(
    double x, double y, double z,
    const double spacing[3], const double origin[3], const double direction[9]
) {
    const double scaled[3] = {x * spacing[0], y * spacing[1], z * spacing[2]};
    return {
        origin[0] + direction[0] * scaled[0] + direction[1] * scaled[1] + direction[2] * scaled[2],
        origin[1] + direction[3] * scaled[0] + direction[4] * scaled[1] + direction[5] * scaled[2],
        origin[2] + direction[6] * scaled[0] + direction[7] * scaled[1] + direction[8] * scaled[2],
    };
}

bool patient_to_voxel(
    const HhoyuPoint3D& point,
    const double spacing[3], const double origin[3], const double direction[9],
    double output[3]
) {
    const double det =
        direction[0] * (direction[4] * direction[8] - direction[5] * direction[7])
        - direction[1] * (direction[3] * direction[8] - direction[5] * direction[6])
        + direction[2] * (direction[3] * direction[7] - direction[4] * direction[6]);
    if (std::abs(det) < 1e-12) return false;
    const double inv_det = 1.0 / det;
    const double inverse[9] = {
        (direction[4] * direction[8] - direction[5] * direction[7]) * inv_det,
        (direction[2] * direction[7] - direction[1] * direction[8]) * inv_det,
        (direction[1] * direction[5] - direction[2] * direction[4]) * inv_det,
        (direction[5] * direction[6] - direction[3] * direction[8]) * inv_det,
        (direction[0] * direction[8] - direction[2] * direction[6]) * inv_det,
        (direction[2] * direction[3] - direction[0] * direction[5]) * inv_det,
        (direction[3] * direction[7] - direction[4] * direction[6]) * inv_det,
        (direction[1] * direction[6] - direction[0] * direction[7]) * inv_det,
        (direction[0] * direction[4] - direction[1] * direction[3]) * inv_det,
    };
    const double offset[3] = {
        point.x - origin[0], point.y - origin[1], point.z - origin[2],
    };
    for (int row = 0; row < 3; ++row) {
        output[row] = (
            inverse[row * 3] * offset[0]
            + inverse[row * 3 + 1] * offset[1]
            + inverse[row * 3 + 2] * offset[2]
        ) / spacing[row];
    }
    return true;
}

double sample_trilinear(const int16_t* data, const int dims[3], double x, double y, double z) {
    x = std::clamp(x, 0.0, static_cast<double>(dims[0] - 1));
    y = std::clamp(y, 0.0, static_cast<double>(dims[1] - 1));
    z = std::clamp(z, 0.0, static_cast<double>(dims[2] - 1));
    const int x0 = static_cast<int>(std::floor(x));
    const int y0 = static_cast<int>(std::floor(y));
    const int z0 = static_cast<int>(std::floor(z));
    const int x1 = std::min(x0 + 1, dims[0] - 1);
    const int y1 = std::min(y0 + 1, dims[1] - 1);
    const int z1 = std::min(z0 + 1, dims[2] - 1);
    const double xd = x - x0;
    const double yd = y - y0;
    const double zd = z - z0;
    const auto at = [&](int xi, int yi, int zi) {
        return static_cast<double>(data[zi * dims[0] * dims[1] + yi * dims[0] + xi]);
    };
    const double c00 = at(x0, y0, z0) * (1.0 - xd) + at(x1, y0, z0) * xd;
    const double c10 = at(x0, y1, z0) * (1.0 - xd) + at(x1, y1, z0) * xd;
    const double c01 = at(x0, y0, z1) * (1.0 - xd) + at(x1, y0, z1) * xd;
    const double c11 = at(x0, y1, z1) * (1.0 - xd) + at(x1, y1, z1) * xd;
    return (c00 * (1.0 - yd) + c10 * yd) * (1.0 - zd)
        + (c01 * (1.0 - yd) + c11 * yd) * zd;
}

uint8_t bone_window(double value) {
    constexpr double low = -600.0;
    constexpr double high = 1400.0;
    return static_cast<uint8_t>(std::round(std::clamp((value - low) / (high - low), 0.0, 1.0) * 255.0));
}

constexpr int ARCH_POINT_COUNT = 161;
constexpr double ARCH_HALF_ANGLE = 1.28;

struct ArchVoxelPoint {
    double x;
    double y;
    double z;
};

ArchVoxelPoint geometric_arch_voxel(const int dims[3], int index) {
    const double center_x = (dims[0] - 1) * 0.5;
    const double center_y = (dims[1] - 1) * 0.34;
    const double center_z = (dims[2] - 1) * 0.5;
    const double radius_x = (dims[0] - 1) * 0.38;
    const double radius_y = (dims[1] - 1) * 0.33;
    const double t = -ARCH_HALF_ANGLE + (2.0 * ARCH_HALF_ANGLE * index / (ARCH_POINT_COUNT - 1));
    return {
        center_x + radius_x * std::sin(t),
        center_y + radius_y * (1.0 - std::cos(t)),
        center_z,
    };
}

std::vector<int16_t> axial_high_density_projection(const int16_t* data, const int dims[3]) {
    const int slice_stride = std::max(1, dims[2] / 180);
    const int first_slice = std::max(0, static_cast<int>(std::floor((dims[2] - 1) * 0.12)));
    const int last_slice = std::min(dims[2] - 1, static_cast<int>(std::ceil((dims[2] - 1) * 0.88)));
    std::vector<int16_t> projection(static_cast<size_t>(dims[0]) * dims[1], std::numeric_limits<int16_t>::min());
    for (int z = first_slice; z <= last_slice; z += slice_stride) {
        const auto* slice = data + static_cast<size_t>(z) * dims[0] * dims[1];
        for (size_t index = 0; index < projection.size(); ++index) {
            projection[index] = std::max(projection[index], slice[index]);
        }
    }
    return projection;
}

double projection_percentile(const std::vector<int16_t>& projection, const int dims[3], double percentile) {
    std::vector<int16_t> samples;
    samples.reserve(static_cast<size_t>(dims[0] / 4 + 1) * (dims[1] / 4 + 1));
    for (int y = dims[1] / 12; y < dims[1] * 10 / 12; y += 4) {
        for (int x = dims[0] / 12; x < dims[0] * 11 / 12; x += 4) {
            samples.push_back(projection[static_cast<size_t>(y) * dims[0] + x]);
        }
    }
    if (samples.empty()) return 0.0;
    const size_t index = std::min(samples.size() - 1, static_cast<size_t>(samples.size() * percentile));
    std::nth_element(samples.begin(), samples.begin() + index, samples.end());
    return samples[index];
}

double local_projection_response(
    const std::vector<int16_t>& projection,
    const int dims[3],
    double x,
    double y,
    int neighborhood_radius,
    double threshold
) {
    const int center_x = static_cast<int>(std::round(x));
    const int center_y = static_cast<int>(std::round(y));
    if (center_x < neighborhood_radius || center_x >= dims[0] - neighborhood_radius
        || center_y < neighborhood_radius || center_y >= dims[1] - neighborhood_radius) {
        return 0.0;
    }
    double response = 0.0;
    int samples = 0;
    for (int dy = -neighborhood_radius; dy <= neighborhood_radius; ++dy) {
        for (int dx = -neighborhood_radius; dx <= neighborhood_radius; ++dx) {
            const double value = projection[static_cast<size_t>(center_y + dy) * dims[0] + center_x + dx];
            response += std::clamp(value - threshold, 0.0, 2400.0);
            ++samples;
        }
    }
    return response / std::max(1, samples);
}

bool image_assisted_arch(
    const int16_t* data,
    const int dims[3],
    const double spacing[3],
    std::vector<ArchVoxelPoint>& points,
    double& confidence
) {
    const auto projection = axial_high_density_projection(data, dims);
    const double threshold = projection_percentile(projection, dims, 0.68);
    const double upper = projection_percentile(projection, dims, 0.90);
    const double contrast = upper - threshold;
    const double xy_spacing = std::max(0.05, std::min(spacing[0], spacing[1]));
    const int search_radius = std::clamp(static_cast<int>(std::round(10.0 / xy_spacing)), 8, 48);
    const int candidate_count = search_radius * 2 + 1;
    const int neighborhood_radius = std::clamp(static_cast<int>(std::round(1.0 / xy_spacing)), 1, 5);
    const double response_scale = std::max(120.0, contrast * 0.45);
    const double prior_penalty = 0.035;
    const double continuity_penalty = 0.13;

    std::vector<ArchVoxelPoint> priors(ARCH_POINT_COUNT);
    std::vector<double> responses(static_cast<size_t>(ARCH_POINT_COUNT) * candidate_count);
    std::vector<double> costs(static_cast<size_t>(ARCH_POINT_COUNT) * candidate_count, -std::numeric_limits<double>::infinity());
    std::vector<int> parents(static_cast<size_t>(ARCH_POINT_COUNT) * candidate_count, -1);

    for (int index = 0; index < ARCH_POINT_COUNT; ++index) {
        priors[index] = geometric_arch_voxel(dims, index);
        const auto previous = geometric_arch_voxel(dims, std::max(0, index - 1));
        const auto next = geometric_arch_voxel(dims, std::min(ARCH_POINT_COUNT - 1, index + 1));
        const double tangent_x = next.x - previous.x;
        const double tangent_y = next.y - previous.y;
        const double tangent_length = std::max(1e-12, std::sqrt(tangent_x * tangent_x + tangent_y * tangent_y));
        const double normal_x = -tangent_y / tangent_length;
        const double normal_y = tangent_x / tangent_length;
        for (int candidate = 0; candidate < candidate_count; ++candidate) {
            const int offset = candidate - search_radius;
            responses[static_cast<size_t>(index) * candidate_count + candidate] = local_projection_response(
                projection, dims,
                priors[index].x + normal_x * offset,
                priors[index].y + normal_y * offset,
                neighborhood_radius, threshold
            );
        }
    }

    for (int candidate = 0; candidate < candidate_count; ++candidate) {
        const int offset = candidate - search_radius;
        costs[candidate] = responses[candidate] / response_scale - std::abs(offset) * prior_penalty;
    }
    for (int index = 1; index < ARCH_POINT_COUNT; ++index) {
        for (int candidate = 0; candidate < candidate_count; ++candidate) {
            const int offset = candidate - search_radius;
            const auto flat = static_cast<size_t>(index) * candidate_count + candidate;
            const double local = responses[flat] / response_scale - std::abs(offset) * prior_penalty;
            for (int previous = std::max(0, candidate - 5); previous <= std::min(candidate_count - 1, candidate + 5); ++previous) {
                const auto previous_flat = static_cast<size_t>(index - 1) * candidate_count + previous;
                const double score = costs[previous_flat] + local - std::abs(candidate - previous) * continuity_penalty;
                if (score > costs[flat]) {
                    costs[flat] = score;
                    parents[flat] = previous;
                }
            }
        }
    }

    int best_candidate = 0;
    for (int candidate = 1; candidate < candidate_count; ++candidate) {
        if (costs[static_cast<size_t>(ARCH_POINT_COUNT - 1) * candidate_count + candidate]
            > costs[static_cast<size_t>(ARCH_POINT_COUNT - 1) * candidate_count + best_candidate]) {
            best_candidate = candidate;
        }
    }

    std::vector<int> selected(ARCH_POINT_COUNT);
    selected.back() = best_candidate;
    for (int index = ARCH_POINT_COUNT - 1; index > 0; --index) {
        selected[index - 1] = std::max(0, parents[static_cast<size_t>(index) * candidate_count + selected[index]]);
    }

    int responsive_points = 0;
    double response_sum = 0.0;
    points.resize(ARCH_POINT_COUNT);
    for (int index = 0; index < ARCH_POINT_COUNT; ++index) {
        const auto previous = geometric_arch_voxel(dims, std::max(0, index - 1));
        const auto next = geometric_arch_voxel(dims, std::min(ARCH_POINT_COUNT - 1, index + 1));
        const double tangent_x = next.x - previous.x;
        const double tangent_y = next.y - previous.y;
        const double tangent_length = std::max(1e-12, std::sqrt(tangent_x * tangent_x + tangent_y * tangent_y));
        const double normal_x = -tangent_y / tangent_length;
        const double normal_y = tangent_x / tangent_length;
        const int offset = selected[index] - search_radius;
        const double response = responses[static_cast<size_t>(index) * candidate_count + selected[index]];
        response_sum += response;
        if (response > response_scale * 0.45) ++responsive_points;
        points[index] = {
            priors[index].x + normal_x * offset,
            priors[index].y + normal_y * offset,
            priors[index].z,
        };
    }

    const double responsive_ratio = static_cast<double>(responsive_points) / ARCH_POINT_COUNT;
    const double average_response = response_sum / ARCH_POINT_COUNT;
    confidence = std::clamp(responsive_ratio * 0.72 + std::min(1.0, average_response / (response_scale * 1.8)) * 0.28, 0.0, 1.0);
    return contrast >= 80.0 && responsive_ratio >= 0.52 && confidence >= 0.55;
}

} // namespace

extern "C" {

HhoyuArchCurve* itk_detect_arch_curve(
    const int16_t* data,
    const int dims[3],
    const double spacing[3],
    const double origin[3],
    const double direction[9]
) {
    auto* curve = new HhoyuArchCurve{};
    if (!data || !dims || !spacing || !origin || !direction || dims[0] < 2 || dims[1] < 2 || dims[2] < 2) {
        curve->error = copy_error("Invalid volume for panoramic arch initialization");
        return curve;
    }

    std::vector<ArchVoxelPoint> proposal;
    double confidence = 0.0;
    curve->used_image_assistance = image_assisted_arch(data, dims, spacing, proposal, confidence) ? 1 : 0;
    curve->confidence = curve->used_image_assistance ? confidence : 0.0;
    curve->points = new HhoyuPoint3D[ARCH_POINT_COUNT];
    curve->count = ARCH_POINT_COUNT;
    for (int index = 0; index < ARCH_POINT_COUNT; ++index) {
        const auto point = curve->used_image_assistance ? proposal[index] : geometric_arch_voxel(dims, index);
        curve->points[index] = voxel_to_patient(point.x, point.y, point.z, spacing, origin, direction);
    }
    return curve;
}

HhoyuPanoramicImage* itk_compute_panoramic(
    const int16_t* data,
    const int dims[3],
    const double spacing[3],
    const double origin[3],
    const double direction[9],
    const HhoyuPoint3D* curve,
    int curve_count,
    int strip_width,
    double surface_offset_mm,
    double cross_section_line_angle_deg,
    int output_height,
    int projection_mode
) {
    auto* image = new HhoyuPanoramicImage{};
    if (!data || !dims || !spacing || !origin || !direction || !curve || curve_count < 2) {
        image->error = copy_error("Invalid inputs for panoramic reconstruction");
        return image;
    }
    const int height = output_height > 0 ? output_height : dims[2];
    const int slab_samples = std::max(1, strip_width);
    std::vector<double> source_curve_voxels(static_cast<size_t>(curve_count) * 3);
    std::vector<double> cumulative_length(static_cast<size_t>(curve_count), 0.0);
    for (int index = 0; index < curve_count; ++index) {
        if (!patient_to_voxel(curve[index], spacing, origin, direction, &source_curve_voxels[index * 3])) {
            image->error = copy_error("Volume direction matrix is not invertible");
            return image;
        }
        if (index > 0) {
            const double dx = curve[index].x - curve[index - 1].x;
            const double dy = curve[index].y - curve[index - 1].y;
            const double dz = curve[index].z - curve[index - 1].z;
            cumulative_length[index] = cumulative_length[index - 1] + std::sqrt(dx * dx + dy * dy + dz * dz);
        }
    }

    image->arch_length_mm = cumulative_length.back();
    const double horizontal_spacing = std::max(0.1, std::min(spacing[0], spacing[1]));
    const int width = std::clamp(static_cast<int>(std::ceil(image->arch_length_mm / horizontal_spacing)) + 1, 256, 1024);
    std::vector<double> curve_voxels(static_cast<size_t>(width) * 3);
    std::vector<HhoyuPoint3D> curve_patient(static_cast<size_t>(width));
    for (int output_x = 0; output_x < width; ++output_x) {
        const double target_length = image->arch_length_mm * output_x / std::max(1, width - 1);
        const auto upper = std::lower_bound(cumulative_length.begin(), cumulative_length.end(), target_length);
        const int upper_index = std::min(static_cast<int>(upper - cumulative_length.begin()), curve_count - 1);
        const int lower_index = std::max(0, upper_index - 1);
        const double segment_length = cumulative_length[upper_index] - cumulative_length[lower_index];
        const double ratio = segment_length > 1e-12
            ? (target_length - cumulative_length[lower_index]) / segment_length
            : 0.0;
        for (int axis = 0; axis < 3; ++axis) {
            curve_voxels[output_x * 3 + axis] =
                source_curve_voxels[lower_index * 3 + axis] * (1.0 - ratio)
                + source_curve_voxels[upper_index * 3 + axis] * ratio;
        }
        curve_patient[output_x] = {
            curve[lower_index].x * (1.0 - ratio) + curve[upper_index].x * ratio,
            curve[lower_index].y * (1.0 - ratio) + curve[upper_index].y * ratio,
            curve[lower_index].z * (1.0 - ratio) + curve[upper_index].z * ratio,
        };
    }

    image->width = width;
    image->height = height;
    image->data = new uint8_t[static_cast<size_t>(width) * height * 4];
    image->pixel_width_mm = image->arch_length_mm / (width - 1);
    image->pixel_height_mm = (dims[2] - 1) * spacing[2] / std::max(1, height - 1);
    image->slice_range_min = voxel_to_patient(0.0, 0.0, 0.0, spacing, origin, direction).z;
    image->slice_range_max = voxel_to_patient(0.0, 0.0, dims[2] - 1.0, spacing, origin, direction).z;
    const bool increasing_z_is_superior = image->slice_range_max > image->slice_range_min;
    const double line_angle_rad = cross_section_line_angle_deg * 3.14159265358979323846 / 180.0;
    const double line_sin = std::sin(line_angle_rad);
    const double line_cos = std::cos(line_angle_rad);
    const double z_center = (dims[2] - 1.0) * 0.5;

    for (int x = 0; x < width; ++x) {
        const int previous = std::max(0, x - 1);
        const int next = std::min(width - 1, x + 1);
        double tangent_x = curve_patient[next].x - curve_patient[previous].x;
        double tangent_y = curve_patient[next].y - curve_patient[previous].y;
        const double tangent_length = std::max(1e-12, std::sqrt(tangent_x * tangent_x + tangent_y * tangent_y));
        const double normal_x = -tangent_y / tangent_length;
        const double normal_y = tangent_x / tangent_length;
        for (int y = 0; y < height; ++y) {
            const double display_z = (dims[2] - 1.0) * y / std::max(1, height - 1);
            const double z = increasing_z_is_superior ? dims[2] - 1.0 - display_z : display_z;
            double projection = projection_mode == 1 ? 0.0 : -std::numeric_limits<double>::infinity();
            for (int slab = 0; slab < slab_samples; ++slab) {
                const double slab_offset_mm = slab_samples == 1
                    ? 0.0
                    : (slab - (slab_samples - 1) * 0.5) * horizontal_spacing;
                const double height_offset_mm = (z - z_center) * spacing[2];
                const double normal_offset_mm = surface_offset_mm + slab_offset_mm + height_offset_mm * line_sin;
                const double sample_z = z_center + (z - z_center) * line_cos;
                const HhoyuPoint3D sample_patient = {
                    curve_patient[x].x + normal_x * normal_offset_mm,
                    curve_patient[x].y + normal_y * normal_offset_mm,
                    curve_patient[x].z,
                };
                double sample_voxel[3] = { curve_voxels[x * 3], curve_voxels[x * 3 + 1], curve_voxels[x * 3 + 2] };
                patient_to_voxel(sample_patient, spacing, origin, direction, sample_voxel);
                const double sample = sample_trilinear(
                    data, dims,
                    sample_voxel[0],
                    sample_voxel[1],
                    sample_z
                );
                projection = projection_mode == 1 ? projection + sample : std::max(projection, sample);
            }
            if (projection_mode == 1) projection /= slab_samples;
            const uint8_t gray = bone_window(projection);
            const auto output = (static_cast<size_t>(y) * width + x) * 4;
            image->data[output] = gray;
            image->data[output + 1] = gray;
            image->data[output + 2] = gray;
            image->data[output + 3] = 255;
        }
    }
    return image;
}

void itk_free_arch_curve(HhoyuArchCurve* curve) {
    if (!curve) return;
    delete[] curve->points;
    delete[] curve->error;
    delete curve;
}

void itk_free_panoramic(HhoyuPanoramicImage* image) {
    if (!image) return;
    delete[] image->data;
    delete[] image->error;
    delete image;
}

} // extern "C"
