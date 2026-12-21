#!/usr/bin/env python3
"""Pre-flight risk audit: which of the 29 bundled palm templates are likely
to fail live check-in?

Two lenses:
1. PHYSICAL QUALITY of each gallery ROI: sharpness (Laplacian var),
   exposure (mean luma + clipped-highlight %), contrast (luma std),
   texture energy (high-frequency ratio).
2. WASH SIMULATION: apply a Camon-style front-camera transform (brightness
   wash toward pale pink + gain + sensor noise) to each photo, run the full
   live path, and check whether top-1 identification survives. Students
   whose identity breaks under this transform are the at-risk list.
"""
import csv, json, re, sys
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
        if len(words) >= 2: cands.append(' '.join(words[-2:]).replace(' ', ''))
    return list(dict.fromkeys(candidates)) if False else list(dict.fromkeys(cands))

def extract_roi(image_bgr, lms, offset=90.0):
    h, w = image_bgr.shape[:2]
    pts = np.array([[p.x*w, p.y*h] for p in lms], dtype=np.float64)
    wrist, mid = pts[0], pts[9]
    palm_w = float(np.linalg.norm(pts[5]-pts[17]))
    cx, cy = (wrist[0]+mid[0])/2, (wrist[1]+mid[1])/2
    phi = np.degrees(np.arctan2(mid[1]-wrist[1], mid[0]-wrist[0]))
    M = cv2.getRotationMatrix2D((cx, cy), phi+offset, 1.0)
    M[0,2] += IMG/2 - cx; M[1,2] += IMG/2 - cy
    return cv2.warpAffine(image_bgr, M, (IMG, IMG), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)

def to_input(roi):
    rgb = cv2.cvtColor(roi, cv2.COLOR_BGR2RGB).astype(np.float32)
    means = rgb.reshape(-1, 3).mean(axis=0)
    return (rgb - means) / 127.5

interp = tf.lite.Interpreter(model_path='./assets/palmnet.tflite'); interp.allocate_tensors()
ii, oi = interp.get_input_details()[0]['index'], interp.get_output_details()[0]['index']
def embed(roi):
    interp.set_tensor(ii, np.expand_dims(to_input(roi), 0)); interp.invoke()
    e = interp.get_tensor(oi)[0].astype(np.float64); n = np.linalg.norm(e)
    return e/n if n > 0 else e

def camon_wash(roi, rng):
    """Approximate the observed live-domain transform: strong brightness lift
    toward pale pink, desaturation, per-channel gain skew, sensor noise."""
    out = roi.astype(np.float32)
    out = out * rng.uniform(1.15, 1.35) + rng.uniform(25, 45)  # wash/brighten
    out[:, :, 0] *= rng.uniform(0.92, 1.02)  # B
    out[:, :, 2] *= rng.uniform(1.02, 1.12)  # R skew (magenta)
    out = cv2.cvtColor(np.clip(out, 0, 255).astype(np.uint8), cv2.COLOR_BGR2HSV).astype(np.float32)
    out[:, :, 1] *= rng.uniform(0.55, 0.8)  # desaturate
    out = cv2.cvtColor(np.clip(out, 0, 255).astype(np.uint8), cv2.COLOR_HSV2BGR)
    n = np.zeros_like(out, dtype=np.float32)
    cv2.randn(n, (0,), (rng.uniform(8, 16),) * 3)
    return np.clip(out.astype(np.float32) + n, 0, 255).astype(np.uint8)

roster = load_roster('./necessery/roster.csv')
image_map = {normalize_text(f.stem): f for f in Path('./necessery/10-Betelgeuse palm-data').iterdir()
             if f.suffix.lower() in ('.jpg', '.jpeg', '.png', '.webp')}
opts = mp.tasks.vision.HandLandmarkerOptions(
    base_options=mp.tasks.BaseOptions(model_asset_path='./android/app/src/main/assets/hand_landmarker.task'),
    running_mode=mp.tasks.vision.RunningMode.IMAGE, num_hands=1,
    min_hand_detection_confidence=0.4, min_hand_presence_confidence=0.4)

templates = json.load(open('./assets/betelgeuse-palm-embeddings.json'))
T = {k: np.array(v) for k, v in templates.items()}
rng = np.random.default_rng(7)

rows = []
with mp.tasks.vision.HandLandmarker.create_from_options(opts) as lm:
    for lrn, name in sorted(roster.items()):
        path = next((image_map[c] for c in last_name_candidates(name) if c in image_map), None)
        if path is None:
            rows.append((name, None, 'NO PHOTO')); continue
        img = cv2.imread(str(path))
        if img is None:
            rows.append((name, None, 'UNREADABLE')); continue
        res = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB,
                                 data=cv2.cvtColor(img, cv2.COLOR_BGR2RGB)))
        if not res.hand_landmarks:
            rows.append((name, None, 'NO HAND')); continue
        roi = extract_roi(img, res.hand_landmarks[0])
        gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
        sharp = cv2.Laplacian(gray, cv2.CV_64F).var()
        luma = gray.mean()
        clip_hi = (gray > 245).mean() * 100
        contrast = gray.std()
        e_own = embed(roi)
        sims = {k: float(np.dot(e_own, T[k])) for k in T}
        margin = sims[lrn] - max((v for k, v in sims.items() if k != lrn), default=0)
        # wash simulation: 3 trials, any top-1 loss counts as fragile
        fails = 0
        for _ in range(3):
            e_w = embed(camon_wash(roi, rng))
            best = max(T, key=lambda k: float(np.dot(e_w, T[k])))
            if best != lrn:
                fails += 1
        rows.append((name, {
            'sharp': sharp, 'luma': luma, 'clip': clip_hi, 'contrast': contrast,
            'margin': margin, 'wash_fails': fails}, None))

print(f'{"student":<32} {"sharp":>7} {"luma":>6} {"hi%":>5} {"contr":>6} {"margin":>7} {"washFAIL":>8}')
at_risk = []
for name, m, err in rows:
    if m is None:
        print(f'{name:<32} {err}')
        at_risk.append((name, err, 99))
        continue
    flag = ''
    if m['wash_fails'] > 0 or m['margin'] < 0.10 or m['clip'] > 8 or m['sharp'] < 30:
        flag = '  <-- AT RISK'
        at_risk.append((name, 'metrics', m['wash_fails']))
    print(f'{name:<32} {m["sharp"]:7.0f} {m["luma"]:6.0f} {m["clip"]:5.1f} {m["contrast"]:6.0f} {m["margin"]:+7.3f} {m["wash_fails"]:>5}/3{flag}')

print(f'\nAT RISK: {len(at_risk)} / {len(rows)}')
for name, why, wf in at_risk:
    print(f'  - {name} ({why}{"" if why != "metrics" else f", wash fails={wf}/3"})')
