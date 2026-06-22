// build.rs — Compile ITK C++ wrapper via CMake and link to Rust crate
//
// Requirements:
//   - cmake
//   - ITK and VTK discoverable through CMAKE_PREFIX_PATH
//
// Strategy: cmake builds a SHARED library that links against ITK and VTK.
// Rust links against that single platform library.

use std::env;
use std::path::PathBuf;

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let itk_src_dir = manifest_dir.join("itk");
    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let build_dir = out_dir.join("itk_build");
    let target = env::var("TARGET").unwrap_or_default();
    let is_macos = target.contains("apple-darwin");
    let is_windows = target.contains("windows");

    // Create build directory
    std::fs::create_dir_all(&build_dir).unwrap();

    // Run cmake configure
    let mut configure = std::process::Command::new("cmake");
    configure
        .arg(&itk_src_dir)
        .arg("-DCMAKE_BUILD_TYPE=Release")
        .arg(format!("-DCMAKE_INSTALL_PREFIX={}", out_dir.display()))
        .current_dir(&build_dir);
    if is_windows {
        configure
            .arg("-G")
            .arg("Visual Studio 17 2022")
            .arg("-A")
            .arg("x64")
            .arg("-T")
            .arg("host=x64");
    }
    if is_macos {
        configure.arg("-DCMAKE_OSX_ARCHITECTURES=arm64");
    }
    if is_windows {
        if let Ok(vcpkg_root) = env::var("VCPKG_ROOT") {
            configure.arg(format!(
                "-DCMAKE_TOOLCHAIN_FILE={}\\scripts\\buildsystems\\vcpkg.cmake",
                vcpkg_root
            ));
            configure.arg("-DVCPKG_TARGET_TRIPLET=x64-windows");
        }
    }
    let configure_status = configure.status();

    match configure_status {
        Ok(status) if status.success() => {}
        Ok(status) => {
            eprintln!("cmake configure failed with status: {}", status);
            panic!("ITK/VTK bridge configuration failed");
        }
        Err(e) => {
            eprintln!("cmake not found or failed: {}. ITK features disabled.", e);
            println!("cargo:warning=ITK not available — falling back to hand-rolled DICOM parser");
            return;
        }
    }

    // Run cmake build
    let build_status = std::process::Command::new("cmake")
        .arg("--build")
        .arg(&build_dir)
        .arg("--target")
        .arg("hhoyu_itk_bridge")
        .arg("--config")
        .arg("Release")
        .arg("-j")
        .arg(num_cpus::get().to_string())
        .status();

    match build_status {
        Ok(status) if status.success() => {}
        Ok(status) => {
            eprintln!("cmake build failed");
            panic!("ITK/VTK bridge build failed with status: {}", status);
        }
        Err(e) => {
            eprintln!("cmake build error: {}", e);
            return;
        }
    }

    // Copy the shared bridge next to the Node addon for desktop packaging.
    // OUT_DIR = target/release/build/<crate>-<hash>/out
    let target_dir = out_dir
        .parent().unwrap()   // build/<hash>/
        .parent().unwrap()   // build/
        .parent().unwrap();  // target/release/
    std::fs::create_dir_all(&target_dir).unwrap();

    let bridge_name = if is_windows {
        "hhoyu_itk_bridge.dll"
    } else if is_macos {
        "libhhoyu_itk_bridge.dylib"
    } else {
        "libhhoyu_itk_bridge.so"
    };
    let built_bridge = if is_windows {
        build_dir.join("Release").join(bridge_name)
    } else {
        build_dir.join(bridge_name)
    };
    let dest_bridge = target_dir.join(bridge_name);
    std::fs::copy(&built_bridge, &dest_bridge).unwrap_or_else(|e| {
        panic!(
            "Failed to copy ITK bridge {}: {}",
            built_bridge.display(),
            e
        )
    });

    // ── Copy ITK bridge import library (for Rust linking) ──
    if is_windows {

        let import_lib_name = "hhoyu_itk_bridge.lib";
        let built_import_lib = build_dir.join("Release").join(import_lib_name);
        let dest_import_lib = target_dir.join(import_lib_name);
        std::fs::copy(&built_import_lib, &dest_import_lib).unwrap_or_else(|e| {
            panic!(
                "Failed to copy ITK bridge import library {}: {}",
                built_import_lib.display(),
                e
            )
        });
    }

    if is_macos {
        // Fix install_name so Electron can find the bridge beside the addon.
        let abs_path = dest_bridge.canonicalize().unwrap_or_else(|_| dest_bridge.clone());
        let _ = std::process::Command::new("install_name_tool")
            .arg("-id")
            .arg(abs_path.to_str().unwrap())
            .arg(abs_path.to_str().unwrap())
            .status();

        let dir_str = target_dir.to_str().unwrap();
        println!("cargo:rustc-cdylib-link-arg=-Wl,-rpath,{}", dir_str);
        println!("cargo:rustc-cdylib-link-arg=-Wl,-rpath,@loader_path");
        // Node.js resolves napi symbols when the addon is loaded.
        println!("cargo:rustc-cdylib-link-arg=-Wl,-undefined,dynamic_lookup");
    }

    // Tell cargo to link against the shared bridge.
    println!("cargo:rustc-link-search=native={}", target_dir.display());
    println!("cargo:rustc-link-lib=dylib=hhoyu_itk_bridge");

    // Rerun if C++ source changes
    println!("cargo:rerun-if-changed=itk/itk_dicom_reader.cpp");
    println!("cargo:rerun-if-changed=itk/itk_dicom_reader.hpp");
    println!("cargo:rerun-if-changed=itk/vtk_volume_renderer.cpp");
    println!("cargo:rerun-if-changed=itk/vtk_volume_renderer.hpp");
    println!("cargo:rerun-if-changed=itk/vtk_stl_exporter.cpp");
    println!("cargo:rerun-if-changed=itk/vtk_stl_exporter.hpp");
    println!("cargo:rerun-if-changed=itk/vtk_mesh_refine.cpp");
    println!("cargo:rerun-if-changed=itk/itk_panoramic.cpp");
    println!("cargo:rerun-if-changed=itk/itk_panoramic.hpp");
    println!("cargo:rerun-if-changed=itk/itk_nerve_canal.cpp");
    println!("cargo:rerun-if-changed=itk/itk_nerve_canal.hpp");
    println!("cargo:rerun-if-changed=itk/CMakeLists.txt");
}
