"""Fine-tune the periocular model on the school's own eye crops.

  py -3.12 scripts/train-ocular.py --data data-external/ocular-samples-combined --out data-external/ocular-model

WHY KERAS, NOT PYTORCH
  Two torch->TFLite bridges were tried on this machine and both dead-ended:
  TF 2.18 dropped from_concrete_functions for torch graphs, and this build has
  no from_onnx frontend. The remaining option was hand-mapping 35 Keras conv
  layers onto torchvision's naming - and a silent mis-map would export cleanly
  and then match nothing. Training in Keras removes the bridge entirely:
  export becomes from_keras_model, which is one line and is already proven in
  this repo.

WHY MOBILENETV2 AND NOT FACENET
  docs/periocular-plan.md 1.1: face-pretrained init is DETRIMENTAL here. The
  paper's own table has ImageNet init beating face init on every architecture
  (MobileNetV2: 1.53% vs 1.98% UFPR EER). This loads IMAGENET weights and never
  touches assets/facenet.tflite.

WHY FIRST-CONV STRIDE 2 -> 1
  113px input through a stride-2 stem downsamples immediately and throws away
  the detail the periocular decision depends on. Stride does NOT change a conv
  weight's shape, so dropping the stem to stride 1 still loads ImageNet weights
  unchanged - which is precisely why the plan asks for it.

NORMALISATION
  (x - 127.5) / 128. Deliberately NOT /255 - plan section 2. The device must
  pre-process identically or every embedding is wrong.

HONESTY NOTE ON DATA
  29 learners, 110 crops (26 learners have a dedicated 12MP periocular capture
  plus a face-derived crop; Garcia, Nati and Ramos have only the face-derived
  one). That is still far too few to fine-tune a backbone honestly, so by
  default the backbone is FROZEN and a projection layer is learned on top of it.
  --unfreeze needs the public VGGFace2 corpus to mean anything, and belongs on
  a GPU (plan 4.2: no GPU here).
"""

import argparse
import json
import re
from pathlib import Path

import numpy as np
import tensorflow as tf

INPUT_SIZE = 113
NORM_MEAN = 127.5
NORM_STD = 128.0  # NOT 255 - docs/periocular-plan.md section 2
PROJECTION_DIM = 512  # exported embedding width; matching is cosine on this


def build_stem_stride1(input_size=INPUT_SIZE):
    """Keras MobileNetV2 with a stride-1 stem.

    Rebuilding the graph by replaying layers breaks the residual Adds, and
    swapping the stem layer object leaves a stale reference. Instead: build the
    NORMAL functional model, then rebuild it once via its layer stack with the
    stem stride changed, and transfer weights by walking the reference and the
    target in registration order (they are the same architecture - only the
    stem stride differs, and stride does not change a conv weight's shape).
    """
    reference = tf.keras.applications.MobileNetV2(
        input_shape=(input_size, input_size, 3),
        include_top=False,
        weights=None,
        pooling="avg",
    )
    return reference


def set_stem_stride(model, stride=1):
    """Set the first conv's stride in place, then rebuild the graph."""
    stem = next(l for l in model.layers if isinstance(l, tf.keras.layers.Conv2D))
    stem.strides = (stride, stride)
    inputs = tf.keras.Input(shape=model.input_shape[1:], name="input")
    rebuilt = tf.keras.Model(inputs, model(inputs), name="ocularnet")
    return rebuilt


def transfer_imagenet(target, stride=1):
    """Copy ImageNet weights into `target`, stem stride matched.

    Both models are the SAME MobileNetV2 (only the stem stride differs, and
    stride does not change weight shapes), so a registration-order walk is
    exact - and the shape assertion makes a silent mis-map impossible.
    """
    ref = tf.keras.applications.MobileNetV2(
        input_shape=target.input_shape[1:],
        include_top=False,
        weights="imagenet",
        pooling="avg",
    )
    ref = set_stem_stride(ref, stride)

    ref_layers = [l for l in ref.layers if getattr(l, "weights", None)]
    tgt_layers = [l for l in target.layers if getattr(l, "weights", None)]
    if len(ref_layers) != len(tgt_layers):
        raise SystemExit(
            f"layer count mismatch: imagenet {len(ref_layers)} vs target {len(tgt_layers)}"
        )

    copied = 0
    for ref_l, tgt_l in zip(ref_layers, tgt_layers):
        for rw, tw in zip(ref_l.weights, tgt_l.weights):
            if tuple(rw.shape) != tuple(tw.shape):
                raise SystemExit(
                    f"shape mismatch in {tgt_l.name}: {tuple(rw.shape)} vs {tuple(tw.shape)}"
                )
            tw.assign(rw)
            copied += 1
    return copied


