# Seltos OBD: Build Plan

**Car:** Kia Seltos 2026, 1.5 naturally aspirated petrol, 6-speed manual (1497 cc, 115 hp, 144 Nm)
**Adapter:** ELM327, Bluetooth Classic (SPP)
**Phone:** Android
**Deliverables:** a website (VS Code) and an Android app (Android Studio)

---

## 1. Decisions

| Topic | Choice | Why |
|---|---|---|
| Website | TypeScript, React, Vite | Runs in VS Code; Chrome's Web Serial API reaches Classic Bluetooth |
| Android app | Kotlin, Jetpack Compose | Opens directly in Android Studio; direct access to Bluetooth and background services |
| Shared parts | JSON files: PID list, fault codes, test cases | Both apps decode data the same way and pass the same tests |
| Storage | On the device only | No login, no server, no running cost |
| Car access | Read-only, except clearing fault codes | Nothing can change the car's settings |

React Native was considered earlier. With iPhone dropped, Kotlin is simpler because Bluetooth Classic needs native code anyway. The cost is that the decoding logic is written twice, which the shared tests keep in step.

## 2. Gate: does the adapter talk to this car?

The 2026 Seltos may use CAN FD, which a standard ELM327 cannot read. **Do not start Phase 4 (the Android app) until this passes.**

- [x] Park in the open, plug in the adapter, turn the ignition on
- [x] Pair in Android Bluetooth settings (PIN usually `1234` or `0000`)
- [x] Connect with the free "Car Scanner ELM OBD2" app
- [ ] Start the engine and confirm RPM and coolant temperature update
- [ ] Write down the protocol the app reports

**Status, 26 Dec 2026:** tested in the car and it connects. Still to confirm: live RPM and coolant values, and the protocol name.

| Result | Next step |
|---|---|
| Live values | Continue with everything |
| Adapter connects, car does not | Try another known-good ELM327, then an adapter that lists CAN FD support |
| Adapter does not connect | Re-pair; try another phone; replace the adapter |

Phases 1 to 3 use a simulator and do not depend on this result.

## 3. Project layout

```text
seltos-obd/
├── PLAN.md
├── shared/
│   ├── pids.json            PID, name, unit, bytes, formula id, min, max
│   ├── dtc.json             fault code -> plain explanation
│   ├── vehicle.json         Seltos values from section 8
│   └── test-vectors.json    raw reply -> expected value
├── web/                     open in VS Code
│   └── src/
│       ├── transport/       Transport.ts, WebSerial.ts, Simulator.ts
│       ├── elm/             ElmClient.ts, init.ts, parser.ts
│       ├── obd/             decode.ts, dtc.ts, scheduler.ts
│       ├── trip/            fuel.ts, tripRecorder.ts, storage.ts
│       └── ui/              Connect, Compatibility, Dashboard, Faults, Trips
└── android/                 open in Android Studio
    └── app/src/main/java/.../
        ├── transport/       BluetoothSpp.kt, Simulator.kt
        ├── elm/  obd/  trip/
        ├── data/            Room database, DataStore settings
        ├── service/         ObdForegroundService.kt
        └── ui/              Compose screens
```

Everything above `transport/` must work the same with the simulator or the real adapter.

## 4. Talking to the adapter

### Rules
- Send one command, ending in `\r`. Wait for the `>` prompt before sending the next.
- Time out after 2 s (10 s for the first `0100`, while the adapter searches for the protocol).
- After 3 timeouts in a row, restart the setup sequence. After 3 failed restarts, reconnect.
- Expect about 5 to 15 readings per second from a clone. Measure it; do not assume it.

### Setup sequence

| Command | Purpose |
|---|---|
| `ATZ` | Reset, read the version |
| `ATE0` | Echo off |
| `ATL0` | Line feeds off |
| `ATS0` | Spaces off |
| `ATH1` | Headers on, to tell the engine and other computers apart |
| `ATAT1` | Adaptive timing (ignore `?` from clones) |
| `ATSP0` | Detect the protocol automatically |
| `0100` | First request, starts the search |
| `ATDPN` | Report the protocol found |

