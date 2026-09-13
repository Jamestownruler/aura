#!/usr/bin/env python3
"""
Generate fresh PalmNet embeddings from the new palm images in palm-data-new/.
Matches each image to a student by last name, runs MediaPipe HandLandmarker +
PalmNet TFLite, and outputs a JSON {lrn: embedding[128]} ready to drop into
assets/betelgeuse-palm-embeddings.json.
"""
import os
import sys
import json
import cv2
import numpy as np
import mediapipe as mp
import tensorflow as tf
from pathlib import Path

sys.stdout.reconfigure(encoding='utf-8', errors='replace')

# ──────────────────────────────────────────────────────────────
#  Student map: last name (lowercase) → LRN
# ──────────────────────────────────────────────────────────────
STUDENTS = {
    "abante": "107911160019",
    "antiola": "107901160027",
    "bantayaon": "402029160009",
    "caguimbal": "401954160030",
    "de galicia": "107914160047",
    "de lara": "402064160006",
    "dela questa": "1070114160064",
    "docdocil": "107924170382",
    "fenellere": "107914160034",
    "frani": "107988160025",
    "gaitan": "107911160079",
    "garcia": "108018160116",
    "habla": "401907160020",
    "ignaco": "107402160314",
    "llamas": "107902160274",
    "marco": "107911160103",
    "mendoza": "401909160013",
    "nati": "107901150180",
    "paira": "107914160097",
    "pakingan": "424257150038",
    "ramos": "107924160150",
    "rodrin": "107914160040",
    "roman": "107906160060",
    "san gaspar": "136485160271",
    "santos": "107911160023",
    "semotin": "107912160090",
    "sibbaluca": "406669150161",
    "tiopez": "107963160040",
    "yangorin": "107961160123",
}

# ──────────────────────────────────────────────────────────────
#  Paths
# ──────────────────────────────────────────────────────────────
ROOT = Path(__file__).parent.parent
IMAGE_DIR = ROOT / "palm-data-new"
PALMNET_MODEL = ROOT / "assets" / "palmnet.tflite"
HAND_LANDMARKER_MODEL = ROOT / "android" / "app" / "src" / "main" / "assets" / "hand_landmarker.task"
OUTPUT_JSON = ROOT / "assets" / "betelgeuse-palm-embeddings-new.json"

# ──────────────────────────────────────────────────────────────
#  PalmNet TFLite setup
# ──────────────────────────────────────────────────────────────
interp = tf.lite.Interpreter(model_path=str(PALMNET_MODEL))
interp.allocate_tensors()
inp_idx = interp.get_input_details()[0]['index']
out_idx = interp.get_output_details()[0]['index']
IMG_SIZE = 160

def to_input(roi_bgr: np.ndarray) -> np.ndarray:
    """Color-constancy preprocessing identical to palm-threshold-sweep.py / train-palmnet.py."""
    rgb = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2RGB).astype(np.float32)
    means = rgb.reshape(-1, 3).mean(axis=0)
    return (rgb - means) / 127.5

def embed_roi(roi_bgr: np.ndarray) -> np.ndarray:
    inp = to_input(roi_bgr)
    interp.set_tensor(inp_idx, np.expand_dims(inp, 0))
    interp.invoke()
    emb = interp.get_tensor(out_idx)[0].astype(np.float64)
    n = np.linalg.norm(emb)
    return emb / n if n > 0 else emb

# ──────────────────────────────────────────────────────────────
#  MediaPipe HandLandmarker setup
# ──────────────────────────────────────────────────────────────
BaseOptions = mp.tasks.BaseOptions
HandLandmarker = mp.tasks.vision.HandLandmarker
HandLandmarkerOptions = mp.tasks.vision.HandLandmarkerOptions
VisionRunningMode = mp.tasks.vision.RunningMode

options = HandLandmarkerOptions(
    base_options=BaseOptions(model_asset_path=str(HAND_LANDMARKER_MODEL)),
    running_mode=VisionRunningMode.IMAGE,
    num_hands=1,
    min_hand_detection_confidence=0.4,
    min_hand_presence_confidence=0.4,
    min_tracking_confidence=0.4,
)

# Landmark indices (matching extractPalmRoi / generate-palm-landmark-templates.py)
WRIST, IDX_MCP, MID_MCP, RING_MCP, PKY_MCP = 0, 5, 9, 13, 17
IDX_TIP, MID_TIP, RING_TIP, PKY_TIP = 8, 12, 16, 20

