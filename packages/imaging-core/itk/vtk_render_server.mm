// vtk_render_server.cpp — Standalone VTK GPU render process
//
// Architecture:
//   Electron spawns this process → talks via stdin/stdout
//   This process has its own NSApplication + OpenGL context — zero conflict with Electron.
//   Receives commands, renders frames, outputs binary RGBA on stdout.
//
// Build: links libhhoyu_itk_bridge.dylib (reuses our existing VTK + ITK code)
//
// Protocol (text commands on stdin, binary frames on stdout):
//   INIT <w> <h>                  → OK
//   LOAD <folder_path> <uid>      → OK <dimx> <dimy> <dimz> <spx> <spy> <spz>  |  ERROR <msg>
//   MODE <n>                      → OK
//   PRESET <n>                    → OK
//   SLICE <plane> <idx>           → OK
//   WL <window> <level>           → OK
//   CLIP <active> <ox> <oy> <oz> <nx> <ny> <nz>  → OK
//   CAMERA <px> <py> <pz> <fx> <fy> <fz> <ux> <uy> <uz>  → OK
//   CANAL_ADD <side> <x> <y> <z>  → OK
//   CANAL_CLEAR <side>            → OK
//   CANAL_SET <side> <radius> <visible> [x y z ...]  → OK
//   RENDER                        → FRAME <w> <h> <size>\n<binary>  |  ERROR <msg>
//   QUIT                          → (exit)

#include <Cocoa/Cocoa.h>
#include <OpenGL/gl.h>
#include <OpenGL/OpenGL.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <algorithm>
#include <string>
#include <vector>
#include <sstream>
#include <unistd.h>

#include "itk_dicom_reader.hpp"

// ── C functions from vtk_volume_renderer.cpp ──
extern "C" {
    int  vtk_init_renderer(int w, int h);
    void vtk_set_volume(const int16_t* data, const int* dims, const double* spacing, const double* origin, const double* direction, int16_t dmin, int16_t dmax);
    void vtk_set_mode(int mode);
    void vtk_set_slice(int plane, int idx);
    void vtk_set_window_level(double w, double l);
    void vtk_set_preset(int p);
    void vtk_set_camera(const double* pos, const double* focal, const double* up);
    void vtk_set_clip(int active, const double* origin, const double* normal);
    void vtk_add_canal_point(int side, double x, double y, double z);
    void vtk_clear_canal(int side);
    void vtk_set_canal_active_side(int side);
    void vtk_set_canal_points(int side, const double* points, int count, double radius, int visible);
    int  vtk_render_frame(uint8_t* buf, int bufSize);
    void vtk_destroy_renderer();
}

// ── Globals ──
static int g_w = 800, g_h = 600;
static uint8_t* g_frameBuf = nullptr;
static int g_frameSize = 0;

static void send_ok(const char* extra = nullptr) {
    if (extra) fprintf(stdout, "OK %s\n", extra);
    else fprintf(stdout, "OK\n");
    fflush(stdout);
}

static void send_error(const char* msg) {
    fprintf(stdout, "ERROR %s\n", msg);
    fflush(stdout);
}

static void send_frame(int w, int h, const uint8_t* data, int size) {
    fprintf(stdout, "FRAME %d %d %d\n", w, h, size);
    fflush(stdout);
    fwrite(data, 1, size, stdout);
    fflush(stdout);
}

static bool read_line(std::string& out) {
    out.clear();
    char buf[4096];
    while (true) {
        if (!fgets(buf, sizeof(buf), stdin)) return false;
        out += buf;
        if (!out.empty() && out.back() == '\n') {
            out.pop_back(); // remove newline
            return true;
        }
    }
}

static std::vector<std::string> split(const std::string& s) {
    std::vector<std::string> parts;
    std::istringstream iss(s);
    std::string token;
    while (iss >> token) parts.push_back(token);
    return parts;
}

// ── ITK DICOM loading ──
struct LoadedVolume {
    int dims[3];
    double spacing[3];
    double origin[3];
    double direction[9];
    int16_t dataMin, dataMax;
    std::vector<int16_t> data;
};

