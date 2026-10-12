#!/usr/bin/env python3
"""Post-fix validation for docs/bugfix-palm-crop-hub.md.

Checks, using the SHIPPED palmnet-v1_7 model:
  1. FIXED app geometry (postScale + postRotate + postTranslate, exactly what
     the patched Kotlin now does) == trainer geometry (cv2 with 160/side):
     embeddings must be ~identical (cos >= 0.99).
  2. Stranger hands (11K-Hands, full-res) under the FIXED geometry: no template
     reaches the 0.60 bar (before the fix, Antiola hit +0.815 on a stranger).
  3. Each enrolled student's own hand (upscaled crop -> full-res stand-in)
     under the FIXED geometry: self-score should be far above the broken
     baseline (self mean was +0.031; 4/28 passed as Antiola).

Run: python scripts/palm-fix-parity.py
"""
import json
import re
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np
import tensorflow as tf

ROOT = Path(__file__).resolve().parents[1]
IMG = 160
ANTIOLA = '107901160027'
BAR = 0.60

tf.get_logger().setLevel('ERROR')

src = (ROOT / 'src/config/localStudents.ts').read_text(encoding='utf-8')
NAMES = {lrn: name for name, lrn in re.findall(r'name:\s*"([^"]+)",\s*lrn:\s*"(\d+)"', src)}
TEMPLATES = {
    k: np.asarray(v, dtype=np.float64)
    for k, v in json.loads((ROOT / 'assets/betelgeuse-palm-embeddings-v1_7.json').read_text()).items()
    if v
}

interp = tf.lite.Interpreter(model_path=str(ROOT / 'assets/palmnet-v1_7.tflite'))
interp.allocate_tensors()
IN = interp.get_input_details()[0]['index']
OUT = interp.get_output_details()[0]['index']


def embed(roi_bgr):
    rgb = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2RGB).astype(np.float32)
    means = rgb.reshape(-1, 3).mean(axis=0)
    x = ((rgb - means) / 127.5)[None].astype(np.float32)
    interp.set_tensor(IN, x)
    interp.invoke()
    e = interp.get_tensor(OUT)[0].astype(np.float64)
    n = np.linalg.norm(e)
    return e / n if n > 0 else e


def landmarks(img):
    opts = mp.tasks.vision.HandLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(
            model_asset_path=str(ROOT / 'android/app/src/main/assets/hand_landmarker.task')),
        running_mode=mp.tasks.vision.RunningMode.IMAGE,
        num_hands=1,
        min_hand_detection_confidence=0.55,
        min_hand_presence_confidence=0.55)
    lm = mp.tasks.vision.HandLandmarker.create_from_options(opts)
    res = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB,
                             data=cv2.cvtColor(img, cv2.COLOR_BGR2RGB)))
    lm.close()
    if not res.hand_landmarks:
        return None
    h, w = img.shape[:2]
    return np.array([[p.x * w, p.y * h] for p in res.hand_landmarks[0]], dtype=np.float64)


def geometry(pts):
    wrist, mid = pts[0], pts[9]
    palm_w = float(np.linalg.norm(pts[5] - pts[17]))
    cx, cy = (wrist[0] + mid[0]) / 2.0, (wrist[1] + mid[1]) / 2.0
    phi = np.degrees(np.arctan2(mid[1] - wrist[1], mid[0] - wrist[0]))
    side = max(2.4 * palm_w, 32.0)
    return cx, cy, phi + 90.0, side


def roi_trainer(img, pts):
    cx, cy, ang, side = geometry(pts)
    M = cv2.getRotationMatrix2D((cx, cy), ang, IMG / side)
    M[0, 2] += IMG / 2.0 - cx
    M[1, 2] += IMG / 2.0 - cy
    return cv2.warpAffine(img, M, (IMG, IMG), flags=cv2.INTER_LINEAR,
                          borderMode=cv2.BORDER_REPLICATE)


def roi_fixed_app(img, pts):
    """Manual Android matrix WITH the new postScale (mirrors patched Kotlin)."""
    cx, cy, ang, side = geometry(pts)
    s = IMG / side
    th = np.deg2rad(-ang)          # postRotate CW-positive -> negate
    c, sn = np.cos(th), np.sin(th)
    M = np.array([[s * c, -s * sn, cx - s * cx * c + s * cy * sn],
                  [s * sn,  s * c, cy - s * cx * sn - s * cy * c]])
    M[0, 2] += IMG / 2.0 - cx
    M[1, 2] += IMG / 2.0 - cy
    return cv2.warpAffine(img, M, (IMG, IMG), flags=cv2.INTER_LINEAR,
                          borderMode=cv2.BORDER_REPLICATE)


def best_sims(e):
    s = {k: float(np.dot(e, TEMPLATES[k])) for k in TEMPLATES}
    best = max(s.items(), key=lambda kv: kv[1])
    return s[ANTIOLA], best


print('=== 1+2: stranger hands, fixed geometry (parity + FAR) ===')
for name in ('f_p.jpg', 'm_p.jpg', 'f_d.jpg', 'm_d.jpg'):
    p = ROOT.parent / '11K-Hands/gender_classification/test' / name
    img = cv2.imread(str(p))
    pts = landmarks(img)
    if pts is None:
        print(f'  {name}: no hand pose detected (skipped)')
        continue
    e_tr = embed(roi_trainer(img, pts))
    e_fx = embed(roi_fixed_app(img, pts))
    parity = float(np.dot(e_tr, e_fx))
    ant, (bk, bv) = best_sims(e_fx)
    print(f'  {name}: parity(fixed-app vs trainer)={parity:+.4f} | '
          f'antiola={ant:+.3f} | best={NAMES.get(bk, bk)} {bv:+.3f} '
          f'-> {"PASS(!)" if bv >= BAR else "no one passes"}')

print()
print('=== 3: each enrolled student\'s own hand, fixed geometry ===')
raw_dir = ROOT / 'docs/palm-v2-eval/ridge-parity'
selfs, ants = [], []
for p in sorted(raw_dir.glob('*.raw')):
    if p.name.count('.') != 1:
        continue
    lrn = p.stem
    if lrn not in TEMPLATES:
        continue
    rgb = np.frombuffer(p.read_bytes(), dtype=np.uint8).reshape(IMG, IMG, 3)
    crop = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    pts, big = None, None
    for factor in (4, 6, 8):
        big = cv2.resize(crop, (IMG * factor, IMG * factor), interpolation=cv2.INTER_LINEAR)
        pts = landmarks(big)
        if pts is not None:
            break
    if pts is None:
        continue
    e = embed(roi_fixed_app(big, pts))
    s = {k: float(np.dot(e, TEMPLATES[k])) for k in TEMPLATES}
    selfs.append(s[lrn])
    ants.append(s[ANTIOLA])

if selfs:
    selfs, ants = np.array(selfs), np.array(ants)
    print(f'  {len(selfs)} students: self mean={selfs.mean():+.3f} min={selfs.min():+.3f} '
          f'(>=bar: {int((selfs >= BAR).sum())}/{len(selfs)})')
    print(f'  as-Antiola mean={ants.mean():+.3f} max={ants.max():+.3f} '
          f'(>=bar: {int((ants >= BAR).sum())}/{len(ants)})')
    print('  baseline was: self mean=+0.031 (1/28), as-Antiola mean=+0.406 (4/28 pass)')