If the first `0100` fails (cheap v2.1 clones often cannot auto-search), first try the protocol that worked last
time (saved on the device), then send `0100` once more on automatic, then set each protocol by hand with `ATSPn`
and send `0100`: CAN `6`, `8`, `7`, `9` (5 s each), then K-line `3`, `5`, `4` (10 s each). Stop at the first real
answer. A reconnect starts with the protocol found this way.

**Ignition off while live:** after 5 s and at least 8 requests in a row without an answer from the car, pause
polling, show *Ignition off* and let the screen sleep. Probe with one `0100` every 3 s (and `ATRV` now and then);
resume normal polling at the first answer. A PID that goes quiet then is not marked unsupported.

### Allowed commands
Enforce this list in code and reject everything else.

| Service | Use |
|---|---|
| `01` | Live data |
| `02` | Freeze frame (readings when a fault happened) |
| `03`, `07`, `0A` | Stored, pending and permanent codes |
| `09` | VIN and calibration IDs |
| `22 F4xx` | Fallback read only, see section 5 |
| `04` | Clear codes, only after user confirmation and with the engine off |
| `AT` | Only the setup commands above, plus `ATSP1` to `ATSP9`, `ATRV` (voltage) and `ATI` (version) |

### Error replies

| Reply | Meaning | Action |
|---|---|---|
| `NO DATA` | That reading is not supported | Mark unsupported, continue |
| `UNABLE TO CONNECT` | No protocol found | Check ignition, then show CAN FD advice |
| `CAN ERROR` | Bus mismatch or poor clone | Retry once, then show adapter advice |
| `BUFFER FULL` | Too much data | Slow down |
| `STOPPED` | Command sent too early | Fix the queue, resend |
| `?` | Command unknown to this clone | Skip if optional |

## 5. Compatibility check

The first screen after connecting. It produces a report that can be saved.

1. Adapter version (`ATI`) and battery voltage (`ATRV`)
2. Protocol (`ATDPN`)
3. Supported readings: `0100`, `0120`, `0140`, `0160`, `0180`, `01A0`, `01C0`. Each reply says whether the next block exists, so stop when it does not
4. Read each supported PID once and show its live value
5. VIN (`0902`), masked on screen by default
6. If `0100` fails but the protocol connects, try `22F40C` (RPM). Newer cars can expose the same data through service 22 instead of 01
7. Measure readings per second

**Report result:** Full, Partial or Not compatible, with the reason and the next step.
It also says which mileage method in section 7 will be used.

## 6. Data to read

`A`, `B` are the first and second data bytes.

| PID | Reading | Formula | Refresh |
|---|---|---|---|
| `0C` | RPM | (256A + B) / 4 | Fast |
| `0D` | Speed, km/h | A | Fast |
| `0B` | Manifold pressure, kPa | A | Fast |
| `10` | Airflow (MAF), g/s | (256A + B) / 100 | Fast |
| `11` | Throttle, % | 100A / 255 | Fast |
| `04` | Engine load, % | 100A / 255 | Medium |
| `5E` | Fuel rate, L/h | (256A + B) / 20 | Fast if supported |
| `44` | Commanded lambda | 2(256A + B) / 65536 | Medium |
| `03` | Fuel system status | Bit flags | Medium |
| `06`, `07` | Short and long fuel trim, % | 100A / 128 - 100 | Medium |
| `05` | Coolant, °C | A - 40 | Slow |
| `0F` | Intake air, °C | A - 40 | Slow |
| `46` | Outside air, °C | A - 40 | Slow |
| `42` | Control module voltage, V | (256A + B) / 1000 | Slow |
| `2F` | Fuel level, % | 100A / 255 | Slow |
| `33` | Barometric pressure, kPa | A | Slow |
| `1F` | Run time since start, s | 256A + B | Slow |
| `31` | Distance since codes cleared, km | 256A + B | Once |
| `01` | Check-engine light, code count, readiness | Bit flags | Once |

