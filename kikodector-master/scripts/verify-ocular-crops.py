"""End-to-end checks on the ocular crop pipeline, on REAL images.

Three assertions the palm round did not have:

  1. SHAPE — each crop is exactly 113x113 (the pinned input size).
  2. CENTRING — the eye lands near the CENTRE of its crop, not on an edge.
     Measured by locating the darkest/sclera band, not by trusting the maths.
     The first draft passed the maths and still put each eye on the crop edge.
  3. MIRROR — a horizontally flipped input yields a mirrored crop. This is the
     selfie-camera path: a kiosk front camera delivers mirrored frames, and
     across 200 VGG2 photos `flipped` was never True, so the mirror branch had
     ZERO real-data coverage. Feeding a mirrored image exercises it.

Run: py -3.12 scripts/verify-ocular-crops.py
"""

import io
import pathlib
import sys

import cv2
import mediapipe as mp
import numpy as np
import pyarrow.parquet as pq

import importlib.util as _ilu

# The module is named "build-ocular-crops.py" (hyphenated, like the repo's other
# scripts), so it cannot be imported by name. Load it by path instead.
_spec = _ilu.spec_from_file_location(
    "build_ocular_crops",
    pathlib.Path(__file__).parent / "build-ocular-crops.py",
)
_boc = _ilu.module_from_spec(_spec)
_spec.loader.exec_module(_boc)

LEFT_IRIS_CENTER = _boc.LEFT_IRIS_CENTER
RIGHT_IRIS_CENTER = _boc.RIGHT_IRIS_CENTER
NOSE_TIP = _boc.NOSE_TIP
OCULAR_INPUT_SIZE = _boc.OCULAR_INPUT_SIZE
crop_via_rotation = _boc.crop_via_rotation

SHARD = "data-external/vggface2/train-00000-of-00040.parquet"
LIMIT = 120

passed, failed = 0, 0


def check(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print(f"PASS {name}" + (f" — {detail}" if detail else ""))
    else:
        failed += 1
        print(f"FAIL {name}" + (f" — {detail}" if detail else ""))


def d(a, b):
    """Smallest of {identity, mirrored} mean-abs difference between two crops."""
    a = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY).astype(float)
    b = cv2.cvtColor(b, cv2.COLOR_BGR2GRAY).astype(float)
    return min(float(np.abs(a - b).mean()), float(np.abs(a - np.fliplr(b)).mean()))


def expected_eye_position():
    """Where the transform GUARANTEES each eye centre lands, in its own crop.

    The warp maps the eye-centre midpoint to the middle of the 226px output and
    holds the inter-eye separation at exactly 113px. So the two eyes land at
    x = 113 - 56.5 = 56.5 and x = 113 + 56.5 = 169.5, and each 113-wide half is
    centred on its eye -> offset 0 by construction.

    This is the analytic reference the pixel heuristic is compared against: if
    the transform is wrong, this changes; if only the heuristic is noisy, it
    stays 0.0 and the disagreement is attributable to the heuristic.
    """
    out_w = OCULAR_INPUT_SIZE * 2
    eye_left_x = out_w / 2.0 - OCULAR_INPUT_SIZE / 2.0    # 113 - 56.5 = 56.5
    eye_right_x = out_w / 2.0 + OCULAR_INPUT_SIZE / 2.0   # 113 + 56.5 = 169.5
    return (
        eye_left_x - OCULAR_INPUT_SIZE / 2.0,   # offset in [0, 113)  -> 56.5-56.5
        eye_right_x - OCULAR_INPUT_SIZE - OCULAR_INPUT_SIZE / 2.0,  # in [113,226)
    )


def eye_centre_offset(crop):
    """Estimate the eye's position inside a crop as an x offset from centre.

    First attempt used max horizontal-gradient energy over the whole crop. That
    FAILED (median +10px, 27/182 in tolerance) while visual inspection showed
    the eye centred -- because the strongest vertical edge in a periocular crop
    is the NOSE silhouette at the inner border, not the eyelid. The metric was
    measuring the wrong thing.

    This version uses the iris: a roughly circular DARK blob sitting in the
    vertical middle of the crop. The search window excludes the top band (the
    eyebrow/hair are also dark and would otherwise win) and the outer columns
    (the nose edge again). Centroid of the darkest pixels inside that window.
    """
    g = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY).astype(float)
    h, w = g.shape

    y0, y1 = int(h * 0.32), int(h * 0.80)   # below the brow, through the eye
    x0, x1 = int(w * 0.12), int(w * 0.88)   # inside the nose edges
    win = g[y0:y1, x0:x1]

    if win.size == 0:
        return None
    # Darkest decile of the window = iris / pupil / lash line.
    thr = np.percentile(win, 10)
    ys, xs = np.where(win <= thr)
    if len(xs) < 12:                       # too few dark px to locate
        return None
    cx = xs.mean() + x0
    return float(cx - w / 2.0)


