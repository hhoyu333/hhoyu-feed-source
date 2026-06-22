// HHOYU VTK Multi-Viewport CBCT Renderer — Complete Imaging Core
//
// Replaces Cornerstone3D with native VTK C++ GPU rendering.
// Handles: 2D stack scrolling, MPR (3 orthogonal + 3D ref), volume 3D,
//          clipping/internal observation, panoramic projection, nerve canal overlay.
//
// Architecture:
//   Single offscreen vtkRenderWindow with up to 4 vtkRenderers arranged in a grid.
//   All image data comes from a single vtkImageData (3D volume).
//   Frames rendered to RGBA buffer, sent to Electron via IPC.

#include <vtkActor.h>
#include <vtkActor2D.h>
#include <vtkAutoInit.h>
VTK_MODULE_INIT(vtkRenderingVolumeOpenGL2)
VTK_MODULE_INIT(vtkRenderingOpenGL2)

#include <vtkCamera.h>
#include <vtkCellArray.h>
#include <vtkColorTransferFunction.h>
#include <vtkGPUVolumeRayCastMapper.h>
#include <vtkImageActor.h>
#include <vtkImageData.h>
#include <vtkImageMapToWindowLevelColors.h>
#include <vtkImageReslice.h>
#include <vtkImageSliceMapper.h>
#include <vtkInteractorStyleImage.h>
#include <vtkInteractorStyleTrackballCamera.h>
#include <vtkNew.h>
#include <vtkPiecewiseFunction.h>
#include <vtkPlane.h>
#include <vtkPoints.h>
#include <vtkPolyData.h>
#include <vtkPolyDataMapper.h>
#include <vtkPolyLine.h>
#include <vtkProperty.h>
#include <vtkRenderWindow.h>
#include <vtkRenderer.h>
#include <vtkRendererCollection.h>
#include <vtkSmartPointer.h>
#include <vtkSphereSource.h>
#include <vtkTextActor.h>
#include <vtkTextProperty.h>
#include <vtkTubeFilter.h>
#include <vtkVolume.h>
#include <vtkVolumeProperty.h>
#include <vtkWindowToImageFilter.h>
#include <vtkGenericOpenGLRenderWindow.h>
#include <vtkLineSource.h>
#include <vtkAppendPolyData.h>

#include <cstdint>
#include <cstring>
#include <algorithm>
#include <mutex>
#include <vector>
#include <string>
#include <cmath>

// ═══════════════════════════════════════════
// Mode enum
// ═══════════════════════════════════════════
enum class ViewerMode : int {
    STACK_AXIAL   = 0,  // Single axial slice, scrollable
    MPR           = 1,  // 4-pane: axial + coronal + sagittal + 3D ref
    VOLUME_3D     = 2,  // Full 3D volume rendering (no clipping)
    VOLUME_CLIP   = 3,  // 3D volume with clipping plane (internal observation)
    PANORAMIC     = 4,  // Coronal projection (panoramic-like)
    NERVE_CANAL   = 5,  // Axial slices with nerve canal overlay
};

// ═══════════════════════════════════════════
// Global state (single instance, mutex-protected)
// ═══════════════════════════════════════════
namespace {
    std::mutex g_mutex;

    // Render window
    vtkSmartPointer<vtkRenderWindow> g_renWin;

    // Volume data
    vtkSmartPointer<vtkImageData> g_volumeData;
    int    g_dims[3]   = {0, 0, 0};
    double g_spacing[3] = {1.0, 1.0, 1.0};
    double g_origin[3] = {0.0, 0.0, 0.0};
    double g_direction[9] = {1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0};
    short  g_dataMin = 0;
    short  g_dataMax = 4095;

    // Mode & state
    ViewerMode g_mode = ViewerMode::STACK_AXIAL;
    int g_width  = 800;
    int g_height = 600;
    bool g_initialized = false;
    bool g_volumeLoaded = false;

    // Slice indices
    int g_axialIdx    = 0;
    int g_coronalIdx  = 0;
    int g_sagittalIdx = 0;

    // Window/Level
    double g_window = 2000.0;  // bone window width
    double g_level  = 400.0;   // bone window center

    // 3D view camera
    double g_3dPos[3]   = {0, -400, 0};
    double g_3dFocal[3] = {0, 0, 0};
    double g_3dUp[3]    = {0, 0, 1};

    // Clipping plane
    bool   g_clipActive = false;
    double g_clipOrigin[3] = {0, 0, 0};
    double g_clipNormal[3] = {0, 1, 0};

    // Transfer function preset
    int g_preset = 0;  // 0=bone

    // Nerve canal points
    struct CanalPoint { double x, y, z; };
    struct CanalModel {
        std::vector<CanalPoint> points;
        double radius = 1.5;
        bool visible = true;
        bool showControlPoints = true;
    };
    CanalModel g_canalLeft;
    CanalModel g_canalRight;
    int g_canalActiveSide = 0; // 0=left, 1=right
    struct ImplantModel {
        CanalPoint entry;
        CanalPoint apex;
        double diameter = 4.0;
        bool visible = true;
    };
    std::vector<ImplantModel> g_implants;

