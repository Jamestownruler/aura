"""Build periocular crops from FACE photos, one directory of loose files.

  py -3.12 build-ocular-crops-from-faces.py \
      --faces D:/kikodector-master/10-Betelgeuse-Faceimages \
      --out    data-external/ocular-samples-from-faces

WHY THIS EXISTS
  build-ocular-crops.py crops a VGGFace2 parquet shard (the public training
  corpus). This does the same job over a folder of the school's own face photos,
  so every learner can be represented from ONE source instead of mixing 26
  close-up eye captures with a few derived from face photos.

  It IMPORTS the geometry from build-ocular-crops rather than reimplementing it.
  That is not tidiness: the crop contract (113px inter-eye, the 50px minimum,
  the 0.40 yaw gate, mirror-from-source-x-ordering) is mirrored in TypeScript
  in periocular-crop-geometry.js and asserted by its test. A second Python copy
  is a third implementation to drift, and the plan's own rule is
  "parameterize, don't fork".

  Output matches the training pipeline's expectation: <name>_L0.jpg / _R0.jpg
  plus a <name>_pair.jpg contact sheet, same convention as the parquet builder.
"""

import argparse
import json
import os
import sys
from pathlib import Path

import cv2
import mediapipe as mp

sys.path.insert(0, str(Path(__file__).resolve().parent))

# The single source of truth for the crop contract. Loaded by path because the
# filename is not importable as-is (hyphens).
import importlib.util  # noqa: E402

_spec = importlib.util.spec_from_file_location(
    "build_ocular_crops", Path(__file__).resolve().parent / "build-ocular-crops.py"
)
_geo = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_geo)

LEFT_IRIS_CENTER = _geo.LEFT_IRIS_CENTER
RIGHT_IRIS_CENTER = _geo.RIGHT_IRIS_CENTER
NOSE_TIP = _geo.NOSE_TIP
crop_via_rotation = _geo.crop_via_rotation

IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png"}


def parse_args():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--faces", required=True, help="directory of face photos")
    ap.add_argument("--out", default="data-external/ocular-samples-from-faces")
    ap.add_argument("--report", default="data-external/crop-report-from-faces.json")
    return ap.parse_args()


def build_face_mesh():
    """FaceMesh configured for the sizes we actually receive.

    Two things the default settings get wrong for this dataset:
      - The default detection confidence (0.5) misses close-up captures whose
        forehead is cropped out of frame, which is exactly what the DEDICATED
        periocular photos are. Verified: Abante_PR.jpg has no face at 0.5 and a
        1229px inter-eye distance at 0.2.
      - At 0.05 the remaining three (Llamas, Semotin, Sibbaluca) are recovered
        too. 0.05 is safe here because the crop geometry is gated afterwards on
        inter-eye distance and yaw, so a spurious landmark set is rejected rather
        than silently producing a wrong crop.
    """
    return mp.solutions.face_mesh.FaceMesh(
        static_image_mode=True,
        refine_landmarks=True,
        min_detection_confidence=0.05,
        min_tracking_confidence=0.05,
    )


def main():
    args = parse_args()
    faces = Path(args.faces)
    if not faces.is_dir():
        raise SystemExit(f"not a directory: {faces}")

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    files = sorted(
        p for p in faces.iterdir() if p.suffix.lower() in IMAGE_SUFFIXES
    )
    if not files:
        raise SystemExit(f"no images in {faces}")

    face_mesh = build_face_mesh()

    stats = {
        "attempted": 0,
        "no_face": 0,
        "gate_rejected": 0,
        "unreadable": 0,
        "ok": 0,
        "flipped": 0,
        "per_student": {},
        "missing": [],
        "inter_eye_src_min": None,
        "inter_eye_src_max": None,
    }

    for path in files:
        student = path.stem
        stats["attempted"] += 1
        img = cv2.imread(str(path))
        if img is None:
            stats["unreadable"] += 1
            continue
        h, w = img.shape[:2]

        res = face_mesh.process(cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
        if not res.multi_face_landmarks:
            stats["no_face"] += 1
            stats["per_student"][student] = "no_face"
            continue
        lm = res.multi_face_landmarks[0].landmark

        left = (lm[LEFT_IRIS_CENTER].x * w, lm[LEFT_IRIS_CENTER].y * h)
        right = (lm[RIGHT_IRIS_CENTER].x * w, lm[RIGHT_IRIS_CENTER].y * h)
        nose = (lm[NOSE_TIP].x * w, lm[NOSE_TIP].y * h)

        got = crop_via_rotation(img, left, right, nose)
        if got is None:
            stats["gate_rejected"] += 1
            stats["per_student"][student] = "gate_rejected"
            continue

        cv2.imwrite(str(out / f"{student}_L0.jpg"), got["left"], [cv2.IMWRITE_JPEG_QUALITY, 95])
        cv2.imwrite(str(out / f"{student}_R0.jpg"), got["right"], [cv2.IMWRITE_JPEG_QUALITY, 95])
        pair = cv2.hconcat([got["left"], got["right"]])
        cv2.imwrite(str(out / f"{student}_pair.jpg"), pair, [cv2.IMWRITE_JPEG_QUALITY, 95])

        ie = got["inter_eye_src"]
        stats["ok"] += 1
        stats["flipped"] += 1 if got["flipped"] else 0
        stats["inter_eye_src_min"] = ie if stats["inter_eye_src_min"] is None else min(stats["inter_eye_src_min"], ie)
        stats["inter_eye_src_max"] = ie if stats["inter_eye_src_max"] is None else max(stats["inter_eye_src_max"], ie)
        stats["per_student"][student] = {"ok": True, "inter_eye_src": round(ie, 1)}

    face_mesh.close()

    ok = sorted(k for k, v in stats["per_student"].items() if isinstance(v, dict))
    stats["missing"] = sorted(
        k for k, v in stats["per_student"].items() if not isinstance(v, dict)
    )
    stats["students_with_crops"] = ok

    with open(args.report, "w", encoding="utf-8") as f:
        json.dump(stats, f, indent=2)

    print(f"attempted      {stats['attempted']}")
    print(f"crops written  {stats['ok']} students ({stats['ok'] * 2} eye images)")
    print(f"no face        {stats['no_face']}")
    print(f"gate rejected  {stats['gate_rejected']}")
    if stats["missing"]:
        print(f"NOT USABLE     {', '.join(stats['missing'])}")
    if stats["inter_eye_src_min"] is not None:
        print(
            f"inter-eye px   {stats['inter_eye_src_min']:.0f} .. {stats['inter_eye_src_max']:.0f}"
        )
    print(f"out            {out}")
    print(f"report         {args.report}")


if __name__ == "__main__":
    main()