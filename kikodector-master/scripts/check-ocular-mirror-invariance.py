"""Is the CANONICAL CROP SET invariant under frame mirroring?

Establishes what invariant actually holds, after the previous test turned out to
be mis-specified (it compared different physical eyes).

Measured fact (scripts/diag-ocular-crop-failures.py): MediaPipe's iris index
468 does NOT change sides when the image is horizontally flipped -- 0/86 label
inversions. So 468/473 track the PHYSICAL eye, which is excellent: anatomy is
recoverable, and a mirrored selfie frame does not scramble which eye is which.

Consequence for the crop set: mirroring the frame must produce the SAME TWO
CANONICAL CROPS as a set, up to a horizontal flip of each. That is the property
that matters, because it means "is this the same person" survives a selfie
camera. This script measures it directly:

    orig set  = {got.left, got.right}
    mirror set= {g2.left,  g2.right}
    pass iff every crop in one set matches some crop in the other under
              {identity, mirror} pairing, below a tolerance.

Also reports whether individual pairing is stable, because if only the SET
matches, the left/right assignment is unstable -- which is fine for
enrolment-as-a-set but would break a 1:1 claim against a named side.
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

SHARD = "data-external/vggface2/train-00000-of-00040.parquet"
LIMIT = 120
TOL = 14.0

fm = mp.solutions.face_mesh.FaceMesh(
    static_image_mode=True, max_num_faces=1, refine_landmarks=True,
    min_detection_confidence=0.5,
)
pf = pq.ParquetFile(SHARD)


def d(a, b):
    a = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY).astype(float)
    b = cv2.cvtColor(b, cv2.COLOR_BGR2GRAY).astype(float)
    return min(float(np.abs(a - b).mean()), float(np.abs(a - np.fliplr(b)).mean()))


attempted = produced = 0
set_ok = 0
same_side_ok = 0
dists = []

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

        mimg = cv2.flip(img, 1)
        r2 = fm.process(cv2.cvtColor(mimg, cv2.COLOR_BGR2RGB))
        if not r2.multi_face_landmarks:
            continue
        lm2 = r2.multi_face_landmarks[0].landmark
        L2 = (lm2[boc.LEFT_IRIS_CENTER].x * w, lm2[boc.LEFT_IRIS_CENTER].y * h)
        R2 = (lm2[boc.RIGHT_IRIS_CENTER].x * w, lm2[boc.RIGHT_IRIS_CENTER].y * h)
        N2 = (lm2[boc.NOSE_TIP].x * w, lm2[boc.NOSE_TIP].y * h)
        g2 = boc.crop_via_rotation(mimg, L2, R2, N2)
        if g2 is None:
            continue

        produced += 1
        A = [got["left"], got["right"]]
        B = [g2["left"], g2["right"]]

        # best assignment of B onto A
        direct = d(A[0], B[0]) + d(A[1], B[1])
        cross = d(A[0], B[1]) + d(A[1], B[0])
        dists.append(min(direct, cross))
        if min(direct, cross) < 2 * TOL:
            set_ok += 1
        if direct < cross and direct < 2 * TOL:
            same_side_ok += 1

fm.close()

print(f"\nfaces compared: {produced}/{attempted}\n")
if dists:
    arr = np.array(sorted(dists))
    print(f"best-assignment total |diff|: median={np.median(arr):.1f} "
          f"p90={np.percentile(arr,90):.1f} (tolerance {2*TOL:.0f})\n")

print(f"SET invariant under mirroring      : {set_ok}/{produced}")
print(f"SAME-SIDE assignment stable        : {same_side_ok}/{produced}")
print()
if set_ok == produced:
    print("RESULT: canonical crop SET is mirroring-invariant -- safe for a "
          "selfie camera.")
    if same_side_ok < produced:
        print("WARNING: the per-side (left/right) assignment is NOT stable. "
              "Store/compare eye crops as an unordered set, or fix the "
              "canonical-side rule before training.")
else:
    print("RESULT: NOT invariant -- the mirror path must be fixed before any "
          "training or device work.")