    // ═══ 2D slice pipeline (reused across modes) ═══
    vtkSmartPointer<vtkImageReslice>  g_resliceAxial;
    vtkSmartPointer<vtkImageReslice>  g_resliceCoronal;
    vtkSmartPointer<vtkImageReslice>  g_resliceSagittal;
    vtkSmartPointer<vtkImageMapToWindowLevelColors> g_wlAxial;
    vtkSmartPointer<vtkImageMapToWindowLevelColors> g_wlCoronal;
    vtkSmartPointer<vtkImageMapToWindowLevelColors> g_wlSagittal;
    vtkSmartPointer<vtkImageActor>    g_actorAxial;
    vtkSmartPointer<vtkImageActor>    g_actorCoronal;
    vtkSmartPointer<vtkImageActor>    g_actorSagittal;

    // ═══ 3D volume pipeline ═══
    vtkSmartPointer<vtkGPUVolumeRayCastMapper> g_volMapper;
    vtkSmartPointer<vtkVolume>                 g_volActor;
    vtkSmartPointer<vtkVolumeProperty>         g_volProp;
    vtkSmartPointer<vtkColorTransferFunction>  g_colorTF;
    vtkSmartPointer<vtkPiecewiseFunction>      g_opacityTF;
    vtkSmartPointer<vtkPlane>                  g_clipPlane;

    // ═══ Renderers ═══
    vtkSmartPointer<vtkRenderer> g_renAxial;
    vtkSmartPointer<vtkRenderer> g_renCoronal;
    vtkSmartPointer<vtkRenderer> g_renSagittal;
    vtkSmartPointer<vtkRenderer> g_renVolume;
    vtkSmartPointer<vtkRenderer> g_renSingle; // for single-viewport modes

    // ═══ Nerve canal actors ═══
    struct CanalPipeline {
        vtkSmartPointer<vtkAppendPolyData> tubes;
        vtkSmartPointer<vtkPolyDataMapper> tubeMapper;
        vtkSmartPointer<vtkActor> tubeActor;
        vtkSmartPointer<vtkAppendPolyData> controlPoints;
        vtkSmartPointer<vtkPolyDataMapper> controlPointMapper;
        vtkSmartPointer<vtkActor> controlPointActor;
    };
    CanalPipeline g_canalLeftPipeline;
    CanalPipeline g_canalRightPipeline;
    vtkSmartPointer<vtkAppendPolyData> g_implantTubes;
    vtkSmartPointer<vtkPolyDataMapper> g_implantMapper;
    vtkSmartPointer<vtkActor> g_implantActor;

    // Labels
    vtkSmartPointer<vtkTextActor> g_labelAxial;
    vtkSmartPointer<vtkTextActor> g_labelCoronal;
    vtkSmartPointer<vtkTextActor> g_labelSagittal;

    // ═══ Helpers ═══

    void setup_reslice(vtkImageReslice* reslice, int axis) {
        reslice->SetInputData(g_volumeData);
        reslice->SetInterpolationModeToLinear();
        reslice->SetOutputDimensionality(2);
        reslice->SetBackgroundLevel(g_dataMin);

        // Set the reslice axes based on which plane we want
        // Axial (XY plane, Z normal):   axes = (1,0,0), (0,1,0), (0,0,1)
        // Coronal (XZ plane, Y normal): axes = (1,0,0), (0,0,1), (0,1,0)
        // Sagittal (YZ plane, X normal): axes = (0,1,0), (0,0,1), (1,0,0)
        double axes[9];
        std::memset(axes, 0, sizeof(axes));
        switch (axis) {
        case 0: // Axial
            axes[0]=1; axes[4]=1; axes[8]=1;
            break;
        case 1: // Coronal
            axes[0]=1; axes[5]=1; axes[7]=1;
            break;
        case 2: // Sagittal
            axes[1]=1; axes[5]=1; axes[6]=1;
            break;
        }
        reslice->SetResliceAxesDirectionCosines(
            axes[0], axes[1], axes[2],
            axes[3], axes[4], axes[5],
            axes[6], axes[7], axes[8]
        );
    }

    void voxel_to_patient(const double voxel[3], double patient[3]) {
        const double scaled[3] = {
            voxel[0] * g_spacing[0],
            voxel[1] * g_spacing[1],
            voxel[2] * g_spacing[2],
        };
        for (int row = 0; row < 3; ++row) {
            patient[row] = g_origin[row]
                + g_direction[row * 3] * scaled[0]
                + g_direction[row * 3 + 1] * scaled[1]
                + g_direction[row * 3 + 2] * scaled[2];
        }
    }

