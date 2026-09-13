#!/usr/bin/env python3
"""
PalmNet V2 trainer (fork of scripts/train-palmnet.py).

What changes vs v1:
  backbone: custom 5-conv from scratch -> MobileNetV3-Small pretrained (ImageNet)
  loss:     softmax cross-entropy      -> ArcFace-style metric loss
  data:     29 local ROIs              -> 29 local + public palms (folder-per-id,
             e.g. PolyU/CASIA/IITD) as extra ArcFace identities -- pretraining
             on many ids fixes the 29-id memorization that froze V2a at 1/29
  wet:      --wash-p applies a rain/wet-palm domain transform to a fraction of
             training samples so wet palms land INSIDE the training distribution
  eval:     dry eval (ship metric) + wet-parity eval + unknown-rejection eval
             (held-out public ids) that suggests the on-device PALM_UNKNOWN bar

What MUST NOT change (drop-in contract):
  input:  160x160 RGB, per-channel mean-sub / 127.5  (mirrors palmNetService.ts)
  output: 128-d L2-normalized embedding, float32 TFLite, cosine matcher

No student re-capture: templates regen from existing gallery photos only.

Usage:
  py -3.12 scripts/train-palmnet-v2.py --help
  # 1.7 (V1.5 lineage + wet + public pretraining):
  py -3.13 scripts/train-palmnet-v2.py --backbone smallcnn --out-model ./assets/palmnet-v1_7.tflite \
      --out-templates ./assets/betelgeuse-palm-embeddings-v1_7.json \
      --public-palm-dir ./necessery/public-palms --wash-p 0.35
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
EMB_DIM = 128


# ---------------------------------------------------------------- data setup
# (identical roster/ROI helpers to v1 so ROIs stay comparable)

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
        # CRITICAL FIX (2026-09-05): scale the side x side crop into the
        # out_size canvas. warpAffine(dsize=(160,160)) does NOT crop — with
        # scale=1.0 it rendered the rotated FULL-RES image into a 160px
        # canvas, i.e. a ~7x zoomed skin patch. Every ROI extracted before
        # this fix (all of V1/V1.5 lab training + eval) was that patch —
        # which explains lab success + live failure (domain mismatch).
        M = cv2.getRotationMatrix2D((cx, cy), phi + angle_offset, out_size / side)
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


def load_public_palms(public_dir: Path, landmarker, max_per_id: int, max_ids: int,
                      cache_path: Path, refresh: bool = False):
    """Load public palms as extra ArcFace identities.

    Layout: one subfolder per identity (PolyU / CASIA / IITD style). Per image:
    aligned ROI via hand landmarks (SAME geometry as local students); if no
    hand is detected, the image is treated as a pre-cropped ROI (PolyU ROI
    bitmaps are tight crops with no detectable hand pose). Extraction over
    thousands of photos is slow, so ROIs cache to a compressed .npz — the
    cache LOAD happens in main() (it must work even when the source dir does
    not exist, e.g. the Colab pack); this function only extracts + writes.
    """
    cache = Path(cache_path)
    root = Path(public_dir)
    files_by_id: dict[str, list[Path]] = {}
    for f in sorted(root.rglob('*')):
        if f.suffix.lower() not in ('.jpg', '.jpeg', '.png', '.bmp'):
            continue
        rel_id = f.parent.name if f.parent != root else 'public'
        files_by_id.setdefault(rel_id, []).append(f)
    if max_ids > 0:
        keep = sorted(files_by_id)[:max_ids]
        files_by_id = {i: files_by_id[i] for i in keep}

    rois, ids, unreadable = [], [], 0
    for pid in sorted(files_by_id):
        offset = None
        taken = 0
        for f in files_by_id[pid]:
            if max_per_id and taken >= max_per_id:
                break
            img = cv2.imread(str(f))
            if img is None:
                unreadable += 1
                continue
            lms = detect_landmarks(landmarker, img)
            if lms is not None:
                if offset is None:
                    ok = roi_orientation_ok(landmarker, make_roi_extractor(90.0), img, lms)
                    # Ternary covers all three cases: False -> -90, True/None
                    # (re-detect failed) -> +90 default. offset is always set
                    # before first use below, so make_roi_extractor never gets None.
                    offset = -90.0 if ok is False else 90.0
                roi = make_roi_extractor(offset)(img, lms)
            else:
                roi = cv2.resize(img, (IMG, IMG))
            rois.append(roi)
            ids.append(pid)
            taken += 1

    if rois:
        cache.parent.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(cache, rois=np.stack(rois).astype(np.uint8), ids=np.array(ids),
                            source=np.array(str(public_dir)))
    print(f'Public palms: {len(rois)} ROIs / {len(set(ids))} ids '
          f'({unreadable} unreadable skipped) -> cache {cache}')
    return rois, ids


# ------------------------------------------------------------- augmentation
# (same policy as v1 so eval stays comparable; wet transform is additive)

def wash_roi(roi: np.ndarray, rng: random.Random, strength: float = 1.0) -> np.ndarray:
    """Rain / wet-palm domain transform.

    Water film flattens global contrast and adds specular glare + droplets;
    ridge texture survives while global luma does not. Applied on the ROI
    BEFORE the standard capture augs (wetness happens in the world, then the
    camera sees it). strength scales how harsh the wetting is.
    """
    out = roi.astype(np.float32)
    h, w = roi.shape[:2]

    # water film: soft blur blended toward its local mean (contrast dampening)
    if rng.random() < 0.85 * strength:
        k = rng.choice([3, 5])
        film = cv2.GaussianBlur(out, (k, k), 0)
        flat = film.mean(axis=2, keepdims=True)
        mix = 0.35 * strength
        out = out * (1.0 - mix) + (film * 0.6 + flat * 0.4) * mix

    # specular glare: 1-3 soft bright blobs (overhead light on wet skin)
    for _ in range(rng.randint(1, 3)):
        if rng.random() < 0.7 * strength:
            cx, cy = rng.randint(0, w - 1), rng.randint(0, h - 1)
            rad = max(4, int(rng.uniform(0.12, 0.30) * min(h, w)))
            blob = np.zeros((h, w), np.float32)
            cv2.circle(blob, (cx, cy), rad, 1.0, -1)
            blob = cv2.GaussianBlur(blob, (0, 0), rad / 2.0)
            out += blob[..., None] * rng.uniform(40, 90) * strength

    # droplets: small bright specks, like spray left on the skin
    drop = np.zeros((h, w), np.float32)
    for _ in range(rng.randint(4, 12)):
        if rng.random() < 0.7 * strength:
            cx, cy = rng.randint(0, w - 1), rng.randint(0, h - 1)
            r = rng.randint(1, max(2, int(0.025 * min(h, w))))
            cv2.circle(drop, (cx, cy), r, float(rng.uniform(0.5, 1.0)), -1)
    if drop.any():
        drop = cv2.GaussianBlur(drop, (3, 3), 0)
        out += drop[..., None] * rng.uniform(50, 100) * strength

    return np.clip(out, 0, 255).astype(np.uint8)


def augment_roi(roi: np.ndarray, rng: random.Random,
                wash_p: float = 0.0, wash_strength: float = 1.0) -> np.ndarray:
    if wash_p > 0 and rng.random() < wash_p:
        roi = wash_roi(roi, rng, wash_strength)
    h, w = roi.shape[:2]
    scale = rng.uniform(0.70, 0.98)
    ch, cw = max(8, int(h * scale)), max(8, int(w * scale))
    y0 = rng.randint(0, h - ch)
    x0 = rng.randint(0, w - cw)
    out = roi[y0:y0 + ch, x0:x0 + cw]
    angle = rng.uniform(-25, 25)
    M = cv2.getRotationMatrix2D((cw / 2, ch / 2), angle, 1.0)
    out = cv2.warpAffine(out, M, (cw, ch), borderMode=cv2.BORDER_REPLICATE)
    out = cv2.resize(out, (w, h), interpolation=cv2.INTER_LINEAR)
    alpha = rng.uniform(0.80, 1.20)
    beta = rng.uniform(-25, 25)
    out = np.clip(out.astype(np.float32) * alpha + beta, 0, 255).astype(np.uint8)
    if rng.random() < 0.30:
        k = rng.choice([3, 5])
        out = cv2.GaussianBlur(out, (k, k), 0)
    if rng.random() < 0.30:
        gamma = rng.uniform(0.7, 1.4)
        table = ((np.arange(256) / 255.0) ** gamma * 255).astype(np.uint8)
        out = cv2.LUT(out, table)
    if rng.random() < 0.25:
        q = int(rng.uniform(55, 90))
        ok, enc = cv2.imencode('.jpg', out, [cv2.IMWRITE_JPEG_QUALITY, q])
        if ok:
            out = cv2.imdecode(enc, cv2.IMREAD_COLOR)
    if rng.random() < 0.6:
        hsv = cv2.cvtColor(out, cv2.COLOR_BGR2HSV).astype(np.float32)
        hsv[:, :, 0] = np.mod(hsv[:, :, 0] + rng.uniform(-12, 12), 180)
        hsv[:, :, 1] = np.clip(hsv[:, :, 1] * rng.uniform(0.7, 1.3), 0, 255)
        out = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR)
        gains = [rng.uniform(0.85, 1.15) for _ in range(3)]
        out = np.clip(out.astype(np.float32) * gains, 0, 255).astype(np.uint8)
    # V2b random erasing: V2a memorized base-photo shortcuts (train 87% /
    # val 1/29). Occluding a random 8-25% patch forces texture reliance.
    if rng.random() < 0.5:
        eh, ew = int(h * rng.uniform(0.28, 0.5)), int(w * rng.uniform(0.28, 0.5))
        ey0, ex0 = rng.randint(0, h - eh), rng.randint(0, w - ew)
        out[ey0:ey0 + eh, ex0:ex0 + ew] = int(rng.uniform(0, 255))
    return out


def to_input(roi_bgr: np.ndarray) -> np.ndarray:
    # FROZEN contract — mirrors palmNetService.ts exactly.
    rgb = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2RGB).astype(np.float32)
    means = rgb.reshape(-1, 3).mean(axis=0)
    return ((rgb - means) / 127.5)


# ------------------------------------------------------------------- model
# V2b: full-finetune + real ArcFace margin. V2a failed with collapsed
# embeddings (train acc 87%, val acc frozen at 1/29): normalized embeddings
# + plain softmax let the net push every palm to one direction and classify
# via tiny head differences. The angular margin forces directional separation.

def build_model_v2(num_ids: int, weights: str = 'imagenet', s: float = 30.0, m: float = 0.5,
                   backbone: str = 'mobilenetv3', backbone_bn_training: bool = True):
    """V1.5/V2 shared builder.

    backbone='smallcnn'    -> v1's 5-conv from scratch (V1.5: small capacity
                              memorizes less; pairs with the ArcFace margin).
    backbone='mobilenetv3' -> pretrained transfer backbone (V2).
    Head is always ArcFace-margined (m=0 ~= plain normalized softmax).

    Exported embed model is image -> 128-d L2 in both cases (unchanged
    contract for palmNetService.ts / palmMatcher.ts).
    """
    import tensorflow as tf

    class ArcFaceHead(tf.keras.layers.Layer):
        def __init__(self, units: int, scale: float, margin: float, **kw):
            super().__init__(**kw)
            self.units = units
            self.scale = scale
            self.margin = margin

        def build(self, input_shape):
            self.W = self.add_weight(
                shape=(input_shape[-1], self.units),
                initializer='glorot_uniform', name='W',
                constraint=tf.keras.constraints.UnitNorm(axis=0))

        def call(self, emb, labels):
            w_norm = tf.nn.l2_normalize(self.W, axis=0)
            cos = tf.matmul(emb, w_norm)
            cos = tf.clip_by_value(cos, -1.0 + 1e-7, 1.0 - 1e-7)
            if labels is None or self.margin <= 0:
                return self.scale * cos
            theta = tf.acos(cos)
            target = tf.cos(theta + self.margin)
            one_hot = tf.one_hot(tf.cast(tf.reshape(labels, [-1]), tf.int32), self.units)
            one_hot = tf.cast(one_hot, emb.dtype)
            return self.scale * (one_hot * target + (1.0 - one_hot) * cos)

    inp = tf.keras.Input(shape=(IMG, IMG, 3), name='input')
    lbl = tf.keras.Input(shape=(), dtype=tf.int32, name='label')

    if backbone == 'smallcnn':
        # V1 geometry verbatim (scripts/train-palmnet.py:188-196).
        x = inp
        for filters in (32, 64, 128, 256, 256):
            x = tf.keras.layers.Conv2D(filters, 3, strides=2, padding='same',
                                       use_bias=False)(x)
            x = tf.keras.layers.BatchNormalization()(x)
            x = tf.keras.layers.ReLU()(x)
        x = tf.keras.layers.GlobalAveragePooling2D()(x)
        features = tf.keras.layers.Dropout(0.25)(x)
        lr = 1e-3
    elif backbone == 'mobilenetv3':
        base = tf.keras.applications.MobileNetV3Small(
            input_shape=(IMG, IMG, 3), include_top=False,
            weights=weights if weights != 'none' else None,
            pooling='avg',
        )
        base.trainable = True  # V2a froze all but 40 layers: insufficient capacity shift
        # NOTE: a Python-bool training flag here is BAKED into the graph — the
        # export path's training=False (below) does NOT override it. Keep this
        # parameterized (default True = current behavior) and re-verify
        # eager-vs-tflite parity (cos=1.0) before shipping any mobilenetv3
        # asset. The shipped v1_7 asset is smallcnn (plain BN layers, no
        # hardcode) and is unaffected.
        features = tf.keras.layers.Dropout(0.2)(base(inp, training=backbone_bn_training))
        lr = 1e-3
    else:
        raise ValueError(f'unknown backbone: {backbone}')

    emb = tf.keras.layers.Dense(EMB_DIM, name='embedding',
                                kernel_regularizer=tf.keras.regularizers.l2(1e-4))(features)
    emb = tf.keras.layers.UnitNormalization(name='l2norm')(emb)
    logits = ArcFaceHead(num_ids, s, m, name='arc_head')(emb, lbl)
    head = tf.keras.layers.Activation('softmax', dtype='float32')(logits)
    train_model = tf.keras.Model([inp, lbl], head)
    embed_model = tf.keras.Model(inp, emb)
    return train_model, embed_model, lr


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--roster', default='./docs/palm-v2-eval/roster.csv')
    parser.add_argument('--images', default='./palm-data-new')
    parser.add_argument('--public-palm-dir', default=None,
                        help='Optional extra palm ROIs/photos dir (PolyU/CASIA style).')
    parser.add_argument('--public-max-per-id', type=int, default=15,
                        help='Cap public ROIs per identity (0 = all).')
    parser.add_argument('--public-max-ids', type=int, default=0,
                        help='Cap number of public identities (0 = all).')
    parser.add_argument('--public-cache', default='./necessery/public-palm-cache.npz',
                        help='ROI cache for public palms (extraction is slow).')
    parser.add_argument('--refresh-cache', action='store_true',
                        help='Re-extract public ROIs even if the cache exists.')
    parser.add_argument('--unknown-holdout', type=float, default=0.10,
                        help='Fraction of public ids held OUT of training and used '
                             'as honest non-enrolled queries for the PALM_UNKNOWN bar.')
    parser.add_argument('--unknown-samples', type=int, default=500,
                        help='Held-out public queries for the unknown-rejection eval.')
    parser.add_argument('--unknown-ids-out', default='./necessery/public-palm-unknown-ids.txt',
                        help='Where to write the held-out id list (sweep --ids-file).')
    parser.add_argument('--wash-p', type=float, default=0.0,
                        help='Probability a training sample gets the wet-palm '
                             'transform (1.7 plan: 0.35). 0 = v1.5 behavior.')
    parser.add_argument('--wash-strength', type=float, default=1.0,
                        help='Wet-transform harshness multiplier.')
    parser.add_argument('--hand-model', default='./android/app/src/main/assets/hand_landmarker.task')
    parser.add_argument('--out-model', default='./assets/palmnet-v2.tflite')
    parser.add_argument('--out-templates', default='./assets/betelgeuse-palm-embeddings-v2.json')
    parser.add_argument('--weights', default='imagenet', choices=['imagenet', 'none'])
    parser.add_argument('--backbone', default='mobilenetv3', choices=['mobilenetv3', 'smallcnn'],
                        help='mobilenetv3=V2 transfer; smallcnn=V1.5 (v1 geometry + margin).')
    parser.add_argument('--margin', type=float, default=0.5,
                        help='ArcFace angular margin (0 ~= plain normalized softmax).')
    parser.add_argument('--epochs', type=int, default=30)
    parser.add_argument('--pretrain-epochs', type=int, default=8,
                        help='Phase-1 epochs on public ids only (0 = skip '
                             'pretraining = plain V1.5 behavior). Phase 2 '
                             'always fine-tunes a FRESH 29-id ArcFace head — '
                             'joint 569-class training collapses the smallcnn '
                             'embedding space (run #1: all cosines > 0.99).')
    parser.add_argument('--steps-per-epoch', type=int, default=150)
    parser.add_argument('--aug-workers', type=int, default=1,
                        help='Background threads for augmentation. >1 helps ONLY '
                             'when training does not saturate the CPU (e.g. GPU); '
                             'on CPU-only training TF already uses all cores, so '
                             'extra workers measured slightly SLOWER (2026-09-06).')
    parser.add_argument('--batch-size', type=int, default=32)
    parser.add_argument('--val-samples', type=int, default=20,
                        help='Held-out val views per identity (lower for smoke tests).')
    parser.add_argument('--eval-samples', type=int, default=30,
                        help='Honest-eval queries per identity (lower for smoke tests).')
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

    print('Extracting base ROIs (v2, same geometry as v1)...')
    rois, labels, names = {}, {}, {}
    skipped: list[str] = []
    with mp.tasks.vision.HandLandmarker.create_from_options(options) as landmarker:
        probe_lrn = None
        offset = 90.0
        for lrn, student in sorted(roster.items()):
            img_path = None
            for candidate in last_name_candidates(student['name']):
                if candidate in image_map:
                    img_path = image_map[candidate]
                    break
            if img_path is None:
                print(f"SKIP {student['name']}: no image")
                skipped.append(f"{student['name']} (no image)")
                continue
            img = cv2.imread(str(img_path))
            if img is None:
                print(f"SKIP {student['name']}: unreadable image")
                skipped.append(f"{student['name']} (unreadable)")
                continue
            lms = detect_landmarks(landmarker, img)
            if lms is None:
                print(f"SKIP {student['name']}: no hand detected")
                skipped.append(f"{student['name']} (no hand)")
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

        # Public palms: extra ArcFace identities for pretraining ("the musts
        # and the don'ts" beyond 29 students). Same landmarker, same geometry.
        # The npz cache loads regardless of the source dir existing — this is
        # what makes the Colab pack (cache without the 600 MB of BMPs) work.
        pub_rois, pub_ids = [], []
        cache_path = Path(args.public_cache)
        if args.public_palm_dir:
            if cache_path.exists() and not args.refresh_cache:
                z = np.load(cache_path)
                if Path(str(z['source'])).name == Path(args.public_palm_dir).name:
                    pub_rois = [np.asarray(r) for r in z['rois']]
                    pub_ids = [str(i) for i in z['ids']]
                    print(f'Public palms: {len(pub_rois)} ROIs / {len(set(pub_ids))} ids '
                          f'(cache {cache_path}; --refresh-cache to re-extract)')
                else:
                    print(f'Public palms: cache {cache_path} was built from {z["source"]}, '
                          f'not {args.public_palm_dir} — re-extracting')
            if not pub_rois:
                if Path(args.public_palm_dir).exists():
                    pub_rois, pub_ids = load_public_palms(
                        Path(args.public_palm_dir), landmarker,
                        args.public_max_per_id, args.public_max_ids,
                        cache_path, refresh=args.refresh_cache)
                else:
                    print(f'Public palms: dir not found and no usable cache: '
                          f'{args.public_palm_dir} — continuing WITHOUT public ids')

    num_ids = len(rois)
    print(f'{num_ids} local identities with base ROIs')
    if skipped:
        print(f'SKIPPED ({len(skipped)}): ' + '; '.join(skipped))
    if num_ids == 0:
        print('No local ROIs — aborting.')
        return 2

    lrns = sorted(rois.keys())
    label_of = {lrn: i for i, lrn in enumerate(lrns)}

    # Split public ids: most train as extra identities; a held-out slice stays
    # completely unseen so the unknown-rejection eval is honest (queries the
    # model never trained on, scored against the 29 local templates).
    pub_train_rois, pub_train_ids = pub_rois, pub_ids
    unknown_rois: list[np.ndarray] = []
    if pub_rois and args.unknown_holdout > 0:
        uniq = sorted(set(pub_ids))
        rng_h = random.Random(SEED + 555)
        rng_h.shuffle(uniq)
        hold = set(uniq[:max(1, int(len(uniq) * args.unknown_holdout))])
        pub_train_rois = [r for r, i in zip(pub_rois, pub_ids) if i not in hold]
        pub_train_ids = [i for r, i in zip(pub_rois, pub_ids) if i not in hold]
        unknown_rois = [r for r, i in zip(pub_rois, pub_ids) if i in hold]

    if unknown_rois:
        ids_out = Path(args.unknown_ids_out)
        ids_out.parent.mkdir(parents=True, exist_ok=True)
        ids_out.write_text('\n'.join(sorted(set(pub_ids) - set(pub_train_ids))) + '\n', encoding='utf-8')
        print(f'Unknown-holdout id list -> {ids_out} (pass to palm-threshold-sweep.py --ids-file)')

    n_pub_ids = len(set(pub_train_ids))
    if n_pub_ids:
        print(f'Public training ids: {n_pub_ids} ({len(pub_train_rois)} ROIs, '
              f'phase-1 pretrain only); unknown holdout: '
              f'{len(set(pub_ids) - set(pub_train_ids))} ids / {len(unknown_rois)} ROIs')

    val_rng = random.Random(SEED + 777)
    val_x, val_y = [], []
    for lrn in lrns:
        for _ in range(max(1, args.val_samples)):
            val_x.append(to_input(augment_roi(rois[lrn], val_rng)))
            val_y.append(label_of[lrn])
    val_x = np.array(val_x)
    val_y = np.array(val_y)

    rng = random.Random(SEED)
    batch_size = args.batch_size
    pub_label_of = {pid: k for k, pid in enumerate(sorted(set(pub_train_ids)))}

    def gen_from(get_sample, workers: int = args.aug_workers, depth: int = 4):
        """Thread-parallel batch generator.

        Augmentation (cv2 crop/rotate/blur/wash) runs in W background threads —
        cv2 releases the GIL, so it genuinely overlaps with the training math
        instead of fighting it for the same core. Each worker owns a
        deterministically seeded rng (SEED + 1000 + id) so runs stay
        reproducible for a fixed worker count. Queue depth caps memory
        (4 batches x 32 x 160x160x3 f32 ~= 40 MB).
        """
        import queue
        import threading
        q: queue.Queue = queue.Queue(maxsize=depth)

        def worker(wid: int):
            rng_w = random.Random(SEED + 1000 + wid)
            while True:
                xs, idxs = [], []
                for _ in range(batch_size):
                    roi, label = get_sample(rng_w)
                    xs.append(to_input(augment_roi(roi, rng_w,
                                                   wash_p=args.wash_p,
                                                   wash_strength=args.wash_strength)))
                    idxs.append(label)
                ys = np.array(idxs, dtype=np.int32)
                q.put(((np.stack(xs), ys), ys))

        for w in range(workers):
            threading.Thread(target=worker, args=(w,), daemon=True).start()
        while True:
            yield q.get()

    def sample_pub(rng_w):
        k = rng_w.randrange(len(pub_train_rois))
        return pub_train_rois[k], pub_label_of[pub_train_ids[k]]

    def sample_local(rng_w):
        i = rng_w.randrange(num_ids)
        return rois[lrns[i]], i

    # ---- Phase 1: public pretraining (fresh trunk, ArcFace over public ids).
    # Joint 569-class training collapses the smallcnn embedding space (run #1
    # on Tongji: every genuine AND impostor cosine > 0.99 — classification
    # still hits 100% via microscopic weight-vector angles, the metric space
    # dies). Pretrain public-only, then fine-tune a FRESH 29-id head.
    pt_embed = None
    if n_pub_ids and args.pretrain_epochs > 0:
        print(f'Phase 1: pretraining on {n_pub_ids} public ids, '
              f'{args.pretrain_epochs} epochs...')
        pt_train, pt_embed, pt_lr = build_model_v2(
            n_pub_ids, weights=args.weights, m=args.margin, backbone=args.backbone)
        pt_train.compile(
            optimizer=tf.keras.optimizers.Adam(pt_lr),
            loss=tf.keras.losses.SparseCategoricalCrossentropy(),
            metrics=['sparse_categorical_accuracy'],
        )
        pt_train.fit(gen_from(sample_pub), steps_per_epoch=args.steps_per_epoch,
                     epochs=args.pretrain_epochs, verbose=2)
        del pt_train

    # ---- Phase 2: fine-tune on the 29 local ids with a FRESH ArcFace head.
    # The trunk + 128-d embedding weights carry over (embed models are
    # headless and structurally identical — set_weights maps by position).
    train_model, embed_model, lr = build_model_v2(
        num_ids, weights=args.weights, m=args.margin, backbone=args.backbone)
    if pt_embed is not None:
        embed_model.set_weights(pt_embed.get_weights())
        print(f'Phase 2: fine-tuning {num_ids} local ids from pretrained trunk...')
    # V2b: higher LR — 1e-4 with a frozen trunk underfit; full finetune needs
    # room to move the pretrained filters into our mean-sub input domain.
    train_model.compile(
        optimizer=tf.keras.optimizers.Adam(lr),
        loss=tf.keras.losses.SparseCategoricalCrossentropy(),
        metrics=['sparse_categorical_accuracy'],
    )

    callbacks = [tf.keras.callbacks.EarlyStopping(
        monitor='val_sparse_categorical_accuracy', patience=10, restore_best_weights=True)]

    print(f'Training V2: epochs<={args.epochs}, steps/epoch={args.steps_per_epoch}, batch={batch_size}')
    train_model.fit(gen_from(sample_local), steps_per_epoch=args.steps_per_epoch,
                    epochs=args.epochs,
                    validation_data=([val_x, val_y], val_y), callbacks=callbacks, verbose=2)

    # TF 2.16.2 + Keras 3 export notes (verified 2026-09-05):
    #  - from_keras_model() hard-aborts (MLIR 'missing attribute value' in the
    #    Keras 3 BatchNorm graph) -> convert a concrete function instead.
    #  - Optimize.DEFAULT dynamic-range quantization SILENTLY corrupts the
    #    embedding fn (cos 0.02 vs eager) -> export float32, builtin ops only.
    # Parity checked vs eager (cos=1.0); same [1,160,160,3]->[1,128] contract
    # as the shipped v1 asset.
    @tf.function(input_signature=[tf.TensorSpec([1, IMG, IMG, 3], tf.float32)])
    def _serve(x):
        return embed_model(x, training=False)

    converter = tf.lite.TFLiteConverter.from_concrete_functions([_serve.get_concrete_function()])
    tflite_model = converter.convert()
    Path(args.out_model).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out_templates).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out_model).write_bytes(tflite_model)
    print(f'\nWrote {args.out_model} ({len(tflite_model) / 1024:.0f} KB)')

    interp = tf.lite.Interpreter(model_path=str(args.out_model))
    interp.allocate_tensors()
    inp_d = interp.get_input_details()[0]
    out_d = interp.get_output_details()[0]['index']

    def embed(roi):
        x = np.expand_dims(to_input(roi), 0).astype(np.float32)
        interp.set_tensor(inp_d['index'], x)
        interp.invoke()
        e = interp.get_tensor(out_d)[0].astype(np.float64)
        n = np.linalg.norm(e)
        return e / n if n > 0 else e

    templates = {lrn: embed(rois[lrn]).tolist() for lrn in lrns}
    with open(args.out_templates, 'w', encoding='utf-8') as f:
        json.dump(templates, f)
    print(f'Wrote {args.out_templates} ({len(templates)} templates)')

    # Honest eval (same protocol as v1).
    eval_rng = random.Random(SEED + 1234)
    eval_embs = {lrn: [embed(augment_roi(rois[lrn], eval_rng))
                       for _ in range(max(1, args.eval_samples))] for lrn in lrns}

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
    # NOTE: best_thr is tuned on THIS eval set (oracle) — the printed TAR/FAR
    # are upper bounds. Deployment bars come from palm-threshold-sweep.py at
    # pre-registered thresholds.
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

    print('\n================ PALMNET-V2 EVALUATION (held-out augs) ================')
    print(f'genuine : n={len(g)} min={g.min():.4f} mean={g.mean():.4f} max={g.max():.4f}')
    print(f'impostor: n={len(im)} min={im.min():.4f} mean={im.mean():.4f} max={im.max():.4f}')
    print(f'best threshold={best_thr:.4f} -> TAR={tar:.3f} FAR={far:.3f} FRR={frr:.3f}')
    print(f'top-1 identification: {id_ok}/{id_n} = {id_ok / id_n:.3f}')

    # Wet eval: same protocol, queries passed through the rain/wet transform.
    # This is the 1.7 headline claim — TAR parity dry vs wet.
    wet_rng = random.Random(SEED + 4321)
    # Same order as training: wash happens in the world FIRST, then capture
    # geometry augs — mirror augment_roi(wash_p=1.0) exactly.
    wet_embs = {lrn: [embed(augment_roi(rois[lrn], wet_rng, wash_p=1.0))
                      for _ in range(max(1, args.eval_samples))] for lrn in lrns}
    wet_g, wet_im = [], []
    for ka in lrns:
        for q in wet_embs[ka]:
            for kb in lrns:
                s = cos(q, np.array(templates[kb]))
                (wet_g if kb == ka else wet_im).append(s)
    wg, wi = np.array(wet_g), np.array(wet_im)
    wet_tar, wet_far = (wg >= best_thr).mean(), (wi >= best_thr).mean()
    print('\n--------------- WET-PALM PARITY (rain transform on queries) ---------------')
    print(f'wet genuine : n={len(wg)} min={wg.min():.4f} mean={wg.mean():.4f}')
    print(f'wet impostor: n={len(wi)} max={wi.max():.4f} mean={wi.mean():.4f}')
    print(f'at dry best threshold={best_thr:.4f}: wet TAR={wet_tar:.3f} '
          f'(dry {tar:.3f}, delta {(tar - wet_tar) * 100:+.1f}pp) wet FAR={wet_far:.3f}')

    # Unknown-rejection eval: held-out public ids (never trained on) scored
    # against the 29 enrolled templates. Their best-cosine distribution sets
    # the on-device PALM_UNKNOWN floor: below it, the palm is nobody enrolled.
    if unknown_rois:
        u_rng = random.Random(SEED + 888)
        sample = (unknown_rois if len(unknown_rois) <= args.unknown_samples
                  else u_rng.sample(unknown_rois, args.unknown_samples))
        tmpl = {kb: np.array(templates[kb]) for kb in lrns}
        # Embed ONCE per ROI (one live capture = one embedding); comparing the
        # same embedding against all 29 templates. Re-augmenting per template
        # (the old form) inflated the unknown distribution 29-fold.
        unk_embs = [embed(augment_roi(r, u_rng)) for r in sample]
        unk_best = np.array([max(cos(e, tmpl[kb]) for kb in lrns) for e in unk_embs])
        unk_floor = float(np.quantile(unk_best, 0.999))
        print('\n--------------- UNKNOWN-REJECTION (held-out public ids) ---------------')
        print(f'non-enrolled best-cosine: n={len(unk_best)} p50={np.quantile(unk_best, 0.5):.4f} '
              f'p99={np.quantile(unk_best, 0.99):.4f} p99.9={unk_floor:.4f} max={unk_best.max():.4f}')
        print(f'suggested PALM_UNKNOWN={math.floor(unk_floor * 100) / 100:.2f} '
              f'(vs local impostor max {im.max():.4f}) — verify with '
              f'scripts/palm-threshold-sweep.py --public-dir, then live logcat')

    passed = tar >= 0.97 and far <= 0.02 and (id_ok / id_n) >= 0.95
    print(f"\nVERDICT: {'PASS - v2 can replace v1' if passed else 'FAIL - keep v1 + squeeze'}")
    return 0 if passed else 2


if __name__ == '__main__':
    raise SystemExit(main())
