#!/usr/bin/env python3
"""
Regenerate FACE embeddings through the detect->crop->embed pipeline and
validate the accept threshold under realistic capture variation.

Pipeline (must mirror the app's live path exactly):
  photo -> MediaPipe FaceDetector (blaze_face_short_range, same model the
           app ships) -> square crop: side = 1.35 * max(boxW, boxH),
           centered on box center, clamped to image bounds
         -> resize 160x160 (stretch) -> (px-127.5)/127.5
         -> facenet.tflite -> 128-d -> L2 norm

Genuine pairs = augmented ORIGINALS re-run through detect+crop+embed
(distance/tilt/lighting changes vs enrollment day). Impostor = cross-student.

Exports assets/betelgeuse-face-embeddings.json (LRN -> 128-d).
"""

import csv
import json
import random
import re
import sys
from pathlib import Path

import cv2
import numpy as np
import mediapipe as mp

if sys.platform == 'win32':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

SEED = 42
IMG = 160
EXPAND = 1.35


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
        if not words:
            return []  # fix-plan.md P3.14: blank roster row used to IndexError
        cands.append(words[-1])
        if len(words) >= 2:
            cands.append(' '.join(words[-2:]).replace(' ', ''))
    return list(dict.fromkeys(cands))


def best_face(detections):
    """Largest detection (most prominent face)."""
    if not detections:
        return None
    d = max(detections, key=lambda det: det.bounding_box.width * det.bounding_box.height)
    bb = d.bounding_box
    return bb.origin_x, bb.origin_y, bb.width, bb.height


def crop_face(image_bgr, bb):
    """Square expanded crop — mirrors faceNetService.extractCroppedFaceEmbeddingFromFile."""
    h, w = image_bgr.shape[:2]
    x0, y0, bw, bh = bb
    cx, cy = x0 + bw / 2.0, y0 + bh / 2.0
    side = EXPAND * max(bw, bh)
    half = side / 2.0
    left = min(max(cx - half, 0.0), max(w - side, 0.0))
    top = min(max(cy - half, 0.0), max(h - side, 0.0))
    xi, yi = int(round(left)), int(round(top))
    si = int(round(side))
    si = max(8, min(si, w - xi, h - yi))
    patch = image_bgr[yi:yi + si, xi:xi + si]
    return cv2.resize(patch, (IMG, IMG), interpolation=cv2.INTER_AREA)


def preprocess(roi_rgb160):
    return (roi_rgb160.astype(np.float32) - 127.5) / 127.5


def augment(image, rng):
    h, w = image.shape[:2]
    scale = rng.uniform(0.80, 0.97)
    ch, cw = int(h * scale), int(w * scale)
    y0, x0 = rng.randint(0, h - ch), rng.randint(0, w - cw)
    out = image[y0:y0 + ch, x0:x0 + cw]
    angle = rng.uniform(-10, 10)
    M = cv2.getRotationMatrix2D((cw / 2, ch / 2), angle, 1.0)
    out = cv2.warpAffine(out, M, (cw, ch), borderMode=cv2.BORDER_REPLICATE)
    alpha = rng.uniform(0.85, 1.15)
    beta = rng.uniform(-20, 20)
    return np.clip(out.astype(np.float32) * alpha + beta, 0, 255).astype(np.uint8)


def main():
    import tensorflow as tf

    roster = load_roster('./necessery/roster.csv')
    image_map = {}
    for f in sorted(Path('./Face-Images').rglob('*')):
        if f.is_file() and f.suffix.lower() in ('.jpg', '.jpeg', '.png', '.webp'):
            image_map[normalize_text(f.stem)] = f

    BaseOptions = mp.tasks.BaseOptions
    FaceDetectorOptions = mp.tasks.vision.FaceDetectorOptions
    VisionRunningMode = mp.tasks.vision.RunningMode
    detector_options = FaceDetectorOptions(
        base_options=BaseOptions(
            model_asset_path='./android/app/src/main/assets/blaze_face_short_range.tflite'),
        running_mode=VisionRunningMode.IMAGE,
        min_detection_confidence=0.4,
    )

    interp = tf.lite.Interpreter(model_path='./assets/facenet.tflite')
    interp.allocate_tensors()
    inp_i = interp.get_input_details()[0]['index']
    out_i = interp.get_output_details()[0]['index']

    def embed_roi(rgb160):
        interp.set_tensor(inp_i, np.expand_dims(preprocess(rgb160), 0))
        interp.invoke()
        e = interp.get_tensor(out_i)[0].astype(np.float64)
        n = np.linalg.norm(e)
        return e / n if n > 0 else e

    def embed_image(image_bgr, detector):
        rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
        result = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
        bb = best_face(result.detections)
        if bb is None:
            return None
        return embed_roi(cv2.cvtColor(crop_face(image_bgr, bb), cv2.COLOR_BGR2RGB))

    rng = random.Random(SEED)
    base, variants = {}, {}
    failures = []

    with mp.tasks.vision.FaceDetector.create_from_options(detector_options) as detector:
        for lrn, name in sorted(roster.items()):
            path = next((image_map[c] for c in last_name_candidates(name)
                         if c in image_map), None)
            if path is None:
                failures.append((name, 'no matching image'))
                continue
            img = cv2.imread(str(path))
            if img is None:
                failures.append((name, 'unreadable image'))
                continue

            b = embed_image(img, detector)
            if b is None:
                failures.append((name, f'no face detected in {path.name}'))
                continue

            vs = []
            for _ in range(12):
                aug = augment(img, rng)
                e = embed_image(aug, detector)
                if e is not None:
                    vs.append(e)

            base[lrn] = b
            variants[lrn] = vs
            print(f"{name:<35} base OK, {len(vs)} augmented embeddings")

    print(f'\nembedded: {len(base)}/{len(roster)}; failures: {failures or "none"}')

    with open('./assets/betelgeuse-face-embeddings.json', 'w') as f:
        json.dump({k: base[k].tolist() for k in sorted(base)}, f)
    print('wrote assets/betelgeuse-face-embeddings.json')

    # ------------------------------------------------------ honest eval
    lrns = sorted(base.keys())
    g, im = [], []
    for ka in lrns:
        for q in variants[ka]:
            for kb in lrns:
                s = float(np.dot(q, np.array(base[kb])))
                (g if kb == ka else im).append(s)
    g, im = np.array(g), np.array(im)

    id_ok = sum(
        1 for ka in lrns for q in variants[ka]
        if max(lrns, key=lambda kb: float(np.dot(q, np.array(base[kb])))) == ka
    )
    id_n = sum(len(v) for v in variants.values())

    print('\n============ CROPPED-FACE PIPELINE VALIDATION ============')
    print(f'genuine : n={len(g)} min={g.min():.4f} p1={np.quantile(g,0.01):.4f} mean={g.mean():.4f}')
    print(f'impostor: n={len(im)} max={im.max():.4f} p99={np.quantile(im,0.99):.4f} mean={im.mean():.4f}')
    for thr in (0.70, 0.75, 0.78, 0.80, 0.82, 0.85, 0.88):
        print(f'thr={thr:.2f}: TAR={(g>=thr).mean():.4f} FAR={(im>=thr).mean():.4f}')
    print(f'top-1 identification: {id_ok}/{id_n} = {id_ok/id_n:.3f}')

    passed = id_ok / id_n >= 0.95 and g.mean() > im.max()
    print(f"\nVERDICT: {'PASS' if passed else 'REVIEW'}")


if __name__ == '__main__':
    main()
