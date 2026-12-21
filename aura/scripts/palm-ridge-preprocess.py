#!/usr/bin/env python3
"""
Palm V2 ridge prototype (Gemini plan, offline only).

Modular functions for CLAHE / Gabor tuning, green-overlay visualization,
and template similarity — WITHOUT touching the live matcher.

Contract:
- Debug/viz only. The neon-green overlay is never fed to PalmNet.
- Any preprocessing that ships to `palmNetService.ts` must first PASS the
  live-frame gate in Phase 3 and keep the `to_input()` contract in
  `scripts/train-palmnet.py:177-183` (per-channel mean-sub / 127.5).
- No student re-capture: gallery photos only.

Usage:
  py -3.13 scripts/palm-ridge-preprocess.py --images "./necessery/10-Betelgeuse palm-data" --out ./docs/palm-v2-eval
  py -3.13 scripts/palm-ridge-preprocess.py --single path/to/roi.jpg --out ./docs/palm-v2-eval --preview
"""

import argparse
import sys
from pathlib import Path

import cv2
import numpy as np

if sys.platform == 'win32':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

IMG = 160


# ------------------------------------------------------- quality (mirrors audit)

def quality_metrics(roi_bgr: np.ndarray) -> dict:
    """Same 4 lenses as scripts/audit-palm-quality.py:108-111."""
    gray = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2GRAY)
    return {
        'sharp': float(cv2.Laplacian(gray, cv2.CV_64F).var()),
        'luma': float(gray.mean()),
        'clip_hi_pct': float((gray > 245).mean() * 100.0),
        'contrast': float(gray.std()),
    }


def quality_reject(m: dict) -> str | None:
    """Conservative live gate. Returns reason or None = pass."""
    if m['sharp'] < 18.0:
        return 'blurry — hold steady'
    if m['luma'] > 225.0 or m['clip_hi_pct'] > 8.0:
        return 'glare — reduce flash / angle'
    if m['contrast'] < 12.0:
        return 'flat light — add light, avoid wash'
    return None


# ------------------------------------------------------- Gemini steps 1-2

def clahe_L(roi_bgr: np.ndarray, clip: float = 2.0, tile: int = 8) -> np.ndarray:
    """LAB L-channel CLAHE only. Preserves hue; lifts principal lines."""
    lab = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=float(clip), tileGridSize=(int(tile), int(tile)))
    l2 = clahe.apply(l)
    return cv2.cvtColor(cv2.merge([l2, a, b]), cv2.COLOR_LAB2BGR)


def gabor_bank(
    gray: np.ndarray,
    ksize: int = 31,
    lambdas: tuple = (8.0, 12.0),
    thetas_deg: tuple = (0, 30, 60, 90, 120, 150),
    sigma: float = 4.0,
    gamma: float = 0.5,
) -> np.ndarray:
    """Max-pooled multi-orientation Gabor magnitude map (float32)."""
    responses = []
    for theta_deg in thetas_deg:
        for lam in lambdas:
            theta = np.deg2rad(float(theta_deg))
            kernel = cv2.getGaborKernel(
                (int(ksize), int(ksize)), float(sigma), theta, float(lam), float(gamma), 0,
                ktype=cv2.CV_32F,
            )
            resp = cv2.filter2D(gray.astype(np.float32), cv2.CV_32F, kernel)
            responses.append(np.abs(resp))
    stack = np.stack(responses, axis=0)
    return stack.max(axis=0)


def ridge_mask(response: np.ndarray, block: int = 35, c: float = -8.0) -> np.ndarray:
    """Adaptive-threshold binarization of the Gabor magnitude map."""
    norm = cv2.normalize(response, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)
    return cv2.adaptiveThreshold(
        norm, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY,
        int(block) if int(block) % 2 == 1 else int(block) + 1, float(c),
    )


# ------------------------------------------------------- Gemini step 3: codes

def compcode_orientation(
    gray: np.ndarray,
    thetas_deg: tuple = (0, 30, 60, 90, 120, 150),
    ksize: int = 31,
    sigma: float = 4.0,
    lam: float = 10.0,
    gamma: float = 0.5,
) -> np.ndarray:
    """Competitive-code style orientation map: argmax Gabor response per pixel.
    Parameters exposed so 1.7-2 template generation can mirror the exact
    kernel set in TypeScript (docs/palm-1_7-2-plan.md §1)."""
    argmax = np.zeros_like(gray, dtype=np.uint8)
    best = np.full_like(gray, -np.inf, dtype=np.float32)
    for idx, theta_deg in enumerate(thetas_deg):
        kernel = cv2.getGaborKernel(
            (ksize, ksize), sigma, np.deg2rad(float(theta_deg)), lam, gamma, 0, ktype=cv2.CV_32F)
        resp = np.abs(cv2.filter2D(gray.astype(np.float32), cv2.CV_32F, kernel))
        upd = resp > best
        best[upd] = resp[upd]
        argmax[upd] = idx
    return argmax


def hamming_bytes(a: np.ndarray, b: np.ndarray) -> float:
    """Normalized Hamming distance for orientation-code maps."""
    return float((a != b).mean())


def cosine_sim(a: np.ndarray, b: np.ndarray) -> float:
    a = a.astype(np.float64).ravel()
    b = b.astype(np.float64).ravel()
    na, nb = np.linalg.norm(a), np.linalg.norm(b)
    if na == 0 or nb == 0:
        return 0.0
    return float(np.dot(a, b) / (na * nb))


