#!/usr/bin/env python3
"""
Validate FACE_MATCH=0.88 against realistic capture variation BEFORE
on-device testing.

Whole-image FaceNet pipeline (same as app + gallery generator):
  photo -> resize 160x160 -> (px-127.5)/127.5 -> facenet.tflite -> cosine

Genuine pairs = augmented variants of each enrollment photo (approximate
live kiosk captures: crop/scale/roll/lighting). Impostor = cross-student.
Reports TAR/FAR at the production threshold plus best achievable point
and top-1 identification.
"""

import csv
import json
import random
import re
import sys
from pathlib import Path

import cv2
import numpy as np

if sys.platform == 'win32':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

SEED = 42


def normalize_text(t):
    return re.sub(r'\s+', ' ', str(t).strip().lower())


def load_roster(p):
    students = {}
    for row in csv.DictReader(open(p, encoding='utf-8')):
        keys = {normalize_text(k): v.strip() for k, v in row.items()}
        lrn = keys.get('lrn') or keys.get('id')
        name = keys.get('name') or keys.get('full_name')
        if lrn and name:
            students[lrn] = name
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


def preprocess(image_bgr):
    # Mirrors scripts/generate-facenet512-embeddings.py + faceNetService.ts:
    # direct stretch to 160x160, RGB, (px-127.5)/127.5
    x = cv2.resize(image_bgr, (160, 160), interpolation=cv2.INTER_AREA)
    rgb = cv2.cvtColor(x, cv2.COLOR_BGR2RGB).astype(np.float32)
    return (rgb - 127.5) / 127.5


def augment(image, rng):
    h, w = image.shape[:2]
    scale = rng.uniform(0.80, 0.97)
    ch, cw = int(h * scale), int(w * scale)
    y0, x0 = rng.randint(0, h - ch), rng.randint(0, w - cw)
    out = image[y0:y0 + ch, x0:x0 + cw]
    angle = rng.uniform(-10, 10)  # head tilt / camera roll
    M = cv2.getRotationMatrix2D((cw / 2, ch / 2), angle, 1.0)
    out = cv2.warpAffine(out, M, (cw, ch), borderMode=cv2.BORDER_REPLICATE)
    alpha = rng.uniform(0.85, 1.15)
    beta = rng.uniform(-20, 20)
    return np.clip(out.astype(np.float32) * alpha + beta, 0, 255).astype(np.uint8)


def main():
    import mediapipe as _unused_mp  # noqa: F401  (env check parity)
    import tensorflow as tf

    roster = load_roster('./necessery/roster.csv')
    image_map = {}
    for f in sorted(Path('./Face-Images').rglob('*')):
        if f.is_file() and f.suffix.lower() in ('.jpg', '.jpeg', '.png', '.webp'):
            image_map[normalize_text(f.stem)] = f

    interp = tf.lite.Interpreter(model_path='./assets/facenet.tflite')
    interp.allocate_tensors()
    inp_i = interp.get_input_details()[0]['index']
    out_i = interp.get_output_details()[0]['index']

    def embed(img):
        interp.set_tensor(inp_i, np.expand_dims(preprocess(img), 0))
        interp.invoke()
        e = interp.get_tensor(out_i)[0].astype(np.float64)
        n = np.linalg.norm(e)
        return e / n if n > 0 else e

    rng = random.Random(SEED)
    base, variants = {}, {}
    missing = []
    for lrn, name in sorted(roster.items()):
        path = next((image_map[c] for c in last_name_candidates(name)
                     if c in image_map), None)
        if path is None:
            missing.append(name)
            continue
        img = cv2.imread(str(path))
        if img is None:
            missing.append(name)
            continue
        base[lrn] = embed(img)
        variants[lrn] = [embed(augment(img, rng)) for _ in range(12)]

    print(f'students embedded: {len(base)}; unmatched roster names: {missing}')

    lrns = sorted(base.keys())
    THRESHOLD = 0.88

    g, im = [], []
    for i, ka in enumerate(lrns):
        for q in variants[ka]:
            for kb in lrns:
                s = float(np.dot(q, base[kb]))
                (g if kb == ka else im).append(s)

    g, im = np.array(g), np.array(im)
    tar = (g >= THRESHOLD).mean()
    far = (im >= THRESHOLD).mean()

    best_thr, best_margin, stats = None, -1, None
    for thr in np.unique(np.concatenate([g, im])):
        t = (g >= thr).mean()
        f = (im >= thr).mean()
        if t - f > best_margin:
            best_margin, best_thr = t - f, thr
            stats = (t, f)

    id_ok = sum(
        1 for ka in lrns for q in variants[ka]
        if max(lrns, key=lambda kb: float(np.dot(q, base[kb]))) == ka
    )
    id_n = len(lrns) * len(variants[lrns[0]])

    print('\n============ FACE THRESHOLD VALIDATION ============')
    print(f'genuine : n={len(g)} min={g.min():.4f} p1={np.quantile(g,0.01):.4f} mean={g.mean():.4f}')
    print(f'impostor: n={len(im)} max={im.max():.4f} p99={np.quantile(im,0.99):.4f} mean={im.mean():.4f}')
    print(f'at FACE_MATCH=0.88 -> TAR={tar:.3f} FAR={far:.4f}')
    print(f'best point thr={best_thr:.4f} -> TAR={stats[0]:.3f} FAR={stats[1]:.4f}')
    print(f'top-1 identification: {id_ok}/{id_n} = {id_ok/id_n:.3f}')
    ok = tar >= 0.95 and far <= 0.01
    print(f"\nVERDICT: {'PASS - 0.88 holds under capture variation' if ok else 'REVIEW - threshold needs adjustment'}")


if __name__ == '__main__':
    main()
