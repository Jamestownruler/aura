#!/usr/bin/env python3
"""Simulate an unhandled EXIF rotation: take each student's gallery photo,
rotate it N*90 degrees, then run the FULL live path (detect->crop->embed)
and report which student the system thinks it is."""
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
    return list(dict.fromkeys(candidates))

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

import tensorflow as tf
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

templates = json.load(open('./assets/betelgeuse-palm-embeddings.json'))
antiola = next(k for k,v in roster.items() if 'Antiola' in v)
img = cv2.imread(str(image_map['antiola']))
T = {k: np.array(v) for k,v in templates.items()}

with mp.tasks.vision.HandLandmarker.create_from_options(opts) as lm:
    print('Antiola.jpeg under simulated unhandled EXIF rotations:')
    for label, code in (('as-is', None), ('mirrored', 'flip')):
        test = img if code is None else cv2.flip(img, 1)
        res = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB,
                                 data=cv2.cvtColor(test, cv2.COLOR_BGR2RGB)))
        if not res.hand_landmarks:
            print(f'  {label:<10} -> no hand detected')
            continue
        e = embed(extract_roi(test, res.hand_landmarks[0]))
        sims = {k: float(np.dot(e, T[k])) for k in T}
        best = max(sims, key=sims.get)
        self_sim = sims[antiola]
        verdict = roster[best]
        marker = ' <== YOUR BUG' if best != antiola else ''
        print(f'  {label:<10} -> says: {verdict:<28} (self={self_sim:+.3f}, best={sims[best]:+.3f}){marker}')
