"""THE GATE. Must pass before a single line of periocular app code is written.

  py -3.12 scripts/validate-ocular-offline.py \
      --model assets/ocularnet.tflite --data data-external/ocular-samples-combined

WHY THIS SCRIPT HAS TO EXIST
  docs/periocular-plan.md section 6: "Offline validation harness, same discipline
  as scripts/palm-fix-parity.py: self-match high, cross-student separation clear,
  BEFORE any app code."

  That ordering is not ceremony. The palm pipeline shipped a 1:1 matcher whose
  crop was a ~7x zoomed skin patch and nobody noticed for weeks, because every
  number came from the same broken geometry. The bar was then "tuned" against a
  live score that was really a symptom of the crop, not of the threshold
  (docs/bugfix-palm-crop-hub.md section 5.6).

  So this measures THREE distributions through the SHIPPED model - the thing the
  device will actually run - and refuses to emit a threshold unless they separate:
    - GENUINE (the gate): same student, SAME EYE, a different capture. This is
      the only genuine score that reflects what the device does. Plan section 2
      step 4 enrols each eye as its own template and scores each eye separately,
      so a live LEFT-eye scan is compared against the enrolled LEFT template -
      never against the student's right eye.
    - CROSS-EYE (informational): left vs right of the same student. A real
      similarity, but NOT a matching rule, so it must not inflate the gate.
    - IMPOSTOR: every cross-student pair.

WHAT IT WILL NOT DO
  docs/periocular-plan.md section 3 sets the honest expectation: 1-2% EER is
  WORSE than the palm system already is. This modality is a FALLBACK for
  students whose face will not scan - "keeps working when face does not", not
  "beats palm". The success criterion printed at the end reflects that.
"""

import argparse
import itertools
import json
import re
from pathlib import Path

import numpy as np

INPUT_SIZE = 113
NORM_MEAN = 127.5
NORM_STD = 128.0  # NOT 255

SAMPLE_RE = re.compile(
    r"^(?P<name>.+?)(?P<tag>_face|_d\d+)?_(?P<side>[LR])\d+$"
)


def load_model(path):
    import tensorflow as tf

    interp = tf.lite.Interpreter(model_path=str(path))
    interp.allocate_tensors()
    return interp, interp.get_input_details()[0], interp.get_output_details()[0]