def extract_roi(image_bgr, landmarks):
    """Crop/rotate a 160×160 palm ROI matching extractPalmRoi.kt geometry."""
    h, w = image_bgr.shape[:2]
    pts = np.array([[lm.x * w, lm.y * h] for lm in landmarks], dtype=np.float64)
    wrist, mid = pts[0], pts[9]
    palm_w = float(np.linalg.norm(pts[5] - pts[17]))
    cx, cy = (wrist[0] + mid[0]) / 2, (wrist[1] + mid[1]) / 2
    phi = np.degrees(np.arctan2(mid[1] - wrist[1], mid[0] - wrist[0]))
    # cv2 rotates CCW visually for positive angles; extractPalmRoi's Skia
    # Matrix.postRotate is CW-positive, so its -(phi+90) is CCW -> we pass +(phi+90).
    M = cv2.getRotationMatrix2D((cx, cy), phi + 90, 1.0)
    side = max(2.4 * palm_w, 32.0)
    M[0, 2] += IMG_SIZE / 2 - cx
    M[1, 2] += IMG_SIZE / 2 - cy
    return cv2.warpAffine(image_bgr, M, (IMG_SIZE, IMG_SIZE),
                          flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)

# ──────────────────────────────────────────────────────────────
#  Background removal (rembg). Isolates the palm so the ROI fed
#  to PalmNet contains no distracting background pixels.
# ──────────────────────────────────────────────────────────────
try:
    from rembg import remove as bg_remove, new_session
    _bg_session = new_session("u2net")
    HAS_BG = True
    print("Background removal: ENABLED (rembg/u2net)")
except Exception as _e:
    _bg_session = None
    HAS_BG = False
    print(f"Background removal: DISABLED ({_e})")

def remove_background(image_bgr):
    """Remove background, composite the subject onto white."""
    if not HAS_BG:
        return image_bgr
    rgba = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGBA)
    out = bg_remove(rgba, session=_bg_session, post_process_mask=True)
    alpha = out[:, :, 3:4].astype(np.float32) / 255.0
    white = np.full_like(image_bgr, 255, dtype=np.uint8)
    return (alpha * image_bgr + (1 - alpha) * white).astype(np.uint8)

# ──────────────────────────────────────────────────────────────
#  Main
# ──────────────────────────────────────────────────────────────
def main():
    if not IMAGE_DIR.exists():
        raise SystemExit(f"Image directory not found: {IMAGE_DIR}")
    if not PALMNET_MODEL.exists():
        raise SystemExit(f"PalmNet model not found: {PALMNET_MODEL}")
    if not HAND_LANDMARKER_MODEL.exists():
        raise SystemExit(f"HandLandmarker model not found: {HAND_LANDMARKER_MODEL}")

    embeddings = {}
    failed = []

    with HandLandmarker.create_from_options(options) as landmarker:
        for img_path in sorted(IMAGE_DIR.glob("*.jpeg")) + sorted(IMAGE_DIR.glob("*.jpg")):
            stem = img_path.stem.lower()
            if stem not in STUDENTS:
                print(f"⚠  No LRN mapping for {img_path.name}")
                continue

            lrn = STUDENTS[stem]
            img = cv2.imread(str(img_path))
            if img is None:
                print(f"✗ Failed to read {img_path.name}")
                continue

            # Detect hand on the original frame (matches app's detection path)
            rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
            mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
            result = landmarker.detect(mp_img)

            if not result.hand_landmarks:
                print(f"✗ No hand detected in {img_path.name}")
                failed.append((img_path.name, lrn, "no hand"))
                continue

            # Crop ROI from background-removed image so PalmNet sees a clean palm
            roi = extract_roi(remove_background(img), result.hand_landmarks[0])
            emb = embed_roi(roi)
            embeddings[lrn] = emb.tolist()
            print(f"✓ {img_path.name:30s} → LRN {lrn}  (embedding dim={len(emb)})")

    # Save
    with open(OUTPUT_JSON, "w") as f:
        json.dump(embeddings, f, indent=2)

    print(f"\nGenerated {len(embeddings)} embeddings → {OUTPUT_JSON}")
    if failed:
        print(f"Failed ({len(failed)}): {failed}")

if __name__ == "__main__":
    main()