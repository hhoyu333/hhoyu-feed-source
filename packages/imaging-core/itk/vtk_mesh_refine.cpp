// HHOYU Native C++ Mesh Refinement
// VTK pipeline: CleanPolyData → FillHoles → Normals
// Called from Rust napi via FFI.

#include <vtkSmartPointer.h>
#include <vtkPolyData.h>
#include <vtkPoints.h>
#include <vtkCellArray.h>
#include <vtkCleanPolyData.h>
#include <vtkFillHolesFilter.h>
#include <vtkPolyDataNormals.h>
#include <vtkImageData.h>
#include <vtkUnsignedCharArray.h>
#include <vtkPointData.h>
#include <vtkMatrix3x3.h>
#include <vtkFlyingEdges3D.h>
#include <vtkTriangleFilter.h>
#include <vtkWindowedSincPolyDataFilter.h>

#include <cstring>
#include <algorithm>
#include <vector>
#include <chrono>

extern "C" {

struct RefineOptions {
    int clean;
    int fill_holes;
    double hole_size;
    int recompute_normals;
};

struct RefineMetrics {
    int points_before;
    int points_after;
    int polys_before;
    int polys_after;
    double bounds_before[6];
    double bounds_after[6];
    double clean_ms;
    double fill_holes_ms;
    double normals_ms;
    double total_ms;
    int error;
};

// Extract an editable uint8 labelmap into patient-space PolyData. The image
// direction/origin/spacing are assigned before FlyingEdges so output points
// remain in the same DICOM patient coordinate system as nerve canal points.
int vtk_extract_labelmap_mesh(
    const unsigned char* labels,
    const int dims[3],
    const double spacing[3],
    const double origin[3],
    const double direction[9],
    int segment_index,
    int smoothing_iterations,
    float** points_out,
    int** polys_out,
    int* points_out_count,
    int* polys_out_count,
    RefineMetrics* metrics
) {
    auto t0 = std::chrono::high_resolution_clock::now();
    std::memset(metrics, 0, sizeof(RefineMetrics));
    if (!labels || !dims || dims[0] < 2 || dims[1] < 2 || dims[2] < 2 || segment_index < 1 || segment_index > 255) return 1;
    try {
        auto image = vtkSmartPointer<vtkImageData>::New();
        image->SetDimensions(dims[0], dims[1], dims[2]);
        image->SetSpacing(spacing);
        image->SetOrigin(origin);
        auto matrix = vtkSmartPointer<vtkMatrix3x3>::New();
        for (int row = 0; row < 3; ++row) for (int col = 0; col < 3; ++col)
            matrix->SetElement(row, col, direction[row * 3 + col]);
        image->SetDirectionMatrix(matrix);

        const vtkIdType voxelCount = static_cast<vtkIdType>(dims[0]) * dims[1] * dims[2];
        auto scalars = vtkSmartPointer<vtkUnsignedCharArray>::New();
        scalars->SetNumberOfComponents(1);
        scalars->SetNumberOfTuples(voxelCount);
        // Binary mask isolates the requested segment from other edited labels.
        auto* mask = static_cast<unsigned char*>(scalars->GetVoidPointer(0));
        for (vtkIdType i = 0; i < voxelCount; ++i) mask[i] = labels[i] == segment_index ? 1 : 0;
        image->GetPointData()->SetScalars(scalars);

        auto surface = vtkSmartPointer<vtkFlyingEdges3D>::New();
        surface->SetInputData(image);
        surface->SetValue(0, 0.5);
        surface->ComputeNormalsOff();
        surface->Update();
        if (surface->GetOutput()->GetNumberOfPoints() == 0) return 2;

        auto triangles = vtkSmartPointer<vtkTriangleFilter>::New();
        triangles->SetInputConnection(surface->GetOutputPort());
        triangles->Update();
        vtkSmartPointer<vtkPolyData> polyData = triangles->GetOutput();
        metrics->points_before = polyData->GetNumberOfPoints();
        metrics->polys_before = polyData->GetNumberOfPolys();
        polyData->GetBounds(metrics->bounds_before);

        if (smoothing_iterations > 0) {
            auto smooth = vtkSmartPointer<vtkWindowedSincPolyDataFilter>::New();
            smooth->SetInputData(polyData);
            smooth->SetNumberOfIterations(std::min(50, smoothing_iterations));
            smooth->BoundarySmoothingOff();
            smooth->FeatureEdgeSmoothingOff();
            smooth->SetPassBand(0.02); // lower passBand => smoother surface (was 0.08, under-smoothed)
            smooth->NormalizeCoordinatesOn();
            smooth->Update();
            polyData = smooth->GetOutput();
        }

        auto normals = vtkSmartPointer<vtkPolyDataNormals>::New();
        normals->SetInputData(polyData);
        normals->ConsistencyOn();
        normals->AutoOrientNormalsOn();
        normals->SplittingOff();
        normals->Update();
        polyData = normals->GetOutput();

        metrics->points_after = polyData->GetNumberOfPoints();
        metrics->polys_after = polyData->GetNumberOfPolys();
        polyData->GetBounds(metrics->bounds_after);
        *points_out_count = metrics->points_after * 3;
        *points_out = static_cast<float*>(malloc(*points_out_count * sizeof(float)));
        for (int i = 0; i < metrics->points_after; ++i) {
            double point[3]; polyData->GetPoint(i, point);
            (*points_out)[i*3] = static_cast<float>(point[0]);
            (*points_out)[i*3+1] = static_cast<float>(point[1]);
            (*points_out)[i*3+2] = static_cast<float>(point[2]);
        }
        std::vector<int> cells;
        auto polys = polyData->GetPolys(); polys->InitTraversal();
        vtkIdType count; const vtkIdType* ids;
        while (polys->GetNextCell(count, ids)) {
            cells.push_back(static_cast<int>(count));
            for (vtkIdType j = 0; j < count; ++j) cells.push_back(static_cast<int>(ids[j]));
        }
        *polys_out_count = static_cast<int>(cells.size());
        *polys_out = static_cast<int*>(malloc(*polys_out_count * sizeof(int)));
        std::memcpy(*polys_out, cells.data(), *polys_out_count * sizeof(int));
        metrics->total_ms = std::chrono::duration<double, std::milli>(std::chrono::high_resolution_clock::now() - t0).count();
        return 0;
    } catch (...) { metrics->error = 1; return 3; }
}

// Main entry point.
// points_in: flat float array [x0,y0,z0, x1,y1,z1, ...]
// polys_in: flat int array [n,i0,i1,i2, n,i0,i1,i2, ...] (VTK.js format)
// On success: *points_out and *polys_out are allocated with malloc, caller must free.
// Returns 0 on success, non-zero on error.
int vtk_refine_mesh_polydata(
    const float* points_in,
    const int* polys_in,
    int point_count,       // number of float entries in points_in
    int polys_length,      // number of int entries in polys_in
    RefineOptions options,
    float** points_out,
    int** polys_out,
    int* points_out_count,
    int* polys_out_count,
    RefineMetrics* metrics
) {
    auto t0 = std::chrono::high_resolution_clock::now();
    std::memset(metrics, 0, sizeof(RefineMetrics));

    try {
        // --- Build vtkPolyData from raw arrays ---
        auto pts = vtkSmartPointer<vtkPoints>::New();
        pts->SetNumberOfPoints(point_count / 3);
        for (int i = 0; i < point_count / 3; i++) {
            pts->SetPoint(i, points_in[i*3], points_in[i*3+1], points_in[i*3+2]);
        }

        auto cells = vtkSmartPointer<vtkCellArray>::New();
        int idx = 0;
        while (idx < polys_length) {
            int n = polys_in[idx];
            if (n < 3 || idx + n >= polys_length) break;
            cells->InsertNextCell(n);
            for (int j = 0; j < n; j++) {
                cells->InsertCellPoint(polys_in[idx + 1 + j]);
            }
            idx += n + 1;
        }

        auto polyData = vtkSmartPointer<vtkPolyData>::New();
        polyData->SetPoints(pts);
        polyData->SetPolys(cells);

        polyData->GetBounds(metrics->bounds_before);
        metrics->points_before = pts->GetNumberOfPoints();
        metrics->polys_before = cells->GetNumberOfCells();

        // --- Phase 1: vtkCleanPolyData ---
        auto cleanT0 = std::chrono::high_resolution_clock::now();
        if (options.clean) {
            auto cleaner = vtkSmartPointer<vtkCleanPolyData>::New();
            cleaner->SetInputData(polyData);
            cleaner->Update();
            polyData = cleaner->GetOutput();
        }
        metrics->clean_ms = std::chrono::duration<double, std::milli>(
            std::chrono::high_resolution_clock::now() - cleanT0).count();

        // --- Phase 2: vtkFillHolesFilter ---
        auto fillT0 = std::chrono::high_resolution_clock::now();
        if (options.fill_holes) {
            auto fillHoles = vtkSmartPointer<vtkFillHolesFilter>::New();
            fillHoles->SetInputData(polyData);
            fillHoles->SetHoleSize(options.hole_size > 0 ? options.hole_size : 2.0);
            fillHoles->Update();
            polyData = fillHoles->GetOutput();
        }
        metrics->fill_holes_ms = std::chrono::duration<double, std::milli>(
            std::chrono::high_resolution_clock::now() - fillT0).count();

        // --- Phase 3: vtkPolyDataNormals ---
        auto normT0 = std::chrono::high_resolution_clock::now();
        if (options.recompute_normals) {
            auto normals = vtkSmartPointer<vtkPolyDataNormals>::New();
            normals->SetInputData(polyData);
            normals->SetComputePointNormals(true);
            normals->SetComputeCellNormals(false);
            normals->SetConsistency(true);
            normals->SetAutoOrientNormals(true);
            normals->SetSplitting(true);
            normals->SetFeatureAngle(45.0);
            normals->Update();
            polyData = normals->GetOutput();
        }
        metrics->normals_ms = std::chrono::duration<double, std::milli>(
            std::chrono::high_resolution_clock::now() - normT0).count();

        // --- Extract output ---
        polyData->GetBounds(metrics->bounds_after);
        metrics->points_after = polyData->GetNumberOfPoints();
        metrics->polys_after = polyData->GetNumberOfCells();

        // Points: flat float array [x0,y0,z0, ...]
        int outPtCount = polyData->GetNumberOfPoints();
        *points_out_count = outPtCount * 3;
        *points_out = (float*)malloc(*points_out_count * sizeof(float));
        for (int i = 0; i < outPtCount; i++) {
            double pt[3];
            polyData->GetPoint(i, pt);
            (*points_out)[i*3] = (float)pt[0];
            (*points_out)[i*3+1] = (float)pt[1];
            (*points_out)[i*3+2] = (float)pt[2];
        }

        // Polys: flat int array [n,i0,i1,i2, ...]
        auto outPolys = polyData->GetPolys();
        outPolys->InitTraversal();
        std::vector<int> polyBuf;
        vtkIdType npts;
        const vtkIdType* cellPts;
        while (outPolys->GetNextCell(npts, cellPts)) {
            polyBuf.push_back((int)npts);
            for (vtkIdType j = 0; j < npts; j++) {
                polyBuf.push_back((int)cellPts[j]);
            }
        }
        *polys_out_count = (int)polyBuf.size();
        *polys_out = (int*)malloc(*polys_out_count * sizeof(int));
        std::memcpy(*polys_out, polyBuf.data(), *polys_out_count * sizeof(int));

        metrics->total_ms = std::chrono::duration<double, std::milli>(
            std::chrono::high_resolution_clock::now() - t0).count();
        metrics->error = 0;
        return 0;
    } catch (const std::exception& e) {
        metrics->error = 1;
        return 1;
    } catch (...) {
        metrics->error = 2;
        return 2;
    }
}

// Free memory allocated by vtk_refine_mesh_polydata.
void vtk_free_refine_result(float* points, int* polys) {
    free(points);
    free(polys);
}

} // extern "C"
