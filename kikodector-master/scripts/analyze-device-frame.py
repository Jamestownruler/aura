#!/usr/bin/env python3
"""Analyze the EXACT frame captured on the device (pulled via adb).
1. Dimensions + EXIF orientation
2. Does the landmarker detect a hand as-decoded?
3. Embed the ROI and rank against all templates."""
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
    return list(dict.fromkeys(cands))

def extract_roi(image_bgr, lms, offset=90.0):
    h, w = image_bgr.shape[:2]
    pts = np.array([[p.x*w, p.y*h] for p in lms], dtype=np.float64)
    wrist, mid = pts[0], pts[9]
    palm_w = float(np.linalg.norm(pts[5]-pts[17]))
    cx, cy = (wrist[0]+mid[0])/2, (wrist[1]+mid[1])/2
    phi = np.degrees(np.arctan2(mid[1]-wrist[1], mid[0]-wrist[0]))
    # 2026-09-21: match the FIXED app crop (docs/bugfix-palm-crop-hub.md) —
    # scale the 2.4*palm_w square into the IMG canvas. Was 1.0 (patch geometry).
    side = max(2.4 * palm_w, 32.0)
    M = cv2.getRotationMatrix2D((cx, cy), phi+offset, IMG / side)
    M[0,2] += IMG/2 - cx; M[1,2] += IMG/2 - cy
    return cv2.warpAffine(image_bgr, M, (IMG, IMG), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)

import tensorflow as tf
interp = tf.lite.Interpreter(model_path='./assets/palmnet.tflite'); interp.allocate_tensors()
ii, oi = interp.get_input_details()[0]['index'], interp.get_output_details()[0]['index']
def embed(roi):
    rgb = cv2.cvtColor(roi, cv2.COLOR_BGR2RGB).astype(np.float32)
    means = rgb.reshape(-1, 3).mean(axis=0)
    x = (rgb - means) / 127.5
    interp.set_tensor(ii, np.expand_dims(x, 0)); interp.invoke()
    e = interp.get_tensor(oi)[0].astype(np.float64); n = np.linalg.norm(e)
    return e/n if n > 0 else e

from PIL import Image, ExifTags
frame_path = sys.argv[1] if len(sys.argv) > 1 else r'%TEMP%\opencode\palmdbg\input1.jpg'
frame_path = Path(frame_path.replace('%TEMP%', str(Path.home() / 'AppData/Local/Temp')))
im = Image.open(frame_path)
exif = im.getexif()
orientation = exif.get(274, None)
print(f'frame: {im.size}, EXIF orientation tag: {orientation}')

roster = load_roster('./necessery/roster.csv')
templates = json.load(open('./assets/betelgeuse-palm-embeddings.json'))
T = {k: np.array(v) for k, v in templates.items()}

img = cv2.imread(str(frame_path))
opts = mp.tasks.vision.HandLandmarkerOptions(
    base_options=mp.tasks.BaseOptions(model_asset_path='./android/app/src/main/assets/hand_landmarker.task'),
    running_mode=mp.tasks.vision.RunningMode.IMAGE, num_hands=2,
    min_hand_detection_confidence=0.3, min_hand_presence_confidence=0.3)

def run(tag, image):
    with mp.tasks.vision.HandLandmarker.create_from_options(opts) as lm:
        res = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB,
                                 data=cv2.cvtColor(image, cv2.COLOR_BGR2RGB)))
    print(f'\n{tag}: hands detected = {len(res.hand_landmarks)}')
    if not res.hand_landmarks:
        return
    roi = extract_roi(image, res.hand_landmarks[0])
    cv2.imwrite(str(frame_path.parent / 'roi_from_device.jpg'), roi)
    e = embed(roi)
    sims = sorted(((k, float(np.dot(e, T[k]))) for k in T), key=lambda t: -t[1])
    antiola = next(k for k, v in roster.items() if 'Antiola' in v)
    nati = next(k for k, v in roster.items() if 'Nati' in v)
    print(f'  self(Antiola)={dict(sims).get(antiola):+.4f}  vs Nati={dict(sims).get(nati):+.4f}')
    for k, s in sims[:4]:
        print(f'  {s:+.4f}  {roster[k]}')

run('as-decoded-by-bitmapfactory', img)