static bool load_dicom(const std::string& folderPath, const std::string& uid, LoadedVolume& vol) {
    HhoyuVolume* v = itk_read_dicom_series(folderPath.c_str(), uid.c_str());
    if (!v) return false;
    if (v->error && v->error[0]) {
        itk_free_volume(v);
        return false;
    }
    vol.dims[0] = v->dim_x;
    vol.dims[1] = v->dim_y;
    vol.dims[2] = v->dim_z;
    vol.spacing[0] = v->spacing_x;
    vol.spacing[1] = v->spacing_y;
    vol.spacing[2] = v->spacing_z;
    vol.origin[0] = v->origin_x;
    vol.origin[1] = v->origin_y;
    vol.origin[2] = v->origin_z;
    std::copy(v->direction, v->direction + 9, vol.direction);

    // Get data range
    size_t nv = (size_t)v->dim_x * v->dim_y * v->dim_z;
    int16_t dmin = v->data[0], dmax = v->data[0];
    for (size_t i = 1; i < nv; i++) {
        if (v->data[i] < dmin) dmin = v->data[i];
        if (v->data[i] > dmax) dmax = v->data[i];
    }
    vol.dataMin = dmin;
    vol.dataMax = dmax;
    vol.data.assign(v->data, v->data + nv);
    itk_free_volume(v);
    return true;
}

