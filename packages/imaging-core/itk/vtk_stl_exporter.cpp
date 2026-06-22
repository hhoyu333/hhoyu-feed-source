#include "vtk_stl_exporter.hpp"

#include <algorithm>
#include <cstring>
#include <string>

#include <vtkCleanPolyData.h>
#include <vtkDecimatePro.h>
#include <vtkFlyingEdges3D.h>
#include <vtkImageData.h>
#include <vtkMatrix3x3.h>
#include <vtkNew.h>
#include <vtkPointData.h>
#include <vtkPolyData.h>
#include <vtkPolyDataNormals.h>
#include <vtkSTLWriter.h>
#include <vtkShortArray.h>
#include <vtkTriangleFilter.h>
#include <vtkWindowedSincPolyDataFilter.h>

namespace {

void set_error(char* error_buffer, int error_buffer_len, const std::string& message) {
    if (!error_buffer || error_buffer_len <= 0) return;
    const auto count = std::min(static_cast<int>(message.size()), error_buffer_len - 1);
    std::memcpy(error_buffer, message.c_str(), count);
    error_buffer[count] = '\0';
}

bool valid_inputs(
    const int16_t* data,
    const int dims[3],
    const double spacing[3],
    const double direction[9],
    const char* output_path
) {
    if (!data || !dims || !spacing || !direction || !output_path || output_path[0] == '\0') return false;
    if (dims[0] < 2 || dims[1] < 2 || dims[2] < 2) return false;
    if (spacing[0] <= 0.0 || spacing[1] <= 0.0 || spacing[2] <= 0.0) return false;
    return true;
}

} // namespace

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
) {
    if (point_count) *point_count = 0;
    if (triangle_count) *triangle_count = 0;
    if (!valid_inputs(data, dims, spacing, direction, output_path)) {
        set_error(error_buffer, error_buffer_len, "Invalid volume or output path for STL export");
        return 1;
    }

    try {
        vtkNew<vtkImageData> image;
        image->SetDimensions(dims[0], dims[1], dims[2]);
        image->SetSpacing(spacing[0], spacing[1], spacing[2]);
        image->SetOrigin(origin[0], origin[1], origin[2]);

        vtkNew<vtkMatrix3x3> matrix;
        for (int row = 0; row < 3; ++row) {
            for (int col = 0; col < 3; ++col) {
                matrix->SetElement(row, col, direction[row * 3 + col]);
            }
        }
        image->SetDirectionMatrix(matrix);

        vtkNew<vtkShortArray> scalars;
        scalars->SetName("CBCT");
        const auto voxel_count = static_cast<vtkIdType>(dims[0]) * dims[1] * dims[2];
        scalars->SetNumberOfComponents(1);
        scalars->SetNumberOfTuples(voxel_count);
        std::memcpy(scalars->GetVoidPointer(0), data, static_cast<size_t>(voxel_count) * sizeof(int16_t));
        image->GetPointData()->SetScalars(scalars);

        vtkNew<vtkFlyingEdges3D> surface;
        surface->SetInputData(image);
        surface->SetValue(0, threshold);
        surface->ComputeNormalsOff();
        surface->ComputeGradientsOff();
        surface->Update();

        vtkNew<vtkCleanPolyData> clean;
        clean->SetInputConnection(surface->GetOutputPort());
        clean->PointMergingOn();
        clean->Update();

        vtkNew<vtkTriangleFilter> triangles;
        triangles->SetInputConnection(clean->GetOutputPort());
        triangles->Update();

        vtkAlgorithmOutput* mesh_port = triangles->GetOutputPort();
        vtkNew<vtkWindowedSincPolyDataFilter> smooth;
        const int iterations = std::clamp(smoothing_iterations, 0, 50);
        if (iterations > 0) {
            smooth->SetInputConnection(mesh_port);
            smooth->SetNumberOfIterations(iterations);
            smooth->BoundarySmoothingOff();
            smooth->FeatureEdgeSmoothingOff();
            smooth->SetFeatureAngle(120.0);
            smooth->SetPassBand(0.08);
            smooth->NonManifoldSmoothingOn();
            smooth->NormalizeCoordinatesOn();
            smooth->Update();
            mesh_port = smooth->GetOutputPort();
        }

        vtkNew<vtkDecimatePro> decimate;
        const double reduction = std::clamp(decimation_reduction, 0.0, 0.75);
        if (reduction > 0.0) {
            decimate->SetInputConnection(mesh_port);
            decimate->SetTargetReduction(reduction);
            decimate->PreserveTopologyOn();
            decimate->BoundaryVertexDeletionOff();
            decimate->Update();
            mesh_port = decimate->GetOutputPort();
        }

        vtkNew<vtkPolyDataNormals> normals;
        normals->SetInputConnection(mesh_port);
        normals->ConsistencyOn();
        normals->AutoOrientNormalsOn();
        normals->SplittingOff();
        normals->Update();

        vtkPolyData* output = normals->GetOutput();
        if (!output || output->GetNumberOfPoints() <= 0 || output->GetNumberOfPolys() <= 0) {
            set_error(error_buffer, error_buffer_len, "No surface was generated. Try lowering the threshold or segmenting first.");
            return 2;
        }

        vtkNew<vtkSTLWriter> writer;
        writer->SetFileName(output_path);
        writer->SetInputData(output);
        writer->SetFileTypeToBinary();
        writer->Write();

        if (point_count) *point_count = static_cast<int>(std::min<vtkIdType>(output->GetNumberOfPoints(), INT32_MAX));
        if (triangle_count) *triangle_count = static_cast<int>(std::min<vtkIdType>(output->GetNumberOfPolys(), INT32_MAX));
        return 0;
    } catch (const std::exception& e) {
        set_error(error_buffer, error_buffer_len, e.what());
        return 3;
    } catch (...) {
        set_error(error_buffer, error_buffer_len, "Unknown VTK STL export error");
        return 4;
    }
}

} // extern "C"
