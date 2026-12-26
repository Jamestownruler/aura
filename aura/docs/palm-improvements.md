# Palm Detection & Recognition Improvements (No New Images)

Actionable improvements to the palm pipeline using only existing models, templates, and gallery photos. Ordered roughly by highest leverage for lowest effort.

---

## 1. Fix the Lossy ROI Pipeline (Quick Wins)

### 1.1 Switch ROI transfer from JPEG to lossless PNG
- **Where:** `aura/plugins/palm-native/PalmRecognitionModule.kt` (`extractPalmRoi`, around line 201)
- **Current:** Compresses the aligned `160×160` ROI as `Bitmap.CompressFormat.JPEG` (quality 92) and base64-encodes it for JS, which decodes it again.
- **Why:** JPEG ringing degrades fine palmar ridges—hurting both PalmNet texture and `palmRidge` CompCode extraction.
- **Change:** Encode as `Bitmap.CompressFormat.PNG` (lossless) over the same base64 bridge. Verify base64 decode on JS side remains unchanged and check `palmRidge` parity against existing test inputs.

### 1.2 Compute sharpness at full ROI resolution (not 40×40)
- **Where:** `aura/src/features/biometrics/palm/palmNetService.ts` (`assessPalmQualityFromGray`, lines 63–88)
- **Current:** Downsamples the `160×160` grayscale ROI to `40×40` before computing Laplacian variance.
- **Why:** A 4× downsample blurs out the fine creases that separate a sharp palm from a slightly soft/motion-blurred one.
- **Change:** Run the Laplacian variance on the full `160×160` ROI (or the center `80×80` patch), then re-check `PALM_QUALITY_FLOOR.sharp` against existing good/bad captures.

### 1.3 Gate or remove unconditional debug frame dump
- **Where:** `aura/plugins/palm-native/PalmRecognitionModule.kt` (lines 134–139)
- **Current:** Unconditionally writes every input frame to `cacheDir/palm_debug_input.jpg`.
- **Why:** Privacy hygiene—raw learner hand frames shouldn't linger on disk in release builds.
- **Change:** Gate behind a debug flag or remove once no longer needed.

---

## 2. Upgrade Live Capture Geometry (Stop Bad Frames Early)

### 2.1 Check palm flatness and orientation (not just box size)
- **Where:** `aura/plugins/palm-native/PalmRecognitionModule.kt` (around line 165)
- **Current:** Only validates `boxArea >= MIN_PALM_BOX_AREA` and `palmWidthNorm >= MIN_PALM_WIDTH_NORM`.
- **Why:** Tilted/foreshortened hands or even the back of a hand (dorsal side) can pass as long as the bounding box is large enough.
- **Change:** Use the 21 MediaPipe landmarks already returned (`lm[0]`, `lm[5]`, `lm[9]`, `lm[17]`, etc.) to reject extreme foreshortening/pitch and ensure palm-facing presentation before extracting the ROI.

### 2.2 Burst-select the sharpest frame
- **Where:** Capture trigger (`CaptureScreen.tsx` / `useLiveTracking.ts`) + `assessPalmQualityFromGray`
- **Current:** Runs `extractPalmRoi` on a single shutter frame.
- **Why:** Classroom lighting and slight hand tremor easily ruin one frame.
- **Change:** When the hand is ready, grab 3–5 consecutive frames and pick the ROI with the best sharpness/exposure score (avoiding glare and motion blur).

### 2.3 Add a short stability window + consider `RunningMode.VIDEO`
- **Where:** `aura/plugins/palm-native/PalmFrameDetector.kt` (lines 38–42, 53–129)
- **Current:** Uses `RunningMode.IMAGE` with `setNumHands(2)`, re-detecting from scratch every ~60ms.
- **Why:** Requiring the hand box center and width to remain steady across 2–3 detections before firing auto-capture prevents motion blur before the quality gate runs. Switching to `RunningMode.VIDEO` (with monotonic timestamps) allows temporal tracking instead of full re-detection every frame.

---

## 3. Extract More Signal from Existing Models & Templates

### 3.1 Geometric Test-Time Augmentation (TTA) for landmark jitter
- **Where:** `aura/src/features/biometrics/palm/palmNetService.ts` (`extractEnsembleEmbedding`, line 195)
- **Current:** Averages embeddings across 3 luma-shifted views (`base`, `+10`, `-10`).
- **Why:** MediaPipe landmark jitter shifts/rotates the crop slightly frame-to-frame.
- **Change:** On borderline scores, add small geometric nudges (e.g., ±2° rotation or ±2px shift around the ROI) and average the L2-normalized embeddings. No retrain or new images needed.

### 3.2 Borderline-band margin / cohort normalization
- **Where:** `aura/src/features/biometrics/palm/palmMatcher.ts`
- **Current:** 1:1 verification compares `selfScore` directly against thresholds (`PALM_MATCH`, `PALM_RETRY_FLOOR`).
- **Why:** In a closed classroom roster (~29 students), hubness spikes score high against *multiple* enrolled templates.
- **Change:** Check the margin between `selfScore` and the best non-claimed score (or z-score against non-claimed enrolled templates) in the borderline band to catch hub-like impostors.

### 3.3 Lean harder on `palmRidge` where separation is already proven
- **Where:** `aura/src/features/biometrics/palm/palmMatcher.ts` (`fuseRidgeBorderline`, lines 104–121) and `aura/docs/palm-v2-eval/ridge-fusion-report.txt`
- **Context:** Current TS/Python parity is `worst=0.0102` (mean `0.0075`), with genuine `p95=0.1475` (`max=0.2689`) vs. impostor `p50=0.7186`.
- **Change:** Experiment with widening the borderline band where ridge fusion runs, or testing a continuous weighted score combining cosine similarity and `(1 - hamming)` on the existing `ridge-parity/` + wash-view set.

