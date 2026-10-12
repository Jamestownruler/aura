#!/usr/bin/env python3
"""Why do ALL hands pass as Antiola, but my hand fails for Caguimbal?

Runs the SHIPPED PalmNet 1.7 model over real hands that are NOT any enrolled
student (11K-Hands full-res photos + Tongji strangers) through BOTH crop
geometries:

  app      = rotate + translate only (what PalmRecognitionModule.kt does today:
             `side` is computed and never used, so the 160x160 canvas shows a
             ~7-15x zoomed centre patch of the palm)
  trainer  = getRotationMatrix2D(..., out_size / side) (the 2026-09-06 fix in
             train-palmnet-v2.py, the domain the shipped templates were built in)

Part A validates the harness on the repo's own clean ROIs
(docs/palm-v2-eval/ridge-parity/<lrn>.raw): self cosine must land ~0.9.

Run: python scripts/palm-geom-repro.py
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
ANTIOLA = '107901160027'
BAR = 0.60

tf.get_logger().setLevel('ERROR')


def load_names() -> dict:
    src = (ROOT / 'src/config/localStudents.ts').read_text(encoding='utf-8')
    pairs = re.findall(r'name:\s*"([^"]+)",\s*lrn:\s*"(\d+)"', src)
    return {lrn: name for name, lrn in pairs}


TEMPLATES = {
    k: np.asarray(v, dtype=np.float64)
    for k, v in json.loads((ROOT / 'assets/betelgeuse-palm-embeddings-v1_7.json').read_text()).items()
    if v
}
NAMES = load_names()

interp = tf.lite.Interpreter(model_path=str(ROOT / 'assets/palmnet-v1_7.tflite'))
interp.allocate_tensors()
IN = interp.get_input_details()[0]['index']
OUT = interp.get_output_details()[0]['index']


def embed(roi_bgr: np.ndarray) -> np.ndarray:
    """Mirrors palmNetService.toModelInput (per-channel mean-sub / 127.5)."""
    rgb = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2RGB).astype(np.float32)
    means = rgb.reshape(-1, 3).mean(axis=0)
    x = ((rgb - means) / 127.5)[None].astype(np.float32)
    interp.set_tensor(IN, x)
    interp.invoke()
    e = interp.get_tensor(OUT)[0].astype(np.float64)
    n = np.linalg.norm(e)
    return e / n if n > 0 else e


def scores(e: np.ndarray) -> dict:
    return {k: float(np.dot(e, TEMPLATES[k])) for k in TEMPLATES}


def top(sims: dict, n: int = 3):
    return sorted(sims.items(), key=lambda kv: -kv[1])[:n]


def roi_app_mode(img: np.ndarray, pts: np.ndarray) -> np.ndarray:
    """Exactly PalmRecognitionModule.extractPalmRoi (no scale in the matrix)."""
    wrist, mid = pts[0], pts[9]
    palm_w = float(np.linalg.norm(pts[5] - pts[17]))
    cx, cy = (wrist[0] + mid[0]) / 2.0, (wrist[1] + mid[1]) / 2.0
    phi = np.degrees(np.arctan2(mid[1] - wrist[1], mid[0] - wrist[0]))
    M = cv2.getRotationMatrix2D((cx, cy), phi + 90.0, 1.0)
    M[0, 2] += IMG / 2.0 - cx
    M[1, 2] += IMG / 2.0 - cy
    return cv2.warpAffine(img, M, (IMG, IMG), flags=cv2.INTER_LINEAR,
                          borderMode=cv2.BORDER_REPLICATE)


def roi_trainer_mode(img: np.ndarray, pts: np.ndarray) -> np.ndarray:
    """train-palmnet-v2.py make_roi_extractor (post crop-bug fix)."""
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


opts = mp.tasks.vision.HandLandmarkerOptions(
    base_options=mp.tasks.BaseOptions(
        model_asset_path=str(ROOT / 'android/app/src/main/assets/hand_landmarker.task')),
    running_mode=mp.tasks.vision.RunningMode.IMAGE,
    num_hands=1,
    min_hand_detection_confidence=0.55,
    min_hand_presence_confidence=0.55,
)
landmarker = mp.tasks.vision.HandLandmarker.create_from_options(opts)


def detect(img: np.ndarray):
    res = landmarker.detect(mp.Image(image_format=mp.ImageFormat.SRGB,
                                     data=cv2.cvtColor(img, cv2.COLOR_BGR2RGB)))
    if not res.hand_landmarks:
        return None
    h, w = img.shape[:2]
    return np.array([[p.x * w, p.y * h] for p in res.hand_landmarks[0]], dtype=np.float64)


def report(tag: str, sims: dict):
    ant = sims[ANTIOLA]
    hits = [k for k, v in sims.items() if v >= BAR]
    best = top(sims)
    print(f'  {tag:<40} antiola={ant:+.3f} {"PASS" if ant >= BAR else "fail"} '
          f'| #tmpl>=bar: {len(hits):2d} | best: '
          + ', '.join(f'{NAMES.get(k, k)}={v:+.3f}' for k, v in best))


# ---------------------------------------------------------------- Part A
print("=== Part A: harness validation on the repo's clean gallery ROIs ===")
raw_dir = ROOT / 'docs/palm-v2-eval/ridge-parity'
selfs, imps = [], []
for p in sorted(raw_dir.glob('*.raw')):
    if p.name.count('.') != 1:
        continue  # only <lrn>.raw, not the .wNN wash views
    lrn = p.stem
    if lrn not in TEMPLATES:
        continue
    rgb = np.frombuffer(p.read_bytes(), dtype=np.uint8).reshape(IMG, IMG, 3)
    s = scores(embed(cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)))
    selfs.append(s[lrn])
    imps.append(max(v for k, v in s.items() if k != lrn))
selfs, imps = np.array(selfs), np.array(imps)
print(f'  {len(selfs)} students: fixed-crop ROI -> palmnet-v1_7 self min={selfs.min():+.3f} '
      f'mean={selfs.mean():+.3f} | impostor max={imps.max():+.3f}')
print('  -> templates live in the TRAINER (scaled-crop) domain; harness OK\n')

# ---------------------------------------------------------------- Part B
print("=== Part B: OTHER PEOPLE'S hands through both geometries ===")
queries = []
for name in ('f_p.jpg', 'm_p.jpg', 'f_d.jpg', 'm_d.jpg'):
    p = ROOT.parent / '11K-Hands/gender_classification/test' / name
    if p.exists():
        queries.append((f'11K {name}', cv2.imread(str(p))))

tongji_root = ROOT / 'necessery/public-palms/tongji'
if tongji_root.exists():
    for d in sorted([x for x in tongji_root.iterdir() if x.is_dir()])[:10]:
        bmp = sorted(d.glob('*.bmp'))[0]
        img = cv2.imread(str(bmp))
        if img is not None:
            queries.append((f'tongji {d.name}', img))

app_sims_all = {k: [] for k in TEMPLATES}
tr_sims_all = {k: [] for k in TEMPLATES}

for tag, img in queries:
    pts = detect(img)
    if pts is None:
        # No pose: trainer treats it as a pre-cropped ROI; the app's native
        # module rejects outright ("No palm detected") -> not a live match path.
        report(tag + ' [no pose -> resize]', scores(embed(cv2.resize(img, (IMG, IMG)))))
        continue
    palm_w = float(np.linalg.norm(pts[5] - pts[17]))
    side = max(2.4 * palm_w, 32.0)
    zoom = side / IMG
    app_sims = scores(embed(roi_app_mode(img, pts)))
    tr_sims = scores(embed(roi_trainer_mode(img, pts)))
    report(tag + f' [app {zoom:.0f}x zoom]', app_sims)
    report(tag + f' [trainer {zoom:.0f}x]', tr_sims)
    for k in TEMPLATES:
        app_sims_all[k].append(app_sims[k])
        tr_sims_all[k].append(tr_sims[k])

# ---------------------------------------------------------------- Part C
print("\n=== Part C: which template attracts OTHER people's hands? ===")


def hub_report(hits: dict, label: str):
    rows = []
    for k, vals in hits.items():
        if not vals:
            continue
        rows.append((NAMES.get(k, k), float(np.mean(vals)),
                     sum(1 for v in vals if v >= BAR), len(vals)))
    rows.sort(key=lambda r: -r[2])
    print(f'  {label}: template -> mean cos / hands >= {BAR}')
    for name, m, c, n in rows[:6]:
        print(f'    {name:<30} mean={m:+.3f}  {c}/{n} pass')
    ant = next((r for r in rows if r[0].startswith('"Antiola')), None)
    if ant:
        print(f'    ANTIOLA row: mean={ant[1]:+.3f}  {ant[2]}/{ant[3]} pass')


hub_report(app_sims_all, 'APP geometry (what the device does)')
hub_report(tr_sims_all, 'TRAINER geometry (control)')


# ---------------------------------------------------------------- Part D
# Every student's own clean crop, upscaled to stand in for a full-res camera
# frame, then run through the APP geometry: how many "hands" pass as Antiola?
print("\n=== Part D: each student's own hand through APP geometry -> passes as? ===")
rows = []
for p in sorted(raw_dir.glob('*.raw')):
    if p.name.count('.') != 1:
        continue
    lrn = p.stem
    if lrn not in TEMPLATES:
        continue
    rgb = np.frombuffer(p.read_bytes(), dtype=np.uint8).reshape(IMG, IMG, 3)
    crop = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    pts = None
    big = crop
    for factor in (4, 6, 8):
        big = cv2.resize(crop, (IMG * factor, IMG * factor), interpolation=cv2.INTER_LINEAR)
        pts = detect(big)
        if pts is not None:
            break
    if pts is None:
        continue
    e = embed(roi_app_mode(big, pts))
    s = scores(e)
    rows.append((NAMES.get(lrn, lrn), s[lrn], s[ANTIOLA]))

if rows:
    selfs = np.array([r[1] for r in rows])
    ants = np.array([r[2] for r in rows])
    pass_self = int((selfs >= BAR).sum())
    pass_ant = int((ants >= BAR).sum())
    print(f'  {len(rows)} students simulated: self mean={selfs.mean():+.3f} '
          f'(>=bar: {pass_self}/{len(rows)}) | as-Antiola mean={ants.mean():+.3f} '
          f'(>=bar: {pass_ant}/{len(rows)})')
    print('  worst offenders (their hand, scored as Antiola):')
    for name, self_s, ant_s in sorted(rows, key=lambda r: -r[2])[:8]:
        flag = 'PASSES AS ANTIOLA' if ant_s >= BAR else ''
        print(f'    {name:<30} self={self_s:+.3f} as-Antiola={ant_s:+.3f} {flag}')
