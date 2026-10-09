# AuRA (repo: Kikodector)

AuRA is an **offline-first biometric attendance kiosk** for Philippine public
school classrooms: one tablet per room, two batches (AM/PM classes), face +
palm 1:1 verification, DepEd SF2 export. There is no cloud dependency and no
network call at check-in — biometric templates never leave the device.

Native app: Expo SDK 57 / RN 0.86 / expo-sqlite / vision-camera + Nitro
worklets / Reanimated, TypeScript strict.

## Features

- Face check-in (FaceNet, cropped pipeline, blink/mouth-open liveness heuristic)
- Palm check-in (PalmNet 1.7 + ridge/CompCode borderline fusion)
- Per-class enrollment: DepEd E-Class Record (.xlsx) import, merge-on-name,
  guided face → palm capture with device-wide collision checks
- SQLite record store with migration history; encrypted template vaults
- Backup/restore outbox (records only, no biometrics) via save-to-folder
- DepEd SF2 daily/monthly export
- `ux-testbench/` — Vite + React web mirror of the GUI for UX iteration

## Getting started

1. Install dependencies
   ```bash
   npm install
   ```

   If Expo 57 peer dependency issues show up on your machine, use the bypass
   installer instead:
   ```powershell
   npm run bypass:install
   ```

2. Restore the local roster config (required — these files hold learner data
   and are intentionally **not** committed):
   ```bash
   cp src/config/localStudents.example.ts src/config/localStudents.ts
   cp src/config/rosterData.example.ts src/config/rosterData.ts
   ```
   Fill `localStudents.ts` with your class roster, or leave the example empty
   and import an E-Class Record in-app (Class Select → Enroll new Class).

3. Start the Metro bundler
   ```bash
   npx expo start
   ```

4. Run on Android
   ```bash
   npx expo run:android
   ```

   For the EAS build path instead of a local run:
   ```powershell
   npm run eas:build:dev
   ```

## Checks

```bash
npx tsc --noEmit        # typecheck (must stay 0)
npx eslint src          # 0 errors expected; warnings are documented
npm test                # parser + sync-merge regression harnesses
```

## Project structure

- `src/app` — AppShell and expo-router entry points
- `src/screens` — Home, Capture, enrollment, export, settings
- `src/features/biometrics` — FaceNet / PalmNet / ridge services + matchers
- `src/services` — SQLite (`db.ts`), roster import, sync outbox, exports
- `src/components` — UI kit (PinGate, Tactile, Glass, …) + demo sheet
- `src/utils` — native bridges, vault, PIN hashing, voice/haptics
- `ux-testbench` — web mirror of the GUI
- `docs/` — the plan/status doc for every shipped change (start here)
- `tests/` — Node regression harnesses

## Notes

- Native build outputs are intentionally ignored in Git.
- Learner biometric data, roster files and palm capture sessions are ignored in
  Git and must never be committed — see `.gitignore` and
  `docs/bugfix-round-2.md` (B5) for the current custody rules.