### 3.4 Stronger synthetic augmentation on existing gallery (if retraining)
- **Where:** `aura/scripts/train-palmnet-v2.py`
- **Change:** Train on the *same* images with stronger classroom-realistic transforms: slight perspective warp, simulated motion blur, rotation/scale jitter matching MediaPipe landmark noise, and specular glare patches.
- **Constraint:** Keep `aura/scripts/periocular-crop-geometry.test.js` passing and do not break the `160×160` ROI input contract.

---

## Suggested Order
1. Lossless PNG ROI transfer (`PalmRecognitionModule.kt`) + gate/remove `palm_debug_input.jpg`
2. Full-resolution sharpness check (`palmNetService.ts`)
3. Stability window & palm flatness gate (`PalmFrameDetector.kt` / `PalmRecognitionModule.kt`)
4. Burst-select best frame (`CaptureScreen.tsx` / `useLiveTracking.ts`)
5. TTA / margin / ridge-fusion tuning against existing eval data

---

## 4. Researched Models, Losses & Papers (Established Upgrades)

Literature-backed architectures and matching techniques for unconstrained contactless palmprint recognition, filtered for compatibility with AuRA's on-device **TFLite + `160×160` ROI + classroom lighting** constraints.

### 4.1 Competition-Based Deep Architectures (Closest Match to PalmNet + `palmRidge`)
Instead of choosing between a generic CNN and handcrafted Gabor/CompCode descriptors, modern palmprint papers embed **learnable Gabor filters and competition layers directly inside lightweight CNNs**:

| Model | Paper / Reference | Key Idea | Why It Fits AuRA |
| :--- | :--- | :--- | :--- |
| **PalmNet** | Genovese et al., *"PalmNet: Gabor-PCA Convolutional Networks for Touchless Palmprint Recognition,"* IEEE TIFS, 2019 | Gabor-PCA convolutional features tailored for touchless palms | Foundational baseline closest to our current model family |
| **CompNet** | Liang et al., *"CompNet: Competitive Neural Network for Palmprint Recognition Using Learnable Gabor Kernels,"* IEEE SPL, 2021 | Replaces fixed Gabor banks with **learnable Gabor kernels + competitive coding** inside a compact CNN | Directly unifies PalmNet + `palmRidge` into one compact network; validated on unconstrained smartphone datasets (SMPD) |
| **CCNet** | Yang et al., *"Comprehensive Competition Mechanism in Palmprint Recognition"* | Extends winner-take-all channel competition with **spatial + channel competition** across multi-order texture features | Captures finer crease/wrinkle geometry end-to-end than pixel-wise CompCode |
| **$\text{CO}_3\text{Net}$** | Yang, Xia et al., *"CO3Net: Coordinate-Aware Contrastive Competitive Neural Network for Palmprint Recognition,"* IEEE TIM, 2023 | Adds **Coordinate Attention** to suppress background noise + **contrastive loss** for tight intra-class clusters | Strong candidate if replacing PalmNet: designed specifically for open-set separation under mobile capture noise |

### 4.2 Discriminative Metric-Learning Losses & Distillation
- **ArcFace / CosFace (Large Margin Cosine Loss):** Zhong & Zhu, *"Centralized large margin cosine loss for open-set deep palmprint recognition,"* IEEE TCSVT, 2020. Enforces additive angular/cosine margin penalties on hyperspherical embeddings so unseen palms stay separated even under casual smartphone lighting.
- **Teacher–Student Distillation to MobileNetV3 (INT8 TFLite):** Train a stronger teacher backbone (e.g., ResNet-18 or ConvNeXt) with contrastive/angular-margin loss, then distill into a compact **MobileNetV3** student quantized to **INT8 TFLite** (~10–14 MB, <100 ms end-to-end on mid-range mobile devices). Lightweight channel-attention blocks (SE / ECA) help preserve fine principal lines and wrinkles after quantization.

### 4.3 Preprocessing & Score-Calibration Back-Ends (No Retrain Required)
- **Illumination Normalization (CLAHE / Retinex / Homomorphic Filtering):** Applying **CLAHE** (Contrast Limited Adaptive Histogram Equalization) or Multi-Scale Retinex (MSR) to the `160×160` ROI before feature extraction boosts local contrast along principal lines and wrinkles under harsh shadows or classroom wash lighting.
- **S-norm / AS-norm (Adaptive Symmetric Score Normalization):** Borrowed from speaker verification and adapted to biometric matching back-ends. Normalizes raw cosine similarity `s(i, j)` symmetrically using both probe-side and gallery-side impostor cohort statistics; **AS-norm** selects only the top-ranked (most confusing) impostor scores, directly suppressing **hub templates** in high-dimensional embedding spaces.
- **Hubness Mitigation (Mutual Proximity / Cohort Margin):** In high-dimensional embedding spaces, certain templates become "hubs" that score high against many impostors. Combining cosine similarity with mutual proximity or AS-norm reduces false accepts without needing new enrollment photos.

### 4.4 Practical Next Research Experiments
1. **Zero-retrain test:** Evaluate **CLAHE** on the `160×160` ROI + **AS-norm** (top-k impostor cohort) on the existing classroom eval set alongside `palmMatcher.ts` ridge fusion.
2. **Next model candidate:** Benchmark a compact **CompNet** or **$\text{CO}_3\text{Net}$** trained with **ArcFace / CosFace** (or a **MobileNetV3** student distilled from a ResNet-18 teacher) exported to **INT8 TFLite**, preserving the existing `160×160` ROI input contract.
