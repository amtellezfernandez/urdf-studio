#!/usr/bin/env python3
"""Build a source candidate in a fresh, digest-pinned Linux container."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import urllib.request

ROOT = Path(__file__).resolve().parent
LOCK = json.loads((ROOT / "wasm-build-lock.json").read_text())
WORK = Path("/work")
OUT = Path("/output")

def run(*args, cwd=None, capture=False):
    return subprocess.run(args, cwd=cwd, check=True, text=True,
                          stdout=subprocess.PIPE if capture else None).stdout

def checkout(pin, path):
    revision = pin["revision"]
    if not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise ValueError(f"Unpinned checkout: {revision}")
    path.mkdir(parents=True)
    run("git", "init", "-q", cwd=path)
    run("git", "fetch", "--depth=1", pin["repository"], revision, cwd=path)
    run("git", "checkout", "--detach", "FETCH_HEAD", cwd=path)
    if run("git", "rev-parse", "HEAD", cwd=path, capture=True).strip() != revision:
        raise RuntimeError(f"Source mismatch: {path}")

def replace(path, old, new, count=1):
    source = path.read_text()
    if source.count(old) != count:
        raise RuntimeError(f"Patch context mismatch: {path}: {old}")
    path.write_text(source.replace(old, new))

def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() if hasattr(hashlib, "file_digest") else hashlib.sha256(stream.read()).hexdigest()

def compile_usd():
    pin = LOCK["openUsdCandidate"]
    source = WORK / "OpenUSD"
    checkout(pin, source)
    run("git", "apply", str(ROOT / "patches/stage-traversal.patch"), cwd=source)
    run("git", "apply", str(ROOT / "patches/web-instancing.patch"), cwd=source)
    downloads = WORK / "downloads"
    downloads.mkdir()
    for archive in pin["archives"]:
        target = downloads / archive["url"].rsplit("/", 1)[-1]
        run("curl", "--fail", "--location", "--retry", "3", archive["url"], "-o", str(target))
        if digest(target) != archive["sha256"]:
            raise RuntimeError(f"Archive hash mismatch: {target.name}")
    script = source / "build_scripts/build_usd.py"
    replace(script, "https://boostorg.jfrog.io/artifactory/main/release/1.82.0/source/boost_1_82_0.zip", pin["archives"][0]["url"], 2)
    replace(script, "https://github.com/sdunkel/wasmtbb/archive/refs/heads/master.zip", pin["archives"][1]["url"])
    replace(script, "https://github.com/PixarAnimationStudios/OpenSubdiv/archive/v3_6_0.zip", pin["archives"][2]["url"])
    # TBB's version string normally embeds the build host and wall-clock time.
    tbb_download = "    with CurrentWorkingDirectory(DownloadURL(TBB_EMSCRIPTEN_URL, context, force)):\n"
    version_script = ROOT / "patches/tbb-version-info.sh"
    replace(script, tbb_download, tbb_download +
            f'        shutil.copyfile({str(version_script)!r}, "build/version_info_linux.sh")\n')
    # The upstream bootstrap references an Apple-only helper on Linux.
    replace(script, "if MacOS() or Linux():\n    if apple_utils.IsHostArm():", "if MacOS():\n    if apple_utils.IsHostArm():")
    # Fail closed for any download not preverified in the lock.
    replace(script, 'filename = url.split("/")[-1]', 'filename = url.split("/")[-1]\n        if not os.path.isfile(filename):\n            raise RuntimeError("Unpinned or missing archive: " + url)')
    # OpenUSD's static-plugin generator expression was added after the
    # pinned Emscripten image's CMake 3.22. Keep the WASM build compatible
    # without changing the reproducible toolchain.
    private_cmake = source / "cmake/macros/Private.cmake"
    replace(private_cmake,
            '        target_link_libraries(${NAME} INTERFACE "$<LINK_LIBRARY:LOAD_PLUGIN,${NAME}_internal>")',
            '        if(CMAKE_VERSION VERSION_GREATER_EQUAL "3.24")\n'
            '            target_link_libraries(${NAME} INTERFACE "$<LINK_LIBRARY:LOAD_PLUGIN,${NAME}_internal>")\n'
            '        else()\n'
            '            target_link_options(${NAME} INTERFACE "-Wl,--whole-archive,$<TARGET_FILE:${NAME}_internal>,--no-whole-archive")\n'
            '            target_link_libraries(${NAME} INTERFACE ${NAME}_internal)\n'
            '        endif()')
    # Tint and all of its DEPS are immutable Git revisions. The upstream
    # helper ignores git errors; validate every checkout and forbid tags.
    checkout(pin["tint"], downloads / "tint")
    deps = source / "build_scripts/google_depot_tools.py"
    replace(deps, 'git_url, git_tag = raw_url.format(**variables).rsplit(\'@\', 1)',
            'git_url, git_tag = raw_url.format(**variables).rsplit(\'@\', 1)\n        import re\n        if not re.fullmatch(r"[a-f0-9]{40}", git_tag):\n            raise RuntimeError("Unpinned Tint dependency: " + git_tag)')
    replace(deps, '        # Recursive call', '        actual = git("rev-parse", "HEAD")\n        if actual.returncode or actual.stdout.decode().strip() != git_tag:\n            raise RuntimeError("Tint dependency mismatch: " + str(submodule_path))\n\n        # Recursive call')
    # Export the filesystem bridge used by Studio without modifying generated
    # minified code or suppressing runtime error handling.
    cmake = source / "pxr/usdImaging/hdEmscripten/CMakeLists.txt"
    replace(cmake, "target_link_options(hdEmscripten_internal", "target_include_directories(hdEmscripten_internal PRIVATE \"${PROJECT_SOURCE_DIR}\")\ntarget_link_options(hdEmscripten_internal")
    replace(cmake, "-s MODULARIZE=1 -lembind", "-s MODULARIZE=1 -s EXPORTED_RUNTIME_METHODS=['FS'] -lembind")
    delegate = cmake.with_name("webRenderDelegate.cpp")
    replace(delegate, '      _rPrim = _renderDelegateInterface.call<val>("createRPrim", std::string(typeId.GetText()), id.GetAsString());',
            '      // Hydra uses a property path for synthetic instancer prototypes.\n'
            '      const auto scenePath = id.IsPropertyPath()\n'
            '          ? id.GetPrimPath().AppendChild(id.GetNameToken()) : id;\n'
            '      _rPrim = _renderDelegateInterface.call<val>("createRPrim", std::string(typeId.GetText()), scenePath.GetString());')
    replace(delegate, "        _UpdateInstancer(delegate, dirtyBits);",
            '        if (*dirtyBits & (HdChangeTracker::DirtyVisibility | HdChangeTracker::DirtyRenderTag)) {\n'
            '            const bool visible = delegate->GetVisible(id);\n'
            '            const auto renderTag = delegate->GetRenderTag(id).GetString();\n'
            '            runInMainThread([&]() { _rPrim.call<void>("setVisibilityState", visible, renderTag); });\n'
            '        }\n\n'
            '        _UpdateInstancer(delegate, dirtyBits);')
    bindings = cmake.with_name("emHdBindings.cpp")
    replace(bindings, '#include "webSyncDriver.h"', '#include "webSyncDriver.h"\n#include "pxr/base/plug/registry.h"')
    replace(bindings, "EMSCRIPTEN_BINDINGS(test_usd_imaging_emscripten) {",
            'EMSCRIPTEN_BINDINGS(test_usd_imaging_emscripten) {\n'
            '  function("registerViewerPlugins", +[]() {\n'
            '    pxr::PlugRegistry::GetInstance().RegisterPlugins("/usd/plugInfo.json");\n'
            '  });')
    driver = cmake.with_name("webSyncDriver.h")
    replace(driver, '#include "webRenderDelegate.h"', '#include "webRenderDelegate.h"\n#include <stdexcept>')
    replace(driver, '        _renderIndex = HdRenderIndex::New', '        if (!usdStage) {\n            throw std::runtime_error("OpenUSD could not open the stage");\n        }\n\n        _renderIndex = HdRenderIndex::New')
    # Preview can open read-only USDZ packages. Keep skinning opinions in memory.
    replace(driver, "        _stage->Save();\n", "")
    run("python3", str(script), "--build-target", "wasm", "--build-variant", "release",
        "--js-bindings", "--no-tests", "--no-examples", "--no-tutorials",
        "--no-tools", "--no-python", "--no-usdview", "--no-ptex",
        "--no-openvdb", "--no-materialx", "--no-alembic", "--no-draco",
        "--generator", "Unix Makefiles", "-j", str(min(8, os.cpu_count() or 2)), "--src", str(downloads),
        str(WORK / "usd-install"), cwd=source)
    for name in ("emHdBindings.js", "emHdBindings.wasm", "emHdBindings.data", "emHdBindings.worker.js"):
        shutil.copyfile(WORK / "usd-install/bin" / name, OUT / name)
    # Legacy integration expects a global factory and filesystem convenience
    # functions. Adapt the public Module API, not the compiler's internals.
    with (OUT / "emHdBindings.js").open("a") as stream:
        stream.write("\nif(typeof globalThis !== 'undefined') { globalThis['NEEDLE:USD:GET'] = async (...args) => { const module = await getUsdModule(...args); module.registerViewerPlugins(); for (const name of ['readdir', 'analyzePath', 'createPath', 'createDataFile', 'unlink']) module['FS_' + name] = module.FS[name].bind(module.FS); return module; }; }\n")

def compile_mujoco():
    pin = LOCK["mujocoCandidate"]
    source, bindings = WORK / "mujoco", WORK / "bindings"
    checkout(pin, source)
    checkout(pin["bindings"], bindings)
    cmake_args = []
    for name, dependency in pin["dependencies"].items():
        path = WORK / "deps" / name
        checkout(dependency, path)
        cmake_args.append(f"-DFETCHCONTENT_SOURCE_DIR_{name.upper()}={path}")
    # Emscripten provides libm functions through its libc; native find_library
    # does not locate a separate library in the cross-compilation sysroot.
    replace(WORK / "deps/ccd/src/CMakeLists.txt", "if(NOT WIN32)\n  find_library(LIBM_LIBRARY NAMES m)", "if(NOT WIN32 AND NOT EMSCRIPTEN)\n  find_library(LIBM_LIBRARY NAMES m)")
    replace(source / "CMakeLists.txt", "add_library(mujoco SHARED", "add_library(mujoco STATIC")
    # The native SDK install exports are invalid for a private static WASM
    # link and are not part of this build's outputs.
    replace(source / "CMakeLists.txt", "if(NOT (APPLE AND MUJOCO_BUILD_MACOS_FRAMEWORKS))", "if(NOT EMSCRIPTEN AND NOT (APPLE AND MUJOCO_BUILD_MACOS_FRAMEWORKS))")
    replace(source / "plugin/elasticity/CMakeLists.txt", "add_library(elasticity SHARED)", "add_library(elasticity STATIC)")
    # Emscripten musl implements the POSIX reentrant localtime function.
    replace(source / "src/engine/engine_util_errmem.c", "#if defined(_POSIX_C_SOURCE) || defined(__APPLE__) || defined(__STDC_VERSION_TIME_H__)", "#if defined(_POSIX_C_SOURCE) || defined(__APPLE__) || defined(__STDC_VERSION_TIME_H__) || defined(__EMSCRIPTEN__)")
    # Upstream source predates the pinned compiler; retain warnings but avoid
    # promoting newly introduced Clang warnings to hard errors.
    replace(source / "cmake/MujocoOptions.cmake", "set(EXTRA_COMPILE_OPTIONS -Wall -Werror)", "set(EXTRA_COMPILE_OPTIONS -Wall)")
    # Build only the source and compatible embind adapter; no upstream .a,
    # JS or .wasm files are linked or copied.
    (source / "CMakeLists.txt").open("a").write(
        "\nadd_executable(mujoco_wasm /work/bindings/src/main.genned.cc)\n"
        "target_link_libraries(mujoco_wasm PRIVATE mujoco elasticity)\n"
        "set_target_properties(mujoco_wasm PROPERTIES SUFFIX \".js\" RUNTIME_OUTPUT_DIRECTORY /output)\n"
        "target_compile_options(mujoco_wasm PRIVATE -fexceptions)\n"
        "target_link_options(mujoco_wasm PRIVATE --bind -fexceptions -sASSERTIONS=1 "
        "-sALLOW_MEMORY_GROWTH=1 -sEXPORT_ES6=1 -sMODULARIZE=1 -sFORCE_FILESYSTEM=1 "
        "-sEXPORTED_RUNTIME_METHODS=FS,MEMFS -sEXPORT_NAME=load_mujoco)\n")
    run("emcmake", "cmake", "-S", str(source), "-B", str(WORK / "mj-build"),
        "-G", "Unix Makefiles", "-DCMAKE_BUILD_TYPE=Release",
        "-DMUJOCO_BUILD_EXAMPLES=OFF", "-DMUJOCO_BUILD_SIMULATE=OFF",
        "-DMUJOCO_BUILD_TESTS=OFF", "-DMUJOCO_TEST_PYTHON_UTIL=OFF",
        "-DMUJOCO_ENABLE_AVX=OFF", "-DMUJOCO_ENABLE_AVX_INTRINSICS=OFF",
        "-DBUILD_TESTING=OFF", "-DFETCHCONTENT_FULLY_DISCONNECTED=ON", *cmake_args)
    run("cmake", "--build", str(WORK / "mj-build"), "--target", "mujoco_wasm", "--parallel", "2")

def main():
    if len(sys.argv) != 2 or sys.argv[1] not in ("openusd", "mujoco"):
        raise SystemExit("usage: build-cpp-runtime.py openusd|mujoco")
    if WORK.exists() and any(WORK.iterdir()):
        raise RuntimeError("Build requires an empty /work")
    WORK.mkdir(exist_ok=True)
    if any(OUT.iterdir()):
        raise RuntimeError("Build requires an empty /output")
    tc = LOCK["toolchain"]
    os.environ.update(SOURCE_DATE_EPOCH=str(tc["sourceDateEpoch"]), TZ="UTC", LC_ALL="C", PYTHONHASHSEED="0")
    version = run("emcc", "--version", capture=True)
    if tc["emscriptenVersion"] + " (" + tc["emscriptenRevision"] + ")" not in version:
        raise RuntimeError("Compiler mismatch: " + version)
    if run("cmake", "--version", capture=True).splitlines()[0] != "cmake version " + tc["cmakeVersion"]:
        raise RuntimeError("CMake version mismatch")
    if sys.version.split()[0] != tc["pythonVersion"]:
        raise RuntimeError("Python version mismatch")
    {"openusd": compile_usd, "mujoco": compile_mujoco}[sys.argv[1]]()
    files = sorted(OUT.iterdir())
    required = {"openusd": {"emHdBindings.js", "emHdBindings.wasm", "emHdBindings.data", "emHdBindings.worker.js"},
                "mujoco": {"mujoco_wasm.js", "mujoco_wasm.wasm"}}[sys.argv[1]]
    if {p.name for p in files} != required or any(p.stat().st_size == 0 for p in files):
        raise RuntimeError("Unexpected output files")
    manifest = "".join(f"{digest(p)}  {p.name}\n" for p in files)
    (OUT / "SHA256SUMS").write_text(manifest)
    print(manifest)

if __name__ == "__main__":
    main()
