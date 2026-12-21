#!/usr/bin/env python3
"""Build palmnet-train-pack.zip for Google Colab training (docs/colab/palmnet_train.ipynb).

Packs ONLY what the trainer needs on a fresh machine:
  scripts/train-palmnet-v2.py                       the trainer (with Colab path fix)
  docs/palm-v2-eval/roster.csv                      29-student roster
  palm-data-new/                                    gallery photos (local ROI extraction)
  necessery/public-palm-cache.npz                   9,000 extracted Tongji ROIs / 600 ids (no BMPs needed)
  android/app/src/main/assets/hand_landmarker.task  MediaPipe model

NOT packed: node_modules, assets, the raw Tongji BMPs (600 MB) — the 9,000-ROI
cache replaces them (also written: an explicit necessery/public-palms/ dir
entry so --public-palm-dir resolves on Colab).

Also written: palmnet-pack/manifest.txt (packed path + byte size per file) and
a printed SHA-256 of the finished zip — verify it on the Colab side before
trusting a multi-hour train to the upload.

Usage:  py -3.12 scripts/build-colab-pack.py   ->  dist/palmnet-train-pack.zip
"""

import hashlib
import sys
import zipfile
from pathlib import Path

if sys.platform == 'win32':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'dist' / 'palmnet-train-pack.zip'

ITEMS = [
    ROOT / 'scripts' / 'train-palmnet-v2.py',
    ROOT / 'docs' / 'palm-v2-eval' / 'roster.csv',
    ROOT / 'necessery' / 'public-palm-cache.npz',
    ROOT / 'android' / 'app' / 'src' / 'main' / 'assets' / 'hand_landmarker.task',
]
DIRS = [ROOT / 'palm-data-new']


def main() -> int:
    OUT.parent.mkdir(exist_ok=True)
    if OUT.exists():
        OUT.unlink()
    n = 0
    manifest: list[str] = []
    with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for f in ITEMS:
            if not f.exists():
                print(f'MISSING: {f.relative_to(ROOT)}')
                return 2
            arc = f'palmnet-pack/{f.relative_to(ROOT)}'
            z.write(f, arc)
            manifest.append(f'{arc}  {f.stat().st_size}')
            n += 1
        # Explicit dir entry so --public-palm-dir resolves on Colab even
        # though the BMP sources are NOT packed (the cache replaces them).
        z.writestr(zipfile.ZipInfo('palmnet-pack/necessery/public-palms/'), b'')
        for d in DIRS:
            if not d.exists():
                print(f'MISSING DIR: {d.relative_to(ROOT)} — pack would ship without it')
                return 2
            for f in sorted(d.rglob('*')):
                if f.is_file():
                    arc = f'palmnet-pack/{f.relative_to(ROOT)}'
                    z.write(f, arc)
                    manifest.append(f'{arc}  {f.stat().st_size}')
                    n += 1
        z.writestr('palmnet-pack/manifest.txt', '\n'.join(manifest) + '\n')
    size = OUT.stat().st_size / 1048576
    sha = hashlib.sha256(OUT.read_bytes()).hexdigest()
    print(f'Wrote {OUT} ({size:.0f} MB, {n} files + manifest)')
    print(f'SHA-256: {sha}')
    print('Upload it in docs/colab/palmnet_train.ipynb cell 1 (verify the hash there).')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