// ── Main ──
int main(int argc, char** argv) {
    // Ensure Cocoa runtime is initialized (required by VTK on macOS)
    [NSApplication sharedApplication];

    fprintf(stderr, "[vtk-server] started, pid=%d\n", getpid());
    fflush(stderr);

    std::string line;
    while (read_line(line)) {
        auto parts = split(line);
        if (parts.empty()) continue;

        const auto& cmd = parts[0];

        if (cmd == "QUIT") {
            break;
        }
        else        if (cmd == "INIT") {
            if (parts.size() >= 3) {
                g_w = std::stoi(parts[1]);
                g_h = std::stoi(parts[2]);
            }

            // ── Create GPU-accelerated OpenGL context BEFORE VTK ──
            // Subprocess has its own NSApplication — full GPU access.
            // VTK's OpenGLInit() detects this context via CGLGetCurrentContext().
            NSOpenGLPixelFormatAttribute pixelAttrs[] = {
                NSOpenGLPFAOpenGLProfile, NSOpenGLProfileVersion4_1Core,
                NSOpenGLPFAAccelerated,
                NSOpenGLPFADoubleBuffer,
                NSOpenGLPFAColorSize, 32,
                NSOpenGLPFADepthSize, 24,
                NSOpenGLPFAStencilSize, 8,
                NSOpenGLPFAAllowOfflineRenderers,
                0
            };
            NSOpenGLPixelFormat* pf = [[NSOpenGLPixelFormat alloc] initWithAttributes:pixelAttrs];
            if (pf) {
                NSOpenGLContext* glCtx = [[NSOpenGLContext alloc] initWithFormat:pf shareContext:nil];
                [pf release];
                [glCtx makeCurrentContext];
                // Store for teardown
                fprintf(stderr, "[vtk-server] GPU context created, GL version: %s\n",
                    glGetString(GL_VERSION));
            } else {
                fprintf(stderr, "[vtk-server] WARN: could not create GPU pixel format\n");
            }

            int ret = vtk_init_renderer(g_w, g_h);
            g_frameSize = g_w * g_h * 4;
            delete[] g_frameBuf;
            g_frameBuf = new uint8_t[g_frameSize];
            if (ret == 0) send_ok();
            else send_error("vtk_init_renderer failed");
        }
        else if (cmd == "LOAD") {
            if (parts.size() < 3) { send_error("usage: LOAD <folderPath> <uid>"); continue; }
            const auto& folderPath = parts[1];
            const auto& uid = parts[2];
            LoadedVolume vol;
            if (!load_dicom(folderPath, uid, vol)) {
                send_error("ITK load failed");
                continue;
            }
            vtk_set_volume(vol.data.data(), vol.dims, vol.spacing, vol.origin, vol.direction, vol.dataMin, vol.dataMax);
            char buf[256];
            snprintf(buf, sizeof(buf), "%d %d %d %.4f %.4f %.4f",
                     vol.dims[0], vol.dims[1], vol.dims[2],
                     vol.spacing[0], vol.spacing[1], vol.spacing[2]);
            send_ok(buf);
        }
        else if (cmd == "MODE") {
            if (parts.size() < 2) { send_error("usage: MODE <n>"); continue; }
            vtk_set_mode(std::stoi(parts[1]));
            send_ok();
        }
        else if (cmd == "PRESET") {
            if (parts.size() < 2) { send_error("usage: PRESET <n>"); continue; }
            vtk_set_preset(std::stoi(parts[1]));
            send_ok();
        }
        else if (cmd == "SLICE") {
            if (parts.size() < 3) { send_error("usage: SLICE <plane> <idx>"); continue; }
            vtk_set_slice(std::stoi(parts[1]), std::stoi(parts[2]));
            send_ok();
        }
        else if (cmd == "WL") {
            if (parts.size() < 3) { send_error("usage: WL <window> <level>"); continue; }
            vtk_set_window_level(std::stod(parts[1]), std::stod(parts[2]));
            send_ok();
        }
        else if (cmd == "CLIP") {
            if (parts.size() < 8) { send_error("usage: CLIP <active> <ox> <oy> <oz> <nx> <ny> <nz>"); continue; }
            int active = std::stoi(parts[1]);
            double origin[3] = {std::stod(parts[2]), std::stod(parts[3]), std::stod(parts[4])};
            double normal[3] = {std::stod(parts[5]), std::stod(parts[6]), std::stod(parts[7])};
            vtk_set_clip(active, origin, normal);
            send_ok();
        }
        else if (cmd == "CAMERA") {
            if (parts.size() < 10) { send_error("usage: CAMERA <9 doubles>"); continue; }
            double pos[3]   = {std::stod(parts[1]), std::stod(parts[2]), std::stod(parts[3])};
            double focal[3] = {std::stod(parts[4]), std::stod(parts[5]), std::stod(parts[6])};
            double up[3]    = {std::stod(parts[7]), std::stod(parts[8]), std::stod(parts[9])};
            vtk_set_camera(pos, focal, up);
            send_ok();
        }
        else if (cmd == "CANAL_ADD") {
            if (parts.size() < 5) { send_error("usage: CANAL_ADD <side> <x> <y> <z>"); continue; }
            vtk_add_canal_point(std::stoi(parts[1]), std::stod(parts[2]), std::stod(parts[3]), std::stod(parts[4]));
            send_ok();
        }
        else if (cmd == "CANAL_CLEAR") {
            if (parts.size() < 2) { send_error("usage: CANAL_CLEAR <side>"); continue; }
            vtk_clear_canal(std::stoi(parts[1]));
            send_ok();
        }
        else if (cmd == "CANAL_SIDE") {
            if (parts.size() < 2) { send_error("usage: CANAL_SIDE <side>"); continue; }
            vtk_set_canal_active_side(std::stoi(parts[1]));
            send_ok();
        }
        else if (cmd == "CANAL_SET") {
            if (parts.size() < 4 || (parts.size() - 4) % 3 != 0) {
                send_error("usage: CANAL_SET <side> <radius> <visible> [x y z ...]");
                continue;
            }
            std::vector<double> points;
            for (size_t i = 4; i < parts.size(); ++i) points.push_back(std::stod(parts[i]));
            vtk_set_canal_points(std::stoi(parts[1]), points.data(), points.size() / 3, std::stod(parts[2]), std::stoi(parts[3]));
            send_ok();
        }
        else if (cmd == "RENDER") {
            if (!g_frameBuf) { send_error("not initialized"); continue; }
            int ret = vtk_render_frame(g_frameBuf, g_frameSize);
            if (ret == 0) send_frame(g_w, g_h, g_frameBuf, g_frameSize);
            else send_error("render failed");
        }
        else {
            send_error(("unknown command: " + cmd).c_str());
        }
    }

    // Cleanup
    vtk_destroy_renderer();
    delete[] g_frameBuf;
    fprintf(stderr, "[vtk-server] exiting\n");
    return 0;
}
