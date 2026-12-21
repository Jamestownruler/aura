# AuRA - Product

AuRA is an offline-first biometric attendance kiosk for Philippine public
school classrooms: one tablet per room, AM/PM batches, face + palm 1:1
verification, DepEd SF2 export. A student's phone (the separate AuRA-QR PWA)
is an optional second factor.

## Who it is for

- **Learners** checking in: they need to find their name, check in, and leave
  in seconds - often in a bright, crowded classroom.
- **Teachers** running the device: enrolling learners, importing the
  E-Class Record, exporting attendance, and protecting the device with a PIN.
- **The device is shared.** There is no per-user account on the kiosk.

## What matters

- Check-in is the job: fast, legible, forgiving in bad light.
- Records stay on the device. No cloud dependency, no network call at
  check-in.
- Biometric templates never leave the device. Exports carry records only.

## Privacy boundaries (do not weaken)

- Biometric templates and secrets stay local; the QR enrolment payload is the
  only thing carrying a secret, shown once, in person.
- Reject logs never carry a learner's name on the QR path; face/palm follow
  the 1:1 diagnostic convention.
- Settings and enrollment are PIN-protected.
- Export bundles contain attendance records and roster fields, not biometrics.

## The UX testbench

`ux-testbench/` is a Vite + React web mirror of the native GUI for UX
iteration. It shares the product flows and copy, but it is a bench: camera
capture, recognition and QR scanning are simulated or browser-based. Design
work lands here first; the native app is ported only after approval.
