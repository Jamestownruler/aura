# AGENTS.md — AuRA Workspace Guide

This file applies to the entire repository (`aura/`, `AuRA-QR/`, and supporting tools). Read it before making changes.

---

## 1. Repository Map

- `aura/` — Offline-first biometric attendance kiosk (Expo SDK 57 / React Native 0.86 / `expo-sqlite` / VisionCamera + Nitro worklets / TypeScript strict).
- `aura/ux-testbench/` — Vite + React web mirror of the kiosk UI for fast UX iteration.
- `AuRA-QR/` — Companion zero-dependency PWA (`pwa/`) + Cloudflare Pages Functions/D1 sync endpoint (`functions/`), deployed at `https://aura-qr.pages.dev`.
- `aura/scripts/quality-control.mjs` — Repo-wide Quality Control (QC) gate enforcing security, PII custody, DB migrations, parity, and build health.
- `aura/docs/` — Architecture, bugfix, and handoff docs (`bugfix-round-2.md`, `sync-outbox.md`, `HANDOFF-2026-09-13.md`).

---

## 2. Non-Negotiable Invariants

### Quality Control & Guardrails
- **Mandatory after every edit turn:** Whenever you create, edit, or delete any file (code, config, schema, or scripts), you **MUST** run `node aura/scripts/quality-control.mjs --fast` before giving your final reply. Skip it only on pure Q&A/read-only turns where no files changed.
- **Full gate before wrapping up:** Run `node aura/scripts/quality-control.mjs` (full) before committing or finishing a feature, bugfix, or biometric/ROI change.
- **Fix, don't report broken:** If QC fails, fix the underlying code and re-run until green. Never report a task as done with a failing QC gate (unless an environment issue like missing `node_modules` blocks a check, in which case state it explicitly).
- **Never weaken or bypass QC.** Do not edit `aura/scripts/quality-control.mjs`, `.github/workflows/`, or test assertions/allowlists to silence a failure.
- Enable the pre-commit hook once per clone: `git config core.hooksPath .githooks`.

### Privacy, Secrets & Learner PII Custody
- **Zero PII in Git:** Never commit learner rosters (`localStudents.ts`, `rosterData.ts`), CSV/XLSX rosters, face/palm photos, `.raw` ROIs, `.pycode` ridge codes, or SQLite DB snapshots.
- **No names on rejects:** Biometric, QR, and PIN rejections must never log or display a learner's name (`docs/bugfix-round-2.md` B3).
- **Seal local secrets:** Biometric templates, `qr_secrets`, and `sync_server_token` must be encrypted at rest via `encryptPayload`/`decryptPayload` (`aura/src/utils/templateVault.ts`, AES-GCM + Android Keystore).
- **Never sync secrets/templates:** Biometric templates, `qr_secrets`, and `pin_state` must never leave the device or be included in sync outbox bundles (`docs/sync-outbox.md`).

### SQLite Schema & Migrations (`aura/src/services/db.ts`)
- **Lockstep rule:** Every `DB_VERSION` bump must ship in the **same commit** as its `if (currentVersion <= N)` migration block (preventing the v1→v2 fresh-install-vs-upgrade split).
- Never add `DROP TABLE` in migrations or leave a migration block targeting a version above `DB_VERSION`.

### Type, Module & Manifest Boundaries
- **Keep `Biometric` narrow:** `Biometric` (`'face' | 'palm'`) means "a template that can be matched." Do not widen it with `'qr'` or `'pin'`—use `CheckInMethod` (`Biometric | 'qr' | 'pin'`) for check-in records (`aura/src/types/attendance.ts`).
- **Keep pure modules pure:** Node-testable core modules (`pinRules.ts`, `qrPayloads.ts`, `hmacSha1.ts`, `syncMerge.ts`) must never import `react`, `react-native`, `expo-*`, or `services/db`.
- **No type-evasion or circular imports:** Do not add `@ts-ignore`, `@ts-expect-error`, `as any`, or `: any` in `aura/src/`, and do not introduce circular runtime imports or unreachable orphan files.
- **Pin Android permissions:** `aura/app.json` Android permissions are pinned to `['android.permission.CAMERA']`. Do not add permissions silently.
- **Lockfile parity:** If you change `package.json` dependencies, update `package-lock.json` in the same change.

