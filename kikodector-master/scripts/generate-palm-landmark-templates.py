#!/usr/bin/env python3
"""
Generate palm templates in MediaPipe LANDMARK-SPACE ratios.

This script is the data-side twin of src/utils/palmRecognitionBridge.ts
(extractPalmRatiosFromLandmarks). Both MUST extract the same 10 ratios in
the same order, using x/y-only distances:

  landmarks: 0=wrist, 5=indexMCP, 9=middleMCP, 13=ringMCP, 17=pinkyMCP,
             8=indexTip, 12=middleTip, 16=ringTip, 20=pinkyTip

  palmWidth   = d(5,17)          palmLength = d(0,9)
  idxLen      = d(5,8)           midLen     = d(9,12)
  ringLen     = d(13,16)         pkyLen     = d(17,20)

  [0] palmWidth / palmLength            [1] idxLen / palmLength
  [2] midLen / palmLength               [3] ringLen / palmLength
  [4] pkyLen / palmLength               [5] idxLen / midLen
  [6] ringLen / midLen                  [7] pkyLen / midLen
  [8] d(5,9) / palmWidth                [9] d(9,13) / palmWidth

Uses the SAME model file the app ships (android/app/src/main/assets/
hand_landmarker.task) so gallery and live captures share one detector.
"""

import argparse
import csv
import json
import re
import sys
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np

if sys.platform == 'win32':
    import io
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
    sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8', errors='replace')

WRIST, IDX_MCP, MID_MCP, RING_MCP, PKY_MCP = 0, 5, 9, 13, 17
IDX_TIP, MID_TIP, RING_TIP, PKY_TIP = 8, 12, 16, 20


def normalize_text(text: str) -> str:
    text = str(text).strip().lower()
    text = re.sub(r'\s+', ' ', text)
    return text


def load_roster(roster_path: Path):
    students = {}
    with open(roster_path, 'r', encoding='utf-8') as f:
        reader = csv.DictReader(f)
        for row in reader:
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
        normalized_last = normalize_text(last_part).replace(' ', '')
        candidates += [normalize_text(last_part), normalized_last]
    else:
        candidates.append(words[-1])
        if len(words) >= 2:
            candidates.append(' '.join(words[-2:]).replace(' ', ''))
    return list(dict.fromkeys(candidates))


def dist_xy(a, b) -> float:
    dx = a.x - b.x
    dy = a.y - b.y
    return float(np.sqrt(dx * dx + dy * dy))


def extract_landmark_ratios(hand_landmarks) -> list:
    wrist = hand_landmarks[WRIST]
    index_mcp = hand_landmarks[IDX_MCP]
    middle_mcp = hand_landmarks[MID_MCP]
    ring_mcp = hand_landmarks[RING_MCP]
    pinky_mcp = hand_landmarks[PKY_MCP]

    palm_width = dist_xy(index_mcp, pinky_mcp)
    palm_length = dist_xy(wrist, middle_mcp)

    index_length = dist_xy(index_mcp, hand_landmarks[IDX_TIP])
    middle_length = dist_xy(middle_mcp, hand_landmarks[MID_TIP])
    ring_length = dist_xy(ring_mcp, hand_landmarks[RING_TIP])
    pinky_length = dist_xy(pinky_mcp, hand_landmarks[PKY_TIP])

    def safe(num: float, den: float) -> float:
        return float(num / den if den > 1e-9 else 0.0)

    # Order MUST mirror palmRecognitionBridge.extractPalmRatiosFromLandmarks.
    return [
        safe(palm_width, palm_length),
        safe(index_length, palm_length),
        safe(middle_length, palm_length),
        safe(ring_length, palm_length),
        safe(pinky_length, palm_length),
        safe(index_length, middle_length),
        safe(ring_length, middle_length),
        safe(pinky_length, middle_length),
        safe(dist_xy(index_mcp, middle_mcp), palm_width),
        safe(dist_xy(middle_mcp, ring_mcp), palm_width),
    ]


