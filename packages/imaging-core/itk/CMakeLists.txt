cmake_minimum_required(VERSION 3.20)
project(hhoyu_itk_bridge LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# macOS developer default. Windows builds should provide CMAKE_PREFIX_PATH
# explicitly, typically from a local vcpkg installation.
if(APPLE)
    list(APPEND CMAKE_PREFIX_PATH /opt/homebrew /opt/homebrew/opt/itk /opt/homebrew/opt/vtk)
endif()

# Find ITK
find_package(ITK REQUIRED)
include(${ITK_USE_FILE})

# Find VTK — we only need RenderingVolumeOpenGL2 and its transitive deps
find_package(VTK REQUIRED COMPONENTS
    RenderingVolumeOpenGL2
    RenderingCore
    RenderingOpenGL2
    RenderingFreeType
    InteractionStyle
    CommonCore
    CommonDataModel
    CommonExecutionModel
    IOImage
    IOGeometry
    ImagingCore
    ImagingColor
    FiltersSources
    FiltersCore
    FiltersModeling
)
include(${VTK_USE_FILE})

# ── ITK DICOM bridge (shared) ──
add_library(hhoyu_itk_bridge SHARED
    itk_dicom_reader.cpp
    vtk_volume_renderer.cpp
    vtk_stl_exporter.cpp
    vtk_mesh_refine.cpp
    itk_panoramic.cpp
    itk_nerve_canal.cpp
)

target_include_directories(hhoyu_itk_bridge PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}
    ${ITK_INCLUDE_DIRS}
    ${VTK_INCLUDE_DIRS}
)

target_link_libraries(hhoyu_itk_bridge PUBLIC
    ${ITK_LIBRARIES}
    ${VTK_LIBRARIES}
)

# Suppress warnings from ITK/VTK headers
if(MSVC)
    target_compile_options(hhoyu_itk_bridge PRIVATE /W3 /utf-8)
else()
    target_compile_options(hhoyu_itk_bridge PRIVATE
        -Wno-deprecated-declarations
        -Wno-unused-parameter
        -Wno-deprecated-copy
    )
endif()

# On macOS, ensure rpath is set for VTK dylibs and link OpenGL framework
if(APPLE)
    set_target_properties(hhoyu_itk_bridge PROPERTIES
        INSTALL_NAME_DIR "@rpath"
        BUILD_WITH_INSTALL_RPATH TRUE
        INSTALL_RPATH "@loader_path;/opt/homebrew/lib;/opt/homebrew/opt/vtk/lib"
    )
    target_link_libraries(hhoyu_itk_bridge PUBLIC
        "-framework OpenGL"
    )

    # ── VTK Render Server (standalone child process for GPU rendering) ──
    add_executable(vtk_render_server
        vtk_render_server.mm
        itk_dicom_reader.cpp
        vtk_volume_renderer.cpp
        itk_panoramic.cpp
        itk_nerve_canal.cpp
    )
    target_include_directories(vtk_render_server PRIVATE
        ${CMAKE_CURRENT_SOURCE_DIR}
        ${ITK_INCLUDE_DIRS}
        ${VTK_INCLUDE_DIRS}
    )
    target_link_libraries(vtk_render_server PRIVATE
        ${ITK_LIBRARIES}
        ${VTK_LIBRARIES}
        "-framework OpenGL"
        "-framework Cocoa"
    )
    target_compile_options(vtk_render_server PRIVATE
        -Wno-deprecated-declarations
        -Wno-unused-parameter
        -Wno-deprecated-copy
    )
endif()

if(WIN32)
    # Keep the bridge DLL and its import library in a predictable location for
    # Cargo and electron-builder. VTK/ITK runtime DLLs are collected separately.
    set_target_properties(hhoyu_itk_bridge PROPERTIES
        RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}/Release"
        ARCHIVE_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}/Release"
        WINDOWS_EXPORT_ALL_SYMBOLS TRUE
    )
endif()
