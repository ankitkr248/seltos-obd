// Download report: a one-page monthly summary, saved through the browser's Save as PDF (DASHBOARD_PLAN D4.2).
import { Printer } from 'lucide-react';
import { useState } from 'react';
import { settingsStore } from '../../app/app';
import { useStore } from '../../app/store';
import { Loading } from '../../components/EmptyState';
import { duration, fmt, mileageText, money } from '../../components/format';
import { ALL_TIME, inRange } from '../../data/DashboardData';
import { useAsync, useDashboardData } from '../../data/source';
import { drivingStyle, gearTime, monthLabel, monthKey, timeSplit, totals, tripKind } from '../../data/summaries';
import { SimulatedLabel } from '../../layout/TopBar';

function monthRange(key: string) {
  const [y, m] = key.split('-').map(Number);
  return { from: new Date(y, m - 1, 1).getTime(), to: new Date(y, m, 1).getTime() };
}

export default function ReportPage() {
  const { data, version, isSample } = useDashboardData();
  const s = useStore(settingsStore);
  const all = useAsync(() => data.trips(ALL_TIME), [data, version]);
  const months = [...new Set((all.value ?? []).map((t) => monthKey(t.start)))].sort().reverse();
  const [month, setMonth] = useState<string | null>(null);
  const key = month ?? months[0] ?? monthKey(Date.now());
  const range = monthRange(key);
  const days = useAsync(() => data.daily(range), [data, version, key]);
  const refuels = useAsync(() => data.refuels(range), [data, version, key]);
  const faults = useAsync(() => data.faults(), [data, version]);

  if (all.loading && !all.value) return <Loading />;
  const trips = (all.value ?? []).filter((t) => inRange(t.start, range));
  const t = totals(trips);
  const city = totals(trips.filter((x) => tripKind(x, s.cityHighwayKmh) === 'city'));
  const hw = totals(trips.filter((x) => tripKind(x, s.cityHighwayKmh) === 'highway'));
  const st = drivingStyle(trips);
  const split = timeSplit(days.value ?? []);
  const gears = gearTime(trips);
  const gearTotal = gears.reduce((a, g) => a + g.seconds, 0);
  const paid = (refuels.value ?? []).reduce((a, r) => a + (r.price ?? 0), 0);
  const activeFaults = (faults.value ?? []).filter((f) => f.status === 'active' || f.status === 'pending');

  const facts: [string, string][] = [
    ['Distance', `${fmt(t.distanceKm)} km in ${t.trips} trips`],
    ['Driving time', duration(t.driveS)],
    ['Average mileage', `${mileageText(t.kmpl, s.mileageUnit)}${trips.some((x) => x.estimated) ? ' (estimated)' : ''}`],
    ['City / highway', `${mileageText(city.kmpl, s.mileageUnit)} / ${mileageText(hw.kmpl, s.mileageUnit)}`],
    ['Fuel used', `${fmt(t.fuelL, 1)} L, about ${money(t.fuelL * s.fuelPricePerL)}`],
    ['Paid at the pump', `${money(paid)} in ${(refuels.value ?? []).length} fill-ups`],
    ['Time split', `city ${duration(split.city)}, highway ${duration(split.highway)}, idle ${duration(split.idle)}, coasting ${duration(split.coasting)}`],
    ['Harsh braking / acceleration', `${fmt(st.brakesPer100, 1)} / ${fmt(st.accelsPer100, 1)} per 100 km`],
    ['Most used gear', gearTotal ? `${gears.reduce((a, g) => (g.seconds > a.seconds ? g : a)).gear} (${fmt((Math.max(...gears.map((g) => g.seconds)) / gearTotal) * 100, 0)}% of the time)` : '–'],
    ['Fault codes', activeFaults.length ? activeFaults.map((f) => `${f.code} (${f.status})`).join(', ') : 'None active'],
  ];

  return (
    <div className="mx-auto max-w-3xl">
      <div className="no-print card mb-gap flex flex-wrap items-end justify-between gap-3">
        <label className="field m-0">
          Month
          <select value={key} onChange={(e) => setMonth(e.target.value)}>
            {(months.length ? months : [key]).map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
        </label>
        <button className="btn btn-primary" onClick={() => window.print()}>
          <Printer size={16} aria-hidden /> Save as PDF
        </button>
        <p className="w-full text-xs text-muted">Opens the print dialog. Choose “Save as PDF” as the printer.</p>
      </div>

      <article className="print-card card">
        <header className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-xl">Kia Seltos monthly report</h2>
            <p className="print-muted text-sm text-muted">
              {monthLabel(key)} · made {new Date().toLocaleDateString('en-IN')}
            </p>
          </div>
          {isSample && <SimulatedLabel />}
        </header>
        {trips.length === 0 ? (
          <p>No trips in this month.</p>
        ) : (
          <table className="table">
            <tbody>
              {facts.map(([k, v]) => (
                <tr key={k}>
                  <th className="w-1/3 align-top">{k}</th>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="print-muted mt-4 text-xs text-muted">
          Mileage is total km / total litres. {s.calibrated ? `Calibrated with a tank fill (factor ${s.calibrationFactor.toFixed(3)}).` : 'Not yet calibrated with a tank fill.'} Data from
          this device only.
        </p>
      </article>
    </div>
  );
}
