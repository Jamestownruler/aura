# Kiosk Mode — zero-tap check-in (1:1, select-then-stand-still)

Status: IMPLEMENTED 2026-09-07 (pending live gate). `useLiveTracking`
exposes lock `progress`; CaptureScreen shows a determinate meter under the
status box; manual Capture appears only after ~8s idle stall
(`KIOSK_MANUAL_ALWAYS=false` restores the old button — rollback).

## Target flow

1. Select name → select biometric → camera screen.
2. Guide + live status narrates: "Hold steady…" → "Locking…" → auto-capture
   fires on lock (`useLiveTracking.onStable`, 10 face / 6 palm good frames).
3. Result screen. Student walks away; kiosk resets to home on its own.

## The pieces (most exist)

- **Auto-capture**: EXISTS (`CaptureScreen` + `useLiveTracking`). Fires iff N
  consecutive in-zone frames land while idle.
- **Visible lock meter (NEW, required before button removal)**: today the wait
  is silent until it fires — users can't tell working from stuck. Add a
  determinate indicator driven by `goodFrames/framesNeeded` (already exposed
  as shared values): ring fills or "Steady… 2… 1…" text. The wait must be
  legible before the manual path goes away.
- **Dead-man switch (the non-negotiable fallback)**: if lock never comes
  within ~8s (bad light, shaky hands, edge pose), a manual Capture button
  fades in with guidance ("Try manual capture, then find better light").
  Auto stays primary; the button is the escape hatch, not the flow. Kiosk
  rule: no silent dead-ends, ever.
- **Status narration**: keep the existing status line; add the why on stall
  ("Too dark — move toward light" vs "Hold still" vs "Center your face"),
  reusing the goldilocks/quality reasons already computed.

## Edge cases

- Never-locks + manual also fails → guidance + Back to home (already exists).
- Multiple faces / no face → goldilocks messages (already exist), no capture.
- Web preview → Go Back only (already exists).
- Accessibility: the manual button must always be reachable by screen reader
  even when hidden visually? No — when hidden it's gone; TalkBack users get
  the same auto flow plus status announcements.

## Shipped companions (2026-09-07)

- Back/front toggle in the capture header (same control as the rig).
- Face burst 6→4 frames/attempt (mouth signal is bigger; ~1.6s saved).
- Two-strike quality rule (`palmRecognitionBridge`): third consecutive guided
  reject scores anyway via `extractEnsembleEmbeddingLenient`; matcher + ridge
  decide, quality numbers stay in logcat. Queues can't stall on dim sensors.
- Overlay container measured via `onLayout` (was unit-scale — ring geometry
  was broken); `LIVE status=` logcat telemetry on every transition.

## Gates + rollback

- Gate: 10/10 auto-captures fire unprompted in venue light; stall messaging
  verified by holding the camera covered (dead-man must appear).
- Rollback: one boolean (`KIOSK_MANUAL_ALWAYS`) restoring the always-visible
  button. Default off until the gate passes.

## Non-goals

- 1:N auto-identification (separate project, needs re-calibrated bars).
- Removing select-name / select-biometric steps (still 1:1).
- New models, threshold changes, liveness changes.