    void update_reslice_origin(vtkImageReslice* reslice, int axis, int sliceIdx) {
        double voxel[3] = {
            g_dims[0] * 0.5,
            g_dims[1] * 0.5,
            g_dims[2] * 0.5,
        };
        switch (axis) {
        case 0: voxel[2] = sliceIdx; break;
        case 1: voxel[1] = sliceIdx; break;
        case 2: voxel[0] = sliceIdx; break;
        }
        double origin[3];
        voxel_to_patient(voxel, origin);
        reslice->SetResliceAxesOrigin(origin);
    }

    void apply_window_level() {
        double low  = g_level - g_window * 0.5;
        double high = g_level + g_window * 0.5;
        for (auto* wl : {g_wlAxial.Get(), g_wlCoronal.Get(), g_wlSagittal.Get()}) {
            if (wl) { wl->SetWindow(g_window); wl->SetLevel(g_level); }
        }
    }

    void apply_preset() {
        if (!g_colorTF || !g_opacityTF) return;
        g_colorTF->RemoveAllPoints();
        g_opacityTF->RemoveAllPoints();

        double mn = g_dataMin, mx = g_dataMax;
        double r = mx - mn;

        switch (g_preset) {
        case 0: // Bone
            g_opacityTF->AddPoint(mn, 0.0);
            g_opacityTF->AddPoint(mn + r*0.25, 0.02);
            g_opacityTF->AddPoint(mn + r*0.45, 0.15);
            g_opacityTF->AddPoint(mn + r*0.85, 0.95);
            g_opacityTF->AddPoint(mx, 1.0);
            g_colorTF->AddRGBPoint(mn, 0,0,0);
            g_colorTF->AddRGBPoint(mn + r*0.45, 0.85, 0.78, 0.65);
            g_colorTF->AddRGBPoint(mx, 1,1,1);
            break;
        case 1: // Soft tissue
            g_opacityTF->AddPoint(mn, 0.0);
            g_opacityTF->AddPoint(mn + r*0.15, 0.04);
            g_opacityTF->AddPoint(mn + r*0.55, 0.18);
            g_opacityTF->AddPoint(mx, 0.35);
            g_colorTF->AddRGBPoint(mn, 0,0,0);
            g_colorTF->AddRGBPoint(mn + r*0.15, 0.7, 0.4, 0.3);
            g_colorTF->AddRGBPoint(mx, 0.95, 0.85, 0.75);
            break;
        case 2: // Implant
            g_opacityTF->AddPoint(mn, 0.0);
            g_opacityTF->AddPoint(mn + r*0.5, 0.01);
            g_opacityTF->AddPoint(mn + r*0.7, 0.05);
            g_opacityTF->AddPoint(mn + r*0.9, 0.80);
            g_opacityTF->AddPoint(mx, 1.0);
            g_colorTF->AddRGBPoint(mn, 0,0,0);
            g_colorTF->AddRGBPoint(mn + r*0.7, 0.6, 0.6, 0.65);
            g_colorTF->AddRGBPoint(mx, 1,1,1);
            break;
        default:
            g_opacityTF->AddPoint(mn, 0.02);
            g_opacityTF->AddPoint(mn + r*0.5, 0.08);
            g_opacityTF->AddPoint(mx, 0.25);
            g_colorTF->AddRGBPoint(mn, 0.1, 0.1, 0.1);
            g_colorTF->AddRGBPoint(mn + r*0.5, 0.6, 0.6, 0.6);
            g_colorTF->AddRGBPoint(mx, 1,1,1);
        }
        g_volProp->SetColor(g_colorTF);
        g_volProp->SetScalarOpacity(g_opacityTF);

        // Match window/level to preset
        if (g_preset == 0) { g_window = 2000; g_level = 400; }
        else if (g_preset == 1) { g_window = 400; g_level = 50; }
        else if (g_preset == 2) { g_window = 3000; g_level = 1500; }
        apply_window_level();
    }

    void setup_labels() {
        auto make_label = [](const char* text, double r, double g, double b) {
            auto lbl = vtkSmartPointer<vtkTextActor>::New();
            lbl->SetInput(text);
            lbl->GetTextProperty()->SetFontSize(14);
            lbl->GetTextProperty()->SetColor(r, g, b);
            lbl->GetTextProperty()->SetFontFamilyToCourier();
            lbl->GetTextProperty()->BoldOn();
            lbl->SetDisplayPosition(8, 8);
            return lbl;
        };
        g_labelAxial    = make_label("Axial",    1.0, 0.4, 0.3);
        g_labelCoronal  = make_label("Coronal",  0.3, 0.8, 0.4);
        g_labelSagittal = make_label("Sagittal", 0.3, 0.5, 1.0);
    }

