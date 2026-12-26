# Android app

Kotlin and Jetpack Compose, Android 8 (SDK 26) and newer. It records with the screen off, which the website cannot do.

## Install on the phone

1. Build the APK (below) or take the one already built: `android/app/build/outputs/apk/release/app-release.apk`.
2. Copy it to the phone and open it there; allow installing from that source when Android asks.
   Or with a cable and USB debugging on: `adb install -r app-release.apk`.
3. Pair the adapter in the phone's Bluetooth settings (PIN usually 1234 or 0000).
4. In the app: *Connect* → *Allow Bluetooth* → tap the adapter. The first connection checks the car.

After that, open the app when you start driving. It connects and records by itself; the screen may go off.
Close other OBD apps and the website first: the adapter talks to one app at a time.

**Trips from the website:** website Settings → *Export backup*, then app Settings → *Import backup*. The same file works both ways.

**Uninstalling deletes the trips.** Export a backup first. Installing a newer APK over the old one keeps them, if it is
built on the same computer (the APK is signed with that computer's debug key).

## Build

Open `android/` in Android Studio, or:

```bash
cd android
./gradlew :app:assembleRelease      # app/build/outputs/apk/release/app-release.apk
./gradlew :app:testDebugUnitTest    # the same shared test vectors as the website, simulator sessions, trips, calibration
./gradlew :app:lintDebug
```

Gradle needs a JDK 21; it finds an installed one by itself. If `java` is not found, set `JAVA_HOME` to Android Studio's `jbr` folder.

## Code map (`app/src/main/java/com/seltos/obd`)

| Path | Contents |
|---|---|
| `elm/`, `obd/`, `trip/` | The engine, file by file the same as `web/src`; reads `../shared/*.json` |
| `transport/` | `BluetoothSpp` (real adapter), `Simulator` |
| `Engine.kt` | Connects, records, saves, recovers trips after a crash |
| `LiveTracker.kt` | Readings → live state, fuel use, alerts |
| `service/ObdService.kt` | Foreground service: keeps recording with the screen off, GPS, notifications |
| `data/` | Room database, settings, backup |
| `ui/` | Screens |

## Checked, and still to check

Checked in the Android 17 emulator with the simulated car: recording with the screen off in deep sleep, a lost connection, an app killed
during a trip, backups to and from the website, clearing fault codes.

Still to check with the real adapter and car:

- [ ] Bluetooth connection to the ELM327
- [ ] A 30-minute trip with the screen off, with one lost connection
- [ ] GPS route
- [ ] From PLAN.md section 2: RPM and coolant live with the engine running, protocol name written down

Only on the website: comparing trips, cost, battery, cooling, driving style and gear pages, service reminders (a backup keeps them).