Fast: every cycle. Medium: every 5th cycle. Slow: about every 10 s. Only supported PIDs are requested.

### Starter test cases for `test-vectors.json`

| Reply (header removed) | Expected |
|---|---|
| `410C1AF8` | 1726 RPM |
| `410D50` | 80 km/h |
| `411004B0` | 12.00 g/s |
| `41055A` | 50 °C |
| `414237DC` | 14.3 V |
| `41448000` | Lambda 1.000 |
| `415E0055` | 4.25 L/h |
| `410683` | +2.34 % |
| `411133` | 20 % |
| `43010301` (CAN: `43`, count, code) | P0301 |

## 7. Mileage for the 1.5 petrol

### Pick the best method the car supports

1. **PID `5E`:** the car reports L/h directly.
2. **MAF, PID `10`:**
   `L/h = MAF x 3600 / (AFR x lambda x density)`
3. **Speed-density, from RPM, manifold pressure and intake temperature:**
   `MAF = (RPM / 120) x MAP x 1.497 x VE x 28.97 / (8.314 x (IAT + 273.15))`
   then use method 2.

Then `km/l = speed / (L/h)`.

### Fuel values

| Fuel | AFR | Density, g/L |
|---|---|---|
| E20 (default) | 13.5 | 755 |
| E10 | 14.1 | 750 |
| Pure petrol | 14.7 | 745 |

These are calculated typical values. Use lambda = 1 if PID `44` is missing.
Do not add fuel trims to method 2: they correct the injectors and not the measured airflow.

### Worked checks (use as unit tests, E20, lambda 1)

| Input | Result |
|---|---|
| MAF 12 g/s at 80 km/h | 4.24 L/h, 18.9 km/l |
| 2200 rpm, 55 kPa, 40 °C, VE 0.80, at 80 km/h | MAF 13.44 g/s, 4.75 L/h, 16.9 km/l |
| Idle 750 rpm, 33 kPa, 45 °C, VE 0.60 | MAF 2.03 g/s, 0.72 L/h |

### Rules
- **Stationary:** show L/h, not km/l.
- **Coasting in gear:** the engine normally cuts fuel. Count 0 L/h when throttle is at its closed value, RPM is above 1300, speed is above 20 km/h and manifold pressure is very low. PID `03` can confirm it.
- **Trip average:** total distance / total litres. Never average the live km/l values.
- **Gaps:** skip any gap longer than 3 s and mark the trip as incomplete.

### Calibrate with a tank fill
1. Fill to the first click and tap "Full tank".
2. Drive at least 300 km with the app recording.
3. Fill again at the same pump and enter the litres.
4. `new factor = old factor x (litres filled / litres the app calculated)`

Multiply all later L/h values by this factor. Until this is done, label mileage "estimated".

## 8. Seltos settings (`vehicle.json`)

These are starting values to adjust after real drives, not Kia limits. The owner's manual takes priority.

| Setting | Start value |
|---|---|
| Displacement | 1.497 L |
| VE (speed-density) | 0.80 driving, 0.60 idle |
| Coolant warning / critical | 108 °C / 115 °C |
| Low voltage, engine off | 11.9 V |
| Low voltage, engine running | 12.4 V for 2 minutes |
| High voltage | 15.2 V for 10 s |
| High RPM | 6000 |
| Harsh braking | More than 12 km/h lost in 1 s |
| Harsh acceleration | More than 10 km/h gained in 1 s |

The alternator may lower its voltage on purpose to save fuel, so the running threshold is low and has a delay.

