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
