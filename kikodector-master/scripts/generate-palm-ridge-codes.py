#!/usr/bin/env python3
"""
PalmNet 1.7-2: generate CompCode ridge templates for the 29 enrolled students.

Implements the §1 contract in docs/palm-1_7-2-plan.md EXACTLY (the TS twin is
src/features/biometrics/palm/palmRidge.ts — every step here has a mirror there):

  160x160 ROI RGB
  -> 2x2 box downsample -> 80x80
  -> gray (0.299R + 0.587G + 0.114B), float64
  -> CLAHE (OUR spec: float clip limit + proportional redistribution,
     bilinear tile interpolation, half-up rounding — NOT cv2.createCLAHE;
     self-defined so TS mirrors it exactly)
  -> CompCode: argmax over 6 Gabor orientations (ksize 31, sigma 4.0,
     lambda 10.0, gamma 0.5, psi 0, thetas 0/30/60/90/120/150), correlation
     with BORDER_REFLECT_101, float64
  -> 80x80 uint8 code map (values 0..5) -> base64 (6400 bytes -> ~8.5 KB)

Output: assets/betelgeuse-palm-ridge-codes-v1.json  { "<lrn>": "<base64>" }
Prints genuine/impostor hamming distributions (wash views vs templates) and
suggests RIDGE_ACCEPT / RIDGE_REJECT bars. Works from the gallery alone —
no wet capture session required.

Usage:
  py -3.12 scripts/generate-palm-ridge-codes.py
  py -3.12 scripts/generate-palm-ridge-codes.py --images ./palm-data-new --out ./assets
"""

import argparse
import base64
import importlib.util
import json
import sys
from pathlib import Path

import cv2
import numpy as np

if sys.platform == 'win32':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

IMG = 160
CODE = 80           # code map side (160 / 2)
GRID = 8            # CLAHE tile grid (8x8 tiles of 10x10 px on 80x80)
CLIP = 2.0
THETAS = (0, 30, 60, 90, 120, 150)
KSIZE, SIGMA, LAMBDA, GAMMA = 31, 4.0, 10.0, 0.5
SEED = 42
# Fix-plan.md P3.14: metadata key in the output JSON. It is NOT a ridge code —
# consumers must filter it out (never b64decode it); the TS reader and the
# parity harness only index known roster LRNs, so they are safe.
META_KEY = '_meta'


def half_up(x: float) -> float:
    """Half-up rounding — TS Math.round equivalent (np.round is banker's)."""
    return np.floor(x + 0.5)


# ------------------------------------------------------------- §1 pipeline