    void ensure_initialized() {
        if (g_initialized) return;

        // macOS uses the render server's current NSOpenGLContext. Windows lets
        // VTK create its native offscreen render window for the Node addon.
#ifdef __APPLE__
        g_renWin = vtkSmartPointer<vtkGenericOpenGLRenderWindow>::New();
#else
        g_renWin = vtkSmartPointer<vtkRenderWindow>::New();
#endif
        g_renWin->SetSize(g_width, g_height);
        g_renWin->SetOffScreenRendering(1);
        g_renWin->SetMultiSamples(0);

        // ── 2D pipelines ──
        g_resliceAxial    = vtkSmartPointer<vtkImageReslice>::New();
        g_resliceCoronal  = vtkSmartPointer<vtkImageReslice>::New();
        g_resliceSagittal = vtkSmartPointer<vtkImageReslice>::New();

        g_wlAxial    = vtkSmartPointer<vtkImageMapToWindowLevelColors>::New();
        g_wlCoronal  = vtkSmartPointer<vtkImageMapToWindowLevelColors>::New();
        g_wlSagittal = vtkSmartPointer<vtkImageMapToWindowLevelColors>::New();

        g_wlAxial->SetInputConnection(g_resliceAxial->GetOutputPort());
        g_wlCoronal->SetInputConnection(g_resliceCoronal->GetOutputPort());
        g_wlSagittal->SetInputConnection(g_resliceSagittal->GetOutputPort());

        g_actorAxial    = vtkSmartPointer<vtkImageActor>::New();
        g_actorCoronal  = vtkSmartPointer<vtkImageActor>::New();
        g_actorSagittal = vtkSmartPointer<vtkImageActor>::New();

        g_actorAxial->GetMapper()->SetInputConnection(g_wlAxial->GetOutputPort());
        g_actorCoronal->GetMapper()->SetInputConnection(g_wlCoronal->GetOutputPort());
        g_actorSagittal->GetMapper()->SetInputConnection(g_wlSagittal->GetOutputPort());

        // ── 3D pipeline ──
        g_volMapper = vtkSmartPointer<vtkGPUVolumeRayCastMapper>::New();
        g_volMapper->SetBlendModeToComposite();
        g_volMapper->SetSampleDistance(0.5);

        g_colorTF   = vtkSmartPointer<vtkColorTransferFunction>::New();
        g_opacityTF = vtkSmartPointer<vtkPiecewiseFunction>::New();

        g_volProp = vtkSmartPointer<vtkVolumeProperty>::New();
        g_volProp->SetInterpolationTypeToLinear();
        g_volProp->ShadeOn();
        g_volProp->SetAmbient(0.3);
        g_volProp->SetDiffuse(0.7);
        g_volProp->SetSpecular(0.2);
        g_volProp->SetSpecularPower(10.0);

        g_volActor = vtkSmartPointer<vtkVolume>::New();
        g_volActor->SetMapper(g_volMapper);
        g_volActor->SetProperty(g_volProp);

        g_clipPlane = vtkSmartPointer<vtkPlane>::New();

        // ── Nerve canal pipeline ──
        auto setup_canal_pipeline = [](CanalPipeline& pipeline, double r, double g, double b) {
            pipeline.tubes = vtkSmartPointer<vtkAppendPolyData>::New();
            pipeline.tubeMapper = vtkSmartPointer<vtkPolyDataMapper>::New();
            pipeline.tubeMapper->SetInputConnection(pipeline.tubes->GetOutputPort());
            pipeline.tubeActor = vtkSmartPointer<vtkActor>::New();
            pipeline.tubeActor->SetMapper(pipeline.tubeMapper);
            pipeline.tubeActor->GetProperty()->SetColor(r, g, b);

            pipeline.controlPoints = vtkSmartPointer<vtkAppendPolyData>::New();
            pipeline.controlPointMapper = vtkSmartPointer<vtkPolyDataMapper>::New();
            pipeline.controlPointMapper->SetInputConnection(pipeline.controlPoints->GetOutputPort());
            pipeline.controlPointActor = vtkSmartPointer<vtkActor>::New();
            pipeline.controlPointActor->SetMapper(pipeline.controlPointMapper);
            pipeline.controlPointActor->GetProperty()->SetColor(r, g, b);
        };
        setup_canal_pipeline(g_canalLeftPipeline, 1.0, 0.6, 0.0);
        setup_canal_pipeline(g_canalRightPipeline, 0.23, 0.51, 0.96);
        g_implantTubes = vtkSmartPointer<vtkAppendPolyData>::New();
        g_implantMapper = vtkSmartPointer<vtkPolyDataMapper>::New();
        g_implantMapper->SetInputConnection(g_implantTubes->GetOutputPort());
        g_implantActor = vtkSmartPointer<vtkActor>::New();
        g_implantActor->SetMapper(g_implantMapper);
        g_implantActor->GetProperty()->SetColor(0.13, 0.77, 0.37);

        // ── Renderers ──
        auto make_ren = [](double r, double g, double b) {
        auto ren = vtkSmartPointer<vtkRenderer>::New();
            ren->SetBackground(r, g, b);
            return ren;
        };

        g_renAxial    = make_ren(0.02, 0.02, 0.04);
        g_renCoronal  = make_ren(0.02, 0.02, 0.04);
        g_renSagittal = make_ren(0.02, 0.02, 0.04);
        g_renVolume   = make_ren(0.02, 0.02, 0.04);
        g_renSingle   = make_ren(0.02, 0.02, 0.04);

        setup_labels();
        apply_window_level();

        g_initialized = true;
    }

