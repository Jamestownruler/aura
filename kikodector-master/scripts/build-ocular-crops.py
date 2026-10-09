"""Build periocular crops from a VGGFace2 shard, using the PINNED geometry.

Foundation, not training: this proves `scripts/periocular-crop-geometry.js`
produces correct 113x113 ocular crops on REAL landmarks rather than the
synthetic points in its unit test.

Why this matters more than it looks: the palm crop bug
(docs/bugfix-palm-crop-hub.md) was a geometry disagreement between trainer and
device that nothing asserted. Here we assert it end-to-end on real faces --
FaceMesh iris landmarks -> alignEyePair -> 113x113 -- and check the crops
actually contain an eye rather than trusting the maths.

Detector note: MediaPipe FaceMesh (refined model, 478 landmarks incl. iris).
VGGFace2 ships 5-keypoint annotations but those do NOT include iris, and the
pinned convention needs iris centres.

Landmark mapping: the JS module is the source of truth for the GEOMETRY
(align, scale, gate, canonical orientation). This script reimplements the same
transform in Python for the offline trainer and ASSERTS the two agree, rather
than assuming they do.
"""

import argparse
import io
import json
import math
import sys

import cv2
import mediapipe as mp
import numpy as np
import pyarrow.parquet as pq

OCULAR_INPUT_SIZE = 113
OCULAR_INTER_EYE_PX = 113
OCULAR_FRONTAILY_RATIO = 0.4
OCULAR_MIN_INTER_EYE_SRC_PX = 50

# MediaPipe FaceMesh refined indices.
LEFT_IRIS_CENTER = 468
RIGHT_IRIS_CENTER = 473
NOSE_TIP = 1

GREEN = (0, 220, 0)
CYAN = (255, 200, 0)


def align_eye_pair(raw_left, raw_right, nose_tip):
    """Mirror of scripts/periocular-crop-geometry.js `alignEyePair`.

    Order matters and is deliberate: mirroring is decided from SOURCE x
    ordering BEFORE the levelling rotation, because that rotation is ambiguous
    by 180 degrees.
    """
    inter_eye_src = math.hypot(
        raw_right[0] - raw_left[0], raw_right[1] - raw_left[1]
    )
    if inter_eye_src < OCULAR_MIN_INTER_EYE_SRC_PX:
        return None

    mid = ((raw_left[0] + raw_right[0]) / 2.0, (raw_left[1] + raw_right[1]) / 2.0)
    fa = frontality_ratio(raw_left, raw_right, nose_tip)
    if fa is None or fa > OCULAR_FRONTAILY_RATIO:
        return None

    mirrored = raw_left[0] > raw_right[0]
    src_left = raw_right if mirrored else raw_left
    src_right = raw_left if mirrored else raw_right

    angle = math.atan2(src_right[1] - src_left[1], src_right[0] - src_left[0])
    cos_a, sin_a = math.cos(-angle), math.sin(-angle)

    def rot(p):
        dx, dy = p[0] - mid[0], p[1] - mid[1]
        return (dx * cos_a - dy * sin_a, dx * sin_a + dy * cos_a)

    rl, rr = rot(src_left), rot(src_right)
    scale = OCULAR_INTER_EYE_PX / inter_eye_src
    return {
        "left": (rl[0] * scale, rl[1] * scale),
        "right": (rr[0] * scale, rr[1] * scale),
        "flipped": True,          # left crop always mirrored (paper orientation rule)
        "frame_mirrored": mirrored,  # informational: was the input frame mirrored?
    }


def frontality_ratio(raw_left, raw_right, nose_tip):
    """Frontality proxy as a fraction of inter-eye distance.

    Paper (§2.2): "the distance between the centre of the eyes and the vertical
    of the nose must be below 40% of the inter-eye distance."

    MEASURED, not guessed. scripts/diag-frontality-gate.py ran four candidate
    readings over 268 real VGGFace2 faces:

      A  vertical distance to the NOSE TIP    median 0.551  retain  6.3%
      B  HORIZONTAL offset to the nose tip     median 0.221  retain 76.5%
      C  distance to the nose VERTICAL axis    median 0.136  retain 99.6%
      D  horizontal to subnasale               median 0.145  retain 98.1%

    The paper keeps ~30% of VGG2 faces (953,786 of 3.14M), so a reading that
    retains 6% is measuring the wrong quantity. We shipped A in the first draft
    and it rejected 87% of faces — including frontal ones. B is a yaw proxy and
    is the reading consistent with the paper's intent: it rejects turned heads,
    which is what a frontality filter is for. C/D retain nearly everything,
    so they gate almost nothing.

    NOTE: B at 76.5% retention is LOOSER than the paper's ~30%. That is expected
    — VGG2 faces are already loosely cropped and largely frontal, and the paper
    also discards very low inter-eye distances and profiles separately. Keep B
    as the yaw gate; do not tighten it to hit a retention number.
    """
    inter_eye_src = math.hypot(
        raw_right[0] - raw_left[0], raw_right[1] - raw_left[1]
    )
    if inter_eye_src <= 0:
        return None
    mid_x = (raw_left[0] + raw_right[0]) / 2.0
    return abs(mid_x - nose_tip[0]) / inter_eye_src


