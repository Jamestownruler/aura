# Periocular / ocular recognition — plan (foundation, 2026-09-22)

Status: **FOUNDATION ONLY — no model, no app code.** This doc records the
research findings and the decisions taken *before* the student images arrive,
so the week after next is spent training rather than re-deciding. Nothing here
is validated on real classroom data yet.

Goal: a third biometric modality that covers the case face and palm miss —
masks, hair, a raised hand, a child who cannot present a palm. **Not** a more
accurate replacement for either.

---

## 1. Two corrections to earlier advice

Both came from reading the full paper (`arxiv.org/html/2510.26294`) rather than
the abstract. Recorded because the earlier claims were wrong and would have
cost a week.

### 1.1 Face-pretrained initialisation is DETRIMENTAL, not best

Earlier advice in this repo's discussion was to reuse `assets/facenet.tflite`'s
Inception-ResNet family as the starting point. The paper tested exactly this:

> "It may be intuitive to assume that fine-tuning face recognition networks for
> the ocular modality would be the best option, since face images already
> contain the ocular region. However, this is seen to be **detrimental**. One
> possible explanation would be that face networks may be too specialised
> already for the full-face." — §5

Measured (UFPR, EER %, lower is better), Table 3:

| Backbone | Scratch | **ImageNet** | Face-init |
| --- | --- | --- | --- |
| SqueezeNet | 2.57 | **2.13** | 3.05 |
| MobileNetv2 | 1.98 | **1.53** | 1.98 |
| ResNet50 | 2.00 | **1.47** | 1.94 |

**ImageNet init wins on every architecture.** So: do NOT fine-tune from
`facenet.tflite`. Start from ImageNet weights. This also means the model is
*not* in the facenet family, so the "minimal change" argument for reusing that
pipeline is weaker — but the TFLite runtime and cosine-matching machinery still
carry over unchanged.

### 1.2 No code or weights are published

No repository link on the abstract page or in the HTML body; the paper's
implementation is MATLAB (r2024b). There is **no downloadable periocular
model**. Path A (fine-tune) is therefore not a choice between options — it is
the only route, and the training code must be written from the paper's prose
specification.

---

## 2. The pinned recipe

From §2.1–2.3. This is the contract the trainer and the device must both
satisfy.

**Crop geometry** (implemented + tested: `scripts/periocular-crop-geometry.js`):

1. Align so the two **eye centres are horizontal**.
2. Scale so **inter-eye distance == 113 px** (scale BY inter-eye, not by a
   fraction of face width).
3. Crop **two 113×113 patches**, one centred on each eye.
4. **Flip left eyes** so both eyes are one identity (221 crops/identity avg).
5. Frontality gate: **< 40% of inter-eye distance**.
6. Reject source inter-eye distance **≪ 50 px** (upsampling artefacts).

Two of these were **measured, not read literally**, and both readings differed
from the obvious one:

**Step 5 is a YAW gate, not a pitch gate.** The paper says "the distance between
the centre of the eyes and the vertical of the nose". `scripts/diag-frontality-gate.py`
tested four readings over 268 real VGGFace2 faces:

| Reading | Median | Retained @0.4 |
| --- | --- | --- |
| A vertical → nose **tip** | 0.551 | **6.3%** |
| **B horizontal → nose tip (yaw)** | **0.221** | **76.5%** |
| C → nose vertical axis | 0.136 | 99.6% |
| D horizontal → subnasale | 0.145 | 98.1% |

An earlier draft used A and rejected **87%** of faces, including frontal ones.
B is a yaw proxy and is the reading consistent with the paper's ~30% retention.
C/D gate almost nothing. **B is implemented.** B at 76.5% is looser than the
paper's ~30% — expected, since VGG2 is already loosely cropped and largely
frontal. Do not tighten it to hit a retention number.