### Biometrics, Parity & `AuRA-QR`
- **Trainer/device parity:** Any change to periocular crop geometry or palm ROI math must keep `aura/scripts/periocular-crop-geometry.test.js` passing.
- **Zero third-party runtime in `AuRA-QR`:** The PWA ships no external runtime scripts. Vendored deps (`jsQR`, `qrcode`) must match `node_modules` (`vendor-deps.mjs --check`) and the deploy set must stay complete (`build-deploy.mjs --check`).
- **`jsQR` 1.4.0 hazard:** Never pass `inversionAttempts: 'onlyInvert'` (throws on every input in 1.4.0).

### Code Structure & File Size
- **Avoid bloating large files:** `EnrollmentSessionScreen.tsx`, `db.ts`, `SettingsScreen.tsx`, and `CaptureScreen.tsx` are already large (>900 lines). When adding non-trivial logic, extract cohesive, pure, unit-testable helpers rather than appending more state/branches to those files.

---

## 3. Expo SDK 57 & Research Tools

- **Expo HAS CHANGED:** Read the exact versioned docs at https://docs.expo.dev/versions/v57.0.0/ before writing any Expo/kiosk code.
- **Research Tools:** Use Firecrawl whenever a task needs web research (web search, page scraping, crawling, current data). Use Context7 for library, framework, SDK, and API documentation.

---

## 4. Verification Commands

Run the relevant checks before committing:

```bash
# From repo root (fast QC gate — also runs in .githooks/pre-commit)
node aura/scripts/quality-control.mjs --fast

# From aura/ (full checks)
npx tsc --noEmit
npx eslint src
npm test
node scripts/quality-control.mjs

# From AuRA-QR/
node check.js                          # full suite + OpenSSL oracle (needs python3)
node scripts/vendor-deps.mjs --check   # vendored jsQR/qrcode match node_modules
node scripts/build-deploy.mjs --check  # deployable file set is complete
```

---

## 5. Frontend Design Preferences

### Scope
Applies to landing pages, web apps, mobile-style interfaces, and portfolios (`ux-testbench/`, `AuRA-QR/pwa/`, and `aura/` UI screens).

### Overall Vibe
- Simple, easy to use, and easy to understand.
- Colorful, with influences from the Bauhaus movement and halftone-dot patterns.
- Visual personality should come from structure and graphic shapes, not from clutter.

### Color
- Open to any color palette, as long as it fits the style and the project.
- Gradients are welcome when used with restraint, but not generic purple gradients.
- Keep text readable. Color should never sacrifice contrast.

### Typography & Layout
- Grid-based, structured layouts with consistent alignment and clear hierarchy that is easy to scan.
- Content should be easy to find and understand at a glance.

### Motion and Interaction
- Subtle hover effects and transitions only.
- No auto-playing or attention-grabbing motion.

### Things to Avoid
- Generic purple gradients, excessive animations, cluttered/crowded screens, tiny low-contrast text, overused stock-looking icons, heavy drop shadows and rounded corners on everything, auto-playing carousels.
- Too much text: buttons and controls should be short and clear, with no extra text layered on top of them.
- Anything that looks like a typical AI-generated site or web app—designs should feel deliberate and specific, not templated.
- **Overused fonts to avoid:** Inter, Roboto, Poppins, Montserrat, Space Grotesk, DM Sans, Plus Jakarta Sans, Outfit, Manrope, Playfair Display (for "editorial" headlines), Arial, and `system-ui` defaults.

### Preferred Styles & Reference Points
- **Swiss / International Typographic Style:** flush-left text, strong grids, clear hierarchy, simple sans-serif type.
- **Scandinavian Minimalism:** generous whitespace, soft contrast, quiet and functional UI.
- **Modern Corporate Clean:** crisp grids, simple components, restrained accents.
- **Reference points (for direction, not copying):** Mailchimp (playful bold color/illustration, still easy to use), Pentagram (strong grids, bold typography, clear structure), Medium (clean readable layouts, generous typography), Spotify (bright confident color blocks, legible UI), Apple (minimal, clear hierarchy, consistent grid).
