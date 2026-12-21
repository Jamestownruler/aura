"""Diagnose the two remaining verify-ocular-crops failures.

CENTRING: 150/182 within 18px, median -2.3px -> mostly correct with a tail of
outliers. Is the tail genuine (bad landmarks, extreme pose) or a metric artefact?
Bucketed by FRONTALITY and INTER-EYE DISTANCE to tell those apart: bad geometry
should correlate with both.

MIRROR: 2/86. Did MediaPipe actually relabel the iris indices under mirroring,
or does the pipeline genuinely disagree with itself? Print the raw label swap
and the identity/mirror distances for a few faces.

Run: py -3.12 scripts/diag-ocular-crop-failures.py
"""

import importlib.util as ilu
import pathlib

import cv2
import mediapipe as mp
import numpy as np
import pyarrow.parquet as pq

_spec = ilu.spec_from_file_location(
    "boc", pathlib.Path(__file__).parent / "build-ocular-crops.py"
)
boc = ilu.module_from_spec(_spec)
_spec.loader.exec_module(boc)

_spec2 = ilu.spec_from_file_location(
    "voc", pathlib.Path(__file__).parent / "verify-ocular-crops.py"
)
# verify-ocular-crops runs checks at import; import the helper only.
import importlib
sys_mod = importlib.util = ilu
voc_src = (pathlib.Path(__file__).parent / "verify-ocular-crops.py").read_text(encoding="utf-8")
# crude: exec only up to the __main__ guard
voc_ns = {"__file__": str(pathlib.Path(__file__).parent / "verify-ocular-crops.py")}
exec(compile(voc_src.split("def main()")[0], "voc", "exec"), voc_ns)
eye_centre_offset = voc_ns["eye_centre_offset"]

SHARD = "data-external/vggface2/train-00000-of-00040.parquet"
LIMIT = 120

fm = mp.solutions.face_mesh.FaceMesh(
    static_image_mode=True, max_num_faces=1, refine_landmarks=True,
    min_detection_confidence=0.5,
)
pf = pq.ParquetFile(SHARD)

buckets = {}
examples = []
attempted = 0
produced = 0
label_swaps = 0
mirror_checked = 0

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
        L = (lm[boc.LEFT_IRIS_CENTER].x * w, lm[boc.LEFT_IRIS_CENTER].y * h)
        R = (lm[boc.RIGHT_IRIS_CENTER].x * w, lm[boc.RIGHT_IRIS_CENTER].y * h)
        N = (lm[boc.NOSE_TIP].x * w, lm[boc.NOSE_TIP].y * h)
        got = boc.crop_via_rotation(img, L, R, N)
        if got is None:
            continue
        produced += 1

        fa = boc.frontality_ratio(L, R, N)
        ie = got["inter_eye_src"]

        for c in (got["left"], got["right"]):
            if c.std() <= 8.0:
                continue
            off = eye_centre_offset(c)
            if off is None:
                continue
            key = ("near" if ie < 80 else "far", "front" if fa < 0.2 else "turned")
            buckets.setdefault(key, []).append(abs(off))

        # MIRROR diagnosis
        mimg = cv2.flip(img, 1)
        r2 = fm.process(cv2.cvtColor(mimg, cv2.COLOR_BGR2RGB))
        if not r2.multi_face_landmarks:
            continue
        lm2 = r2.multi_face_landmarks[0].landmark
        L2 = (lm2[boc.LEFT_IRIS_CENTER].x * w, lm2[boc.LEFT_IRIS_CENTER].y * h)
        R2 = (lm2[boc.RIGHT_IRIS_CENTER].x * w, lm2[boc.RIGHT_IRIS_CENTER].y * h)
        N2 = (lm2[boc.NOSE_TIP].x * w, lm2[boc.NOSE_TIP].y * h)

        # Did index 468 follow the PHYSICAL eye or the IMAGE-space side?
        # In the original, 468 is whichever iris is at smaller x.
        if L[0] < R[0]:
            same_side = L2[0] < R2[0]
        else:
            same_side = L2[0] > R2[0]
        if not same_side:
            label_swaps += 1

        g2 = boc.crop_via_rotation(mimg, L2, R2, N2)
        if g2 is not None:
            mirror_checked += 1
            a = cv2.cvtColor(got["left"], cv2.COLOR_BGR2GRAY).astype(float)
            b = cv2.cvtColor(g2["left"], cv2.COLOR_BGR2GRAY).astype(float)
            if len(examples) < 5:
                examples.append((
                    round(float(np.abs(b - a).mean()), 1),
                    round(float(np.abs(b - np.fliplr(a)).mean()), 1),
                    got["flipped"], g2["flipped"],
                ))

fm.close()

print(f"produced {produced}/{attempted}\n")
print("=== CENTRING by geometry bucket (|offset| px) ===")
print(f"{'bucket':<18}{'n':>5}{'median':>9}{'p90':>8}{'>18px':>8}")
print("-" * 48)
for key in sorted(buckets):
    v = np.array(sorted(buckets[key]))
    out = int((v > 18).sum())
    print(f"{str(key):<18}{len(v):>5}{np.median(v):>9.1f}"
          f"{np.percentile(v,90):>8.1f}{out:>8}")

print()
print("=== MIRROR diagnosis ===")
print(f"index-468 label side INVERTED under mirroring: {label_swaps}/{mirror_checked}")
print("examples (mean|diff| identity, mirrored | flipped flags orig/mirr):")
for e in examples:
    print("  ", e)
