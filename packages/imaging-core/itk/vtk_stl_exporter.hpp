#ifndef HHOYU_VTK_STL_EXPORTER_HPP
#define HHOYU_VTK_STL_EXPORTER_HPP

#include <cstdint>

extern "C" {

int vtk_export_threshold_stl(
    const int16_t* data,
    const int dims[3],
    const double spacing[3],
    const double origin[3],
    const double direction[9],
    double threshold,
    int smoothing_iterations,
    double decimation_reduction,
    const char* output_path,
    int* point_count,
    int* triangle_count,
    char* error_buffer,
    int error_buffer_len
);

}

#endif // HHOYU_VTK_STL_EXPORTER_HPP
