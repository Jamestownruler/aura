# APPENDIXES_NEW — Web mirror of the AURA capture GUI

A standalone web page that recreates the phone app's attendance screens so the
GUI can be demoed from a laptop browser camera — **camera + GUI only**.

- No recognition models (no FaceNet / PalmNet / MediaPipe), nothing bundled.
- No "Log attendance" button on the face or palm capture screens.
- No dependencies — plain HTML/CSS/JS.

## Run

Camera access requires `localhost` (or HTTPS). From this folder run either:

```
npx serve .
```

or

```
python -m http.server 8080
```

then open the printed URL in your browser and allow the camera prompt.
Opening `index.html` directly via `file://` will not get camera permission.

## Screens

- **Home** — biometric choice (Face attendance / Palm attendance), mirrors
  `BiometricChoiceScreen`.
- **Capture** — mirrored front-camera preview, guide frame, stage status and
  status box, mirrors `CaptureScreen`. The status line uses a tiny frame-
  differencing "motion" readout purely as a cosmetic stand-in for the native
  live-tracking overlay; it detects nothing and records nothing.

Colors, radii and type mirror `src/constants/theme.ts` (Aurora design system).