    void update_canal_pipeline(const CanalModel& canal, CanalPipeline& pipeline) {
        pipeline.tubes->RemoveAllInputs();
        pipeline.controlPoints->RemoveAllInputs();

        const bool hasTube = canal.visible && canal.points.size() >= 2;
        if (hasTube) {
            vtkNew<vtkPoints> points;
            vtkNew<vtkPolyLine> polyLine;
            polyLine->GetPointIds()->SetNumberOfIds(canal.points.size());
            for (size_t i = 0; i < canal.points.size(); ++i) {
                const auto& point = canal.points[i];
                points->InsertNextPoint(point.x, point.y, point.z);
                polyLine->GetPointIds()->SetId(i, i);
            }
            vtkNew<vtkCellArray> lines;
            lines->InsertNextCell(polyLine);
            vtkNew<vtkPolyData> centerLine;
            centerLine->SetPoints(points);
            centerLine->SetLines(lines);

            vtkNew<vtkTubeFilter> tube;
            tube->SetInputData(centerLine);
            tube->SetRadius(canal.radius);
            tube->SetNumberOfSides(16);
            tube->CappingOn();
            tube->Update();
            pipeline.tubes->AddInputData(tube->GetOutput());
        }

        const bool hasControlPoints = canal.visible && canal.showControlPoints && !canal.points.empty();
        if (hasControlPoints) {
            for (const auto& pt : canal.points) {
                auto sphere = vtkSmartPointer<vtkSphereSource>::New();
                sphere->SetCenter(pt.x, pt.y, pt.z);
                sphere->SetRadius(canal.radius);
                sphere->Update();
                pipeline.controlPoints->AddInputData(sphere->GetOutput());
            }
        }

        if (hasTube) pipeline.tubes->Update();
        if (hasControlPoints) pipeline.controlPoints->Update();
    }

    void update_canal_visualization() {
        update_canal_pipeline(g_canalLeft, g_canalLeftPipeline);
        update_canal_pipeline(g_canalRight, g_canalRightPipeline);
    }

    void update_implant_visualization() {
        g_implantTubes->RemoveAllInputs();
        bool hasImplants = false;
        for (const auto& implant : g_implants) {
            if (!implant.visible) continue;
            auto line = vtkSmartPointer<vtkLineSource>::New();
            line->SetPoint1(implant.entry.x, implant.entry.y, implant.entry.z);
            line->SetPoint2(implant.apex.x, implant.apex.y, implant.apex.z);
            auto tube = vtkSmartPointer<vtkTubeFilter>::New();
            tube->SetInputConnection(line->GetOutputPort());
            tube->SetRadius(implant.diameter * 0.5);
            tube->SetNumberOfSides(20);
            tube->CappingOn();
            tube->Update();
            g_implantTubes->AddInputData(tube->GetOutput());
            hasImplants = true;
        }
        if (hasImplants) g_implantTubes->Update();
    }

    void add_canal_actors(vtkRenderer* renderer) {
        if (g_canalLeft.visible && !g_canalLeft.points.empty()) {
            if (g_canalLeft.points.size() >= 2) renderer->AddViewProp(g_canalLeftPipeline.tubeActor);
            if (g_canalLeft.showControlPoints) renderer->AddViewProp(g_canalLeftPipeline.controlPointActor);
        }
        if (g_canalRight.visible && !g_canalRight.points.empty()) {
            if (g_canalRight.points.size() >= 2) renderer->AddViewProp(g_canalRightPipeline.tubeActor);
            if (g_canalRight.showControlPoints) renderer->AddViewProp(g_canalRightPipeline.controlPointActor);
        }
        if (std::any_of(g_implants.begin(), g_implants.end(), [](const ImplantModel& implant) { return implant.visible; })) {
            renderer->AddViewProp(g_implantActor);
        }
    }

