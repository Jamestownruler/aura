#!/usr/bin/env python3
"""
Train PalmNet: a small palmprint embedding model for THIS class (29 IDs).

Pipeline:
  base photo -> hand landmarks -> aligned palm ROI (160x160)   [once]
  training   -> heavy augmentation of ROIs on-the-fly
             -> small CNN -> 128-d embedding (L2 norm) -> 29-way softmax head
  eval       -> FRESH augmentations the model never saw
             -> genuine/impostor cosine distributions, TAR/FAR sweep,
                top-1 identification vs base templates

Decision bar to restore palm as a VERIFIED biometric:
  TAR >= 0.97 at FAR <= 0.02 and top-1 >= 0.95.
The script prints PASS/FAIL against that bar; nothing downstream should
flip policy without a PASS.

Exports:
  assets/palmnet.tflite                    float32 TFLite embedding model
  assets/betelgeuse-palm-embeddings.json   LRN -> 128-d base template
"""

import argparse
import csv
import json
import math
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
IMG = 160


# ---------------------------------------------------------------- data setup

def normalize_text(text: str) -> str:
    text = str(text).strip().lower()
    text = re.sub(r'\s+', ' ', text)
    return text


def load_roster(roster_path: Path):
    students = {}
    with open(roster_path, 'r', encoding='utf-8') as f:
        for row in csv.DictReader(f):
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
    import mediapipe as mp
    rgb = cv2.cvtColor(bgr_image, cv2.COLOR_BGR2RGB)
    mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
    result = landmarker.detect(mp_image)
    return result.hand_landmarks[0] if result.hand_landmarks else None


def make_roi_extractor(angle_offset=90.0, out_size=IMG, side_factor=2.4):
    def extract(image_bgr, landmarks):
        h, w = image_bgr.shape[:2]
        pts = np.array([[p.x * w, p.y * h] for p in landmarks], dtype=np.float64)
        wrist, mid = pts[0], pts[9]
        palm_w = float(np.linalg.norm(pts[5] - pts[17]))
        cx, cy = (wrist[0] + mid[0]) / 2.0, (wrist[1] + mid[1]) / 2.0
        side = max(side_factor * palm_w, 32.0)
        phi = np.degrees(np.arctan2(mid[1] - wrist[1], mid[0] - wrist[0]))
        M = cv2.getRotationMatrix2D((cx, cy), phi + angle_offset, 1.0)
        M[0, 2] += out_size / 2.0 - cx
        M[1, 2] += out_size / 2.0 - cy
        return cv2.warpAffine(image_bgr, M, (out_size, out_size),
                              flags=cv2.INTER_LINEAR,
                              borderMode=cv2.BORDER_REPLICATE)

    return extract


def roi_orientation_ok(landmarker, extractor, image_bgr, landmarks):
    lms = detect_landmarks(landmarker, extractor(image_bgr, landmarks))
    if lms is None:
        return None
    return lms[0].y > lms[9].y


# ------------------------------------------------------------- augmentation

