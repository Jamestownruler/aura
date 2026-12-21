package com.anonymous.AURAv2

import android.util.Base64
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.bridge.Arguments
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.facedetector.FaceDetector
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker

class FaceDetectionModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String {
        return "FaceDetectionModule"
    }

    private var faceDetector: FaceDetector? = null
    private var initError: String? = null

    init {
        try {
            Log.d("FaceDetectionModule", "=== INITIALIZING FaceDetectionModule ===")

            val baseOptions = BaseOptions.builder()
                .setModelAssetPath("blaze_face_short_range.tflite")
                .build()

            val detectorOptions = FaceDetector.FaceDetectorOptions.builder()
                .setBaseOptions(baseOptions)
                .setRunningMode(com.google.mediapipe.tasks.vision.core.RunningMode.IMAGE)
                .setMinDetectionConfidence(0.4f)
                .build()

            faceDetector = FaceDetector.createFromOptions(reactContext, detectorOptions)
            Log.d("FaceDetectionModule", "=== FaceDetector CREATED SUCCESSFULLY ===")
        } catch (e: Exception) {
            initError = e.message
            Log.e("FaceDetectionModule", "=== ERROR INITIALIZING FaceDetector ===", e)
        }
    }

    @ReactMethod
    fun detect(base64Image: String, promise: Promise) {
        try {
            if (faceDetector == null) {
                promise.reject("INIT_ERROR", initError ?: "FaceDetector not initialized")
                return
            }

            val imageBytes = Base64.decode(base64Image, Base64.DEFAULT)
            val bitmap = BitmapFactory.decodeByteArray(imageBytes, 0, imageBytes.size)

            if (bitmap == null) {
                promise.reject("IMAGE_DECODE_ERROR", "Failed to decode image from base64")
                return
            }

            val mpImage = BitmapImageBuilder(bitmap).build()
            val result = faceDetector!!.detect(mpImage)

            // Always resolve with the full detection list; goldilocks policy
            // (no face / multiple / too far / too close / off-center) is decided in JS.
            val facesArray = Arguments.createArray()
            for (detection in result.detections()) {
                val bbox = detection.boundingBox()
                val faceMap: WritableMap = Arguments.createMap()
                // Normalize bounding box to [0,1] relative to the decoded bitmap.
                faceMap.putDouble("xMin", bbox.left.toDouble() / bitmap.width)
                faceMap.putDouble("yMin", bbox.top.toDouble() / bitmap.height)
                faceMap.putDouble(
                    "width",
                    (bbox.right - bbox.left).toDouble() / bitmap.width
                )
                faceMap.putDouble(
                    "height",
                    (bbox.bottom - bbox.top).toDouble() / bitmap.height
                )
                if (!detection.categories().isEmpty()) {
                    faceMap.putDouble("score", detection.categories()[0].score().toDouble())
                } else {
                    faceMap.putDouble("score", 1.0)
                }
                facesArray.pushMap(faceMap)
            }

            val response = Arguments.createMap()
            response.putArray("faces", facesArray)
            response.putInt("imageWidth", bitmap.width)
            response.putInt("imageHeight", bitmap.height)

            promise.resolve(response)

        } catch (e: Exception) {
            Log.e("FaceDetectionModule", "Error detecting faces", e)
            promise.reject("DETECTION_ERROR", e.message ?: "Unknown error during face detection")
        }
    }

  // ---- 1.7-2 face liveness: blink blendshapes (photo-burst challenge) ----
  private var blinkLandmarker: FaceLandmarker? = null

  private fun getBlinkLandmarker(): FaceLandmarker? {
    if (blinkLandmarker == null) {
      blinkLandmarker = try {
        val options = FaceLandmarker.FaceLandmarkerOptions.builder()
          .setBaseOptions(BaseOptions.builder().setModelAssetPath("face_landmarker.task").build())
          .setRunningMode(com.google.mediapipe.tasks.vision.core.RunningMode.IMAGE)
          .setOutputFaceBlendshapes(true)
          .setNumFaces(1)
          .build()
        // reactContext is a constructor PARAMETER (init-scope only) —
        // member functions must use the inherited getter.
        FaceLandmarker.createFromOptions(reactApplicationContext, options)
      } catch (e: Exception) {
        Log.e("FaceDetectionModule", "FaceLandmarker init failed: ${e.message}")
        null
      }
    }
    return blinkLandmarker
  }

  /**
   * Liveness probe for ONE still: returns eyeBlink scores (0 = open, 1 = closed)
   * plus jawOpen (0 = shut, 1 = wide) from MediaPipe blendshapes. The JS layer
   * bursts several stills and checks that the challenged scores traverse
   * open->closed (blink) or closed->open->closed (mouth, v1.5) — printed
   * photos cannot produce either traversal on command.
   */
  @ReactMethod
  fun detectBlink(base64Image: String, promise: Promise) {
    try {
      val landmarker = getBlinkLandmarker() ?: run {
        promise.reject("INIT_ERROR", "FaceLandmarker not initialized")
        return
      }
      val imageBytes = Base64.decode(base64Image, Base64.DEFAULT)
      val bitmap = BitmapFactory.decodeByteArray(imageBytes, 0, imageBytes.size)
      if (bitmap == null) {
        promise.reject("IMAGE_DECODE_ERROR", "Failed to decode image from base64")
        return
      }
      val mpImage = BitmapImageBuilder(bitmap).build()
      val result = landmarker.detect(mpImage)
      val blend = result.faceBlendshapes().orElse(null)
      val cats = blend?.firstOrNull()
      var blinkLeft = 0.0
      var blinkRight = 0.0
      var jawOpen = 0.0
      if (cats != null) {
        for (c in cats) {
          when (c.categoryName()) {
            "eyeBlinkLeft" -> blinkLeft = c.score().toDouble()
            "eyeBlinkRight" -> blinkRight = c.score().toDouble()
            "jawOpen" -> jawOpen = c.score().toDouble()
          }
        }
      }
      val map = Arguments.createMap()
      map.putBoolean("faceFound", cats != null)
      map.putDouble("blinkLeft", blinkLeft)
      map.putDouble("blinkRight", blinkRight)
      map.putDouble("jawOpen", jawOpen)
      promise.resolve(map)
    } catch (e: Exception) {
      Log.e("FaceDetectionModule", "Blink detection failed", e)
      promise.reject("BLINK_ERROR", e.message ?: "Blink detection failed")
    }
  }
}