    void configure_layout() {
        g_renWin->GetRenderers()->RemoveAllItems();

        switch (g_mode) {
        case ViewerMode::STACK_AXIAL:
        case ViewerMode::NERVE_CANAL: {
            g_renSingle->SetViewport(0, 0, 1, 1);
            g_renWin->AddRenderer(g_renSingle);

            g_renSingle->RemoveAllViewProps();
            g_actorAxial->SetDisplayExtent(0, g_dims[0]-1, 0, g_dims[1]-1, 0, 0);
            setup_reslice(g_resliceAxial, 0);
            update_reslice_origin(g_resliceAxial, 0, g_axialIdx);
            g_renSingle->AddViewProp(g_actorAxial);

            // Nerve canal overlay on axial
            if (g_mode == ViewerMode::NERVE_CANAL) add_canal_actors(g_renSingle);

            g_renSingle->AddActor2D(g_labelAxial);
            g_renSingle->ResetCamera();
            break;
        }
        case ViewerMode::MPR: {
            // Grid: 2×2
            // Top-left: axial, top-right: coronal
            // Bottom-left: sagittal, bottom-right: 3D
            double gap = 0.005;
            double half = 0.5 - gap;

            g_renAxial->SetViewport(0, half + gap, half, 1);
            g_renCoronal->SetViewport(half + gap, half + gap, 1, 1);
            g_renSagittal->SetViewport(0, 0, half, half);
            g_renVolume->SetViewport(half + gap, 0, 1, half);

            g_renWin->AddRenderer(g_renAxial);
            g_renWin->AddRenderer(g_renCoronal);
            g_renWin->AddRenderer(g_renSagittal);
            g_renWin->AddRenderer(g_renVolume);

            // Axial
            g_renAxial->RemoveAllViewProps();
            g_actorAxial->SetDisplayExtent(0, g_dims[0]-1, 0, g_dims[1]-1, 0, 0);
            setup_reslice(g_resliceAxial, 0);
            update_reslice_origin(g_resliceAxial, 0, g_axialIdx);
            g_renAxial->AddViewProp(g_actorAxial);
            g_renAxial->AddActor2D(g_labelAxial);

            // Coronal
            g_renCoronal->RemoveAllViewProps();
            g_actorCoronal->SetDisplayExtent(0, g_dims[0]-1, 0, g_dims[2]-1, 0, 0);
            setup_reslice(g_resliceCoronal, 1);
            update_reslice_origin(g_resliceCoronal, 1, g_coronalIdx);
            g_renCoronal->AddViewProp(g_actorCoronal);
            g_renCoronal->AddActor2D(g_labelCoronal);

            // Sagittal
            g_renSagittal->RemoveAllViewProps();
            g_actorSagittal->SetDisplayExtent(0, g_dims[1]-1, 0, g_dims[2]-1, 0, 0);
            setup_reslice(g_resliceSagittal, 2);
            update_reslice_origin(g_resliceSagittal, 2, g_sagittalIdx);
            g_renSagittal->AddViewProp(g_actorSagittal);
            g_renSagittal->AddActor2D(g_labelSagittal);

            // 3D volume
            g_renVolume->RemoveAllViewProps();
            g_renVolume->AddViewProp(g_volActor);
            add_canal_actors(g_renVolume);
            auto* cam3d = g_renVolume->GetActiveCamera();
            cam3d->SetPosition(g_3dPos);
            cam3d->SetFocalPoint(g_3dFocal);
            cam3d->SetViewUp(g_3dUp);

            g_renAxial->ResetCamera();
            g_renCoronal->ResetCamera();
            g_renSagittal->ResetCamera();
            g_renVolume->ResetCamera();
            break;
        }
        case ViewerMode::VOLUME_3D:
        case ViewerMode::VOLUME_CLIP: {
            g_renSingle->SetViewport(0, 0, 1, 1);
            g_renWin->AddRenderer(g_renSingle);

            g_renSingle->RemoveAllViewProps();
            g_renSingle->AddViewProp(g_volActor);
            add_canal_actors(g_renSingle);

            // Clipping
            if (g_mode == ViewerMode::VOLUME_CLIP && g_clipActive) {
                g_clipPlane->SetOrigin(g_clipOrigin);
                g_clipPlane->SetNormal(g_clipNormal);
                g_volMapper->RemoveAllClippingPlanes();
                g_volMapper->AddClippingPlane(g_clipPlane);
            } else {
                g_volMapper->RemoveAllClippingPlanes();
            }

            auto* cam3d = g_renSingle->GetActiveCamera();
            cam3d->SetPosition(g_3dPos);
            cam3d->SetFocalPoint(g_3dFocal);
            cam3d->SetViewUp(g_3dUp);
            g_renSingle->ResetCamera();
            break;
        }
        case ViewerMode::PANORAMIC: {
            // Show coronal projection filling the viewport
            g_renSingle->SetViewport(0, 0, 1, 1);
            g_renWin->AddRenderer(g_renSingle);

            g_renSingle->RemoveAllViewProps();
            g_actorCoronal->SetDisplayExtent(0, g_dims[0]-1, 0, g_dims[2]-1, 0, 0);
            setup_reslice(g_resliceCoronal, 1);
            update_reslice_origin(g_resliceCoronal, 1, g_coronalIdx);
            g_renSingle->AddViewProp(g_actorCoronal);
            g_renSingle->ResetCamera();
            break;
        }
        }
    }

