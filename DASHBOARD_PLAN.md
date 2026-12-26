# Seltos OBD: Dashboard Plan (parallel track)

Runs alongside `PLAN.md`. That plan covers the adapter, data and trips. This one covers how everything looks and is explored.

**Look:** dark navy, rounded cards, two bright headline cards, a left side menu with grouped options, and a chart grid, following the reference photo.
**Built in:** the same `web/` project (TypeScript, React, Vite), opened in VS Code.
**Starts on:** simulated data, so it never waits for the car.

---

## 1. How the two tracks fit together

| Step | `PLAN.md` track | Dashboard track | Link between them |
|---|---|---|---|
| 1 | Phase 1: engine and simulator | D1: layout, side menu, theme | Agree the data types in section 6 first |
| 2 | Phase 2: website connection and recording | D2: Overview page<br>D3: remaining pages | Dashboard switches from sample data to the simulator |
| 3 | Phase 3: test in the car | D4: phone layout, report, import | Hide anything the car does not support |
| 4 | Phase 4: Android app | D5: same menu and theme in the app | Same colours, names and icons |
| 5 | Phase 5: road tuning | Adjust limits and labels | Calibrated mileage appears everywhere |

This dashboard replaces the simple Dashboard, Faults, Trips and Settings screens in section 9 of `PLAN.md`. They are not built twice.

## 2. Side menu

Seven groups, 18 options. Groups open and close; the current option is highlighted.

| Group | Options |
|---|---|
| **Overview** | Home |
| **Live** | Gauges, Graphs, Engine details |
| **Trips** | History, Route map, Compare trips |
| **Fuel** | Mileage, Fill-ups, Cost |
| **Car health** | Fault codes, Battery, Cooling, Service reminders |
| **Driving** | Driving style, Gears |
| **System** | Compatibility, Settings |

At the bottom: connection status, a Connect button and **Download report**.

**Badges:** Fault codes shows the number of active codes. Service reminders shows "due".
**Small laptop:** the menu shrinks to icons with tooltips.
**Phone:** a bottom bar with Home, Live, Trips, Fuel and More.
**Address per page:** for example `/fuel/mileage`, so pages can be bookmarked and Back works.

## 3. From the reference photo to your car

| In the photo | On your Home page | Source |
|---|---|---|
| Pink card, "First Reply Time" | **Average mileage**, km/l | Total km / total litres |
| Cyan card, "Full Resolve Time" | **Driving time**, hours and minutes | Trips |
| Messages, -20% | **Fuel cost**, change from last month | Fill-ups, or litres x price |
| Emails, +33% | **Distance**, change from last month | Trips |
| Two-line chart with highlighted peak | **City and highway mileage** by month | Trips split by average speed |
| Wave chart with callout | **Speed on the last trip**, top speed marked | Samples |
| Donut, tickets by type | **Driving time split**: city, highway, idle, coasting | Samples |
| Ring, new and returned | **Fuel level** meter, or km since last fill-up | PID `2F`, or fill-ups |
| Weekday bars | **Distance by weekday** | Trips |

One period filter at the top (7 days, 30 days, 6 months, all) controls every card except the last trip and fuel level.

## 4. What each page contains

| Page | Contents | Needs |
|---|---|---|
| Home | Section 3 | Trips |
| Gauges | Large speed, RPM, coolant, voltage, km/l, gear | Live data |
| Graphs | Pick up to 4 readings; one chart per unit, shared time cursor | Live data |
| Engine details | Load, throttle, manifold pressure, intake air, fuel trims, lambda | Live data |
| History | Sortable list, search, delete, CSV export | Trips |
| Route map | Route coloured by speed | GPS trips |
| Compare trips | Two trips side by side | 2 or more trips |
| Mileage | Trend, city and highway, best and worst trips, calibration status | Trips |
| Fill-ups | Add litres, price, full tank or not | Your entries |
| Cost | Per month, per km, per trip | Fuel price |
| Fault codes | Active, pending, past codes, explanation, freeze frame, clear | Services 03, 07, 0A, 02 |
| Battery | Engine-off, cranking and charging voltage over time | PID `42` or `ATRV` |
| Cooling | Temperature trend, warm-up time | PID `05` |
| Service reminders | Your items with km or date limits | Your entries |
| Driving style | Harsh braking and acceleration per 100 km, idle time | Trips |
| Gears | Time in each gear, RPM at gear change | Learned gear ratios |
| Compatibility | Supported readings, protocol, speed, mileage method | Compatibility check |
| Settings | Fuel type and price, limits, units, import, export, delete all | - |

Service intervals are not pre-filled as Kia figures. Enter them from the owner's manual.

### Every page handles these states
- **No data yet:** say what to do next, for example "Record your first trip".
- **Not supported by the car:** say so and link to Compatibility. Never show 0.
- **Disconnected:** freeze the last value, dim it and show its age.
- **Sample data:** a visible "Simulated" label.

## 5. Visual design

### Colours

| Use | Value |
|---|---|
| Page | `#0f1424` |
| Side menu and cards | `#161d31` |
| Selected menu item | `#3a2a5c` |
| Lines and grid | `#2a334d` |
| Main text / secondary text | `#f2f4fa` / `#a3acc4` |
| Headline card 1 | `#a8359f` to `#6b45d6` |
| Headline card 2 | `#00757f` to `#2a5fc4` |

**Chart colours, always in this order:** cyan `#00a9b5`, violet `#7a5af0`, amber `#cf8a1c`, pink `#e0409a`.
This order passed an automated check on the card colour for contrast and for red-green and blue-yellow colour blindness. Do not reorder without checking again.