def box2x2_rgb(rgb: np.ndarray) -> np.ndarray:
    """160x160x3 uint8 -> 80x80x3 float64 (2x2 block means)."""
    h, w, c = rgb.shape
    return rgb.astype(np.float64).reshape(h // 2, 2, w // 2, 2, c).mean(axis=(1, 3))


def rgb_to_gray(rgb80: np.ndarray) -> np.ndarray:
    """BT.601 luma, float64, on the downsampled RGB — same weights as TS."""
    return 0.299 * rgb80[:, :, 0] + 0.587 * rgb80[:, :, 1] + 0.114 * rgb80[:, :, 2]


def clahe_gray(gray: np.ndarray, clip: float = CLIP, grid: int = GRID) -> np.ndarray:
    """Our CLAHE spec (mirrored in palmRidge.ts::claheGray).

    Per-tile 256-bin histogram, float clip limit with proportional
    redistribution, cdf LUT scaled to 0..255 (half-up), bilinear interpolation
    between tile LUTs in normalized tile coordinates (gx = x/tw - 0.5, clamped).
    """
    h, w = gray.shape
    th, tw = h // grid, w // grid
    tile_area = th * tw
    luts = np.zeros((grid, grid, 256), np.float64)
    for ty in range(grid):
        for tx in range(grid):
            tile = gray[ty * th:(ty + 1) * th, tx * tw:(tx + 1) * tw].ravel()
            hist = np.bincount(tile.astype(np.int64), minlength=256).astype(np.float64)
            limit = clip * tile_area / 256.0
            excess = float(np.maximum(hist - limit, 0.0).sum())
            hist = np.minimum(hist, limit) + excess / 256.0
            cdf = np.cumsum(hist)
            luts[ty, tx] = half_up(cdf * (255.0 / tile_area))

    ys, xs = np.mgrid[0:h, 0:w].astype(np.float64)
    gxs = np.clip(xs / tw - 0.5, 0, grid - 1)
    gys = np.clip(ys / th - 0.5, 0, grid - 1)
    tx0 = np.floor(gxs).astype(np.int64)
    ty0 = np.floor(gys).astype(np.int64)
    tx1 = np.minimum(tx0 + 1, grid - 1)
    ty1 = np.minimum(ty0 + 1, grid - 1)
    fx = gxs - tx0
    fy = gys - ty0
    # LUT lookup bin = the pixel's own gray level (floor, clamped)
    gbin = np.clip(np.floor(gray), 0, 255).astype(np.int64)
    a = luts[ty0, tx0, gbin]
    b = luts[ty0, tx1, gbin]
    c = luts[ty1, tx0, gbin]
    d = luts[ty1, tx1, gbin]
    out = (1 - fx) * (1 - fy) * a + fx * (1 - fy) * b + (1 - fx) * fy * c + fx * fy * d
    return out


def gabor_kernel(theta_deg: float, ksize: int = KSIZE, sigma: float = SIGMA,
                 lam: float = LAMBDA, gamma: float = GAMMA) -> np.ndarray:
    """OpenCV getGaborKernel formula (verified vs cv2 to 7e-8), float64, psi=0."""
    half = (ksize - 1) / 2.0
    ys, xs = np.mgrid[0:ksize, 0:ksize].astype(np.float64)
    x = xs - half
    y = ys - half
    theta = np.deg2rad(theta_deg)
    xt = x * np.cos(theta) + y * np.sin(theta)
    yt = -x * np.sin(theta) + y * np.cos(theta)
    return np.exp(-(xt ** 2 + gamma ** 2 * yt ** 2) / (2 * sigma ** 2)) * np.cos(2 * np.pi * xt / lam)


def conv_reflect101(img: np.ndarray, kernel: np.ndarray) -> np.ndarray:
    """Correlation, BORDER_REFLECT_101, float64 (np.pad 'reflect' == REFLECT_101)."""
    pad = kernel.shape[0] // 2
    p = np.pad(img, pad, mode='reflect')
    win = np.lib.stride_tricks.sliding_window_view(p, kernel.shape)
    return np.einsum('yxij,ij->yx', win, kernel)


def compcode(gray: np.ndarray) -> np.ndarray:
    """Argmax orientation index per pixel over the 6-kernel bank (uint8 0..5)."""
    best = np.full(gray.shape, -np.inf, np.float64)
    code = np.zeros(gray.shape, np.uint8)
    for idx, theta in enumerate(THETAS):
        resp = np.abs(conv_reflect101(gray, gabor_kernel(theta)))
        upd = resp > best
        best[upd] = resp[upd]
        code[upd] = idx
    return code


def extract_code(roi_bgr: np.ndarray) -> np.ndarray:
    """Full §1 pipeline: 160x160 BGR ROI -> 6400-byte CompCode."""
    rgb = cv2.cvtColor(cv2.resize(roi_bgr, (IMG, IMG)), cv2.COLOR_BGR2RGB)
    gray = rgb_to_gray(box2x2_rgb(rgb))
    return compcode(clahe_gray(gray))


def hamming(a: np.ndarray, b: np.ndarray) -> float:
    return float((a != b).mean())


def wash_view(roi_bgr: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Milder variant of the prototype camon_wash for ridge genuine views:
    brightness/white-balance shift + water-film blur. Geometry untouched."""
    out = roi_bgr.astype(np.float32) * rng.uniform(0.9, 1.25) + rng.uniform(-15, 35)
    out = np.clip(out, 0, 255).astype(np.uint8)
    if rng.random() < 0.5:
        out = cv2.GaussianBlur(out, (3, 3), 0)
    return out


# ------------------------------------------------------------- data + main

def load_helpers():
    """Reuse the trainer's roster/ROI helpers (single source of geometry)."""
    spec = importlib.util.spec_from_file_location(
        'train_palmnet_v2', Path(__file__).parent / 'train-palmnet-v2.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--roster', default='./docs/palm-v2-eval/roster.csv')
    ap.add_argument('--images', default='./palm-data-new')
    ap.add_argument('--hand-model', default='./android/app/src/main/assets/hand_landmarker.task')
    ap.add_argument('--out', default='./assets/betelgeuse-palm-ridge-codes-v1.json')
    ap.add_argument('--views', type=int, default=10, help='Wash views per student for the genuine distribution.')
    args = ap.parse_args()

    hp = load_helpers()
    import mediapipe as mp

    roster = hp.load_roster(Path(args.roster))
    image_map = {}
    for f in sorted(Path(args.images).iterdir()):
        if f.suffix.lower() in ('.jpg', '.jpeg', '.png', '.webp'):
            image_map[hp.normalize_text(f.stem)] = f

    BaseOptions = mp.tasks.BaseOptions
    HandLandmarkerOptions = mp.tasks.vision.HandLandmarkerOptions
    VisionRunningMode = mp.tasks.vision.RunningMode
    options = HandLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=args.hand_model),
        running_mode=VisionRunningMode.IMAGE, num_hands=1,
        min_hand_detection_confidence=0.4, min_hand_presence_confidence=0.4,
        min_tracking_confidence=0.4)

    codes, rois, names = {}, {}, {}
    probed, offset = False, 90.0
    with mp.tasks.vision.HandLandmarker.create_from_options(options) as landmarker:
        for lrn, student in sorted(roster.items()):
            img_path = next((image_map[c] for c in hp.last_name_candidates(student['name'])
                             if c in image_map), None)
            if img_path is None:
                print(f"SKIP {student['name']}: no image")
                continue
            img = cv2.imread(str(img_path))
            if img is None:
                print(f"SKIP {student['name']}: unreadable")
                continue
            lms = hp.detect_landmarks(landmarker, img)
            if lms is None:
                print(f"SKIP {student['name']}: no hand")
                continue
            if not probed:
                ok = hp.roi_orientation_ok(landmarker, hp.make_roi_extractor(90.0), img, lms)
                if ok is not None:
                    offset = -90.0 if ok is False else 90.0
                    probed = True
                    print(f'ROI orientation: {"FLIPPED(-90)" if ok is False else "OK(+90)"}')
            roi = hp.make_roi_extractor(offset)(img, lms)
            codes[lrn] = extract_code(roi)
            rois[lrn] = roi
            names[lrn] = student['name']

    lrns = sorted(codes)
    print(f'{len(lrns)} ridge templates extracted')
    if len(lrns) < 2:
        print('Need >= 2 templates — aborting.')
        return 2

    out = {META_KEY: {'contract': 'palm-1_7-2-plan.md §1', 'code_side': CODE,
                     'grid': GRID, 'clip': CLIP, 'ksize': KSIZE, 'sigma': SIGMA,
                     'lambda': LAMBDA, 'gamma': GAMMA, 'thetas': list(THETAS)},
           **{lrn: base64.b64encode(codes[lrn].tobytes()).decode('ascii') for lrn in lrns}}
    Path(args.out).write_text(json.dumps(out), encoding='utf-8')
    print(f'Wrote {args.out} ({len(lrns)} codes, {CODE * CODE} bytes each)')

    # Distributions: genuine = wash views vs own template; impostor = cross-student.
    rng = np.random.default_rng(SEED)
    g = []
    for lrn in lrns:
        for _ in range(args.views):
            g.append(hamming(codes[lrn], extract_code(wash_view(rois[lrn], rng))))
    g = np.array(g)

    im = []
    for i, ka in enumerate(lrns):
        for kb in lrns[i + 1:]:
            im.append(hamming(codes[ka], codes[kb]))
    im = np.array(im)

    print('\n=============== RIDGE CODE DISTRIBUTIONS (gallery only) ===============')
    print(f'genuine (wash views vs own template): n={len(g)} '
          f'p50={np.quantile(g, 0.5):.4f} p95={np.quantile(g, 0.95):.4f} max={g.max():.4f}')
    print(f'impostor (cross-student templates)  : n={len(im)} '
          f'p50={np.quantile(im, 0.5):.4f} p99={np.quantile(im, 0.99):.4f} '
          f'p99.9={np.quantile(im, 0.999):.4f} max={im.max():.4f}')
    # Fix-plan.md P3.14: floor (not round) to match the ship-side quantizer
    # in scripts/palm-ridge-parity.mjs (floor(x*100)/100) — no 1-LSB skew.
    accept = max(np.floor(float(np.quantile(g, 0.95)) * 100) / 100, 0.05)
    reject = min(np.floor(((float(g.max()) + float(np.quantile(im, 0.5))) / 2) * 100) / 100, 0.90)
    print(f'suggested RIDGE_ACCEPT={accept:.2f} (>= genuine p95, below impostor p50)')
    print(f'suggested RIDGE_REJECT={reject:.2f} (genuine-max/impostor-p50 midpoint — '
          f'NEVER impostor p99.9, which never fires; General mode only)')
    print(f'separability: genuine p95 {np.quantile(g, 0.95):.3f} vs impostor p50 '
          f'{np.quantile(im, 0.5):.3f} -> '
          f'{"SEPARABLE" if np.quantile(g, 0.95) < np.quantile(im, 0.5) else "OVERLAP"}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
