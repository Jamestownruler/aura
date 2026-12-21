package com.margelo.nitro.aura

import android.graphics.Bitmap
import android.util.Log
import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.facedetector.FaceDetector
import com.margelo.nitro.NitroModules
import com.margelo.nitro.camera.HybridFrameSpec
import com.margelo.nitro.camera.extensions.toBitmap
import com.margelo.nitro.camera.public.NativeFrame
import com.margelo.nitro.core.NullType

/**
 * Nitro hybrid object backing "FaceFrameDetector".
 *
 * Runs MediaPipe BlazeFace over a VisionCamera v5 frame and returns the
 * dominant face's normalized bounding box + face count. Called from the
 * live goldilocks worklet via `createHybridObject('FaceFrameDetector')`.
 */
@DoNotStrip
@Keep
class FaceFrameDetector : HybridFaceFrameDetectorSpec() {

  private var lastRun = 0L

  private val detector: FaceDetector? by lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
    val context = NitroModules.applicationContext?.applicationContext ?: return@lazy null
    try {
      val baseOptions =
        BaseOptions.builder().setModelAssetPath("blaze_face_short_range.tflite").build()
      val options =
        FaceDetector.FaceDetectorOptions.builder()
          .setBaseOptions(baseOptions)
          .setRunningMode(RunningMode.IMAGE)
          .setMinDetectionConfidence(0.35f)
          .build()
      FaceDetector.createFromOptions(context, options).also {
        Log.i(TAG, "FaceDetector ready for frame processor")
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

    val det = detector ?: return Variant_NullType_DetectionBox.create(NullType.NULL)
    val image = (frame as? NativeFrame)?.image ?: return Variant_NullType_DetectionBox.create(NullType.NULL)

    return try {
      val upright = image.toBitmap(frame.orientation, frame.isMirrored)

      // Downscale for speed; box stays normalized so scale does not matter.
      val maxSide = 360
      val scaleFactor = maxSide / maxOf(upright.width, upright.height).toFloat()
      val scaled =
        if (scaleFactor < 1f) {
          Bitmap.createScaledBitmap(
            upright,
            (upright.width * scaleFactor).toInt().coerceAtLeast(1),
            (upright.height * scaleFactor).toInt().coerceAtLeast(1),
            true
          )
        } else upright

      val mpImage = BitmapImageBuilder(scaled).build()
      val detections = det.detect(mpImage).detections()

      if (detections.isEmpty()) {
        Variant_NullType_DetectionBox.create(NullType.NULL)
      } else {
        // dominant face = largest box
        val best = detections.maxByOrNull { it.boundingBox().width() * it.boundingBox().height() }!!
        val bb = best.boundingBox()
        Variant_NullType_DetectionBox.create(
          DetectionBox(
            bb.left.toDouble() / scaled.width,
            bb.top.toDouble() / scaled.height,
            bb.width().toDouble() / scaled.width,
            bb.height().toDouble() / scaled.height,
            detections.size.toDouble()
          )
        )
      }
    } catch (e: Exception) {
      Log.w(TAG, "frame detect failed: ${e.message}")
      Variant_NullType_DetectionBox.create(NullType.NULL)
    }
  }

  companion object {
    private const val TAG = "FaceFrameDetector"
    private const val MIN_INTERVAL_MS = 60L
  }
}