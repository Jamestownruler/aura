#!/usr/bin/env python3
"""
PalmNet 1.7-2 §4 parity harness (Python side).

Dumps what the Node runner needs to prove the TS pipeline (palmRidge.ts)
mirrors the Python template pipeline (generate-palm-ridge-codes.py):

  docs/palm-v2-eval/ridge-parity/
    <lrn>.raw       160x160x3 RGB bytes of the student's clean ROI
    <lrn>.w01.raw   wash-perturbed views of the same ROI (ship-pairing genuine)
    <lrn>.pycode    the Python template CompCode (6400 bytes)

Codes themselves come from assets/betelgeuse-palm-ridge-codes-v1.json — the
SHIPPED template file — so the gate measures the exact deployment pairing.

Then run:  node scripts/palm-ridge-parity.mjs
"""

import argparse
import importlib.util
import sys
from pathlib import Path

import numpy as np

if sys.platform == 'win32':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

sys.path.insert(0, str(Path(__file__).parent))


def load_generator():
    spec = importlib.util.spec_from_file_location(
        'gen_ridge', Path(__file__).parent / 'generate-palm-ridge-codes.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--roster', default='./docs/palm-v2-eval/roster.csv')
    ap.add_argument('--images', default='./palm-data-new')
    ap.add_argument('--hand-model', default='./android/app/src/main/assets/hand_landmarker.task')
    ap.add_argument('--codes', default='./assets/betelgeuse-palm-ridge-codes-v1.json')
    ap.add_argument('--out', default='./docs/palm-v2-eval/ridge-parity')
    ap.add_argument('--views', type=int, default=3)
    args = ap.parse_args()

    gen = load_generator()
    hp = gen.load_helpers()
    import base64
    import json

    import cv2
    import mediapipe as mp

    template_codes = json.load(open(args.codes, encoding='utf-8'))
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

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

    rng = np.random.default_rng(gen.SEED)
    dumped = 0
    probed, offset = False, 90.0
    with mp.tasks.vision.HandLandmarker.create_from_options(options) as landmarker:
        for lrn, student in sorted(roster.items()):
            if lrn not in template_codes:
                continue
            img_path = next((image_map[c] for c in hp.last_name_candidates(student['name'])
                             if c in image_map), None)
            if img_path is None:
                continue
            img = cv2.imread(str(img_path))
            if img is None:
                continue
            lms = hp.detect_landmarks(landmarker, img)
            if lms is None:
                continue
            if not probed:
                ok = hp.roi_orientation_ok(landmarker, hp.make_roi_extractor(90.0), img, lms)
                if ok is not None:
                    offset = -90.0 if ok is False else 90.0
                    probed = True
            roi = hp.make_roi_extractor(offset)(img, lms)
            rgb = cv2.cvtColor(cv2.resize(roi, (gen.IMG, gen.IMG)), cv2.COLOR_BGR2RGB)
            (out_dir / f'{lrn}.raw').write_bytes(rgb.tobytes())
            py_code = base64.b64decode(template_codes[lrn])
            (out_dir / f'{lrn}.pycode').write_bytes(py_code)
            for v in range(args.views):
                view = gen.wash_view(roi, rng)
                vrgb = cv2.cvtColor(cv2.resize(view, (gen.IMG, gen.IMG)), cv2.COLOR_BGR2RGB)
                (out_dir / f'{lrn}.w{v:02d}.raw').write_bytes(vrgb.tobytes())
            dumped += 1

    print(f'Dumped {dumped} students -> {out_dir} '
          f'(clean + {args.views} wash views each + pycode)')
    print('Now run: node scripts/palm-ridge-parity.mjs')
    return 0 if dumped else 2


if __name__ == '__main__':
    raise SystemExit(main())
