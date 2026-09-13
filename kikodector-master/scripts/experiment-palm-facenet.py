#!/usr/bin/env python3
"""
STEP 0 EXPERIMENT: Can FaceNet act as a palmprint embedder?

Pipeline under test (mirrors the app's face path):
  photo -> MediaPipe hand landmarks -> aligned palm ROI crop (160x160)
        -> facenet.tflite -> 128-d embedding -> L2 norm -> cosine

For each student: base photo + augmented variants (crop/scale/rotate/
brightness jitter, i.e. realistic kiosk variation) are embedded, then we
measure genuine vs impostor separation and top-1 identification.

Decision bar for restoring palm as a verified biometric:
  TAR >= 0.97 at FAR <= 0.02, and top-1 ID >= ~95%.
If the data says no, we say no.
"""

import argparse
import csv
import json
import re
import sys
from pathlib import Path

import cv2
import numpy as np
import mediapipe as mp

if sys.platform == 'win32':
    # reconfigure() keeps the same stream objects, unlike TextIOWrapper
    # replacement which breaks TensorFlow's absl logging.
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')


def normalize_text(text: str) -> str:
    text = str(text).strip().lower()
    text = re.sub(r'\s+', ' ', text)
    return text


def load_roster(roster_path: Path):
    students = {}
    with open(roster_path, 'r', encoding='utf-8') as f:
        reader = csv.DictReader(f)
        for row in reader:
            keys = {normalize_text(k): v.strip() for k, v in row.items()}
            lrn = keys.get('lrn') or keys.get('student_lrn') or keys.get('id')
            name = keys.get('name') or keys.get('full_name') or keys.get('student_name')
            if lrn and name:
                students[lrn] = {'name': name, 'lrn': lrn}
    return students


def last_name_candidates(full_name: str):
    normalized = normalize_text(full_name).replace(',', '')
    words = [w for w in normalized.split(' ') if w]
    if not words:
        return []
    candidates = []
    if ',' in full_name:
        last_part = full_name.split(',')[0].strip()
        candidates += [normalize_text(last_part),
                       normalize_text(last_part).replace(' ', '')]
    else:
        candidates.append(words[-1])
        if len(words) >= 2:
            candidates.append(' '.join(words[-2:]).replace(' ', ''))
    return list(dict.fromkeys(candidates))


def detect_landmarks(landmarker, bgr_image):
    rgb = cv2.cvtColor(bgr_image, cv2.COLOR_BGR2RGB)
    mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
    result = landmarker.detect(mp_image)
    return result.hand_landmarks[0] if result.hand_landmarks else None


def make_roi_extractor(angle_offset=0.0, out_size=160, side_factor=2.4):
    """Cut a rotation/scale-normalized patch centered on the palm."""

    def extract(image_bgr, landmarks):
        h, w = image_bgr.shape[:2]
        pts = np.array([[p.x * w, p.y * h] for p in landmarks], dtype=np.float64)
        wrist, mid = pts[0], pts[9]
        palm_w = float(np.linalg.norm(pts[5] - pts[17]))
        cx, cy = (wrist[0] + mid[0]) / 2.0, (wrist[1] + mid[1]) / 2.0
        side = max(side_factor * palm_w, 32.0)

        phi = np.degrees(np.arctan2(mid[1] - wrist[1], mid[0] - wrist[0]))
        angle = phi + angle_offset

        M = cv2.getRotationMatrix2D((cx, cy), angle, 1.0)
        M[0, 2] += out_size / 2.0 - cx
        M[1, 2] += out_size / 2.0 - cy
        return cv2.warpAffine(image_bgr, M, (out_size, out_size),
                              flags=cv2.INTER_LINEAR,
                              borderMode=cv2.BORDER_REPLICATE)

    return extract


def roi_orientation_ok(landmarker, extract, image_bgr, landmarks):
    """Wrist should sit below middle-MCP in the aligned crop."""
    lms = detect_landmarks(landmarker, extract(image_bgr, landmarks))
    if lms is None:
        return None
    return lms[0].y > lms[9].y


def load_facenet(model_path):
    import tensorflow as tf
    interp = tf.lite.Interpreter(model_path=model_path)
    interp.allocate_tensors()
    inp_idx = interp.get_input_details()[0]['index']
    out_idx = interp.get_output_details()[0]['index']

    def embed(roi_bgr):
        x = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2RGB).astype(np.float32)
        x = (x - 127.5) / 127.5
        x = np.expand_dims(x, 0)
        interp.set_tensor(inp_idx, x)
        interp.invoke()
        emb = interp.get_tensor(out_idx)[0].astype(np.float64)
        n = np.linalg.norm(emb)
        return emb / n if n > 0 else emb

    return embed


