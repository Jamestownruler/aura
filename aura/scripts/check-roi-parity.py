#!/usr/bin/env python3
"""Empirically compare the Python (cv2) ROI transform vs the Android-emulated
transform for every student photo. If the two pipelines disagree, the
embeddings will diverge exactly like the live failure shows."""
import csv, re, sys
from pathlib import Path
import cv2
import numpy as np
import mediapipe as mp
import tensorflow as tf

sys.stdout.reconfigure(encoding='utf-8', errors='replace')
IMG = 160

def normalize_text(t): return re.sub(r'\s+', ' ', str(t).strip().lower())
def load_roster(p):
    students = {}
    for row in csv.DictReader(open(p, encoding='utf-8')):
        keys = {normalize_text(k): v.strip() for k, v in row.items()}
        lrn = keys.get('lrn') or keys.get('id'); name = keys.get('name') or keys.get('full_name')
        if lrn and name: students[lrn] = name
    return students
def last_name_candidates(full_name):
    normalized = normalize_text(full_name).replace(',', '')
    words = [w for w in normalized.split(' ') if w]
    cands = []
    if ',' in full_name:
        lp = full_name.split(',')[0].strip()
        cands += [normalize_text(lp), normalize_text(lp).replace(' ', '')]
    else:
        cands.append(words[-1])
        if len(words) >= 2:
            cands.append(' '.join(words[-2:]).replace(' ', ''))
    return list(dict.fromkeys(cands))

def landmarks_px(lms, w, h):
    return np.array([[p.x*w, p.y*h] for p in lms], dtype=np.float64)

def py_crop(image_bgr, pts):
    """scripts/generate-palm-landmark-templates.py geometry."""
    h, w = image_bgr.shape[:2]
    wrist, mid = pts[0], pts[9]
    palm_w = float(np.linalg.norm(pts[5]-pts[17]))
    cx, cy = (wrist[0]+mid[0])/2, (wrist[1]+mid[1])/2
    phi = np.degrees(np.arctan2(mid[1]-wrist[1], mid[0]-wrist[0]))
    # 2026-09-21: ship geometry = trainer crop (train-palmnet-v2.py:106-117) —
    # scale the 2.4*palm_w square into the IMG canvas. Was scale=1.0, the
    # pre-crop-fix patch geometry that caused the Antiola hub false-accepts
    # (docs/bugfix-palm-crop-hub.md).
    side = max(2.4 * palm_w, 32.0)
    M = cv2.getRotationMatrix2D((cx, cy), phi+90.0, IMG / side)
    M[0,2] += IMG/2 - cx; M[1,2] += IMG/2 - cy
    return cv2.warpAffine(image_bgr, M, (IMG, IMG), flags=cv2.INTER_LINEAR,
                          borderMode=cv2.BORDER_REPLICATE)

def android_crop(image_bgr, pts):
    """Kotlin FaceDetection/PalmRecognitionModule geometry (post-2026-09-21):
    Matrix.postScale(IMG/side, IMG/side, cx, cy) then
    postRotate(-angleDeg, cx, cy) [positive = CW visually]
    then postTranslate(out/2 - cx, out/2 - cy)."""
    h, w = image_bgr.shape[:2]
    wrist, mid = pts[0], pts[9]
    palm_w = float(np.linalg.norm(pts[5]-pts[17]))
    cx, cy = (wrist[0]+mid[0])/2, (wrist[1]+mid[1])/2
    phi = np.degrees(np.arctan2(mid[1]-wrist[1], mid[0]-wrist[0]))
    angle_deg = phi + 90.0
    # Build the same matrix Android would: scale about (cx,cy), rotate about
    # (cx,cy) by -angleDeg (postRotate is CW-positive), then translate center
    # to crop center. Scale and rotation share the pivot, so they commute —
    # apply the scale factor directly to the linear block and the pivot term.
    side = max(2.4 * palm_w, 32.0)
    s = IMG / side
    th = np.deg2rad(-angle_deg)
    cos_t, sin_t = np.cos(th), np.sin(th)
    # Rotation about pivot: x' = px + (x-px)cos - (y-py)sin ; y' = py + (x-px)sin + (y-py)cos
    M = np.array([[s*cos_t, -s*sin_t, cx - s*cx*cos_t + s*cy*sin_t],
                  [s*sin_t,  s*cos_t, cy - s*cx*sin_t - s*cy*cos_t]], dtype=np.float64)
    M[0,2] += IMG/2 - cx
    M[1,2] += IMG/2 - cy
    return cv2.warpAffine(image_bgr, M, (IMG, IMG), flags=cv2.INTER_LINEAR,
                          borderMode=cv2.BORDER_REPLICATE)

interp = tf.lite.Interpreter(model_path='./assets/palmnet.tflite'); interp.allocate_tensors()
ii, oi = interp.get_input_details()[0]['index'], interp.get_output_details()[0]['index']
def embed(roi):
    x = (cv2.cvtColor(roi, cv2.COLOR_BGR2RGB).astype(np.float32)-127.5)/127.5
    interp.set_tensor(ii, np.expand_dims(x, 0)); interp.invoke()
    e = interp.get_tensor(oi)[0].astype(np.float64); n = np.linalg.norm(e)
    return e/n if n > 0 else e

roster = load_roster('./necessery/roster.csv')
image_map = {normalize_text(f.stem): f for f in Path('./necessery/10-Betelgeuse palm-data').iterdir()
             if f.suffix.lower() in ('.jpg','.jpeg','.png','.webp')}
opts = mp.tasks.vision.HandLandmarkerOptions(
    base_options=mp.tasks.BaseOptions(model_asset_path='./android/app/src/main/assets/hand_landmarker.task'),
    running_mode=mp.tasks.vision.RunningMode.IMAGE, num_hands=1,
    min_hand_detection_confidence=0.4, min_hand_presence_confidence=0.4)

print(f'{"student":<32} {"cos(py,android)":>16}')
diffs = []
with mp.tasks.vision.HandLandmarker.create_from_options(opts) as lm:
    for lrn, name in sorted(roster.items()):
        path = next((image_map[c] for c in last_name_candidates(name) if c in image_map), None)
        img = cv2.imread(str(path))
        res = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(img, cv2.COLOR_BGR2RGB)))
        if not res.hand_landmarks:
            continue
        pts = landmarks_px(res.hand_landmarks[0], img.shape[1], img.shape[0])
        ea = embed(py_crop(img, pts))
        eb = embed(android_crop(img, pts))
        s = float(np.dot(ea, eb))
        diffs.append(s)
        print(f'{name:<32} {s:+16.4f}')

d = np.array(diffs)
print(f'\ncos(Python ROI, Android ROI): mean={d.mean():.4f} min={d.min():.4f} max={d.max():.4f}')
print(f'Pipelines {"AGREE" if d.mean() > 0.95 else "DISAGREE — this is the palm bug"}')