### Manual gearbox extras
- **Gear estimate:** RPM / speed is nearly constant in each gear. Learn the six ratios from the first few drives by grouping the values. Show `-` with the clutch down or in neutral.
- **Shift hint:** suggest a higher gear under light load at high RPM, and a lower gear under heavy load at low RPM. Off by default.
- **Time in each gear** in the trip summary.

## 9. Website

### Screens

| Screen | Contents |
|---|---|
| Connect | "Connect adapter" and "Use simulated Seltos" |
| Compatibility | Section 5 report, download as JSON |
| Dashboard | Speed, RPM, coolant, voltage, L/h, km/l, gear, live graph |
| Faults | Codes, plain explanation, freeze frame, clear button |
| Trips | List, details, CSV export, delete |
| Settings | Fuel type, fuel price, alert limits, calibration |

### Technical points
- Connect with `navigator.serial.requestPort()`. The adapter must already be paired in system settings.
- Use the standard serial port service `00001101-0000-1000-8000-00805f9b34fb`.
- Web Serial needs HTTPS or `localhost`, and a click to open the port.
- Works in Chrome or Edge on a computer and recent Chrome on Android. Not Safari or Firefox. Show a clear message when `navigator.serial` is missing.
- Trips are saved in IndexedDB. Clearing browser data deletes them, so offer CSV export.
- Browsers pause hidden tabs. Keep the screen on with the Wake Lock API. Use the Android app for long recordings.

### Simulated Seltos
Scenarios: cold start, city traffic, highway, coasting, overheating, weak battery, fault P0301, lost connection, slow clone, unsupported car (`UNABLE TO CONNECT`).
It must answer raw ELM327 text, so the real parser is tested too.

## 10. Android app

### Screens
The same as the website, plus a map in trip details, an alerts screen and a connection status notification.

### Bluetooth
- List paired devices and let the user choose. No scanning is needed.
- Open `createRfcommSocketToServiceRecord` with the serial port UUID above. If it fails, try the insecure version, which some clones need.
- Read and write on a background coroutine.
- Reconnect after 2, 5, 10 and 30 s, then every 60 s for 10 minutes, then stop.

### Permissions

| Permission | Reason |
|---|---|
| `BLUETOOTH_CONNECT` | Connect to the adapter (Android 12 and later) |
| `BLUETOOTH` (maxSdkVersion 30) | Same, on older Android |
| `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION` | Trip route, optional |
| `POST_NOTIFICATIONS` | Alerts (Android 13 and later) |
| `FOREGROUND_SERVICE`, plus `_CONNECTED_DEVICE` and `_LOCATION` | Keep recording with the screen off |

The app must work without location; trips then have no map.
Start recording while the app is open, so background location permission is not needed.

### Trips
- **Start:** engine above 400 RPM for 5 s.
- **End:** engine off or adapter lost for 3 minutes.
- **Distance:** speed added up over time. Compare with GPS and store both.
- Save one sample per second, written in batches so a crash loses 10 s at most.

### Database (Room)

| Table | Main fields |
|---|---|
| `trip` | id, start, end, distance_km, fuel_l, idle_s, max_speed, harsh_brakes, harsh_accels, incomplete |
| `sample` | trip_id, time, speed, rpm, map, maf, coolant, voltage, throttle, load, fuel_lph, gear, lat, lon |
| `fault` | code, status, first_seen, last_seen, freeze_frame |
| `refuel` | date, litres, price, full_tank, app_litres |
| `alert` | time, type, value, trip_id |

### CSV export
`time_iso, speed_kmh, rpm, coolant_c, voltage_v, throttle_pct, load_pct, fuel_lph, gear, lat, lon`
Leave a cell empty when there is no reading; never write 0. The VIN is not included. Location columns are optional.

## 11. Build phases

### Phase 1: shared engine and simulator (VS Code)
- [x] 1.1 Create the repository and folders
- [x] 1.2 Write `pids.json`, `vehicle.json`, `test-vectors.json`
- [x] 1.3 Command queue and `>` prompt handling
- [x] 1.4 Reply parser, including multi-line replies (VIN)
- [x] 1.5 PID and fault code decoders
- [x] 1.6 Simulator with all scenarios
- **Done when:** all test cases pass and every simulator scenario runs without a crash