    // Read back rendered frame
    int capture_frame(uint8_t* buf, int bufSize) {
        if (!buf || bufSize <= 0) return -3;
        g_renWin->Render();

        vtkNew<vtkWindowToImageFilter> w2i;
        w2i->SetInput(g_renWin);
        w2i->SetScale(1);
        w2i->SetInputBufferTypeToRGBA();
        w2i->ReadFrontBufferOff();
        w2i->Update();

        auto* img = w2i->GetOutput();
        if (!img) return -1;
        int* idims = img->GetDimensions();
        auto* pixels = static_cast<unsigned char*>(img->GetScalarPointer());
        if (!pixels || idims[0] <= 0 || idims[1] <= 0) return -1;

        const size_t rowLen = static_cast<size_t>(idims[0]) * 4;
        const size_t requiredSize = rowLen * static_cast<size_t>(idims[1]);
        if (requiredSize > static_cast<size_t>(bufSize)) return -3;
        for (int y = 0; y < idims[1]; y++) {
            int srcY = idims[1] - 1 - y; // flip Y (VTK bottom-left → top-left)
            std::memcpy(buf + static_cast<size_t>(y) * rowLen,
                        pixels + static_cast<size_t>(srcY) * rowLen,
                        rowLen);
        }
        return 0;
    }

} // anonymous namespace

// ═══════════════════════════════════════════
// C ABI — called from Rust via extern "C"
// ═══════════════════════════════════════════