**Step 4 makes the contract an unordered SET.** Measured on 42 real faces
(`scripts/probe-left-eye-tracking.py`): MediaPipe's iris indices are **image-side**
labels — a horizontal flip *preserves* their x-order (0/86 inversions), so index
468 always names whichever eye is left-of-frame, which on a mirrored selfie frame
is the physical right eye. A stable **per-side** correspondence is therefore not
achievable, and asserting one asserts something false.

What is asserted instead: the crop **set** is selfie-flip invariant — **84/86
faces**, median |diff| 6.8. That matches the paper's own protocol ("both eyes
are then treated as the same identity", scores averaged). Treat the two crops as
a pair; do not rely on which is "left".

**Input**: 113×113, achieved by changing the first conv stride **2 → 1** so
ImageNet weights load unchanged.

**Normalisation**: `(x − 127.5) / 128` — *not* `/255`.

**Training**: cross-entropy, 8631 classes, SGDM batch=128, lr 0.01 → 0.005 →
0.001 → 0.0001 on val plateau, 2% per-user val split.

**Inference**: descriptors from Global Average Pooling (the layer before the
classification head). Left and right eye scored **separately, then averaged**.

**Matching**: χ² distance **beat cosine in every comparison** (§3, §4), by
0.1–1% EER. Our palm and face matchers both use cosine. Deviation to note; with
29 students we calibrate our own bar anyway, but if separation is marginal,
χ² is the first thing to try.

### 2.1 Our deliberate deviation: the landmark source

The paper crops using VGG's offline face annotations. We use **MediaPipe
FaceMesh refined landmarks** (iris indices 468–477, nose tip 1) — offline, on
device, no new native module. This is the ONE place our pipeline differs from
the paper, and it is forced by the requirement that cropping happens on the
tablet at inference time.

Mirroring is the sharp edge here and it is unit-tested rather than assumed: a
kiosk front camera is a selfie camera, so **every live capture arrives
mirrored**. The mirror decision is made from source x-ordering *before* the
levelling rotation, because that rotation is ambiguous by 180° — mirroring
cannot be recovered after it. This is exactly the class of defect the palm crop
bug was (an obvious thing assumed rather than asserted), so
`scripts/periocular-crop-geometry.test.js` covers it explicitly.

---

## 3. Reported performance, and what it means for us

| Condition | Periocular EER | Full-face EER, same data |
| --- | --- | --- |
| UFPR-Periocular (guided mobile selfie) | **1.41–1.53%** (MB2/R50, ImageNet) | — |
| VGGFace2-Pose (uncontrolled, in-the-wild) | **9–15%** | 3–6% |

Best fused (MB2+R50, ImageNet): **1.27%**.

**Read this honestly: 1–2% EER is WORSE than our palm system already is.**
Palm measured impostor max +0.583 against a 0.60 bar — sub-1% FAR. Periocular
will not be our most accurate modality, and in uncontrolled conditions it is an
order of magnitude off our palm bar.

Its value is entirely conditional: the 1–2% comes from the *guided* capture
condition, where the subject places their eyes in an on-screen region. The
8-point gap between the two rows is acquisition protocol, not model quality. So:

- **The eye-alignment guide is not optional polish — it is most of the accuracy.**
  The kiosk already draws a targeting overlay; a second eye-alignment guide is
  cheap and it is where the numbers come from.
- The 29-student bar must be set from **our own measured impostor
  distribution**, never from a published EER.
- Success criterion is "keeps working when face does not", not "beats palm".

---

## 4. Open blockers (decide before the images arrive)

