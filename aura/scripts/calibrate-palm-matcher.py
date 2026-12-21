#!/usr/bin/env python3
"""
Calibrate the palm matcher against MEASURED data.

For every student photo we synthesize pseudo-genuine variants (crop /
scale / rotate / brightness jitter — the kind of variation live kiosk
captures produce), extract landmark ratios for all of them, then compare:

  genuine   = same student, base vs augmented / aug vs aug
  impostor  = different students

We evaluate two matching metrics:
  - cosine on raw ratios (current app behavior)
  - euclidean distance on z-scored ratios (per-dimension standardized)

and report separability + recommended operating point. If neither metric
separates the distributions, palm cannot verify identity and must be
treated as a secondary signal — this script exists so that decision is
made on evidence, not vibes.
"""

import argparse
import csv
import importlib.util
import json
import re
import sys
from pathlib import Path

import cv2
import numpy as np

if sys.platform == 'win32':
    import io
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
    sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8', errors='replace')

_spec = importlib.util.spec_from_file_location(
    'gen', Path(__file__).with_name('generate-palm-landmark-templates.py'))
_gen = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_gen)


def augment(image: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    h, w = image.shape[:2]
    # Random crop keeping 78-96% of area, centered near middle
    scale = rng.uniform(0.78, 0.96)
    ch, cw = int(h * scale), int(w * scale)
    y0 = int(rng.uniform(0, h - ch))
    x0 = int(rng.uniform(0, w - cw))
    out = image[y0:y0 + ch, x0:x0 + cw]
    # Random in-plane rotation +-20 degrees
    angle = rng.uniform(-20, 20)
    M = cv2.getRotationMatrix2D((cw / 2, ch / 2), angle, 1.0)
    out = cv2.warpAffine(out, M, (cw, ch), borderMode=cv2.BORDER_REPLICATE)
    # Brightness / contrast jitter
    alpha = rng.uniform(0.85, 1.15)
    beta = rng.uniform(-20, 20)
    out = np.clip(out.astype(np.float32) * alpha + beta, 0, 255).astype(np.uint8)
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--roster', default='./necessery/roster.csv')
    parser.add_argument('--images', default='./necessery/10-Betelgeuse palm-data')
    parser.add_argument('--model', default='./android/app/src/main/assets/hand_landmarker.task')
    parser.add_argument('--augmentations', type=int, default=10)
    args = parser.parse_args()

    roster = _gen.load_roster(Path(args.roster))
    image_map = {}
    for f in sorted(Path(args.images).iterdir()):
        if f.suffix.lower() in ('.jpg', '.jpeg', '.png', '.webp'):
            image_map[_gen.normalize_text(f.stem)] = f

    mp_tasks = mp = __import__('mediapipe')
    BaseOptions = mp.tasks.BaseOptions
    HandLandmarker = mp.tasks.vision.HandLandmarker
    HandLandmarkerOptions = mp.tasks.vision.HandLandmarkerOptions
    VisionRunningMode = mp.tasks.vision.RunningMode

    options = HandLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=args.model),
        running_mode=VisionRunningMode.IMAGE,
        num_hands=1,
        min_hand_detection_confidence=0.4,
        min_hand_presence_confidence=0.4,
        min_tracking_confidence=0.4,
    )

    rng = np.random.default_rng(42)
    samples = {}  # lrn -> list[np.array ratios]
    with HandLandmarker.create_from_options(options) as landmarker:
        for lrn, student in roster.items():
            img_path = None
            for candidate in _gen.last_name_candidates(student['name']):
                if candidate in image_map:
                    img_path = image_map[candidate]
                    break
            if img_path is None:
                continue
            image = cv2.imread(str(img_path))
            if image is None:
                continue
            variants = [image]
            for _ in range(args.augmentations):
                variants.append(augment(image, rng))

            ratios_list = []
            for idx, variant in enumerate(variants):
                rgb = cv2.cvtColor(variant, cv2.COLOR_BGR2RGB)
                mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                result = landmarker.detect(mp_image)
                if result.hand_landmarks:
                    ratios_list.append(
                        np.array(_gen.extract_landmark_ratios(result.hand_landmarks[0])))
            detected = len(ratios_list)
            samples[lrn] = ratios_list
            print(f"{student['name']:<35} {detected}/{len(variants)} detections")

    lrns = sorted(k for k in samples if len(samples[k]) >= 2)
    print(f'\nStudents with enough samples: {len(lrns)}')

    all_base = np.array([samples[k][0] for k in lrns])
    mu = all_base.mean(axis=0)
    sd = all_base.std(axis=0)
    sd[sd < 1e-9] = 1.0

    def cosine_sim(a, b):
        na, nb = np.linalg.norm(a), np.linalg.norm(b)
        if na == 0 or nb == 0:
            return 0.0
        return float(np.dot(a, b) / (na * nb))

    def z_euclid_dist(a, b):
        return float(np.linalg.norm(((a - b) / sd)))

    gen_cos, imp_cos = [], []
    gen_z, imp_z = [], []

    for i, ka in enumerate(lrns):
        for j, kb in enumerate(lrns):
            if i == j:
                continue
            for ra in samples[ka]:
                for rb in samples[kb]:
                    d_cos = cosine_sim(ra, rb)
                    d_z = z_euclid_dist(ra, rb)
                    if i < j:
                        imp_cos.append(d_cos)
                        imp_z.append(d_z)

    for k in lrns:
        rs = samples[k]
        for i in range(len(rs)):
            for j in range(i + 1, len(rs)):
                gen_cos.append(cosine_sim(rs[i], rs[j]))
                gen_z.append(z_euclid_dist(rs[i], rs[j]))

    def report(name, genuine, impostor, higher_better=True):
        g, im = np.array(genuine), np.array(impostor)
        if higher_better:
            best_thr = None
            best_margin = -1
            for thr in np.unique(np.concatenate([g, im])):
                tp = (g >= thr).mean()
                fp = (im >= thr).mean()
                margin = tp - fp
                if margin > best_margin:
                    best_margin, best_thr = margin, thr
            tp = (g >= best_thr).mean()
            fp = (im >= best_thr).mean()
            fn = 1 - tp
            print(f'\n{name}:')
            print(f'  genuine : n={len(g)} min={g.min():.4f} mean={g.mean():.4f} max={g.max():.4f}')
            print(f'  impostor: n={len(im)} min={im.min():.4f} mean={im.mean():.4f} max={im.max():.4f}')
            print(f'  best threshold={best_thr:.4f} -> TAR={tp:.3f} FAR={fp:.3f} FRR={fn:.3f} '
                  f'(margin={best_margin:.3f})')
            return best_thr, fp
        else:
            best_thr = None
            best_margin = -1
            for thr in np.unique(np.concatenate([g, im])):
                tp = (g <= thr).mean()
                fp = (im <= thr).mean()
                margin = tp - fp
                if margin > best_margin:
                    best_margin, best_margin_val, best_thr = margin, margin, thr
            tp = (g <= best_thr).mean()
            fp = (im <= best_thr).mean()
            fn = 1 - tp
            print(f'\n{name}:')
            print(f'  genuine : n={len(g)} min={g.min():.4f} mean={g.mean():.4f} max={g.max():.4f}')
            print(f'  impostor: n={len(im)} min={im.min():.4f} mean={im.mean():.4f} max={im.max():.4f}')
            print(f'  best threshold={best_thr:.4f} -> TAR={tp:.3f} FAR={fp:.3f} FRR={fn:.3f} '
                  f'(margin={best_margin:.3f})')
            return best_thr, fp

    report('COSINE (current app metric)', gen_cos, imp_cos, higher_better=True)
    report('Z-SCORED EUCLIDEAN DISTANCE', gen_z, imp_z, higher_better=False)

    with open('./assets/palm-calibration-samples.json', 'w') as f:
        json.dump({k: [r.tolist() for r in v] for k, v in samples.items()}, f)
    print('\nRaw samples written to assets/palm-calibration-samples.json')


if __name__ == '__main__':
    main()