extern "C" {

int vtk_init_renderer(int width, int height) {
    std::lock_guard<std::mutex> lock(g_mutex);
    g_width = width;
    g_height = height;
    ensure_initialized();
    return 0;
}

void vtk_set_volume(
    const int16_t* data, const int* dims, const double* spacing,
    const double* origin, const double* direction,
    int16_t dataMin, int16_t dataMax
) {
    std::lock_guard<std::mutex> lock(g_mutex);
    ensure_initialized();

    g_dims[0] = dims[0]; g_dims[1] = dims[1]; g_dims[2] = dims[2];
    g_spacing[0] = spacing[0]; g_spacing[1] = spacing[1]; g_spacing[2] = spacing[2];
    std::copy(origin, origin + 3, g_origin);
    std::copy(direction, direction + 9, g_direction);
    g_dataMin = dataMin; g_dataMax = dataMax;

    g_volumeData = vtkSmartPointer<vtkImageData>::New();
    g_volumeData->SetDimensions(dims[0], dims[1], dims[2]);
    g_volumeData->SetSpacing(spacing[0], spacing[1], spacing[2]);
    g_volumeData->SetOrigin(origin);
    g_volumeData->SetDirectionMatrix(direction);
    g_volumeData->AllocateScalars(VTK_SHORT, 1);

    size_t nv = static_cast<size_t>(dims[0]) * dims[1] * dims[2];
    std::memcpy(g_volumeData->GetScalarPointer(), data, nv * sizeof(int16_t));

    g_volMapper->SetInputData(g_volumeData);

    // Default slice positions
    g_axialIdx    = dims[2] / 2;
    g_coronalIdx  = dims[1] / 2;
    g_sagittalIdx = dims[0] / 2;

    // Default 3D camera
    const double centerVoxel[3] = {dims[0] * 0.5, dims[1] * 0.5, dims[2] * 0.5};
    double centerPatient[3];
    voxel_to_patient(centerVoxel, centerPatient);
    double cx = centerPatient[0];
    double cy = centerPatient[1];
    double cz = centerPatient[2];
    double maxExt = std::max({dims[0]*spacing[0], dims[1]*spacing[1], dims[2]*spacing[2]});
    g_3dPos[0] = cx; g_3dPos[1] = cy - maxExt * 2.5; g_3dPos[2] = cz;
    g_3dFocal[0] = cx; g_3dFocal[1] = cy; g_3dFocal[2] = cz;
    g_3dUp[0] = 0; g_3dUp[1] = 0; g_3dUp[2] = 1;

    apply_preset();
    update_canal_visualization();
    update_implant_visualization();
    g_volumeLoaded = true;
}

void vtk_set_mode(int mode) {
    std::lock_guard<std::mutex> lock(g_mutex);
    g_mode = static_cast<ViewerMode>(mode);
    configure_layout();
}

void vtk_set_slice(int plane, int index) {
    std::lock_guard<std::mutex> lock(g_mutex);
    switch (plane) {
    case 0: g_axialIdx    = std::max(0, std::min(g_dims[2]-1, index)); break;
    case 1: g_coronalIdx  = std::max(0, std::min(g_dims[1]-1, index)); break;
    case 2: g_sagittalIdx = std::max(0, std::min(g_dims[0]-1, index)); break;
    }
    configure_layout();
}

void vtk_set_window_level(double window, double level) {
    std::lock_guard<std::mutex> lock(g_mutex);
    g_window = window;
    g_level = level;
    apply_window_level();
}

void vtk_set_preset(int preset) {
    std::lock_guard<std::mutex> lock(g_mutex);
    g_preset = std::max(0, std::min(3, preset));
    apply_preset();
}

void vtk_set_camera(const double* pos, const double* focal, const double* up) {
    std::lock_guard<std::mutex> lock(g_mutex);
    g_3dPos[0] = pos[0]; g_3dPos[1] = pos[1]; g_3dPos[2] = pos[2];
    g_3dFocal[0] = focal[0]; g_3dFocal[1] = focal[1]; g_3dFocal[2] = focal[2];
    g_3dUp[0] = up[0]; g_3dUp[1] = up[1]; g_3dUp[2] = up[2];
    configure_layout();
}

void vtk_set_clip(int active, const double* origin, const double* normal) {
    std::lock_guard<std::mutex> lock(g_mutex);
    g_clipActive = (active != 0);
    if (g_clipActive && origin && normal) {
        g_clipOrigin[0] = origin[0]; g_clipOrigin[1] = origin[1]; g_clipOrigin[2] = origin[2];
        g_clipNormal[0] = normal[0]; g_clipNormal[1] = normal[1]; g_clipNormal[2] = normal[2];
    }
    configure_layout();
}

void vtk_add_canal_point(int side, double x, double y, double z) {
    std::lock_guard<std::mutex> lock(g_mutex);
    auto& canal = (side == 0) ? g_canalLeft : g_canalRight;
    canal.points.push_back({x, y, z});
    canal.showControlPoints = true;
    if (g_initialized) update_canal_visualization();
    if (g_volumeLoaded) configure_layout();
}

void vtk_clear_canal(int side) {
    std::lock_guard<std::mutex> lock(g_mutex);
    auto& canal = (side == 0) ? g_canalLeft : g_canalRight;
    canal.points.clear();
    if (g_initialized) update_canal_visualization();
    if (g_volumeLoaded) configure_layout();
}

void vtk_set_canal_points(int side, const double* points, int count, double radius, int visible) {
    std::lock_guard<std::mutex> lock(g_mutex);
    auto& canal = (side == 0) ? g_canalLeft : g_canalRight;
    canal.points.clear();
    canal.radius = std::max(0.5, std::min(5.0, radius));
    canal.visible = visible != 0;
    canal.showControlPoints = false;
    if (points && count > 0) {
        canal.points.reserve(count);
        for (int index = 0; index < count; ++index) {
            canal.points.push_back({points[index * 3], points[index * 3 + 1], points[index * 3 + 2]});
        }
    }
    if (g_initialized) update_canal_visualization();
    if (g_volumeLoaded) configure_layout();
}

void vtk_set_canal_active_side(int side) {
    std::lock_guard<std::mutex> lock(g_mutex);
    g_canalActiveSide = side;
    if (g_initialized) update_canal_visualization();
    if (g_volumeLoaded) configure_layout();
}

void vtk_set_implants(const double* values, int count) {
    std::lock_guard<std::mutex> lock(g_mutex);
    g_implants.clear();
    if (values && count > 0) {
        g_implants.reserve(count);
        for (int index = 0; index < count; ++index) {
            const auto* implant = values + index * 8;
            g_implants.push_back({
                {implant[0], implant[1], implant[2]},
                {implant[3], implant[4], implant[5]},
                std::max(2.0, std::min(8.0, implant[6])),
                implant[7] != 0.0,
            });
        }
    }
    if (g_initialized) update_implant_visualization();
    if (g_volumeLoaded) configure_layout();
}

int vtk_render_frame(uint8_t* buf, int bufSize) {
    std::lock_guard<std::mutex> lock(g_mutex);
    if (!g_initialized || !g_volumeLoaded) return -2;
    return capture_frame(buf, bufSize);
}

void vtk_resize(int w, int h) {
    std::lock_guard<std::mutex> lock(g_mutex);
    if (!g_renWin) return;
    g_width = w; g_height = h;
    g_renWin->SetSize(w, h);
}

void vtk_destroy_renderer() {
    std::lock_guard<std::mutex> lock(g_mutex);
    g_actorAxial = nullptr;
    g_actorCoronal = nullptr;
    g_actorSagittal = nullptr;
    g_volActor = nullptr;
    g_volMapper = nullptr;
    g_volProp = nullptr;
    g_volumeData = nullptr;
    g_resliceAxial = nullptr;
    g_resliceCoronal = nullptr;
    g_resliceSagittal = nullptr;
    g_renAxial = nullptr;
    g_renCoronal = nullptr;
    g_renSagittal = nullptr;
    g_renVolume = nullptr;
    g_renSingle = nullptr;
    g_canalLeftPipeline = {};
    g_canalRightPipeline = {};
    g_implantTubes = nullptr;
    g_implantMapper = nullptr;
    g_implantActor = nullptr;
    if (g_renWin) { g_renWin->Finalize(); g_renWin = nullptr; }
    g_initialized = false;
    g_volumeLoaded = false;
}

} // extern "C"