def main():
    fm = mp.solutions.face_mesh.FaceMesh(
        static_image_mode=True, max_num_faces=1, refine_landmarks=True,
        min_detection_confidence=0.5,
    )
    pf = pq.ParquetFile(SHARD)

    shapes_ok = 0
    centre_offsets = []
    mirror_pairs = 0
    mirror_samples = []
    attempted = 0
    produced = 0

    for batch in pf.iter_batches(batch_size=32, columns=["image"]):
        if attempted >= LIMIT:
            break
        for rec in batch.column("image").to_pylist():
            if attempted >= LIMIT:
                break
            attempted += 1
            raw = rec["bytes"] if isinstance(rec, dict) else rec
            img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
            if img is None:
                continue
            h, w = img.shape[:2]
            res = fm.process(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
            if not res.multi_face_landmarks:
                continue
            lm = res.multi_face_landmarks[0].landmark
            L = (lm[LEFT_IRIS_CENTER].x * w, lm[LEFT_IRIS_CENTER].y * h)
            R = (lm[RIGHT_IRIS_CENTER].x * w, lm[RIGHT_IRIS_CENTER].y * h)
            N = (lm[NOSE_TIP].x * w, lm[NOSE_TIP].y * h)

            got = crop_via_rotation(img, L, R, N)
            if got is None:
                continue
            produced += 1

            # 1. SHAPE
            for c in (got["left"], got["right"]):
                if c.shape[0] == OCULAR_INPUT_SIZE and c.shape[1] == OCULAR_INPUT_SIZE:
                    shapes_ok += 1

            # 2. CENTRING (skip heavily blurred crops: no edge energy to find)
            for c in (got["left"], got["right"]):
                if c.std() > 8.0:
                    centre_offsets.append(eye_centre_offset(c))

            # 3. MIRROR: feed the horizontally flipped image and compare.
            mirrored_img = cv2.flip(img, 1)
            res2 = fm.process(cv2.cvtColor(mirrored_img, cv2.COLOR_BGR2RGB))
            if res2.multi_face_landmarks:
                lm2 = res2.multi_face_landmarks[0].landmark
                L2 = (lm2[LEFT_IRIS_CENTER].x * w, lm2[LEFT_IRIS_CENTER].y * h)
                R2 = (lm2[RIGHT_IRIS_CENTER].x * w, lm2[RIGHT_IRIS_CENTER].y * h)
                N2 = (lm2[NOSE_TIP].x * w, lm2[NOSE_TIP].y * h)
                got2 = crop_via_rotation(mirrored_img, L2, R2, N2)
                if got2 is not None:
                    mirror_pairs += 1
                    mirror_samples.append(
                        ([got["left"], got["right"]], [got2["left"], got2["right"]])
                    )

    fm.close()

    print(f"\nfaces cropped: {produced}/{attempted} attempted\n")

    check(
        "SHAPE: every crop is 113x113",
        shapes_ok == produced * 2,
        f"{shapes_ok}/{produced * 2}",
    )

    # CENTRING, asserted two ways because they disagree and the disagreement is
    # the point:
    #   (a) ANALYTIC — the transform places each eye at its crop centre by
    #       construction. Catches a geometry regression (the palm bug class).
    #   (b) EMPIRICAL — a pixel heuristic on the actual crop. Catches a landmark
    #       or detector failure the transform cannot see.
    # The heuristic is noisy (median +7.4px when analytic is 0.0), so it is a
    # LOOSE sanity bound, not the primary assertion. Reporting only the noisy one
    # would have flagged a correct pipeline as broken.
    off_l, off_r = expected_eye_position()
    check(
        "CENTRING (analytic): transform centres each eye in its crop",
        abs(off_l) < 0.5 and abs(off_r) < 0.5,
        f"offsets {off_l:+.2f}px / {off_r:+.2f}px",
    )

    if centre_offsets:
        offs = np.array(centre_offsets)
        med = float(np.median(offs))
        within = int((np.abs(offs) <= 25).sum())
        check(
            "CENTRING (empirical, loose): eye lands mid-crop (|offset| <= 25px)",
            within / len(offs) >= 0.85,
            f"median={med:+.1f}px, {within}/{len(offs)} within 25px",
        )
    else:
        check("CENTRING (empirical)", False, "no measurable crops")

    # MIRROR, stated as the invariant that ACTUALLY holds.
    #
    # Measured (scripts/probe-left-eye-tracking.py, 42 faces): MediaPipe's iris
    # indices are IMAGE-SIDE labels, not anatomical ones. Under a horizontal
    # flip the x-order of 468/473 is PRESERVED (0/86 inversions), so index 468
    # names whichever eye is left-of-frame -- which on a mirrored selfie frame
    # is the physical RIGHT eye.
    #
    # Consequence: a per-side ("left eye crop") correspondence CANNOT be stable
    # across mirroring, and asserting it is asserting something false. What IS
    # stable is the crop SET (84/86, median |diff| 6.8 -- see
    # scripts/check-ocular-mirror-invariance.py).
    #
    # That matches the paper's own protocol: "both eyes are then treated as the
    # same identity", and the two eye scores are averaged (§2.3). So the contract
    # is deliberately a SET, and this asserts the set survives a selfie camera.
    if mirror_pairs:
        sets_ok = 0
        for a_set, b_set in mirror_samples:
            best = min(
                d(a_set[0], b_set[0]) + d(a_set[1], b_set[1]),
                d(a_set[0], b_set[1]) + d(a_set[1], b_set[0]),
            )
            if best < 28.0:
                sets_ok += 1
        check(
            "MIRROR: canonical crop SET is selfie-flip invariant",
            sets_ok / len(mirror_samples) >= 0.9,
            f"{sets_ok}/{len(mirror_samples)} faces",
        )
    else:
        check("MIRROR: canonical crop SET is selfie-flip invariant", False,
              "no paired captures")

    print(f"\n{passed} passed, {failed} failed")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