**Status colours, only for status and always with an icon and a word:** good `#0aac23`, warning `#fbb315`, critical `#dc3c3d`.

### Rules
- Font: Inter, with equal-width digits so live numbers do not jump. Smallest text 12 px.
- Cards: 16 px corners, 20 px padding, 16 px gaps.
- Gradients only on the two headline cards, the Connect button and the selected-item marker. Everything else is flat, so the numbers stand out.
- Lines 2 px; the second line dashed as well as coloured.
- One vertical scale per chart. RPM and temperature never share a chart.
- Hover or tap shows exact values. Each chart also has a "View as table" button.
- Every menu item works with the keyboard and shows a visible focus ring.
- Respect the system's reduced-motion setting.

### Layout

| Width | Menu | Cards |
|---|---|---|
| 1280 px and wider | Full, 240 px | 3 columns |
| 768 to 1279 px | Icons, 72 px | 2 columns |
| Below 768 px | Bottom bar | 1 column, headline cards first |

## 6. Data

The dashboard reads through one interface, so sample, simulated and real data are interchangeable.

```ts
interface DashboardData {
  live(): Observable<LiveReading>;
  trips(range: DateRange): Promise<Trip[]>;
  samples(tripId: string, maxPoints: number): Promise<Sample[]>;
  daily(range: DateRange): Promise<DailySummary[]>;
  refuels(range: DateRange): Promise<Refuel[]>;
  faults(): Promise<Fault[]>;
  capabilities(): Promise<Capabilities>;
}

interface DailySummary {
  date: string;                 // local date, YYYY-MM-DD
  distanceKm: number;
  fuelL: number;
  driveS: number;
  cityS: number; highwayS: number; idleS: number; coastS: number;
  harshBrakes: number; harshAccels: number;
}
```

### Definitions
- **Idle:** speed 0, engine running.
- **Coasting:** fuel-cut rule from section 7 of `PLAN.md`.
- **City:** moving, and the 2-minute average speed is below 50 km/h. **Highway:** 50 km/h or more. Adjustable in Settings.
- **City or highway trip** (Home line chart): average moving speed below or above the same limit.
- **Change from last month:** compare the same number of days in each month. Hide it when last month has no data.
- **Mileage for a period:** total km / total litres, never an average of averages.

### Moving trips from the phone to the laptop
There is no cloud, so each device keeps its own trips.
1. In the phone app or phone browser: Settings, Export backup (`.json`).
2. Copy the file to the laptop and use Settings, Import.
3. Match trips by ID so importing twice makes no duplicates.

The backup includes location history. Warn before exporting and offer to leave it out.

### Speed
- Refresh live charts at most 10 times per second.
- Reduce a long trip to about 1,000 points before drawing, keeping peaks and dips.
- Update `DailySummary` when a trip ends, not when a page opens.

## 7. Libraries

| Need | Choice |
|---|---|
| Pages | React Router |
| Styling | Tailwind CSS with the section 5 colours as variables |
| Dashboard charts | Recharts |
| Fast live graphs | uPlot |
| Map | Leaflet with OpenStreetMap (needs internet for map tiles) |
| Icons | Lucide |
| Local storage | Dexie (IndexedDB) |

The map provider sees which map area is viewed. The map loads only when the page is opened.

## 8. Folders

```text
web/src/
├── app/          routes, menu definition (menu.ts)
├── layout/       SideMenu, BottomBar, TopBar, ConnectionStatus
├── components/   HeadlineCard, StatCard, ChartCard, Meter, StatusBadge, EmptyState
├── charts/       LineCard, AreaCard, BarCard, DonutCard, LiveGraph
├── pages/        overview, live, trips, fuel, health, driving, system
├── data/         DashboardData.ts, sampleData.ts, localData.ts
└── theme/        colours, spacing
```

The menu is one list in `menu.ts`. Adding an option means one new line there and one page file.

## 9. Build steps

### D1: frame
- [x] D1.1 Agree the section 6 types and create sample data for 6 months
- [x] D1.2 Theme and colours
- [x] D1.3 Side menu with 7 groups, badges, collapse, keyboard use
- [x] D1.4 All 18 routes with an empty state
- **Done when:** every option opens its own page and Back works

### D2: Home
- [x] D2.1 Two headline cards and two small cards
- [x] D2.2 Mileage, last-trip, time-split and weekday charts, fuel meter
- [x] D2.3 Period filter
- **Done when:** the totals match a hand calculation of the sample data

### D3: other pages, in order of use
- [x] D3.1 Gauges, Graphs, Engine details
- [x] D3.2 History, Compare trips, Route map
- [x] D3.3 Mileage, Fill-ups, Cost
- [x] D3.4 Fault codes, Battery, Cooling, Service reminders
- [x] D3.5 Driving style, Gears, Compatibility, Settings
- **Done when:** each page handles all four states in section 4

### D4: finish
- [x] D4.1 Tablet and phone layouts
- [x] D4.2 Download report: one-page monthly summary through the browser's Save as PDF
- [x] D4.3 Import and export
- [ ] D4.4 Check keyboard use, contrast and a phone in sunlight (keyboard and focus rings checked; sunlight needs a real phone)
- **Done when:** nothing overlaps at 360, 768, 1280 and 1920 px wide

### D5: Android app
- [x] D5.1 Same colours, names and icons in Compose
- [x] D5.2 Bottom bar and More screen
- [x] D5.3 Simple driving view: speed, RPM, coolant, alerts only
- **Done when:** the app and website show the same totals for the same trip

## 10. Safety

While the car is moving, only the simple driving view is shown. Menus, charts and settings unlock when the car stops.

## 11. Not in this version

Light theme, drag-and-drop cards, several cars, user accounts and live phone-to-laptop sync.
