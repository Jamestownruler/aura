"""Export the trained periocular descriptor to a float32 TFLite file.

  py -3.12 scripts/export-ocular-tflite.py --model data-external/ocular-model/descriptor.keras

THE EXPORT RULES, EACH LEARNED THE HARD WAY
  docs/palm-v2-plan.md:104-105 records two separate TFLite failures in this
  project's history:
    1. from_keras_model() with a concrete function can hard-abort ("missing
       attribute 'value'").
    2. Dynamic-range QUANTIZATION silently corrupts the embedding function - the
       cosine between eager and quantized was 0.02. So: float32, NO
       quantization, builtin ops only.

THE MODEL IS A DESCRIPTOR, NOT A CLASSIFIER
  Inference needs the 1280-d GAP embedding, because matching happens by cosine
  between descriptors - there is no fixed class list at inference time. The
  training head is NOT exported. Two eyes are scored separately and averaged at
  inference (plan section 2).
"""

import argparse
import json
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

import numpy as np
import tensorflow as tf

INPUT_SIZE = 113


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="data-external/ocular-model/descriptor.keras")
    ap.add_argument("--out", default="assets/ocularnet.tflite")
    args = ap.parse_args()

    model = tf.keras.models.load_model(args.model, compile=False)
    dummy = tf.zeros((1, INPUT_SIZE, INPUT_SIZE, 3), dtype=tf.float32)
    model(dummy)  # build before convert

    converter = tf.lite.TFLiteConverter.from_keras_model(model)
    converter.optimizations = []  # NO dynamic-range quantization - see docstring
    converter.target_spec.supported_ops = [tf.lite.OpsSet.TFLITE_BUILTINS]
    converter.inference_input_type = tf.float32
    converter.inference_output_type = tf.float32
    tflite_bytes = converter.convert()

    # The parity assertion: if the exported embedding drifts from eager, every
    # calibrated threshold is wrong. Fail the build instead of shipping it.
    interp = tf.lite.Interpreter(model_content=tflite_bytes)
    interp.allocate_tensors()
    inp = interp.get_input_details()[0]
    out = interp.get_output_details()[0]

    rng = np.random.default_rng(0)
    worst = 1.0
    for _ in range(5):
        # NHWC to match the Keras export; read the declared shape rather than
        # assuming, so a layout change cannot make this check vacuously pass.
        if tuple(int(d) for d in inp["shape"][1:]) == (INPUT_SIZE, INPUT_SIZE, 3):
            tfl_in = rng.standard_normal((1, INPUT_SIZE, INPUT_SIZE, 3)).astype(np.float32)
        else:
            tfl_in = rng.standard_normal((1, 3, INPUT_SIZE, INPUT_SIZE)).astype(np.float32)
        interp.set_tensor(inp["index"], tfl_in)
        interp.invoke()
        tfl = interp.get_tensor(out["index"])[0].reshape(-1)
        ref = model(tfl_in, training=False).numpy().reshape(-1)
        cos = float(np.dot(tfl, ref) / (np.linalg.norm(tfl) * np.linalg.norm(ref) + 1e-9))
        worst = min(worst, cos)

    print(f"eager<->tflite cosine, worst of 5: {worst:.6f}")
    if worst < 0.999:
        raise SystemExit(
            f"FAILED: tflite embedding drifted from eager (cos {worst:.6f}). "
            "Do not ship - the bar was calibrated on eager."
        )

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(tflite_bytes)
    print(f"wrote {out_path}  ({len(tflite_bytes) / 1e6:.2f} MB, float32, no quantization)")

    meta = {
        "input_size": INPUT_SIZE,
        "layout": "NHWC",
        "norm_mean": 127.5,
        "norm_std": 128.0,
        "precision": "float32",
        "quantized": False,
        "descriptor": True,
        "eager_tflite_cosine_worst": worst,
    }
    meta_path = out_path.with_suffix(".json")
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"wrote {meta_path}")
    print("\nnext: py -3.12 scripts/validate-ocular-offline.py --model " + str(out_path))


if __name__ == "__main__":
    main()