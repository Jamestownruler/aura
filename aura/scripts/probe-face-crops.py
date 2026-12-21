"""Can the periocular crop be cut from a FACE photo?

Probes the exact geometry the training pipeline uses, against a face photo
instead of a dedicated eye capture. Answers one question per file: is the
source's inter-eye distance big enough (>= 50px gate) and is the head frontal
enough (yaw gate)?

  py -3.12 probe-face-crops.py <image> [more...]
"""
import math
import sys

import cv2
import mediapipe as mp

OCULAR_INTER_EYE_PX = 113
OCULAR_MIN_INTER_EYE_SRC_PX = 50
# The yaw gate that keeps 76.5% of faces (the earlier 87%-rejecting reading
# was a pitch gate wearing a yaw gate's name).
YAW_GATE = 0.40


def main(paths):
    face_mesh = mp.solutions.face_mesh.FaceMesh(static_image_mode=True, refine_landmarks=True)
    print(f"{'file':<34} {'inter_eye':>9} {'yaw':>6}  verdict")
    print("-" * 70)
    for path in paths:
        img = cv2.imread(path)
        if img is None:
            print(f"{path.split(chr(92))[-1]:<34} {'-':>9} {'-':>6}  UNREADABLE")
            continue
        h, w = img.shape[:2]
        rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
        res = face_mesh.process(rgb)
        if not res.multi_face_landmarks:
            print(f"{path.split(chr(92))[-1]:<34} {'-':>9} {'-':>6}  NO FACE FOUND")
            continue

        lm = res.multi_face_landmarks[0].landmark
        # MediaPipe indices: 468/473 iris outer corners, 1 nose tip, 33/263 lids.
        le, re_, nose = lm[468], lm[473], lm[1]
        lx, ly = le.x * w, le.y * h
        rx, ry = re_.x * w, re_.y * h
        nx, ny = nose.x * w, nose.y * h
        inter_eye = math.hypot(rx - lx, ry - ly)
        mid_x = (lx + rx) / 2
        yaw = abs(mid_x - nx) / inter_eye if inter_eye > 0 else 999

        name = path.split(chr(92))[-1]
        if inter_eye < OCULAR_MIN_INTER_EYE_SRC_PX:
            verdict = f"TOO SMALL (need {OCULAR_MIN_INTER_EYE_SRC_PX}px, have {inter_eye:.0f})"
        elif yaw >= YAW_GATE:
            verdict = f"TURNED (yaw {yaw:.2f} >= {YAW_GATE})"
        else:
            scale = OCULAR_INTER_EYE_PX / inter_eye
            verdict = f"USABLE -> {OCULAR_INTER_EYE_PX}px crops (scale x{scale:.1f})"
        print(f"{name:<34} {inter_eye:>9.1f} {yaw:>6.2f}  {verdict}")

    face_mesh.close()


if __name__ == "__main__":
    main(sys.argv[1:])