def lbp_code(gray: np.ndarray) -> np.ndarray:
    """8-neighbour LBP code map (uint8)."""
    g = gray.astype(np.int16)
    c = g[1:-1, 1:-1]
    code = np.zeros_like(c, dtype=np.uint8)
    code |= ((g[0:-2, 0:-2] >= c).astype(np.uint8) << 7)
    code |= ((g[0:-2, 1:-1] >= c).astype(np.uint8) << 6)
    code |= ((g[0:-2, 2:] >= c).astype(np.uint8) << 5)
    code |= ((g[1:-1, 2:] >= c).astype(np.uint8) << 4)
    code |= ((g[2:, 2:] >= c).astype(np.uint8) << 3)
    code |= ((g[2:, 1:-1] >= c).astype(np.uint8) << 2)
    code |= ((g[2:, 0:-2] >= c).astype(np.uint8) << 1)
    code |= (g[1:-1, 0:-2] >= c).astype(np.uint8)
    return code


# ------------------------------------------------------- viz (debug only)

def green_overlay(orig_bgr: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Neon-green [0,255,0] ridge overlay for inspection. NOT for matching."""
    out = orig_bgr.copy()
    m = (mask > 0)
    out[m] = (out[m] * 0.35 + np.array([0, 255, 0], dtype=np.float32) * 0.65).astype(np.uint8)
    return out


def camon_wash(roi: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Copy of audit-palm-quality.py wash transform for offline eval."""
    out = roi.astype(np.float32)
    out = out * rng.uniform(1.15, 1.35) + rng.uniform(25, 45)
    out[:, :, 0] *= rng.uniform(0.92, 1.02)
    out[:, :, 2] *= rng.uniform(1.02, 1.12)
    out = cv2.cvtColor(np.clip(out, 0, 255).astype(np.uint8), cv2.COLOR_BGR2HSV).astype(np.float32)
    out[:, :, 1] *= rng.uniform(0.55, 0.8)
    out = cv2.cvtColor(np.clip(out, 0, 255).astype(np.uint8), cv2.COLOR_HSV2BGR)
    n = np.zeros_like(out, dtype=np.float32)
    cv2.randn(n, (0,), (rng.uniform(8, 16),) * 3)
    return np.clip(out.astype(np.float32) + n, 0, 255).astype(np.uint8)


def process_roi(roi_bgr: np.ndarray, clip: float = 2.0, tile: int = 8) -> dict:
    roi = cv2.resize(roi_bgr, (IMG, IMG), interpolation=cv2.INTER_LINEAR)
    q = quality_metrics(roi)
    norm = clahe_L(roi, clip=clip, tile=tile)
    gray = cv2.cvtColor(norm, cv2.COLOR_BGR2GRAY)
    resp = gabor_bank(gray)
    mask = ridge_mask(resp)
    codes = compcode_orientation(gray)
    lbp = lbp_code(gray)
    overlay = green_overlay(roi, mask)
    return {'roi': roi, 'norm': norm, 'gray': gray, 'response': resp,
            'mask': mask, 'compcode': codes, 'lbp': lbp,
            'overlay': overlay, 'quality': q, 'reject': quality_reject(q)}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--images', default='./necessery/10-Betelgeuse palm-data')
    ap.add_argument('--single', default=None)
    ap.add_argument('--out', default='./docs/palm-v2-eval')
    ap.add_argument('--clip', type=float, default=2.0)
    ap.add_argument('--tile', type=int, default=8)
    ap.add_argument('--preview', action='store_true')
    ap.add_argument('--limit', type=int, default=6)
    args = ap.parse_args()

    out = Path(args.out)
    (out / 'overlays').mkdir(parents=True, exist_ok=True)

    files: list[Path] = []
    if args.single:
        files = [Path(args.single)]
    else:
        root = Path(args.images)
        if root.exists():
            files = sorted([f for f in root.iterdir()
                            if f.suffix.lower() in ('.jpg', '.jpeg', '.png', '.webp')])[:args.limit]
    if not files:
        print('No input images found. Pass --single path/to/roi.jpg')
        return 2

    rng = np.random.default_rng(7)
    rows = []
    for f in files:
        img = cv2.imread(str(f))
        if img is None:
            print(f'SKIP unreadable: {f}')
            continue
        r = process_roi(img, clip=args.clip, tile=args.tile)
        washed = camon_wash(r['roi'], rng)
        rw = process_roi(washed, clip=args.clip, tile=args.tile)
        # Stability proxy: same palm should keep orientation code under wash.
        ham = hamming_bytes(r['compcode'], rw['compcode'])
        cv2.imwrite(str(out / 'overlays' / f'{f.stem}_overlay.png'), r['overlay'])
        cv2.imwrite(str(out / 'overlays' / f'{f.stem}_mask.png'), r['mask'])
        if args.preview:
            cv2.imwrite(str(out / 'overlays' / f'{f.stem}_wash.png'), washed)
        rows.append((f.name, r['quality'], r['reject'], ham))
        print(f'{f.name}: quality={r["quality"]} reject={r["reject"]} wash_hamming={ham:.3f}')

    with open(out / 'ridge-report.txt', 'w', encoding='utf-8') as fh:
        fh.write('file,sharp,luma,clip_hi,contrast,reject,wash_hamming\n')
        for name, q, rej, ham in rows:
            fh.write(f'{name},{q["sharp"]:.1f},{q["luma"]:.1f},{q["clip_hi_pct"]:.2f},'
                     f'{q["contrast"]:.1f},{rej},{ham:.4f}\n')
    print(f'Wrote {out / "ridge-report.txt"} + overlays/')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
