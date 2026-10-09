package com.anonymous.AURAv2

import android.util.Base64
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.bridge.Arguments
import java.io.ByteArrayOutputStream
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageFormat
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.framework.image.MPImage
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.ImageProcessingOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.handlandmarker.HandLandmarker

class PalmRecognitionModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String {
        return "PalmRecognitionModule"
    }

    private var handLandmarker: HandLandmarker? = null
    private var initError: String? = null

    init {
        try {
            Log.d("PalmRecognitionModule", "=== INITIALIZING PalmRecognitionModule ===")
            
            val baseOptions = BaseOptions.builder()
                .setModelAssetPath("hand_landmarker.task")
                .build()

            val landmarkerOptions = HandLandmarker.HandLandmarkerOptions.builder()
                .setBaseOptions(baseOptions)
                .setRunningMode(RunningMode.IMAGE)
                .setNumHands(1)
                .setMinHandDetectionConfidence(0.55f)
                .setMinHandPresenceConfidence(0.55f)
                .setMinTrackingConfidence(0.5f)
                .build()

            handLandmarker = HandLandmarker.createFromOptions(reactContext, landmarkerOptions)
            Log.d("PalmRecognitionModule", "=== HandLandmarker CREATED SUCCESSFULLY ===")
        } catch (e: Exception) {
            initError = e.message
            Log.e("PalmRecognitionModule", "=== ERROR INITIALIZING HandLandmarker ===", e)
        }
    }

    @ReactMethod
    fun analyzeImage(base64Image: String, promise: Promise) {
        try {
            if (handLandmarker == null) {
                promise.reject("INIT_ERROR", initError ?: "HandLandmarker not initialized")
                return
            }

            // Decode base64 to bitmap
            val imageBytes = Base64.decode(base64Image, Base64.DEFAULT)
            val bitmap = BitmapFactory.decodeByteArray(imageBytes, 0, imageBytes.size)
            
            if (bitmap == null) {
                promise.reject("IMAGE_DECODE_ERROR", "Failed to decode image from base64")
                return
            }

            // Convert to MPImage using BitmapImageBuilder
            val mpImage = BitmapImageBuilder(bitmap).build()
            
            // Process with MediaPipe
            val result = handLandmarker!!.detect(mpImage)
            
            if (result.landmarks().isEmpty()) {
                promise.reject("NO_HAND_DETECTED", "No hand detected in image")
                return
            }

            // Extract landmarks from first detected hand
            val handLandmarks = result.landmarks()[0]
            val landmarksArray = Arguments.createArray()
            
            for (landmark in handLandmarks) {
                val landmarkMap = Arguments.createMap()
                landmarkMap.putDouble("x", landmark.x().toDouble())
                landmarkMap.putDouble("y", landmark.y().toDouble())
                landmarkMap.putDouble("z", landmark.z().toDouble())
                landmarksArray.pushMap(landmarkMap)
            }

            val response = Arguments.createMap()
            response.putArray("landmarks", landmarksArray)
            response.putInt("landmarkCount", handLandmarks.size)
            
            promise.resolve(response)
            
        } catch (e: Exception) {
            Log.e("PalmRecognitionModule", "Error analyzing image", e)
            promise.reject("ANALYSIS_ERROR", e.message ?: "Unknown error during image analysis")
        }
    }

    /**
     * Detects the hand and returns a rotation/scale-normalized 160x160
     * palm-print ROI as base64 JPEG, ready for PalmNet embedding.
     *
     * Alignment mirrors scripts/train-palm-net.py / generate-palm-landmark-templates.py:
     * center = midpoint(wrist, middleMCP); side = 2.4 * dist(indexMCP, pinkyMCP);
     * angle = atan2(dy, dx) + 90deg. NOTE: Android Matrix.postRotate is clockwise
     * for positive angles while cv2.getRotationMatrix2D is counter-clockwise
     * visually, so the sign is negated here.
     */
    @ReactMethod
    fun extractPalmRoi(base64Image: String, promise: Promise) {
        try {
            if (handLandmarker == null) {
                promise.reject("INIT_ERROR", initError ?: "HandLandmarker not initialized")
                return
            }

            val imageBytes = Base64.decode(base64Image, Base64.DEFAULT)
            val bitmap = BitmapFactory.decodeByteArray(imageBytes, 0, imageBytes.size)
            if (bitmap == null) {
                promise.reject("IMAGE_DECODE_ERROR", "Failed to decode image from base64")
                return
            }

            // DEBUG: dump the exact frame the landmarker sees + its verdict
            try {
                val dbg = java.io.File(reactApplicationContext.cacheDir, "palm_debug_input.jpg")
                bitmap.compress(Bitmap.CompressFormat.JPEG, 95, java.io.FileOutputStream(dbg))
                Log.i("PalmRecognitionModule", "DBG input ${bitmap.width}x${bitmap.height} -> ${dbg.absolutePath}")
            } catch (e: Exception) { Log.w("PalmRecognitionModule", "debug dump failed: ${e.message}") }

            val mpImage = BitmapImageBuilder(bitmap).build()
            val result = handLandmarker!!.detect(mpImage)
            if (result.landmarks().isEmpty()) {
                promise.reject("NO_HAND_DETECTED", "No palm detected in image")
                return
            }

            val lm = result.landmarks()[0]
            var boxMinX = 1f
            var boxMinY = 1f
            var boxMaxX = 0f
            var boxMaxY = 0f
            for (p in lm) {
                boxMinX = minOf(boxMinX, p.x())
                boxMaxX = maxOf(boxMaxX, p.x())
                boxMinY = minOf(boxMinY, p.y())
                boxMaxY = maxOf(boxMaxY, p.y())
            }
            val boxArea = (boxMaxX - boxMinX) * (boxMaxY - boxMinY)
            val palmWidthNorm = kotlin.math.hypot(
                (lm[5].x() - lm[17].x()).toDouble(),
                (lm[5].y() - lm[17].y()).toDouble()
            ).toFloat()
            // Texture / blank-wall hallucinations have a tiny landmark spread.
            if (boxArea < MIN_PALM_BOX_AREA || palmWidthNorm < MIN_PALM_WIDTH_NORM) {
                Log.i("PalmRecognitionModule", "Rejecting implausible palm boxArea=$boxArea palmWidth=$palmWidthNorm")
                promise.reject("NO_HAND_DETECTED", "No palm detected in image")
                return
            }

            fun px(i: Int) = lm[i].x() * bitmap.width.toFloat()
            fun py(i: Int) = lm[i].y() * bitmap.height.toFloat()

            val cx = (px(0) + px(9)) / 2f
            val cy = (py(0) + py(9)) / 2f
            val palmWidth = kotlin.math.hypot((px(5) - px(17)).toDouble(), (py(5) - py(17)).toDouble())
            val side = Math.max(2.4 * palmWidth, 32.0).toFloat()
            val phi = Math.toDegrees(Math.atan2((py(9) - py(0)).toDouble(), (px(9) - px(0)).toDouble()))
            val angleDeg = (phi + 90.0).toFloat()

            val matrix = android.graphics.Matrix()
            // cv2 rotates CCW visually; postRotate rotates CW -> negate.
            // CROP FIX (2026-09-21, docs/bugfix-palm-crop-hub.md): scale the
            // side x side crop into the 160x160 canvas. Without postScale the
            // rotated FULL-RES image was drawn 1:1 into the 160px canvas — a
            // ~7x zoomed skin patch, out-of-domain for PalmNet 1.7 (trained on
            // scaled crops, scripts/train-palmnet-v2.py:106-117). `side` was
            // dead code; live palms collapsed onto the nearest template
            // (Antiola hub) — every hand passed as Antiola.
            val scale = ROI_SIZE / side
            matrix.postScale(scale, scale, cx, cy)
            matrix.postRotate(-angleDeg, cx, cy)
            matrix.postTranslate(ROI_SIZE / 2f - cx, ROI_SIZE / 2f - cy)

            val roi = Bitmap.createBitmap(ROI_SIZE, ROI_SIZE, Bitmap.Config.ARGB_8888)
            val canvas = android.graphics.Canvas(roi)
            val paint = android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)
            canvas.drawBitmap(bitmap, matrix, paint)

            val out = ByteArrayOutputStream()
            roi.compress(Bitmap.CompressFormat.JPEG, 92, out)
            val response = Arguments.createMap()
            response.putString("roiBase64", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP))
            response.putInt("roiSize", ROI_SIZE)
            promise.resolve(response)
        } catch (e: Exception) {
            Log.e("PalmRecognitionModule", "Error extracting palm ROI", e)
            promise.reject("ROI_ERROR", e.message ?: "Unknown error during palm ROI extraction")
        }
    }

    companion object {
        private const val ROI_SIZE = 160
        private const val MIN_PALM_BOX_AREA = 0.04f
        private const val MIN_PALM_WIDTH_NORM = 0.06f
    }
}
