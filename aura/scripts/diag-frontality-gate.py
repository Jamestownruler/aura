"""Diagnose the frontality gate on real VGGFace2 landmarks.

The paper's filter keeps ~30% of VGG2 faces (953,786 of 3.14M). Our first crop
run rejected 87% (174/200), which means our proxy for the gate is wrong, not
that VGGFace2 is mostly profile.

Paper wording (§2.2): "the distance between the centre of the eyes and the
vertical of the nose must be below 40% of the inter-eye distance". The key
phrase is VERTICAL OF THE NOSE — a vertical LINE, i.e. the nose's vertical
axis. Our first implementation measured the distance to the NOSE TIP (a point)
along y, which is a different quantity entirely and rejects frontal faces.

This script measures several candidate proxies on real landmarks and reports
the retention rate each one implies, so the gate can be chosen from data
rather than from a guess.
"""

import io
import math
import sys

import cv2
import mediapipe as mp
import numpy as np
import pyarrow.parquet as pq

LEFT_IRIS_CENTER = 468
RIGHT_IRIS_CENTER = 473
NOSE_TIP = 1
# FaceMesh nose bridge / nose base, useful for a nose VERTICAL estimate.
NOSE_BRIDGE = 168
NOSE_BOTTOM = 2
SUBNASALE = 6

RATIO = 0.4


def main(limit=300):
    pf = pq.ParquetFile("data-external/vggface2/train-00000-of-00040.parquet")
    fm = mp.solutions.face_mesh.FaceMesh(
        static_image_mode=True, max_num_faces=1, refine_landmarks=True,
        min_detection_confidence=0.5,
    )

    rows = []
    attempted = 0
    for batch in pf.iter_batches(batch_size=32, columns=["image"]):
        if attempted >= limit:
            break
        for rec in batch.column("image").to_pylist():
            if attempted >= limit:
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
            P = lambda i: (lm[i].x * w, lm[i].y * h)  # noqa: E731

            L, R, nose = P(LEFT_IRIS_CENTER), P(RIGHT_IRIS_CENTER), P(NOSE_TIP)
            inter = math.hypot(R[0] - L[0], R[1] - L[1])
            if inter < 50:
                continue
            mid = ((L[0] + R[0]) / 2.0, (L[1] + R[1]) / 2.0)

            rows.append({
                # A: what we shipped (vertical distance to the NOSE TIP).
                "A_tip_y": abs(mid[1] - nose[1]) / inter,
                # B: horizontal offset of the eye midpoint from the nose tip x
                #    -> a yaw proxy. Zero when facing camera.
                "B_tip_x": abs(mid[0] - nose[0]) / inter,
                # C: perpendicular distance from eye-midpoint to the vertical
                #    LINE through nose bridge->nose base. This is the closest
                #    reading of "the vertical of the nose".
                "C_nose_axis": None,
                # D: eye-midpoint to nose vertical line, but using subnasale.
                "D_subnasale_axis": None,
            })

            axis_x_top, axis_x_bot = P(NOSE_BRIDGE)[0], P(NOSE_BOTTOM)[0]
            if abs(axis_x_bot - axis_x_top) > 1e-6:
                rows[-1]["C_nose_axis"] = abs(
                    axis_x_top + (axis_x_bot - axis_x_top) * ((mid[1] - P(NOSE_BRIDGE)[1]) / (P(NOSE_BOTTOM)[1] - P(NOSE_BRIDGE)[1])) - mid[0]
                ) / inter
            ax, ay = P(SUBNASALE)
            rows[-1]["D_subnasale_axis"] = abs(ax - mid[0]) / inter

    fm.close()

    n = len(rows)
    print(f"faces with FaceMesh landmarks: {n} of {attempted} attempted\n")
    print(f"gate ratio: {RATIO}\n")
    print(f"{'proxy':<22}{'median':>9}{'p90':>9}{'retain@0.4':>12}")
    print("-" * 52)
    for key, label in [
        ("A_tip_y", "A vertical->noseTIP (shipped)"),
        ("B_tip_x", "B horizontal->noseTIP"),
        ("C_nose_axis", "C -> nose VERTICAL axis"),
        ("D_subnasale_axis", "D -> subnasale x"),
    ]:
        vals = sorted(r[key] for r in rows if r[key] is not None)
        if not vals:
            continue
        med = vals[len(vals) // 2]
        p90 = vals[int(len(vals) * 0.9)]
        keep = sum(1 for v in vals if v < RATIO)
        print(f"{label:<22}{med:>9.3f}{p90:>9.3f}{keep/len(vals)*100:>11.1f}%")

    print()
    print("paper keeps ~30% of VGG2 faces (953,786 / 3.14M)")
    print("a proxy whose retention is far below that is measuring the wrong thing")


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 300)