1. **Training data — RESOLVED.** Oxford's VGGFace2 links are dead, but
   HuggingFace hosts ungated mirrors that need no account. Chosen:
   `chronopt-research/cropped-vggface2-224`, already face-cropped, sharded so a
   subset suffices. Shard 0 downloaded (459.9 MB, 215 identities). Grab more
   shards only if the offline numbers justify it.
   **Licence: SETTLED (2026-09-22, group decision).** The corpus is
   non-commercial / research only. Confirmed with the group that this project
   is not sold commercially, so the restriction is satisfied. Re-opening this
   requires the project's distribution model to change.
   The files stay gitignored regardless — 480 MB/shard and third-party data has
   no business in this history.
   UFPR-Periocular (the paper's eval set) is not freely available — we validate
   on our own students instead.
2. **No GPU on this machine** (`torch 2.13.0+cpu`, `cuda False`). Full VGG2
   training is not happening here. Fine-tuning a pretrained backbone on a
   subset is feasible but slow — plan for hours, not minutes, and confirm
   whether the group has a GPU box. **This is the only remaining blocker.**
3. **Model size / latency.** ResNet50 is 25.6M params; MobileNetv2 is 3.5M and
   scores 1.49% vs 1.47% — statistically a wash. **MobileNetv2 is the better
   tablet choice** and is the default unless measurement says otherwise.
   CPU timing not yet measured.

---

## 5. Toolchain verified present

`torch 2.13.0+cpu` · `torchvision 0.28.0+cpu` · `mediapipe 0.10.14` ·
`tensorflow 2.18.1` · `onnxruntime 1.29.0` · Python 3.12.
On device: `react-native-fast-tflite`, already used by FaceNet and PalmNet.

---

## 6. Order of work

**Done (no images needed):**
- [x] Crop geometry implemented and pinned — `scripts/periocular-crop-geometry.js`
- [x] Geometry regression test, 17/17 — `scripts/periocular-crop-geometry.test.js`
- [x] **Training data sourced**: VGGFace2 shard 0, 459.9 MB,
      `data-external/vggface2/` (gitignored). 78,472 rows, **215 identities**,
      ~365 images each, all 224×224, 25/25 decode. Verified by
      `scripts/verify-vggface2-shard.py`. NOT committed — the mirrors are
      non-commercial and the files are 480 MB/shard.
- [x] **Crop pipeline on real images**: `scripts/build-ocular-crops.py`
      (FaceMesh → pinned geometry → two 113×113 crops). 148/200 faces crop
      successfully.
- [x] **Real-image crop assertions**, 4/4 — `scripts/verify-ocular-crops.py`:
      shape, analytic centring, empirical centring, selfie-mirror invariance.
- [x] **Trainer/device parity** — `scripts/check-ocular-parity.py` drives the JS
      module (the device contract) over 44 real landmark sets and compares to
      the Python trainer: worst coordinate mismatch **1.4e-14 px**, flags 0/44
      mismatched. This is the check whose absence produced the palm crop bug.

**Blocked:**
- [ ] Confirm GPU availability (no CUDA on this box: `torch 2.13.0+cpu`)
- [ ] Fine-tune MobileNetv2 (ImageNet init, 113×113, stride 2→1, CE)
- [ ] Export to TFLite; measure CPU latency and model size
- [ ] Offline validation harness, same discipline as `scripts/palm-fix-parity.py`:
      self-match high, cross-student separation clear, **before** any app code

**After a model exists:**
- [ ] `src/features/biometrics/periocular/` mirroring the palm layout
- [ ] `Biometric` union gains `'eye'`; `students.eye_vault` in migration **v7**
      (`DB_VERSION` bumped in the SAME commit as its block — the v1→v2 split
      in `bugfix-round-2.md` is why)
- [ ] Eye-alignment guide in the capture overlay (§3 — this is the accuracy)
- [ ] Tombstone filter (B7) extends to the new vault
- [ ] Logcat: both scores on every check-in; accept if either clears its bar

---

## 7. Reference

Alonso-Fernandez, Hernandez-Diaz, Buades, Bigun. *Leveraging Large-Scale Face
Datasets for Deep Periocular Recognition via Ocular Cropping.* IWAIPR 2025.
`arXiv:2510.26294`. Related: `arXiv:2510.26282` (same authors, SqueezeNet /
MobileNetv2 / ResNet50 on UBIPr).
