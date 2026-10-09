// Canonical copy of android/src/main/jni/cpp-adapter.cpp (hand-maintained).
//
// `expo prebuild --clean` deletes the whole android/ tree, so this file lives
// outside it and scripts/apply-native-handpatches.js copies it to
// android/src/main/jni/cpp-adapter.cpp. Keep both copies identical.
//
// This is the JNI_OnLoad for libaura.so. `auraOnLoad.initializeNative()` only
// calls System.loadLibrary("aura") (it is not a native method), so without this
// JNI_OnLoad `margelo::nitro::aura::registerAllNatives()` never runs and
// NitroModules.createHybridObject("PalmFrameDetector"/"FaceFrameDetector")
// fails with "Unknown HybridObject type".
//
// The symbol name must track nitrogen/generated/android/auraOnLoad.hpp:
// recent nitrogen exposes `registerAllNatives()`, older versions exposed
// `initialize(JavaVM*)`.
#include "auraOnLoad.hpp"

#include <fbjni/fbjni.h>
#include <jni.h>

extern "C" __attribute__((visibility("default"))) int auraVersion() {
  return 1;
}

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
  return facebook::jni::initialize(vm, []() {
    margelo::nitro::aura::registerAllNatives();
  });
}