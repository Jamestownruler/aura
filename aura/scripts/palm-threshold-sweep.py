#!/usr/bin/env python3
"""Pick production PALM_MATCH / PALM_UNKNOWN thresholds from measured
distributions: local genuine/impostor (dry) and, with --public-dir, honest
non-enrolled palms for the unknown-rejection floor.

IMPORTANT (holdout honesty): pass --ids-file with the held-out id list the
TRAINER wrote (train-palmnet-v2.py --unknown-ids-out). Ids in that file were
NEVER trained on; ids absent from it were Phase-1 pretraining identities and
would contaminate the "stranger" distribution.
"""
import argparse
import csv
import json
import random
import re
import sys
from pathlib import Path

import cv2
import numpy as np
import mediapipe as mp

sys.stdout.reconfigure(encoding='utf-8', errors='replace')
SEED = 42
IMG = 160

ap = argparse.ArgumentParser()
ap.add_argument('--model', default='./assets/palmnet-v1_7.tflite')
ap.add_argument('--templates', default='./assets/betelgeuse-palm-embeddings-v1_7.json')
ap.add_argument('--roster', default='./docs/palm-v2-eval/roster.csv')
ap.add_argument('--images', default='./palm-data-new')
ap.add_argument('--hand-model', default='./android/app/src/main/assets/hand_landmarker.task')
ap.add_argument('--public-dir', default=None,
                help='Folder-per-id public palms (held-out ids) to measure the '
                     'non-enrolled score distribution -> PALM_UNKNOWN floor.')
ap.add_argument('--ids-file', default=None,
                help='File of held-out (never-trained) public ids; only palms '
                     'from these folders are used as strangers.')
ap.add_argument('--public-max-per-id', type=int, default=10)
ap.add_argument('--unknown-samples', type=int, default=500)
ap.add_argument('--eval-samples', type=int, default=30)
args = ap.parse_args()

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


def extract_roi(image_bgr, lms, offset=90.0):
    h, w = image_bgr.shape[:2]
    pts = np.array([[p.x * w, p.y * h] for p in lms], dtype=np.float64)
    wrist, mid = pts[0], pts[9]
    palm_w = float(np.linalg.norm(pts[5] - pts[17]))
    cx, cy = (wrist[0] + mid[0]) / 2, (wrist[1] + mid[1]) / 2
    phi = np.degrees(np.arctan2(mid[1] - wrist[1], mid[0] - wrist[0]))
    # MUST mirror train-palmnet-v2.make_roi_extractor: crop side = 2.4 x palm_w.
    side = max(2.4 * palm_w, 32.0)
    M = cv2.getRotationMatrix2D((cx, cy), phi + offset, IMG / side)
    M[0, 2] += IMG / 2 - cx
    M[1, 2] += IMG / 2 - cy
    return cv2.warpAffine(image_bgr, M, (IMG, IMG),
                          flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def roi_orientation_ok(lm, image_bgr, lms):
    """Mirror the trainer's probe: re-detect on the extracted ROI; None = fail."""
    rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
    res = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
    if not res.hand_landmarks:
        return None
    return res.hand_landmarks[0][0].y > res.hand_landmarks[0][9].y


def augment(roi, rng):
    h, w = roi.shape[:2]
    s = rng.uniform(0.70, 0.98)
    ch, cw = max(8, int(h * s)), max(8, int(w * s))
    y0, x0 = rng.randint(0, h - ch), rng.randint(0, w - cw)
    o = roi[y0:y0 + ch, x0:x0 + cw]
    M = cv2.getRotationMatrix2D((cw / 2, ch / 2), rng.uniform(-25, 25), 1.0)
    o = cv2.warpAffine(o, M, (cw, ch), borderMode=cv2.BORDER_REPLICATE)
    o = cv2.resize(o, (w, h))
    a, b = rng.uniform(0.80, 1.20), rng.uniform(-25, 25)
    o = np.clip(o.astype(np.float32) * a + b, 0, 255).astype(np.uint8)
    if rng.random() < 0.30:
        o = cv2.GaussianBlur(o, (rng.choice([3, 5]),) * 2, 0)
    if rng.random() < 0.30:
        g = rng.uniform(0.7, 1.4)
        o = cv2.LUT(o, ((np.arange(256) / 255.0) ** g * 255).astype(np.uint8))
    return o


def to_input(roi):
    rgb = cv2.cvtColor(roi, cv2.COLOR_BGR2RGB).astype(np.float32)
    means = rgb.reshape(-1, 3).mean(axis=0)
    return (rgb - means) / 127.5


import tensorflow as tf

interp = tf.lite.Interpreter(model_path=args.model)
interp.allocate_tensors()
inp_i = interp.get_input_details()[0]['index']
out_i = interp.get_output_details()[0]['index']


def embed(roi):
    interp.set_tensor(inp_i, np.expand_dims(to_input(roi), 0))
    interp.invoke()
    e = interp.get_tensor(out_i)[0].astype(np.float64)
    n = np.linalg.norm(e)
    return e / n if n > 0 else e


roster = load_roster(args.roster)
image_map = {normalize_text(f.stem): f
             for f in Path(args.images).iterdir()
             if f.suffix.lower() in ('.jpg', '.jpeg', '.png', '.webp')}

HandLandmarkerOptions = mp.tasks.vision.HandLandmarkerOptions
opts = HandLandmarkerOptions(
    base_options=mp.tasks.BaseOptions(model_asset_path=args.hand_model),
    running_mode=mp.tasks.vision.RunningMode.IMAGE, num_hands=1,
    min_hand_detection_confidence=0.4, min_hand_presence_confidence=0.4)

lrns, rois = [], {}
pub_rois = []  # held-out non-enrolled queries (aligned like local when possible)
with mp.tasks.vision.HandLandmarker.create_from_options(opts) as lm:
    # Orientation probe mirrors the trainer: first detected hand decides the
    # offset for EVERYTHING (local + public) — never hardcode one side.
    probed, offset = False, 90.0
    for lrn, name in sorted(roster.items()):
        path = next((image_map[c] for c in last_name_candidates(name)
                     if c in image_map), None)
        if path is None:
            print(f'SKIP {name}: no matching image')
            continue
        img = cv2.imread(str(path))
        if img is None:
            print(f'SKIP {name}: unreadable image')
            continue
        res = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB,
                                 data=cv2.cvtColor(img, cv2.COLOR_BGR2RGB)))
        if not res.hand_landmarks:
            print(f'SKIP {name}: no hand detected')
            continue
        if not probed:
            ok = roi_orientation_ok(lm, extract_roi(img, res.hand_landmarks[0]),
                                    res.hand_landmarks[0])
            if ok is not None:
                offset = -90.0 if ok is False else 90.0
                probed = True
                print(f'ROI orientation: {"FLIPPED(-90)" if ok is False else "OK(+90)"}')
        lrns.append(lrn)
        rois[lrn] = extract_roi(img, res.hand_landmarks[0], offset)

    if args.public_dir and Path(args.public_dir).exists():
        allowed = None
        if args.ids_file:
            allowed = {l.strip() for l in Path(args.ids_file).read_text(
                encoding='utf-8').splitlines() if l.strip()}
            print(f'holdout filter: {len(allowed)} never-trained ids from {args.ids_file}')
        taken = 0
        for f in sorted(Path(args.public_dir).rglob('*')):
            if f.suffix.lower() not in ('.jpg', '.jpeg', '.png', '.bmp'):
                continue
            if allowed is not None and f.parent.name not in allowed:
                continue
            if args.unknown_samples and taken >= args.unknown_samples:
                break
            img = cv2.imread(str(f))
            if img is None:
                continue
            res = lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB,
                                     data=cv2.cvtColor(img, cv2.COLOR_BGR2RGB)))
            if res.hand_landmarks:
                pub_rois.append(extract_roi(img, res.hand_landmarks[0], offset))
            else:
                pub_rois.append(cv2.resize(img, (IMG, IMG)))  # pre-cropped ROI
            taken += 1
        print(f'public non-enrolled ROIs: {len(pub_rois)}')