def augment_roi(roi: np.ndarray, rng: random.Random) -> np.ndarray:
    """Augment an aligned ROI directly — approximates capture variance."""
    h, w = roi.shape[:2]
    # Random crop keeping 70-98% then resize back (scale + translation)
    scale = rng.uniform(0.70, 0.98)
    ch, cw = max(8, int(h * scale)), max(8, int(w * scale))
    y0 = rng.randint(0, h - ch)
    x0 = rng.randint(0, w - cw)
    out = roi[y0:y0 + ch, x0:x0 + cw]
    # In-plane roll +-25 degrees
    angle = rng.uniform(-25, 25)
    M = cv2.getRotationMatrix2D((cw / 2, ch / 2), angle, 1.0)
    out = cv2.warpAffine(out, M, (cw, ch), borderMode=cv2.BORDER_REPLICATE)
    out = cv2.resize(out, (w, h), interpolation=cv2.INTER_LINEAR)
    # Brightness / contrast
    alpha = rng.uniform(0.80, 1.20)
    beta = rng.uniform(-25, 25)
    out = np.clip(out.astype(np.float32) * alpha + beta, 0, 255).astype(np.uint8)
    # Occasional blur (motion / focus)
    if rng.random() < 0.30:
        k = rng.choice([3, 5])
        out = cv2.GaussianBlur(out, (k, k), 0)
    # Occasional gamma shift
    if rng.random() < 0.30:
        gamma = rng.uniform(0.7, 1.4)
        table = ((np.arange(256) / 255.0) ** gamma * 255).astype(np.uint8)
        out = cv2.LUT(out, table)
    # Mild JPEG noise
    if rng.random() < 0.25:
        q = int(rng.uniform(55, 90))
        ok, enc = cv2.imencode('.jpg', out, [cv2.IMWRITE_JPEG_QUALITY, q])
        if ok:
            out = cv2.imdecode(enc, cv2.IMREAD_COLOR)
    # Color-cast robustness: hue/saturation/brightness-per-channel jitter so
    # embeddings tolerate cross-camera white balance differences.
    if rng.random() < 0.6:
        hsv = cv2.cvtColor(out, cv2.COLOR_BGR2HSV).astype(np.float32)
        hsv[:, :, 0] = np.mod(hsv[:, :, 0] + rng.uniform(-12, 12), 180)
        hsv[:, :, 1] = np.clip(hsv[:, :, 1] * rng.uniform(0.7, 1.3), 0, 255)
        out = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR)
        gains = [rng.uniform(0.85, 1.15) for _ in range(3)]
        out = np.clip(out.astype(np.float32) * gains, 0, 255).astype(np.uint8)
    # Sensor-domain robustness: noise, defocus, resolution softness — live
    # front-camera captures are noisier/softer than gallery photos.
    if rng.random() < 0.5:
        sigma = rng.uniform(4, 14)
        n = np.zeros_like(out, dtype=np.float32)
        cv2.randn(n, (0,), (sigma, sigma, sigma))
        out = np.clip(out.astype(np.float32) + n, 0, 255).astype(np.uint8)
    if rng.random() < 0.4:
        # downscale-upscale softness (small sensor / distant hand)
        f = rng.choice([2, 3])
        small = cv2.resize(out, (max(8, IMG // f), max(8, IMG // f)),
                           interpolation=cv2.INTER_AREA)
        out = cv2.resize(small, (IMG, IMG), interpolation=cv2.INTER_LINEAR)
    if rng.random() < 0.3:
        k = rng.choice([3, 5])
        out = cv2.GaussianBlur(out, (k, k), 0)
    return out


def to_input(roi_bgr: np.ndarray) -> np.ndarray:
    # Color-constancy preprocessing: subtract each channel's mean so any
    # camera white-balance cast cannot shift embeddings. MUST mirror
    # palmNetService.ts exactly.
    rgb = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2RGB).astype(np.float32)
    means = rgb.reshape(-1, 3).mean(axis=0)
    return ((rgb - means) / 127.5)


# ------------------------------------------------------------------- model

def build_model(num_ids: int):
    import tensorflow as tf
    inp = tf.keras.Input(shape=(IMG, IMG, 3), name='input')
    x = inp
    for filters in (32, 64, 128, 256, 256):
        x = tf.keras.layers.Conv2D(filters, 3, strides=2, padding='same',
                                   use_bias=False)(x)
        x = tf.keras.layers.BatchNormalization()(x)
        x = tf.keras.layers.ReLU()(x)
    x = tf.keras.layers.GlobalAveragePooling2D()(x)
    x = tf.keras.layers.Dropout(0.25)(x)
    emb = tf.keras.layers.Dense(128, name='embedding')(x)
    emb = tf.keras.layers.UnitNormalization(name='l2norm')(emb)
    head = tf.keras.layers.Dense(num_ids, activation='softmax',
                                 kernel_regularizer=tf.keras.regularizers.l2(1e-4),
                                 name='head')(emb)
    train_model = tf.keras.Model(inp, head)
    embed_model = tf.keras.Model(inp, emb)
    return train_model, embed_model


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--roster', default='./necessery/roster.csv')
    parser.add_argument('--images', default='./necessery/10-Betelgeuse palm-data')
    parser.add_argument('--hand-model', default='./android/app/src/main/assets/hand_landmarker.task')
    parser.add_argument('--out-model', default='./assets/palmnet.tflite')
    parser.add_argument('--out-templates', default='./assets/betelgeuse-palm-embeddings.json')
    parser.add_argument('--epochs', type=int, default=30)
    parser.add_argument('--steps-per-epoch', type=int, default=150)
    parser.add_argument('--batch-size', type=int, default=32)
    args = parser.parse_args()

    import mediapipe as mp
    import tensorflow as tf

    random.seed(SEED)
    np.random.seed(SEED)
    tf.random.set_seed(SEED)

    roster = load_roster(Path(args.roster))
    image_map = {}
    for f in sorted(Path(args.images).iterdir()):
        if f.suffix.lower() in ('.jpg', '.jpeg', '.png', '.webp'):
            image_map[normalize_text(f.stem)] = f

    BaseOptions = mp.tasks.BaseOptions
    HandLandmarkerOptions = mp.tasks.vision.HandLandmarkerOptions
    VisionRunningMode = mp.tasks.vision.RunningMode
    options = HandLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=args.hand_model),
        running_mode=VisionRunningMode.IMAGE,
        num_hands=1,
        min_hand_detection_confidence=0.4,
        min_hand_presence_confidence=0.4,
        min_tracking_confidence=0.4,
    )

    print('Extracting base ROIs...')
    rois, labels, names = {}, {}, {}
    with mp.tasks.vision.HandLandmarker.create_from_options(options) as landmarker:
        probe_lrn = None
        for lrn, student in sorted(roster.items()):
            img_path = None
            for candidate in last_name_candidates(student['name']):
                if candidate in image_map:
                    img_path = image_map[candidate]
                    break
            if img_path is None:
                print(f"SKIP {student['name']}: no image")
                continue
            img = cv2.imread(str(img_path))
            lms = detect_landmarks(landmarker, img)
            if lms is None:
                print(f"SKIP {student['name']}: no hand detected")
                continue
            if probe_lrn is None:
                extractor_default = make_roi_extractor(90.0)
                ok = roi_orientation_ok(landmarker, extractor_default, img, lms)
                offset = -90.0 if ok is False else 90.0
                probe_lrn = lrn
                print(f'ROI orientation: {"FLIPPED(-90)" if ok is False else "OK(+90)"}')
            extractor = make_roi_extractor(offset)
            rois[lrn] = extractor(img, lms)
            labels[lrn] = len(labels)
            names[lrn] = student['name']

    num_ids = len(rois)
    print(f'{num_ids} identities with base ROIs')

    lrns = sorted(rois.keys())
    label_of = {lrn: i for i, lrn in enumerate(lrns)}

    # Held-out validation set: fresh augmentation stream, distinct seed space
    val_rng = random.Random(SEED + 777)
    val_x, val_y = [], []
    for lrn in lrns:
        for _ in range(20):
            val_x.append(to_input(augment_roi(rois[lrn], val_rng)))
            val_y.append(label_of[lrn])
    val_x = np.array(val_x)
    val_y = np.array(val_y)

    train_model, embed_model = build_model(num_ids)
    train_model.compile(
        optimizer=tf.keras.optimizers.Adam(1e-3),
        loss=tf.keras.losses.SparseCategoricalCrossentropy(),
        metrics=['sparse_categorical_accuracy'],
    )

    rng = random.Random(SEED)
    batch_size = args.batch_size

    def gen():
        while True:
            idxs = [rng.randrange(num_ids) for _ in range(batch_size)]
            xs = np.stack([
                to_input(augment_roi(rois[lrns[i]], rng)) for i in idxs
            ])
            ys = np.array(idxs, dtype=np.int32)
            yield xs, ys

    callbacks = [
        tf.keras.callbacks.EarlyStopping(
            monitor='val_sparse_categorical_accuracy', patience=8,
            restore_best_weights=True),
    ]

    print(f'Training: epochs<={args.epochs}, steps/epoch={args.steps_per_epoch}, '
          f'batch={batch_size}')
    train_model.fit(
        gen(),
        steps_per_epoch=args.steps_per_epoch,
        epochs=args.epochs,
        validation_data=(val_x, val_y),
        callbacks=callbacks,
        verbose=2,
    )

    # ------------------------------------------------------------- export
    converter = tf.lite.TFLiteConverter.from_keras_model(embed_model)
    tflite_model = converter.convert()
    Path(args.out_model).write_bytes(tflite_model)
    print(f'\nWrote {args.out_model} ({len(tflite_model) / 1024:.0f} KB)')

    interp = tf.lite.Interpreter(model_path=str(args.out_model))
    interp.allocate_tensors()
    inp_d = interp.get_input_details()[0]
    out_d = interp.get_output_details()[0]['index']

    def embed(roi):
        x = np.expand_dims(to_input(roi), 0)
        interp.set_tensor(inp_d['index'], x)
        interp.invoke()
        e = interp.get_tensor(out_d)[0].astype(np.float64)
        n = np.linalg.norm(e)
        return e / n if n > 0 else e

    templates = {lrn: embed(rois[lrn]).tolist() for lrn in lrns}
    with open(args.out_templates, 'w', encoding='utf-8') as f:
        json.dump(templates, f)
    print(f'Wrote {args.out_templates} ({len(templates)} templates)')

    # ------------------------------------------------------- honest eval
    eval_rng = random.Random(SEED + 1234)
    eval_embs = {lrn: [embed(augment_roi(rois[lrn], eval_rng)) for _ in range(30)]
                 for lrn in lrns}

    def cos(a, b):
        return float(np.dot(a, b))

    gen_sims, imp_sims = [], []
    for ka in lrns:
        bases = {kb: templates[kb] for kb in lrns}
        for q in eval_embs[ka]:
            for kb in lrns:
                s = cos(q, np.array(bases[kb]))
                (gen_sims if kb == ka else imp_sims).append(s)

    g, im = np.array(gen_sims), np.array(imp_sims)
    best_thr, best_margin, stats = None, -1, None
    for thr in np.unique(np.concatenate([g, im])):
        tar = (g >= thr).mean()
        far = (im >= thr).mean()
        if tar - far > best_margin:
            best_margin, best_thr = tar - far, thr
            stats = (tar, far, 1 - tar)
    tar, far, frr = stats

    id_ok, id_n = 0, 0
    for ka in lrns:
        bases = {kb: np.array(templates[kb]) for kb in lrns}
        for q in eval_embs[ka]:
            best = max(bases, key=lambda kb: cos(q, bases[kb]))
            id_n += 1
            if best == ka:
                id_ok += 1

    print('\n================ PALMNET EVALUATION (held-out augs) ================')
    print(f'genuine : n={len(g)} min={g.min():.4f} mean={g.mean():.4f} max={g.max():.4f}')
    print(f'impostor: n={len(im)} min={im.min():.4f} mean={im.mean():.4f} max={im.max():.4f}')
    print(f'best threshold={best_thr:.4f} -> TAR={tar:.3f} FAR={far:.3f} FRR={frr:.3f}')
    print(f'top-1 identification: {id_ok}/{id_n} = {id_ok / id_n:.3f}')

    passed = tar >= 0.97 and far <= 0.02 and (id_ok / id_n) >= 0.95
    print(f"\nVERDICT: {'PASS - palm can be restored as verified biometric' if passed else 'FAIL - keep palm demoted'}")
    sys.exit(0 if passed else 2)


if __name__ == '__main__':
    main()