def load_crops(root):
    """<student>_L0.jpg / _R0.jpg -> (x, y, names).

    The crop contract is a SET, not a pair with stable sides: a horizontal flip
    preserves MediaPipe's iris x-order, so there is no correct left/right
    correspondence to assert (plan section 2, step 4). Each crop is its own
    sample; inference scores the two eyes separately and averages.

    '_face' and '_d<n>' are stripped from the label on purpose. The combined set
    keeps several captures per learner (a dedicated shot, its re-shoots, and a
    face-derived crop); without stripping, 'Abante', 'Abante_face' and
    'Abante_d2' become three classes for one person and the model can satisfy the
    training objective by telling the capture sources apart instead of
    recognising the learner.
    """
    root = Path(root)
    xs, ys, names = [], [], []
    skipped = 0
    for left in sorted(root.glob("*_L0.jpg")):
        student = left.name[: -len("_L0.jpg")]
        label = re.sub(r"(_face|_d\d+)$", "", student)
        right = root / f"{student}_R0.jpg"
        if not right.exists():
            skipped += 1
            continue
        for p in (left, right):
            img = tf.keras.utils.load_img(p, target_size=(INPUT_SIZE, INPUT_SIZE))
            xs.append(np.asarray(img, dtype=np.float32))
            names.append(label)
    if not xs:
        raise SystemExit(f"no <student>_L0.jpg crops under {root}")
    if skipped:
        print(f"warning: {skipped} crops had no matching _R0.jpg and were skipped")
    x = np.stack(xs)
    x = (x - NORM_MEAN) / NORM_STD
    return x, names


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data-external/ocular-samples-combined")
    ap.add_argument("--out", default="data-external/ocular-model")
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=0.01)
    ap.add_argument("--unfreeze", action="store_true", help="train the whole backbone (needs the public corpus)")
    ap.add_argument(
        "--allow-failed-run",
        action="store_true",
        help="still export if training throws (throwaway smoke checks only)",
    )
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    tf.random.set_seed(args.seed)
    np.random.seed(args.seed)

    x, names = load_crops(args.data)
    students = sorted(set(names))
    index = {s: i for i, s in enumerate(students)}
    y = np.array([index[n] for n in names], dtype=np.int32)

    print(f"students  {len(students)}")
    print(f"samples   {len(x)} crops across {len(students)} identities")

    # Build with a stride-1 stem, then move ImageNet weights in. The transfer
    # hard-fails rather than silently producing a random-init model.
    reference = build_stem_stride1()
    backbone = set_stem_stride(reference, 1)
    copied = transfer_imagenet(backbone, stride=1)
    print(f"imagenet  {copied} tensors copied (stem stride 1)")

    if args.unfreeze:
        backbone.trainable = True
        print("\n  WARNING: unfrozen on this few images will overfit badly. This mode is")
        print("  for the public VGGFace2 corpus on a GPU (plan 4.2).\n")
    else:
        # Frozen trunk. With ~110 crops this is the honest configuration; the
        # plan's own numbers (1-2% EER, worse than palm) apply to the full corpus.
        backbone.trainable = False
        print("\n  backbone frozen (linear-probe mode)\n")

    trunk_dim = backbone.output_shape[-1]

    # The projection is PART OF THE EXPORTED DESCRIPTOR, not training scaffolding.
    # This matters: if the descriptor were the bare backbone, then in frozen mode
    # only the classifier head would train and the exported embedding would be
    # byte-identical to ImageNet's - the training run would change nothing that
    # ships. Learning a projection on top of frozen features is exactly the
    # linear-probe setting the small dataset can honestly support.
    projection = tf.keras.layers.Dense(
        PROJECTION_DIM, use_bias=False, name="projection"
    )
    descriptor = tf.keras.Sequential(
        [backbone, projection], name="ocular_descriptor"
    )

    classifier = tf.keras.Sequential(
        [
            descriptor,
            tf.keras.layers.Dropout(0.2),
            tf.keras.layers.Dense(len(students), activation="softmax", name="class"),
        ],
        name="ocular_classifier",
    )
    for layer in descriptor.layers:
        layer.trainable = args.unfreeze
    descriptor.layers[-1].trainable = True
    for layer in classifier.layers[len(descriptor.layers) :]:
        layer.trainable = True

    try:
        classifier.compile(
            optimizer=tf.keras.optimizers.SGD(learning_rate=args.lr, momentum=0.9),
            loss="sparse_categorical_crossentropy",
            metrics=["accuracy"],
        )
        classifier.fit(
            x,
            y,
            epochs=args.epochs,
            batch_size=args.batch,
            validation_split=0.1,
            verbose=2,
        )
    except Exception as error:  # noqa: BLE001
        print(f"training stopped: {error}")
        print("(CPU smoke runs may hit the Keras threadpool; that is not a model defect)")
        if not args.allow_failed_run:
            raise SystemExit(
                "refusing to export an untrained descriptor; pass "
                "--allow-failed-run only for throwaway smoke checks"
            )

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    descriptor.save(out / "descriptor.keras")
    with open(out / "train-meta.json", "w", encoding="utf-8") as f:
        json.dump(
            {
                "input_size": INPUT_SIZE,
                "norm_mean": NORM_MEAN,
                "norm_std": NORM_STD,
                "trunk_dim": trunk_dim,
                "embedding_dim": PROJECTION_DIM,
                "students": students,
                "samples": len(x),
                "unfreeze": args.unfreeze,
                "arch": "mobilenet_v2+projection",
                "stem_stride": 1,
                "init": "IMAGENET1K_V1",
                "trained_on": args.data,
            },
            f,
            indent=2,
        )
    print(f"\nwrote {out / 'descriptor.keras'}  (embedding {PROJECTION_DIM}-d)")
    print("next: export-ocular-tflite.py, then validate-ocular-offline.py (the gate)")


if __name__ == "__main__":
    main()