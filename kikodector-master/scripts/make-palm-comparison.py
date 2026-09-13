#!/usr/bin/env python3
"""4-tile visual: OLD Antiola gallery, Nati gallery, San Gaspar gallery,
NEW Antiola photo ROI (+ optional live device frame as 5th)."""
import sys
from pathlib import Path
import cv2
import numpy as np
import mediapipe as mp

sys.stdout.reconfigure(encoding='utf-8', errors='replace')
IMG = 160

def normalize_text(t):
    import re
    return re.sub(r'\s+', ' ', str(t).strip().lower())

image_map = {normalize_text(f.stem): f for f in Path('./necessery/10-Betelgeuse palm-data').iterdir()
             if f.suffix.lower() in ('.jpg', '.jpeg', '.png', '.webp')}

opts = mp.tasks.vision.HandLandmarkerOptions(
    base_options=mp.tasks.BaseOptions(model_asset_path='./android/app/src/main/assets/hand_landmarker.task'),
    running_mode=mp.tasks.vision.RunningMode.IMAGE, num_hands=2,
    min_hand_detection_confidence=0.3, min_hand_presence_confidence=0.3)

def roi_of_image(img):
    with mp.tasks.vision.HandLandmarker.create_from_options(opts) as lm:
        res = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB,
                                 data=cv2.cvtColor(img, cv2.COLOR_BGR2RGB)))
    if not res.hand_landmarks:
        return np.zeros((IMG, IMG, 3), np.uint8), 'NO HAND'
    lms = res.hand_landmarks[0]
    h, w = img.shape[:2]
    pts = np.array([[p.x*w, p.y*h] for p in lms], dtype=np.float64)
    wrist, mid = pts[0], pts[9]
    palm_w = float(np.linalg.norm(pts[5]-pts[17]))
    cx, cy = (wrist[0]+mid[0])/2, (wrist[1]+mid[1])/2
    phi = np.degrees(np.arctan2(mid[1]-wrist[1], mid[0]-wrist[0]))
    M = cv2.getRotationMatrix2D((cx, cy), phi+90.0, 1.0)
    M[0, 2] += IMG/2 - cx
    M[1, 2] += IMG/2 - cy
    return cv2.warpAffine(img, M, (IMG, IMG), flags=cv2.INTER_LINEAR,
                          borderMode=cv2.BORDER_REPLICATE), 'ok'

tiles, labels = [], []

def add(label, path_or_img, is_path=True):
    img = cv2.imread(str(path_or_img)) if is_path else path_or_img
    t, st = roi_of_image(img)
    tiles.append(t)
    labels.append(f'{label} [{st}]')

add('GALLERY OLD: Antiola', image_map.get('antiola'))
add('GALLERY: Nati', image_map.get('nati'))
san_key = next((k for k in image_map if 'san' in k and 'gaspar' in k), None)
add('GALLERY: SanGaspar', image_map.get(san_key))
new_antiola = Path('./necessery/10-Betelgeuse palm-data/Antiola.jpg')
if new_antiola.exists():
    add('NEW PHOTO: Antiola', new_antiola)
device_frame = Path(sys.argv[1]) if len(sys.argv) > 1 else None
if device_frame and device_frame.exists():
    add('LIVE DEVICE', cv2.imread(str(device_frame)), is_path=False)

pad = 10
H = max(t.shape[0] for t in tiles) + 34
W = sum(t.shape[1] for t in tiles) + pad * (len(tiles) + 1)
canvas = np.full((H, W, 3), 245, np.uint8)
x = pad
for t, l in zip(tiles, labels):
    canvas[0:t.shape[0], x:x+t.shape[1]] = t
    cv2.putText(canvas, l, (x, H - 12), cv2.FONT_HERSHEY_SIMPLEX, 0.40, (15, 15, 15), 1)
    x += t.shape[1] + pad
cv2.imwrite('palm_comparison.png', canvas)
print('saved palm_comparison.png')
