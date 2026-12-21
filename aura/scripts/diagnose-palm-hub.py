#!/usr/bin/env python3
"""Why does the user's live palm match Nati? Check template geometry:
- Is Nati's template a 'hub' (attracts many queries)?
- How similar are Antiola and Nati templates to each other?
- Per-student mean impostor similarity (hubness ranking)."""
import csv, json, re, sys
from pathlib import Path
import cv2
import numpy as np
import mediapipe as mp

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

embs = {}
with mp.tasks.vision.HandLandmarker.create_from_options(opts) as lm:
    for lrn, name in sorted(roster.items()):
        path = next((image_map[c] for c in last_name_candidates(name) if c in image_map), None)
        img = cv2.imread(str(path))
        res = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(img, cv2.COLOR_BGR2RGB)))
        if res.hand_landmarks:
            embs[lrn] = embed(extract_roi(img, res.hand_landmarks[0]))

lrns = sorted(embs)
M = np.stack([embs[k] for k in lrns])
S = M @ M.T  # pairwise cosine

# hubness: mean similarity of each TEMPLATE to all others
hub = S.mean(axis=1)
print('Hubness ranking (mean impostor similarity of own template — higher = stronger attractor):')
rank = np.argsort(-hub)
for i in rank[:8]:
    print(f'  {roster[lrns[i]]:<35} mean={hub[i]:+.4f}')

ai = lrns.index('107901160027') if '107901160027' in lrns else None  # Antiola
# find LRNs by name to be safe
antiola = next(k for k,v in roster.items() if 'Antiola' in v)
nati = next(k for k,v in roster.items() if 'Nati' in v)
ia, inn = lrns.index(antiola), lrns.index(nati)
print(f"\nAntiola<->Nati template similarity: {S[ia,inn]:+.4f}")
print(f"Antiola template mean impostor sim: {S[ia].mean():+.4f} (class avg {hub.mean():+.4f})")
print(f"Nati template mean impostor sim:    {S[inn].mean():+.4f}")

# where would Antiola's own BASE template land if queried? sanity: top-1 for base templates
for label, idx in (('Antiola(base)', ia), ('Nati(base)', inn)):
    sims = [(lrns[j], float(S[idx,j])) for j in range(len(lrns)) if j != idx]
    best = max(sims, key=lambda t: t[1])
    print(f'{label}: closest other = {roster[best[0]]} at {best[1]:+.4f}')