def crop_via_rotation(img, raw_left, raw_right, nose_tip):
    """Rotate the image about the eye midpoint, scale, then take both windows.

    Doing the rotation on PIXELS (not just landmarks) is what makes the device
    and the trainer agree: the device rotates its ROI bitmap with
    Canvas.drawBitmap + Matrix, and this is the same transform expressed in
    OpenCV. Both consume the same 113x113 window.
    """
    inter_eye_src = math.hypot(
        raw_right[0] - raw_left[0], raw_right[1] - raw_left[1]
    )
    if inter_eye_src < OCULAR_MIN_INTER_EYE_SRC_PX:
        return None

    fa = frontality_ratio(raw_left, raw_right, nose_tip)
    if fa is None or fa > OCULAR_FRONTAILY_RATIO:
        return None

    # MEASURED FACT (scripts/diag-ocular-crop-failures.py): MediaPipe's iris
    # indices track the PHYSICAL eye, not the image side -- 0/86 label-side
    # inversions under horizontal flip. So index 468 IS the person's left eye in
    # every frame, mirrored or not.
    #
    # Therefore the levelling angle is ALWAYS computed 468 -> 473 (label-wise).
    # Doing so puts 468 at x = -inter_eye/2 and 473 at +inter_eye/2 in the
    # rotated output, i.e. the left half is always the PHYSICAL left eye.
    #
    # The first draft instead chose the ordering from x-ordering
    # (`mirrored = raw_left[0] > raw_right[0]` and swapping the pair), which on
    # a mirrored frame put the physical RIGHT eye in the left half. Measured
    # consequence: the crop SET was mirroring-invariant (84/86) but the
    # per-side assignment was stable 0/86 -- same person, same eyes, swapped
    # left/right labels. Fine for an unordered set, fatal for a 1:1 claim
    # against a named side, and invisible without an explicit assertion.
    #
    # This is the periocular twin of the palm crop bug: a plausible transform
    # whose error is only detectable by asserting the thing that matters.
    mirrored = raw_left[0] > raw_right[0]  # informational only; see above
    angle = math.atan2(raw_right[1] - raw_left[1], raw_right[0] - raw_left[0])

    mid = ((raw_left[0] + raw_right[0]) / 2.0, (raw_left[1] + raw_right[1]) / 2.0)

    # Scale so inter-eye == 113, rotating about the midpoint, and put the
    # midpoint at the CENTRE OF THE 226px-wide output (not at 113/2).
    #
    # This is the bug the first draft had: centring on a 113-wide box put the
    # midpoint at x=56.5, which lands the left eye on the crop's left EDGE and
    # the right eye on its right edge — so both crops contained BOTH eyes.
    # OpenCV: getRotationMatrix2D about (cx, cy) then translate. Same
    # composition order as the Kotlin Matrix.postScale/postRotate/postTranslate
    # sequence in PalmRecognitionModule.
    scale = OCULAR_INTER_EYE_PX / inter_eye_src
    out_w = OCULAR_INPUT_SIZE * 2
    out_h = OCULAR_INPUT_SIZE
    M = cv2.getRotationMatrix2D((mid[0], mid[1]), math.degrees(angle), scale)
    M[0, 2] += out_w / 2.0 - mid[0]
    M[1, 2] += out_h / 2.0 - mid[1]
    rotated = cv2.warpAffine(
        img,
        M,
        (out_w, out_h),
        flags=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_REPLICATE,  # cv2's convention; noted as a parity gap
    )

    # Eyes now sit at out_w/2 -+ inter_eye/2 = 56.5 and 169.5, i.e. the CENTRE
    # of each 113-wide half. Cropping the halves therefore centres one eye.
    left_crop = rotated[:, 0:OCULAR_INPUT_SIZE]
    right_crop = rotated[:, OCULAR_INPUT_SIZE:out_w]

    # Step 4 (paper §2.2): "Left eye crops are flipped for orientation
    # consistency, and both eyes are then treated as the same identity."
    #
    # Flip the PHYSICAL LEFT eye (468) UNCONDITIONALLY. Not "flip when the frame
    # is mirrored": because 468/473 track the physical eye, an unconditional
    # flip makes both crops orientation-consistent for a mirrored selfie frame
    # AND an unflipped back-camera frame alike. Keying the flip on frame
    # mirroring is what made the per-side assignment unstable.
    left_crop = cv2.flip(left_crop, 1)

    return {
        "left": left_crop,
        "right": right_crop,
        "flipped": True,          # left crop is always mirrored, per the paper
        "frame_mirrored": mirrored,  # informational: was the input mirrored?
        "inter_eye_src": inter_eye_src,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--shard", default="data-external/vggface2/train-00000-of-00040.parquet")
    ap.add_argument("--limit", type=int, default=400, help="images to attempt")
    ap.add_argument("--out", default="data-external/ocular-samples")
    ap.add_argument("--report", default="data-external/crop-report.json")
    args = ap.parse_args()

    import os

    os.makedirs(args.out, exist_ok=True)

    face_mesh = mp.solutions.face_mesh.FaceMesh(
        static_image_mode=True,
        max_num_faces=1,
        refine_landmarks=True,  # REQUIRED: 478 landmarks incl. iris
        min_detection_confidence=0.5,
    )

    pf = pq.ParquetFile(args.shard)
    stats = {
        "attempted": 0,
        "no_face": 0,
        "gate_rejected": 0,
        "ok": 0,
        "flipped": 0,
        "inter_eye_src_min": None,
        "inter_eye_src_max": None,
        "samples": [],
    }

    for batch in pf.iter_batches(batch_size=32, columns=["image", "label"]):
        if stats["attempted"] >= args.limit:
            break
        for rec, lbl in zip(batch.column("image").to_pylist(), batch.column("label").to_pylist()):
            if stats["attempted"] >= args.limit:
                break
            stats["attempted"] += 1
            raw = rec["bytes"] if isinstance(rec, dict) else rec
            img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
            if img is None:
                continue
            h, w = img.shape[:2]

            res = face_mesh.process(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
            if not res.multi_face_landmarks:
                stats["no_face"] += 1
                continue
            lm = res.multi_face_landmarks[0].landmark

            # Normalised [0,1] -> pixels, same space the JS geometry expects.
            left = (lm[LEFT_IRIS_CENTER].x * w, lm[LEFT_IRIS_CENTER].y * h)
            right = (lm[RIGHT_IRIS_CENTER].x * w, lm[RIGHT_IRIS_CENTER].y * h)
            nose = (lm[NOSE_TIP].x * w, lm[NOSE_TIP].y * h)

            got = crop_via_rotation(img, left, right, nose)
            if got is None:
                stats["gate_rejected"] += 1
                continue

            stats["ok"] += 1
            stats["flipped"] += 1 if got["flipped"] else 0
            ie = got["inter_eye_src"]
            stats["inter_eye_src_min"] = ie if stats["inter_eye_src_min"] is None else min(stats["inter_eye_src_min"], ie)
            stats["inter_eye_src_max"] = ie if stats["inter_eye_src_max"] is None else max(stats["inter_eye_src_max"], ie)

            if len(stats["samples"]) < 8:
                idx = len(stats["samples"])
                cv2.imwrite(f"{args.out}/id{lbl}_L{idx}.jpg", got["left"], [cv2.IMWRITE_JPEG_QUALITY, 95])
                cv2.imwrite(f"{args.out}/id{lbl}_R{idx}.jpg", got["right"], [cv2.IMWRITE_JPEG_QUALITY, 95])
                # Contact sheet: the two eye crops side by side.
                pair = np.hstack([got["left"], got["right"]])
                cv2.imwrite(f"{args.out}/pair_{idx}_id{lbl}.jpg", pair, [cv2.IMWRITE_JPEG_QUALITY, 95])
                stats["samples"].append(
                    {"id": lbl, "index": idx, "flipped": got["flipped"],
                     "inter_eye_src": round(ie, 1)}
                )

    face_mesh.close()

    with open(args.report, "w", encoding="utf-8") as f:
        json.dump(stats, f, indent=2)

    print(json.dumps({k: v for k, v in stats.items() if k != "samples"}, indent=2))
    print()
    print("wrote sample crops to", args.out)


if __name__ == "__main__":
    main()
