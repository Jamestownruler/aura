"""Combine the periocular capture sources into one training set.

  py -3.12 scripts/build-ocular-combined.py

SOURCES
    - data-external/ocular-samples-dedicated  <- 10-Betelgeuse's OWN periocular
      captures. Close-up, 12MP, inter-eye 216-1891px. The data the modality was
      designed for.
    - data-external/ocular-samples-from-faces <- crops derived from the general
      face photos, for learners never photographed for periocular work.

OUTPUT NAMING - RETRIES ARE KEPT, NOT COLLAPSED
    <Learner>_L0.jpg        dedicated, shot 1
    <Learner>_d2_L0.jpg     dedicated, shot 2   (a second real capture)
    <Learner>_d3_L0.jpg     dedicated, shot 3
    <Learner>_face_L0.jpg   derived from a face photo

    An earlier version reduced each learner to one crop per eye and DISCARDED the
    re-shoots (Abante_PR-2, Gaitan_PR-3, ...). Eight learners have two or three
    dedicated shots, and those re-shoots are the ONLY same-modality genuine pairs
    that exist: same eye, same camera, different moment. Without them the gate can
    only compare a 12MP close-up against a face crop, which measures the domain
    gap between two capture styles rather than whether the model recognises a
    person. That is why the first Kaggle run reported a -0.42 separation gap.

CLASS LABELS COME FROM THE ROSTER, NOT THE FILENAMES
    The sources disagree on spelling and spacing, which would silently split one
    person into two classes:
        dedicated: Abante_PR, Abante_PR-2, DeGalicia-PR, DeLara, SanGaspar,
                   Pakinggan, Caguimbal_PR_
        face set:  Abante, De Galicia, De Lara, San Gaspar, Pakingan
    Every name is resolved to docs/palm-v2-eval/roster.csv, and Pakinggan is a
    confirmed typo for Pakingan.
"""

import csv
import json
import re
import shutil
from pathlib import Path

DEDICATED = Path("data-external/ocular-samples-dedicated")
FROM_FACES = Path("data-external/ocular-samples-from-faces")
OUT = Path("data-external/ocular-samples-combined")
REPORT = Path("data-external/ocular-combined-report.json")
ROSTER = Path("docs/palm-v2-eval/roster.csv")

ALIASES = {"pakinggan": "pakingan"}  # confirmed, not fuzzy-matched
SIDE_TOKEN = re.compile(r"_[LR]\d+$")
SHOT_TOKEN = re.compile(r"[-_](\d+)$")
MARKER = re.compile(r"(pr|po|pe|peri|ocular)$")
SIDES = ("L", "R")


def canon(name):
    return re.sub(r"[^a-z0-9]", "", SIDE_TOKEN.sub("", name).lower())


def strip_marker(name):
    """'DeGalicia_PR-2' -> 'degalicia'. Drop capture markers and re-shoot numbers."""
    key = canon(name)
    while True:
        stripped = re.sub(r"(pr|po|pe|peri|ocular)\d*$", "", key)
        if stripped == key:
            return key
        key = stripped


def shot_of(stem):
    """Re-shoot number. 'Docdocil_PR-2' -> 2, 'Abante_PR' -> 1."""
    match = SHOT_TOKEN.search(SIDE_TOKEN.sub("", stem))
    return int(match.group(1)) if match else 1


def load_roster():
    with ROSTER.open(newline="", encoding="utf-8") as fh:
        return sorted({row["name"].split(",")[0].strip() for row in csv.DictReader(fh)})


def index_source(root):
    """student_key -> side -> {shot: path}."""
    found = {}
    for path in sorted(root.glob("*_[LR]0.jpg")):
        key = strip_marker(path.stem)
        side = re.search(r"_([LR])\d+$", path.stem).group(1)
        found.setdefault(key, {}).setdefault(side, {})[shot_of(path.stem)] = path
    return found


def remap(index, by_key, unmatched):
    """Re-key a source index by canonical roster key.

    Source keys and roster keys do not always agree (the only dedicated capture
    for Pakingan is filed as 'Pakinggan'), so both indexes must be translated
    through the SAME alias table before they are compared. Looking roster keys up
    directly in an un-translated index silently drops that learner.
    """
    out = {}
    for key, sides in index.items():
        name = by_key.get(key)
        if name is None:
            unmatched.append(key)
            continue
        out[strip_marker(name)] = sides
    return out


def main():
    for path in (DEDICATED, FROM_FACES, ROSTER):
        if not path.exists():
            raise SystemExit(f"missing required input: {path}")

    roster = load_roster()
    by_key = {strip_marker(n): n for n in roster}
    for alias, real in ALIASES.items():
        by_key.setdefault(alias, by_key.get(strip_marker(real), real))

    unmatched = []
    dedicated = remap(index_source(DEDICATED), by_key, unmatched)
    faces = remap(index_source(FROM_FACES), by_key, unmatched)

    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)

    def stem(student, tag, side):
        return f"{student}{tag}_{side}0.jpg"

    manifest, missing = [], []
    for student in roster:
        key = strip_marker(student)

        shots = dedicated.get(key, {})
        ordered = sorted({s for side in shots.values() for s in side})
        for side in SIDES:
            for position, shot in enumerate(ordered, start=1):
                src = shots.get(side, {}).get(shot)
                if src is None:
                    missing.append(f"{student} shot{shot}/{side}")
                    continue
                tag = "" if position == 1 else f"_d{position}"
                shutil.copy2(src, OUT / stem(student, tag, side))
                manifest.append({
                    "student": student, "kind": "dedicated",
                    "shot": shot, "position": position, "side": side,
                })

        for side in SIDES:
            src = faces.get(key, {}).get(side, {}).get(1)
            if src is not None:
                shutil.copy2(src, OUT / stem(student, "_face", side))
                manifest.append({
                    "student": student, "kind": "face-derived",
                    "shot": 1, "position": 1, "side": side,
                })

    def students(kind):
        return sorted({m["student"] for m in manifest if m["kind"] == kind})

    ded, face = students("dedicated"), students("face-derived")
    multi = sorted({
        m["student"] for m in manifest
        if m["kind"] == "dedicated" and any(
            x["student"] == m["student"] and x["kind"] == "dedicated" and x["position"] > 1
            for x in manifest
        )
    })

    report = {
        "roster_size": len(roster),
        "students_covered": len({m["student"] for m in manifest}),
        "with_dedicated": ded,
        "face_derived_only": sorted(set(face) - set(ded)),
        "with_multiple_dedicated_shots": multi,
        "images_written": len(list(OUT.glob("*_[LR]0.jpg"))),
        "missing": missing,
        "manifest": manifest,
    }
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print(f"roster                    {len(roster)}")
    print(f"students covered          {report['students_covered']}")
    print(f"with dedicated capture    {len(ded)}")
    print(f"face-derived only         {len(report['face_derived_only'])}  ({', '.join(report['face_derived_only']) or 'none'})")
    print(f"with 2+ dedicated shots   {len(multi)}  ({', '.join(multi)})")
    print(f"images written            {report['images_written']}")
    if unmatched:
        print(f"unmatched source keys     {sorted(set(unmatched))}")
    if missing:
        print(f"missing                   {missing}")
    print(f"out                       {OUT}")


if __name__ == "__main__":
    main()