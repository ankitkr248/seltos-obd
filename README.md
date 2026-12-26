# Seltos OBD

Read-only OBD-II dashboard for a Kia Seltos 2026 1.5 petrol 6MT through an ELM327 Bluetooth Classic adapter.
See [PLAN.md](PLAN.md) for the adapter, data and trips, and [DASHBOARD_PLAN.md](DASHBOARD_PLAN.md) for the dashboard.

| Folder | What | Status |
|---|---|---|
| `shared/` | PID list, fault code text, Seltos settings, test vectors used by both apps | Done |
| `web/` | Website (TypeScript, React, Vite) with a simulated Seltos | Phases 1 and 2, dashboard D1 to D4 built |
| `android/` | Kotlin + Jetpack Compose app | Built and tested with the simulated car; not yet with the real adapter. See [android/README.md](android/README.md) |

## Website

Needs Node.js LTS. Open `web/` in VS Code.

```bash
cd web
npm install
npm run dev      # http://localhost:5173
npm test         # shared test vectors, engine, simulator scenarios
npm run build    # typecheck + production build in web/dist
npm run lint
```

- **Simulator:** Connect → pick a scenario → *Use simulated Seltos*. Scenarios: cold start, city, highway, coasting,
  overheating, weak battery, fault P0301, lost connection, slow clone, clone with broken auto search,
  Seltos 2026 as tested (coolant on PID 67 only), ignition off and on again, unsupported car.
- **Real adapter:** pair the ELM327 in Bluetooth settings first, then *Connect adapter* in Chrome or Edge.
  Web Serial needs `localhost` or HTTPS.
- **Recording drives:** pick the adapter once. After that, opening the app connects to it and records by itself
  (Connect → *Connect and record automatically*). A trip starts when the engine runs and is saved every 10 s, so a closed
  tab loses 10 s at most. Keep the app open on the screen: a browser cannot record in the background or with the phone locked.
  The Android app can.
- **Where the data is:** in this browser, on this device, for this address. `localhost:5173` and the GitHub Pages site keep
  separate data, so always use the same one. Settings → Data shows whether the browser keeps it permanently and when the
  last backup was made. *Export backup* also holds the settings and tank calibration.
- **Logs:** the app saves every adapter command and reply, status change and error on the device. Connect →
  *Share logs & data* sends a readable log (`.txt`) and the data (`.json`: reports, faults, alerts, recent trips,
  settings) through the phone's share sheet, or *Download files* saves them. VIN hidden, no GPS positions.
- **On an Android phone:** USB debugging on, cable in, `adb reverse tcp:5173 tcp:5173`, then open
  `http://localhost:5173` in Chrome on the phone.

### Code map (`web/src`)

| Folder | Contents |
|---|---|
| `transport/` | `Transport` interface, `WebSerial` (real adapter), `Simulator` + `simScenarios` |
| `elm/` | `ElmClient` (one command at a time, `>` prompt, timeouts), `init` (setup sequence), `parser`, `commands` (allow-list) |
| `obd/` | `decode`, `dtc`, `queries`, `scheduler` (fast/medium/slow polling), `compatibility`, `session` (recovery), `gear`, `alerts` |
| `trip/` | `fuel` (5E / MAF / speed-density, coasting, calibration), `tripRecorder`, `storage` (IndexedDB), `csv`, `settings` |
| `app/` | Wiring between the session, live state, storage and React; `menu.ts` (the side menu as one list), `routes.tsx`, `liveHistory`, `moving` (driving lock), `logbook` and `diagnostics` |
| `data/` | `DashboardData` interface, `sampleData` (6 months, deterministic), `localData` (this device), `summaries` (all dashboard maths), `backup`, `downsample` |
| `layout/` | Side menu, top bar, phone bottom bar, connection status, driving view |
| `components/` | Headline, stat and chart cards, meter, status badge, empty / not-supported states, live tiles |
| `charts/` | Recharts cards (line, area, bar, donut), uPlot live graph, Leaflet route map (loaded only on its page) |
| `pages/` | One file per menu option: overview, live, trips, fuel, health, driving, system |
| `theme/` | Colours (one file, used by Tailwind and the charts) and spacing |
| `ui/` | Connect, Compatibility and log export screens, used by the dashboard pages |

Pages have addresses such as `#/fuel/mileage`, so they can be bookmarked and Back works (hash addresses also work on
GitHub Pages). Until the first real trip is recorded the dashboard shows six months of sample data, labelled
"Simulated"; Settings, Data changes this. Simulator drives are saved but marked as simulated.

Everything in `elm/`, `obd/`, `trip/` and `data/` is plain TypeScript with no browser UI, so the Android port can mirror it file by file.

## Safety

The app only reads. The single exception is clearing fault codes (service 04), which needs three confirmations,
the engine off, and the car parked. Every command is checked against an allow-list before it is sent.
Trips, VIN and settings stay on the device.
