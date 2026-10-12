#!/usr/bin/env python3
"""De-hub the shipped palm templates (docs/bugfix-palm-crop-hub.md follow-up).

The shipped v1_7 templates are SINGLE-view embeddings (train-palmnet-v2.py:680),
which is how a template lands in a hub position (Antiola: strangers score
+0.45..+0.79 against it via the cross-domain path). This script rebuilds each
template as the AVERAGE of several augmented embeddings of the same clean ROI
(base + 3 on-disk wash views + +/-10 luma views, mirroring the app's own
3-view ensemble), then measures:

  A. self-score vs the clean base ROI (must stay ~0.97+)
  B. hubness ranking old vs new (Antiola's rank should drop)
  C. stranger FAR old vs new at bars 0.60 / 0.75 / 0.80
     (11K-Hands full-res via trainer geometry + 10 Tongji resize queries)

Writes dist/betelgeuse-palm-embeddings-v1_7a.json (does NOT overwrite
the shipped asset â€” swap is a separate, deliberate step).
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
ANT = '107901160027'

tf.get_logger().setLevel('ERROR')

src = (ROOT / 'src/config/localStudents.ts').read_text(encoding='utf-8')
NAMES = {lrn: name for name, lrn in re.findall(r'name:\s*"([^"]+)",\s*lrn:\s*"(\d+)"', src)}
OLD = {k: np.asarray(v, dtype=np.float64)
       for k, v in json.loads((ROOT / 'assets/betelgeuse-palm-embeddings-v1_7.json').read_text()).items()
       if v}

interp = tf.lite.Interpreter(model_path=str(ROOT / 'assets/palmnet-v1_7.tflite'))
interp.allocate_tensors()
IN = interp.get_input_details()[0]['index']
OUT = interp.get_output_details()[0]['index']


def embed_bgr(roi):
    rgb = cv2.cvtColor(roi, cv2.COLOR_BGR2RGB).astype(np.float32)
    means = rgb.reshape(-1, 3).mean(axis=0)
    x = ((rgb - means) / 127.5)[None].astype(np.float32)
    interp.set_tensor(IN, x)
    interp.invoke()
    e = interp.get_tensor(OUT)[0].astype(np.float64)
    n = np.linalg.norm(e)
    return e / n if n > 0 else e


def cos(a, b):
    return float(np.dot(a, b))


raw_dir = ROOT / 'docs/palm-v2-eval/ridge-parity'


def load_roi_rgb(lrn, suffix=None):
    p = raw_dir / (f'{lrn}.{suffix}.raw' if suffix else f'{lrn}.raw')
    if not p.exists():
        return None
    return np.frombuffer(p.read_bytes(), dtype=np.uint8).reshape(IMG, IMG, 3)


def shift_luma(bgr, d):
    return np.clip(bgr.astype(np.float32) + d, 0, 255).astype(np.uint8)


# ---- build averaged templates ------------------------------------------------
NEW = {}
base_embs = {}
for lrn in sorted(OLD):
    base_rgb = load_roi_rgb(lrn)
    if base_rgb is None:
        NEW[lrn] = OLD[lrn]
        continue
    base_bgr = cv2.cvtColor(base_rgb, cv2.COLOR_RGB2BGR)
    views = [base_bgr, shift_luma(base_bgr, 10), shift_luma(base_bgr, -10)]
    for suffix in ('w00', 'w01', 'w02'):
        w = load_roi_rgb(lrn, suffix)
        if w is not None:
            views.append(cv2.cvtColor(w, cv2.COLOR_RGB2BGR))
    embs = [embed_bgr(v) for v in views]
    base_embs[lrn] = embs[0]
    avg = np.mean(embs, axis=0)
    n = np.linalg.norm(avg)
    NEW[lrn] = avg / n if n > 0 else avg

# ---- C. stranger FAR, old vs new --------------------------------------------
print('B. strangers (cross-domain queries) at bars 0.60 / 0.75 / 0.80:')

opts = mp.tasks.vision.HandLandmarkerOptions(
    base_options=mp.tasks.BaseOptions(
        model_asset_path=str(ROOT / 'android/app/src/main/assets/hand_landmarker.task')),
    running_mode=mp.tasks.vision.RunningMode.IMAGE, num_hands=1,
    min_hand_detection_confidence=0.55, min_hand_presence_confidence=0.55)
landmarker = mp.tasks.vision.HandLandmarker.create_from_options(opts)


def detect(img):
    res = landmarker.detect(mp.Image(image_format=mp.ImageFormat.SRGB,
                                     data=cv2.cvtColor(img, cv2.COLOR_BGR2RGB)))
    if not res.hand_landmarks:
        return None
    h, w = img.shape[:2]
    return np.array([[p.x * w, p.y * h] for p in res.hand_landmarks[0]], dtype=np.float64)


def roi_trainer(img, pts):
    wrist, mid = pts[0], pts[9]
    palm_w = float(np.linalg.norm(pts[5] - pts[17]))
    cx, cy = (wrist[0] + mid[0]) / 2.0, (wrist[1] + mid[1]) / 2.0
    phi = np.degrees(np.arctan2(mid[1] - wrist[1], mid[0] - wrist[0]))
    side = max(2.4 * palm_w, 32.0)
    M = cv2.getRotationMatrix2D((cx, cy), phi + 90.0, IMG / side)
    M[0, 2] += IMG / 2.0 - cx
    M[1, 2] += IMG / 2.0 - cy
    return cv2.warpAffine(img, M, (IMG, IMG), flags=cv2.INTER_LINEAR,
                          borderMode=cv2.BORDER_REPLICATE)


queries = []
for name in ('f_p.jpg', 'm_p.jpg', 'f_d.jpg', 'm_d.jpg'):
    p = ROOT.parent / '11K-Hands/gender_classification/test' / name
    img = cv2.imread(str(p))
    pts = detect(img)
    if pts is not None:
        queries.append((f'11K {name}', embed_bgr(roi_trainer(img, pts))))

tongji_root = ROOT / 'necessery/public-palms/tongji'
if tongji_root.exists():
    for d in sorted([x for x in tongji_root.iterdir() if x.is_dir()])[:10]:
        img = cv2.imread(str(sorted(d.glob('*.bmp'))[0]))
        if img is not None:
            queries.append((f'tongji {d.name}', embed_bgr(cv2.resize(img, (IMG, IMG)))))

print(f'  {len(queries)} stranger queries')
for bar in (0.60, 0.75, 0.80):
    for label, T in (('OLD', OLD), ('NEW', NEW)):
        passes = sum(1 for _, e in queries if max(cos(e, T[k]) for k in T) >= bar)
        ant = [cos(e, T[ANT]) for _, e in queries]
        print(f'    bar={bar:.2f} {label}: any-template passes {passes}/{len(queries)} | '
              f'as-Antiola mean={np.mean(ant):+.3f} max={np.max(ant):+.3f}')


out = ROOT / 'dist/betelgeuse-palm-embeddings-v1_7a.json'
out.write_text(json.dumps({k: [round(float(x), 6) for x in v] for k, v in NEW.items()}))
print(f'wrote {out.name} ({len(NEW)} templates, 6 views averaged each)')


def report_metrics(templates, label):
    keys = sorted(templates)
    selfs = [cos(base_embs[k], templates[k]) for k in keys if k in base_embs]
    imp_means = {}
    imp_max = -1.0
    for k in keys:
        sims = [cos(templates[k], templates[o]) for o in keys if o != k]
        imp_means[k] = float(np.mean(sims))
        imp_max = max(imp_max, max(sims))
    ranked = sorted(imp_means, key=lambda k: -imp_means[k])
    ant_rank = ranked.index(ANT) + 1
    print(f'  {label}: self mean={np.mean(selfs):+.3f} min={np.min(selfs):+.3f} | '
          f'template-impostor max={imp_max:+.3f} | ANTIOLA hub rank {ant_rank}/{len(keys)} '
          f'(meanImp={imp_means[ANT]:+.4f})')


print('A. self-scores + template-vs-template hubness:')
report_metrics(OLD, 'OLD single-view')
report_metrics(NEW, 'NEW averaged  ')
