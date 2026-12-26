# Android app (Phase 4)

Not started yet, on purpose. PLAN.md section 2: **do not start Phase 4 until the in-car gate passes.**

Still to confirm in the car (26 Dec 2026):

- [ ] Engine running: RPM and coolant update live in Car Scanner
- [ ] Protocol name written down

The website's compatibility check (Phase 3) gives the same answer and a saved report.

When the gate passes, create a new Jetpack Compose project in this folder (minimum SDK 26), copy `../shared/` into
the app's assets during the build, and port `web/src/elm`, `web/src/obd` and `web/src/trip` to Kotlin. The port must
pass every case in `../shared/test-vectors.json`.
