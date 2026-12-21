"""Direct probe: does the LEFT crop track the same PHYSICAL eye across mirroring?

Isolates the one claim that matters, printing raw numbers instead of a verdict:
for each face, compare the original frame's left crop against the mirrored
frame's left crop, under identity and under mirror. If the left crop really
tracks the physical left eye, one of those two distances must be small.

Prints the median of each so the direction of any remaining disagreement is
visible rather than collapsed into a pass/fail.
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

fm = mp.solutions.face_mesh.FaceMesh(
    static_image_mode=True, max_num_faces=1, refine_landmarks=True,
    min_detection_confidence=0.5,
)
pf = pq.ParquetFile("data-external/vggface2/train-00000-of-00040.parquet")

attempted = compared = 0
d_id, d_mir = [], []
fm_rows = 0

for batch in pf.iter_batches(batch_size=32, columns=["image"]):
    if attempted >= 60:
        break
    for rec in batch.column("image").to_pylist():
        if attempted >= 60:
            break
        attempted += 1
        raw = rec["bytes"] if isinstance(rec, dict) else rec
        img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            continue
        h, w = img.shape[:2]

        def crops(im):
            r = fm.process(cv2.cvtColor(im, cv2.COLOR_BGR2RGB))
            if not r.multi_face_landmarks:
                return None, None, None
            lm = r.multi_face_landmarks[0].landmark
            L = (lm[boc.LEFT_IRIS_CENTER].x * w, lm[boc.LEFT_IRIS_CENTER].y * h)
            R = (lm[boc.RIGHT_IRIS_CENTER].x * w, lm[boc.RIGHT_IRIS_CENTER].y * h)
            N = (lm[boc.NOSE_TIP].x * w, lm[boc.NOSE_TIP].y * h)
            g = boc.crop_via_rotation(im, L, R, N)
            if g is None:
                return None, None, None
            return g, L, R

        g1, L1, R1 = crops(img)
        if g1 is None:
            continue
        mimg = cv2.flip(img, 1)
        g2, L2, R2 = crops(mimg)
        if g2 is None:
            continue

        compared += 1
        if g1.get("frame_mirrored"):
            fm_rows += 1

        a = cv2.cvtColor(g1["left"], cv2.COLOR_BGR2GRAY).astype(float)
        b = cv2.cvtColor(g2["left"], cv2.COLOR_BGR2GRAY).astype(float)
        d_id.append(float(np.abs(a - b).mean()))
        d_mir.append(float(np.abs(a - np.fliplr(b)).mean()))

        # also cross-check the right crop for completeness
        ar = cv2.cvtColor(g1["right"], cv2.COLOR_BGR2GRAY).astype(float)
        br = cv2.cvtColor(g2["right"], cv2.COLOR_BGR2GRAY).astype(float)

fm.close()

print(f"\ncompared {compared} faces ({fm_rows} had a mirrored source frame)\n")
print("LEFT crop, orig vs mirrored-frame:")
print(f"  as identity : median={np.median(d_id):6.1f}  p10={np.percentile(d_id,10):6.1f}")
print(f"  as mirrored : median={np.median(d_mir):6.1f}  p10={np.percentile(d_mir,10):6.1f}")
print()
best = np.minimum(np.array(d_id), np.array(d_mir))
print(f"  best-of-two : median={np.median(best):6.1f}  within 14px: "
      f"{(best < 14).sum()}/{len(best)}")
print()
print("If 'as identity' is small -> left crop tracks the same physical eye.")
print("If 'as mirrored' is small -> it tracks the same SIDE of the image instead.")
