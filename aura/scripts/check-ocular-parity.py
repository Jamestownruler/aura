"""Trainer/device PARITY: does the JS geometry agree with the Python trainer?

This is the check whose absence caused the palm crop bug. There, the device
computed a crop scale and never used it, trainer and device disagreed, and it
surfaced nine days later as a threshold problem (docs/bugfix-palm-crop-hub.md
§5). Nothing asserted the two agreed.

Here the JS module (scripts/periocular-crop-geometry.js -- the DEVICE
contract) is run over real FaceMesh landmarks and compared against the Python
trainer's transform (build-ocular-crops.py) for the same landmarks. They must
produce the same eye positions to floating-point tolerance.

Runs node as a subprocess with the landmarks on stdin, so no JS runtime
dependency is added to the Python side.

Run: node scripts/check-ocular-parity.mjs
"""

import json
import subprocess
import sys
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

NODE_SCRIPT = pathlib.Path(__file__).parent / "check-ocular-parity.mjs"
SHARD = "data-external/vggface2/train-00000-of-00040.parquet"
LIMIT = 60
TOL = 1e-6

fm = mp.solutions.face_mesh.FaceMesh(
    static_image_mode=True, max_num_faces=1, refine_landmarks=True,
    min_detection_confidence=0.5,
)
pf = pq.ParquetFile(SHARD)

cases = []
attempted = 0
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
        L = [lm[boc.LEFT_IRIS_CENTER].x * w, lm[boc.LEFT_IRIS_CENTER].y * h]
        R = [lm[boc.RIGHT_IRIS_CENTER].x * w, lm[boc.RIGHT_IRIS_CENTER].y * h]
        N = [lm[boc.NOSE_TIP].x * w, lm[boc.NOSE_TIP].y * h]

        # Only cases BOTH implementations accept are comparable.
        py = boc.align_eye_pair(tuple(L), tuple(R), tuple(N))
        if py is None:
            continue
        cases.append({
            "left": L, "right": R, "nose": N,
            "py": {"left": list(py["left"]), "right": list(py["right"]),
                   "flipped": py["flipped"]},
        })

fm.close()
print(f"comparable landmark sets: {len(cases)}")

proc = subprocess.run(
    ["node", str(NODE_SCRIPT)],
    input=json.dumps(cases),
    capture_output=True,
    text=True,
)
if proc.returncode != 0:
    print("node failed:", proc.stderr[:2000])
    sys.exit(1)

out = json.loads(proc.stdout)

worst = 0.0
mismatched_flags = 0
checked = 0
for c, j in zip(cases, out["results"]):
    py_l, py_r = c["py"]["left"], c["py"]["right"]
    d_l = max(abs(j["left"][0] - py_l[0]), abs(j["left"][1] - py_l[1]))
    d_r = max(abs(j["right"][0] - py_r[0]), abs(j["right"][1] - py_r[1]))
    worst = max(worst, d_l, d_r)
    if j["flipped"] != c["py"]["flipped"]:
        mismatched_flags += 1
    checked += 1

print()
print(f"checked              : {checked}")
print(f"worst coord mismatch : {worst:.3e} px  (tolerance {TOL:.0e})")
print(f"flipped-flag mismatch: {mismatched_flags}/{checked}")
print()

if worst <= TOL and mismatched_flags == 0:
    print("PARITY OK — the JS device contract and the Python trainer agree.")
    sys.exit(0)
print("PARITY BROKEN — trainer and device would crop differently. "
      "Do NOT train; fix the geometry first.")
sys.exit(1)