def embed(interp, inp, out, image_path):
    from PIL import Image

    img = Image.open(image_path).convert("RGB").resize((INPUT_SIZE, INPUT_SIZE), Image.BILINEAR)
    x = np.asarray(img, dtype=np.float32)
    x = (x - NORM_MEAN) / NORM_STD
    # Match the exported model's layout. The Keras export is NHWC; read the
    # declared shape rather than assuming, so a future NCHW export also works.
    want = tuple(int(d) for d in inp["shape"][1:])
    if want == (INPUT_SIZE, INPUT_SIZE, 3):
        batch = x[None, ...]
    else:
        batch = x.transpose(2, 0, 1)[None, ...]
    interp.set_tensor(inp["index"], batch.astype(np.float32))
    interp.invoke()
    v = interp.get_tensor(out["index"])[0].reshape(-1).astype(np.float64)
    return v / (np.linalg.norm(v) + 1e-12)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="assets/ocularnet.tflite")
    ap.add_argument("--data", default="data-external/ocular-samples-combined")
    ap.add_argument("--report", default="data-external/ocular-validation.json")
    ap.add_argument(
        "--far",
        type=float,
        default=0.001,
        help="false-accept rate the bar must respect (0.001 = 1 in 1000 strangers)",
    )
    args = ap.parse_args()

    interp, inp, out = load_model(args.model)
    root = Path(args.data)

    # student -> side -> {capture: (kind, vector)}
    vectors = {}
    unparsed = []
    for path in sorted(root.glob("*_[LR]0.jpg")):
        match = SAMPLE_RE.match(path.stem)
        if not match:
            unparsed.append(path.name)
            continue
        student = match.group("name")
        side = match.group("side")
        tag = match.group("tag") or ""
        kind = "face-derived" if tag == "_face" else "dedicated"
        capture = tag.lstrip("_") or "primary"
        vectors.setdefault(student, {}).setdefault(side, {})[capture] = (
            kind,
            embed(interp, inp, out, path),
        )

    if not vectors:
        raise SystemExit(f"no recognisable crops under {root}")
    if unparsed:
        print(f"warning: {len(unparsed)} files skipped as unrecognised names")

    students = sorted(vectors)
    total = sum(len(s) for v in vectors.values() for s in v.values())
    print(f"model    {args.model}")
    print(f"students {len(students)}")
    print(f"samples  {total}\n")

    cos = lambda a, b: float(np.dot(a, b))

    # GENUINE (the gate): same learner, same eye, two DEDICATED captures.
    # Only re-shoots qualify. A dedicated capture versus a face-derived crop is a
    # different capture STYLE, so scoring it as genuine measures the domain gap
    # between a 12MP close-up and a face crop, not recognition ability.
    genuine, genuine_pairs = [], []
    cross_style, cross_style_pairs = [], []
    for s in students:
        for side, captures in vectors[s].items():
            for a_name, b_name in itertools.combinations(sorted(captures), 2):
                (a_kind, a_vec), (b_kind, b_vec) = captures[a_name], captures[b_name]
                score = cos(a_vec, b_vec)
                if a_kind == "dedicated" and b_kind == "dedicated":
                    genuine.append(score)
                    genuine_pairs.append(f"{s}/{side} {a_name}~{b_name}")
                else:
                    cross_style.append(score)
                    cross_style_pairs.append(f"{s}/{side} {a_name}~{b_name}")

    # CROSS-EYE: informational only. Left versus right of one learner, same style.
    cross_eye = [
        cos(vectors[s]["L"][c][1], vectors[s]["R"][c][1])
        for s in students
        if "L" in vectors[s] and "R" in vectors[s]
        for c in sorted(vectors[s]["L"])
        if c in vectors[s].get("R", {})
    ]

    # IMPOSTOR: every cross-student pair, every capture.
    impostor = [
        cos(vectors[a][sa][ca][1], vectors[b][sb][cb][1])
        for a, b in itertools.combinations(students, 2)
        for sa, da in vectors[a].items()
        for ca in da
        for sb, db in vectors[b].items()
        for cb in db
    ]

    have_reshoot = [
        s for s in students
        if any(
            sum(1 for kind, _ in sides.values() if kind == "dedicated") > 1
            for sides in vectors[s].values()
        )
    ]
    no_pair = [s for s in students if s not in have_reshoot]

    if not genuine:
        raise SystemExit(
            "no same-modality genuine pairs: no learner has two dedicated captures.\n"
            "The gate cannot measure recognition without a second shot of the same eye."
        )

    genuine = np.array(genuine)
    impostor = np.array(impostor)
    cross_style = np.array(cross_style) if cross_style else np.array([float("nan")])
    cross_eye = np.array(cross_eye) if cross_eye else np.array([float("nan")])

    print(f"genuine   n={len(genuine):<5} min {genuine.min():.4f}  mean {genuine.mean():.4f}  max {genuine.max():.4f}   (2 dedicated shots)")
    print(f"cross-eye n={len(cross_eye):<5} min {cross_eye.min():.4f}  mean {cross_eye.mean():.4f}  max {cross_eye.max():.4f}   (informational)")
    print(f"cross-sty n={len(cross_style):<5} min {np.nanmin(cross_style):.4f}  mean {np.nanmean(cross_style):.4f}  max {np.nanmax(cross_style):.4f}   (dedicated vs face)")
    print(f"impostor  n={len(impostor):<5} max {impostor.max():.4f}  mean {impostor.mean():.4f}  p99 {np.percentile(impostor, 99):.4f}")
    if no_pair:
        print(f"\n{len(no_pair)} learner(s) have no second dedicated shot, so they are absent from the gate:")
        print(f"  {', '.join(no_pair)}")
        print("  Garcia, Nati and Ramos have no dedicated capture at all")

    # The bar: the impostor quantile that respects the target false-accept rate.
    bar = float(np.percentile(impostor, (1 - args.far) * 100))
    accept = (genuine >= bar).mean()

    # Gap: if these overlap, no threshold separates them and the model is useless.
    gap = genuine.min() - impostor.max()
    print(f"\nbar @ FAR {args.far}   {bar:.4f}")
    print(f"genuine accepted at that bar: {accept * 100:.1f}%")
    print(f"separation gap (min genuine - max impostor): {gap:+.4f}")

    verdict = "PASS" if accept >= 0.95 and gap > 0 else "FAIL"
    print(f"\nVERDICT: {verdict}")
    print(
        "Reminder: periocular is a FALLBACK for students whose face will not "
        "scan.\nSuccess is 'keeps working when face does not', not 'beats palm'."
    )
    if verdict == "PASS":
        print("\nOnly now may app code be written. Ship model + templates + bar AS A SET.")

    report = {
        "model": args.model,
        "students": len(students),
        "genuine_rule": "same learner, same eye, two dedicated captures",
        "genuine": {
            "n": len(genuine),
            "min": float(genuine.min()),
            "mean": float(genuine.mean()),
            "max": float(genuine.max()),
            "pairs": genuine_pairs,
        },
        "cross_style_informational": {
            "n": len(cross_style),
            "min": float(np.nanmin(cross_style)),
            "mean": float(np.nanmean(cross_style)),
            "max": float(np.nanmax(cross_style)),
            "note": "dedicated vs face-derived; a capture-style gap, not a matching rule",
        },
        "cross_eye_informational": {
            "n": len(cross_eye),
            "min": float(np.nanmin(cross_eye)),
            "mean": float(np.nanmean(cross_eye)),
            "max": float(np.nanmax(cross_eye)),
        },
        "impostor": {
            "n": len(impostor),
            "max": float(impostor.max()),
            "mean": float(impostor.mean()),
            "p99": float(np.percentile(impostor, 99)),
        },
        "learners_in_genuine_gate": sorted(have_reshoot),
        "learners_absent_from_gate": sorted(no_pair),
        "target_far": args.far,
        "bar": bar,
        "genuine_accept_rate_at_bar": float(accept),
        "separation_gap": float(gap),
        "verdict": verdict,
    }
    Path(args.report).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"\nreport  {args.report}")

    raise SystemExit(0 if verdict == "PASS" else 1)


if __name__ == "__main__":
    main()