def augment(image, rng):
    """Same augmentation policy as calibrate-palm-matcher.py."""
    h, w = image.shape[:2]
    scale = rng.uniform(0.78, 0.96)
    ch, cw = int(h * scale), int(w * scale)
    y0 = int(rng.uniform(0, h - ch))
    x0 = int(rng.uniform(0, w - cw))
    out = image[y0:y0 + ch, x0:x0 + cw]
    angle = rng.uniform(-20, 20)
    M = cv2.getRotationMatrix2D((cw / 2, ch / 2), angle, 1.0)
    out = cv2.warpAffine(out, M, (cw, ch), borderMode=cv2.BORDER_REPLICATE)
    alpha = rng.uniform(0.85, 1.15)
    beta = rng.uniform(-20, 20)
    return np.clip(out.astype(np.float32) * alpha + beta, 0, 255).astype(np.uint8)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--roster', default='./necessery/roster.csv')
    parser.add_argument('--images', default='./necessery/10-Betelgeuse palm-data')
    parser.add_argument('--hand-model', default='./android/app/src/main/assets/hand_landmarker.task')
    parser.add_argument('--face-model', default='./assets/facenet.tflite')
    parser.add_argument('--augmentations', type=int, default=10)
    args = parser.parse_args()

    roster = load_roster(Path(args.roster))
    image_map = {}
    for f in sorted(Path(args.images).iterdir()):
        if f.suffix.lower() in ('.jpg', '.jpeg', '.png', '.webp'):
            image_map[normalize_text(f.stem)] = f

    BaseOptions = mp.tasks.BaseOptions
    HandLandmarkerOptions = mp.tasks.vision.HandLandmarkerOptions
    VisionRunningMode = mp.tasks.vision.RunningMode
    hand_options = HandLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=args.hand_model),
        running_mode=VisionRunningMode.IMAGE,
        num_hands=1,
        min_hand_detection_confidence=0.4,
        min_hand_presence_confidence=0.4,
        min_tracking_confidence=0.4,
    )

    rng = np.random.default_rng(42)

    with mp.tasks.vision.HandLandmarker.create_from_options(hand_options) as landmarker:
        # Orientation sanity check on one probe image; flip the alignment
        # angle if wrists end up at the top of the crop instead of bottom.
        probe_name = next(iter(image_map.keys()))
        probe_img = cv2.imread(str(image_map[probe_name]))
        probe_lms = detect_landmarks(landmarker, probe_img)
        extract_default = make_roi_extractor(90.0)
        ok = roi_orientation_ok(landmarker, extract_default, probe_img, probe_lms)
        if ok is False:
            extractor = make_roi_extractor(-90.0)
            flipped = True
        else:
            extractor = extract_default
            flipped = False
            if ok is None:
                print('WARNING: probe ROI not re-detectable; keeping default angle')
        print(f'ROI orientation check ({probe_name}): '
              f'{"FLIPPED -> -90" if flipped else "OK (+90)"}')

        embed = load_facenet(args.face_model)

        samples = {}
        for lrn, student in roster.items():
            img_path = None
            for candidate in last_name_candidates(student['name']):
                if candidate in image_map:
                    img_path = image_map[candidate]
                    break
            if img_path is None:
                continue
            base_img = cv2.imread(str(img_path))

            variants = [base_img] + [
                augment(base_img, rng) for _ in range(args.augmentations)
            ]

            embs = []
            for variant in variants:
                lms = detect_landmarks(landmarker, variant)
                if lms is None:
                    continue
                embs.append(embed(extractor(variant, lms)))

            samples[lrn] = embs
            print(f"{student['name']:<35} {len(embs)}/{len(variants)} embedded")

    lrns = sorted(k for k in samples if len(samples[k]) >= 2)
    print(f'\nStudents with enough samples: {len(lrns)}')

    def cos(a, b):
        return float(np.dot(a, b))  # unit-norm embeddings

    gen_cos, imp_cos = [], []
    for i, ka in enumerate(lrns):
        bases = {kb: samples[kb][0] for kb in lrns}
        for q in samples[ka]:
            for kb in lrns:
                s = cos(q, bases[kb])
                if kb == ka:
                    gen_cos.append(s)
                else:
                    imp_cos.append(s)

    g, im = np.array(gen_cos), np.array(imp_cos)
    best_thr, best_margin, best_stats = None, -1, None
    for thr in np.unique(np.concatenate([g, im])):
        tar = (g >= thr).mean()
        far = (im >= thr).mean()
        margin = tar - far
        if margin > best_margin:
            best_margin, best_thr = margin, thr
            best_stats = (tar, far, 1 - tar)
    tar, far, frr = best_stats

    id_ok, id_n = 0, 0
    for ka in lrns:
        bases = {kb: samples[kb][0] for kb in lrns}
        for q in samples[ka]:
            best = max(bases, key=lambda kb: cos(q, bases[kb]))
            id_n += 1
            if best == ka:
                id_ok += 1

    print('\n============ FACENET-ON-PALM-ROI RESULTS ============')
    print(f'genuine : n={len(g)} min={g.min():.4f} mean={g.mean():.4f} max={g.max():.4f}')
    print(f'impostor: n={len(im)} min={im.min():.4f} mean={im.mean():.4f} max={im.max():.4f}')
    print(f'best threshold={best_thr:.4f} -> TAR={tar:.3f} FAR={far:.3f} FRR={frr:.3f}')
    print(f'top-1 identification: {id_ok}/{id_n} = {id_ok / id_n:.3f}')

    verdict = tar >= 0.97 and far <= 0.02 and (id_ok / id_n) >= 0.95
    print(f'\nVERDICT: {"PASS - viable as verified biometric" if verdict else "FAIL - below decision bar"}')

    with open('./assets/palm-facenet-samples.json', 'w') as f:
        json.dump({k: [e.tolist() for e in v] for k, v in samples.items()}, f)
    print('samples written to assets/palm-facenet-samples.json')


if __name__ == '__main__':
    main()