def main():
    parser = argparse.ArgumentParser(
        description='Regenerate palm templates in MediaPipe landmark-space ratios'
    )
    parser.add_argument('--roster', default='./necessery/roster.csv')
    parser.add_argument('--images', default='./necessery/10-Betelgeuse palm-data')
    parser.add_argument('--model', default='./android/app/src/main/assets/hand_landmarker.task')
    parser.add_argument('--output', default='./assets/betelgeuse-palm-templates.json')
    args = parser.parse_args()

    for p in (args.roster, args.images, args.model):
        if not Path(p).exists():
            print(f'ERROR: not found: {p}')
            sys.exit(1)

    roster = load_roster(Path(args.roster))
    print(f'Roster: {len(roster)} students')

    image_map = {}
    for f in sorted(Path(args.images).iterdir()):
        if f.suffix.lower() in ('.jpg', '.jpeg', '.png', '.webp'):
            image_map[normalize_text(f.stem)] = f
    print(f'Images: {len(image_map)}')

    BaseOptions = mp.tasks.BaseOptions
    HandLandmarker = mp.tasks.vision.HandLandmarker
    HandLandmarkerOptions = mp.tasks.vision.HandLandmarkerOptions
    VisionRunningMode = mp.tasks.vision.RunningMode

    options = HandLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=args.model),
        running_mode=VisionRunningMode.IMAGE,
        num_hands=1,
        min_hand_detection_confidence=0.4,
        min_hand_presence_confidence=0.4,
        min_tracking_confidence=0.4,
    )

    matched, failed = {}, []
    with HandLandmarker.create_from_options(options) as landmarker:
        for lrn, student in roster.items():
            img_path = None
            for candidate in last_name_candidates(student['name']):
                if candidate in image_map:
                    img_path = image_map[candidate]
                    break

            if img_path is None:
                failed.append({'lrn': lrn, 'name': student['name'], 'reason': 'no matching image'})
                continue

            image = cv2.imread(str(img_path))
            if image is None:
                failed.append({'lrn': lrn, 'name': student['name'], 'reason': 'unreadable image'})
                continue

            rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
            mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
            result = landmarker.detect(mp_image)

            if not result.hand_landmarks:
                failed.append({'lrn': lrn, 'name': student['name'],
                               'reason': f'no hand detected in {img_path.name}'})
                continue

            ratios = extract_landmark_ratios(result.hand_landmarks[0])
            matched[lrn] = ratios
            print(f"[OK] {student['name']:<35} {img_path.name:<22} " +
                  ', '.join(f'{r:.3f}' for r in ratios))

    with open(args.output, 'w', encoding='utf-8') as f:
        json.dump(matched, f, indent=2)
    print(f"\nWrote {len(matched)} templates -> {args.output}")

    if failed:
        unmatched_path = args.output.replace('.json', '-failed.json')
        with open(unmatched_path, 'w', encoding='utf-8') as f:
            json.dump(failed, f, indent=2)
        print(f'{len(failed)} FAILED (see {unmatched_path}):')
        for entry in failed:
            print(f"  - {entry['name']}: {entry['reason']}")

    # Calibration report: impostor pairwise cosine distribution.
    if len(matched) >= 2:
        lrns = sorted(matched)
        vecs = np.array([matched[k] for k in lrns], dtype=np.float64)
        norms = np.linalg.norm(vecs, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        unit = vecs / norms
        sims = unit @ unit.T
        iu = np.triu_indices(len(lrns), k=1)
        pair = sims[iu]
        print(f'\nImpostor pairwise cosine ({len(pair)} pairs): '
              f'mean={pair.mean():.4f} sd={pair.std():.4f} '
              f'min={pair.min():.4f} max={pair.max():.4f}')
        per_ratio_min = vecs.min(axis=0)
        per_ratio_max = vecs.max(axis=0)
        print('Per-ratio observed ranges (for validator calibration):')
        for i in range(vecs.shape[1]):
            print(f'  [{i}] {per_ratio_min[i]:.3f} .. {per_ratio_max[i]:.3f}')


if __name__ == '__main__':
    main()