templates = json.load(open(args.templates))
# Fix-plan.md P3.14 fail-loud gates (standing rule: roster ↔ gallery ↔
# templates checked before every build):
# 1. enrollment coverage — a SKIP above means a student ships without a score.
if len(lrns) < len(roster):
    missing = sorted(set(roster) - set(lrns))
    print(f'FATAL: enrolled {len(lrns)}/{len(roster)} roster students; '
          f'no ROI for: {missing}', file=sys.stderr)
    sys.exit(2)
# 2. model↔templates pairing — a stale templates file silently shifts every
# bar; fail here instead of KeyError mid-eval.
unpaired = [k for k in lrns if k not in templates]
if unpaired:
    print(f'FATAL: {len(unpaired)} enrolled LRNs missing from {args.templates} '
          f'(stale model/templates pair?): {unpaired}', file=sys.stderr)
    sys.exit(2)
eval_rng = random.Random(SEED + 1234)  # same seed base as the trainer's eval
embs = {k: [embed(augment(rois[k], eval_rng)) for _ in range(args.eval_samples)] for k in lrns}

g, im = [], []
for ka in lrns:
    for q in embs[ka]:
        for kb in lrns:
            s = float(np.dot(q, np.array(templates[kb])))
            (g if kb == ka else im).append(s)

g, im = np.array(g), np.array(im)
print(f'impostor max={im.max():.4f} p99.9={np.quantile(im, 0.999):.4f} mean={im.mean():.4f}')
print(f'genuine min={g.min():.4f} p1={np.quantile(g, 0.01):.4f} mean={g.mean():.4f}')
for thr in (0.55, 0.60, 0.65, 0.70, 0.75, 0.80):
    print(f'thr={thr:.2f}: TAR={(g >= thr).mean():.4f} FAR={(im >= thr).mean():.4f}')

# Non-enrolled palms: best cosine any of them reaches against the enrolled
# templates. Below this distribution lies "nobody enrolled" — the on-device
# PALM_UNKNOWN bar separates a retry-worthy bad capture from a stranger.
if pub_rois:
    unk = np.array([max(float(np.dot(embed(augment(r, eval_rng)),
                                     np.array(templates[kb]))) for kb in lrns)
                    for r in pub_rois])
    print('\nnon-enrolled (public) best-cosine distribution:')
    print(f'  p50={np.quantile(unk, 0.5):.4f} p99={np.quantile(unk, 0.99):.4f} '
          f'p99.9={np.quantile(unk, 0.999):.4f} max={unk.max():.4f}')
    floor = float(np.quantile(unk, 0.999))
    print(f'  suggested PALM_UNKNOWN={int(floor * 100) / 100:.2f} '
          f'(keep PALM_MATCH above it with margin; local impostor max={im.max():.4f})')
    print(f'  FAR of PALM_MATCH bar against non-enrolled palms: '
          f'{(unk >= 0.60).mean():.5f} @0.60')
    for thr in (0.30, 0.35, 0.40, 0.45):
        print(f'  unknown-reject thr={thr:.2f}: '
              f'strangers rejected={(unk < thr).mean():.4f} '
              f'genuine kept={(g >= thr).mean():.4f}')
