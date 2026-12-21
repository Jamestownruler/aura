package com.margelo.nitro.aura

import android.graphics.Bitmap
import android.util.Log
import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.handlandmarker.HandLandmarker
import com.margelo.nitro.NitroModules
import com.margelo.nitro.camera.HybridFrameSpec
import com.margelo.nitro.camera.extensions.toBitmap
import com.margelo.nitro.camera.public.NativeFrame
import com.margelo.nitro.core.NullType

/**
 * Nitro hybrid object backing "PalmFrameDetector".
 *
 * Runs MediaPipe Hand Landmarker over a VisionCamera v5 frame and returns
 * the dominant hand's normalized bounding box + hand count. Called from the
 * live goldilocks worklet via `createHybridObject('PalmFrameDetector')`.
 */
@DoNotStrip
@Keep
class PalmFrameDetector : HybridPalmFrameDetectorSpec() {

  private var lastRun = 0L

  private val landmarker: HandLandmarker? by lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
    val context = NitroModules.applicationContext?.applicationContext ?: return@lazy null
    try {
      val baseOptions =
        BaseOptions.builder().setModelAssetPath("hand_landmarker.task").build()
      val options =
        HandLandmarker.HandLandmarkerOptions.builder()
          .setBaseOptions(baseOptions)
          .setRunningMode(RunningMode.IMAGE)
          .setNumHands(2)
          .setMinHandDetectionConfidence(0.5f)
          .setMinHandPresenceConfidence(0.5f)
          .setMinTrackingConfidence(0.5f)
          .build()
      HandLandmarker.createFromOptions(context, options).also {
        Log.i(TAG, "HandLandmarker ready for frame processor")
      }
    } catch (e: Exception) {
      Log.e(TAG, "init failed: ${e.message}")
      null
    }
  }

  override fun detect(frame: HybridFrameSpec): Variant_NullType_DetectionBox {
    val now = System.currentTimeMillis()
    if (now - lastRun < MIN_INTERVAL_MS) return Variant_NullType_DetectionBox.create(NullType.NULL)
    lastRun = now

    val lm = landmarker ?: return Variant_NullType_DetectionBox.create(NullType.NULL)
    val image = (frame as? NativeFrame)?.image ?: return Variant_NullType_DetectionBox.create(NullType.NULL)

    return try {
      val bitmap0 = image.toBitmap(frame.orientation, frame.isMirrored)

      val scaleFactor = 360f / maxOf(bitmap0.width, bitmap0.height)
      val scaled =
        if (scaleFactor < 1f) {
          Bitmap.createScaledBitmap(
            bitmap0,
            (bitmap0.width * scaleFactor).toInt().coerceAtLeast(1),
            (bitmap0.height * scaleFactor).toInt().coerceAtLeast(1),
            true
          )
        } else bitmap0

      val mpImage = BitmapImageBuilder(scaled).build()
      val detections = lm.detect(mpImage).landmarks()

      if (detections.isEmpty()) {
        emptyBox()
      } else {
        // dominant hand = the one with the largest landmark spread
        var bestIdx = 0
        var bestArea = 0f
        for ((idx, hand) in detections.withIndex()) {
          var minX = 1f
          var minY = 1f
          var maxX = 0f
          var maxY = 0f
          for (p in hand) {
            minX = minOf(minX, p.x())
            maxX = maxOf(maxX, p.x())
            minY = minOf(minY, p.y())
            maxY = maxOf(maxY, p.y())
          }
          val area = (maxX - minX) * (maxY - minY)
          if (area > bestArea) {
            bestArea = area
            bestIdx = idx
          }
        }
        if (bestArea < MIN_HAND_BOX_AREA) {
          emptyBox()
        } else {
        var minX = 1f
        var minY = 1f
        var maxX = 0f
        var maxY = 0f
        for (p in detections[bestIdx]) {
          minX = minOf(minX, p.x())
          maxX = maxOf(maxX, p.x())
          minY = minOf(minY, p.y())
          maxY = maxOf(maxY, p.y())
        }
        Variant_NullType_DetectionBox.create(
          DetectionBox(
            minX.toDouble(),
            minY.toDouble(),
            (maxX - minX).toDouble(),
            (maxY - minY).toDouble(),
            detections.size.toDouble()
          )
        )
        }
      }
    } catch (e: Exception) {
      Log.w(TAG, "frame detect failed: ${e.message}")
      Variant_NullType_DetectionBox.create(NullType.NULL)
    }
  }

  companion object {
    private const val TAG = "PalmFrameDetector"
    private const val MIN_INTERVAL_MS = 60L
    private const val MIN_HAND_BOX_AREA = 0.04f

    private fun emptyBox(): Variant_NullType_DetectionBox {
      return Variant_NullType_DetectionBox.create(
        DetectionBox(0.0, 0.0, 0.0, 0.0, 0.0)
      )
    }
  }
}