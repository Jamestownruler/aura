cmake_minimum_required(VERSION 3.9.0)

# The project name must stay `appmodules`: React Native's application CMake
# names its library after the top-level project, and SoLoader looks for
# `libappmodules.so`. Its JNI_OnLoad installs
# DefaultTurboModuleManagerDelegate::javaModuleProvider, which is the only path
# that resolves core TurboModules such as PlatformConstants.
project(appmodules)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

include(${REACT_ANDROID_DIR}/cmake-utils/ReactNative-application.cmake)

# The Nitro HybridObjects for this app ship in their own `libaura.so`, which
# `auraOnLoad.initializeNative()` loads from MainApplication.
add_library(
  aura SHARED
  src/main/jni/cpp-adapter.cpp
)

# Nitrogen autolinking: auraOnLoad.cpp, generated spec bindings and the
# NitroModules/fbjni/ReactAndroid linkage. Relative paths in that file
# resolve against this file's directory (`android/`), so `../nitrogen`
# points at the repo-root `nitrogen/` folder.
include(${CMAKE_CURRENT_SOURCE_DIR}/../nitrogen/generated/android/aura+autolinking.cmake)

# Needed for the `Frame` pass-through in the Palm/Face detectors:
# <VisionCamera/HybridFrameSpec.hpp> headers + the JHybridFrameSpec symbols.
find_package(react-native-vision-camera REQUIRED)
target_link_libraries(
  aura
  react-native-vision-camera::VisionCamera
)