### Phase 2: website (VS Code)
- [x] 2.1 Connect screen, simulator mode
- [x] 2.2 Compatibility check
- [x] 2.3 Dashboard and graph
- [x] 2.4 Faults screen with safe clearing
- [x] 2.5 Mileage, trips, CSV export
- [ ] 2.6 Real adapter through Web Serial (code written; needs a test with the adapter)
- **Done when:** every screen works with the simulator on a laptop and an Android phone

### Phase 3: test in the car, parked
- [ ] 3.1 Section 2 test passed
- [ ] 3.2 Save the compatibility report
- [ ] 3.3 Run 10 minutes at idle in the open with no disconnection
- [ ] 3.4 Compare RPM with the car's display
- [ ] 3.5 Set the mileage method and refresh speeds from the report
- **Done when:** the report shows Full or Partial and the readings match the car

### Phase 4: Android app (Android Studio)
- [x] 4.1 New Compose project; copy `shared/` into assets during the build
- [x] 4.2 Port the engine to Kotlin and pass the same test cases
- [ ] 4.3 Simulator (done), then Bluetooth connection (written, not yet tried with the adapter)
- [x] 4.4 Dashboard, compatibility and faults screens
- [ ] 4.5 Foreground service, trips (done), GPS (written, not yet tried on a drive)
- [x] 4.6 Alerts, CSV export, settings
- **Done when:** a 30-minute trip records with the screen off and survives one lost connection

### Phase 5: tuning on the road
- [ ] 5.1 Learn the gear ratios
- [ ] 5.2 Compare trip distance with the odometer (target: within 3 %)
- [ ] 5.3 Tank calibration (target: within 5 % on the next tank)
- [ ] 5.4 Adjust alert limits to avoid false alarms
- **Done when:** both targets are met

## 12. Setting up your computer

### Website in VS Code
Install Node.js LTS, Git and the ESLint extension.

```bash
cd seltos-obd/web
npm install
npm run dev      # opens on http://localhost:5173
npm test
```

To use it on the phone, turn on USB debugging, connect the cable and run:

```bash
adb reverse tcp:5173 tcp:5173
```

Then open `http://localhost:5173` in Chrome on the phone. This satisfies the `localhost` rule. For use without a cable, publish it to an HTTPS host such as GitHub Pages.

### App in Android Studio
1. Open the `seltos-obd/android` folder, not the parent folder.
2. Let Gradle finish syncing.
3. Connect the phone with USB debugging on and press Run.
4. For an installable file, use the Build menu to build an APK.

Use minimum SDK 26 (Android 8) and the newest stable target SDK. The emulator is fine for simulator mode, but the real adapter needs a real phone.

## 13. Safety and privacy

- Set everything up while parked. A passenger handles the phone on test drives.
- While moving, show large gauges only; block fault clearing and settings.
- Never run the engine in a closed garage.
- Clearing codes also resets emission readiness and may hide a real problem. Save the codes first.
- Unplug the adapter when the car is parked for long periods.
- Trips and VIN stay on the device. Nothing is uploaded.

## 14. Main risks

| Risk | Plan |
|---|---|
| Car uses CAN FD or blocks the adapter | Section 2 gate; CAN FD adapter |
| Clone is slow or drops out | Fewer fast readings, automatic reconnect |
| No fuel rate or MAF reading | Speed-density method with tank calibration |
| Android stops the app in the background | Foreground service; tell the user how to turn off battery limits |
| Mileage differs from the car's display | Trust the tank calibration, not either display |

## 15. Not in this version

iPhone, BLE adapters, cloud sync, Android Auto, ABS, airbag and tyre pressure data, and any coding or changing of car settings.
