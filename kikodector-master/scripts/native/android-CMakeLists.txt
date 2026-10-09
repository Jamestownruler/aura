# Canonical copy of android/CMakeLists.txt (hand-maintained).
#
# `expo prebuild --clean` deletes the whole android/ tree, so this file lives
# outside it and scripts/apply-native-handpatches.js copies it to
# android/CMakeLists.txt. Keep this file and android/CMakeLists.txt identical.
#
# WHY THE PROJECT NAME MUST STAY `appmodules`
#   ReactNative-application.cmake builds `add_library(${CMAKE_PROJECT_NAME} SHARED ...)`
#   from react-native's default-app-setup/OnLoad.cpp + the autolinked
#   build/generated/autolinking/src/main/jni/*.cpp. The top-level project name
#   is the file name of the shipped library, and SoLoader looks for
#   `libappmodules.so`.
#   That OnLoad.cpp's JNI_OnLoad is the ONLY thing that installs
#     * DefaultTurboModuleManagerDelegate::javaModuleProvider  (core
#       TurboModules: PlatformConstants, DeviceInfo, ...)
#     * DefaultTurboModuleManagerDelegate::cxxModuleProvider
#     * DefaultComponentsRegistry::registerComponentDescriptorsFromEntryPoint
#   If libappmodules.so is missing from the APK, SoLoader logs
#   "Failed to recover" for it and JS dies at startup with
#   `[runtime not ready]: Invariant Violation: TurboModuleRegistry.getEnforcing(...):
#    'PlatformConstants' could not be found`.
#   So: never rename this project to `aura` and never drop the include of
#   ReactNative-application.cmake.
cmake_minimum_required(VERSION 3.9.0)

project(appmodules)

# Nitrogen-generated headers use C++20 (abbreviated function templates).
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS ON)

# Memory guard for small build machines. This project is built on an 8 GB box,
# where React Native's autolinked codegen libraries (react_codegen_*) plus
# libappmodules/libaura compile as one Ninja graph: with Ninja's default
# parallelism clang dies with `LLVM ERROR: out of memory` /
# `Couldn't execute program ...: The paging file is too small for this operation
# to complete. (0x5AF)`. Routing all compiles through a 2-slot Ninja job pool
# bounds peak memory. Builds resume incrementally, so a retry only redoes what
# failed. Override per build with -DAURA_COMPILE_JOBS=<n> (0 = Ninja default).
set(AURA_COMPILE_JOBS 2 CACHE STRING
    "Concurrent Ninja compile jobs for the :app C++ build (0 = Ninja default)")
if(AURA_COMPILE_JOBS GREATER 0)
  set(CMAKE_JOB_POOLS "aura_compile=${AURA_COMPILE_JOBS}")
  set(CMAKE_JOB_POOL_COMPILE aura_compile)
endif()

# Builds libappmodules.so with the TurboModule/component registration above,
# and pulls in the ReactAndroid + fbjni prefab packages.
include(${REACT_ANDROID_DIR}/cmake-utils/ReactNative-application.cmake)

# The Nitro HybridObjects for this app ship in their own `libaura.so`, loaded by
# `auraOnLoad.initializeNative()` in MainApplication.kt — which only does
# System.loadLibrary("aura"). Registering the HybridObjects therefore depends on
# the JNI_OnLoad in src/main/jni/cpp-adapter.cpp, so that file must stay in the
# build (it is restored from scripts/native/cpp-adapter.cpp).
add_library(
  aura SHARED
  src/main/jni/cpp-adapter.cpp
)

# Nitrogen autolinking: auraOnLoad.cpp, the generated spec bindings and the
# NitroModules/fbjni/ReactAndroid linkage, all attached to the `aura` target via
# target_sources()/target_link_libraries(). Relative paths inside that file
# resolve against this file's directory (`android/`), so `../nitrogen` points at
# the repo-root `nitrogen/` folder.
include(${CMAKE_CURRENT_SOURCE_DIR}/../nitrogen/generated/android/aura+autolinking.cmake)

# VisionCamera frame types (HybridFrameSpec) used by the aura specs:
# <VisionCamera/HybridFrameSpec.hpp> headers + the JHybridFrameSpec symbols.
#
# Preferred path is the prefab package published by react-native-vision-camera
# (works because Android Gradle Plugin enables prefab consumption for :app).
# If AGP does not expose that project-dependency prefab package to :app CMake
# discovery, fall back to the artifacts vision-camera's own build stages inside
# node_modules — vision-camera is a :app dependency, so its prepareHeaders task
# and CMake build always run before :app links.
find_package(react-native-vision-camera QUIET)
if(TARGET react-native-vision-camera::VisionCamera)
  message(STATUS "aura: linking VisionCamera through its prefab package")
  target_link_libraries(
    aura
    react-native-vision-camera::VisionCamera
  )
else()
  message(WARNING
    "aura: react-native-vision-camera prefab package not found; falling back to "
    "direct staged headers/.so paths under node_modules.")
  set(VISION_CAMERA_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../node_modules/react-native-vision-camera/android")
  target_include_directories(
    aura PRIVATE
    "${VISION_CAMERA_DIR}/build/headers/visioncamera"
  )
  target_link_libraries(
    aura
    "${VISION_CAMERA_DIR}/build/intermediates/cmake/release/obj/${ANDROID_ABI}/libVisionCamera.so"
  )
endif()