import { useState } from 'react';
import { settingsStore } from '../../app/app';
import { useStore } from '../../app/store';
import { LineCard } from '../../charts/LineCard';
import { EmptyState, Loading } from '../../components/EmptyState';
import { dateTime, duration, fmt, mileageText, money } from '../../components/format';
import { ALL_TIME, type Trip } from '../../data/DashboardData';
import { useAsync, useDashboardData } from '../../data/source';
import { drivingStyle, mileageOf, tripDurationS, tripKind } from '../../data/summaries';

export default function Compare() {
  const { data, version } = useDashboardData();
  const s = useStore(settingsStore);
  const trips = useAsync(() => data.trips(ALL_TIME), [data, version]);
  const list = (trips.value ?? []).filter((t) => t.end).slice(0, 200);
  const [ids, setIds] = useState<[number | null, number | null]>([null, null]);
  const a = list.find((t) => t.id === ids[0]) ?? list[0];
  const b = list.find((t) => t.id === ids[1]) ?? list.find((t) => t.id !== a?.id);
  const sa = useAsync(() => (a ? data.samples(a.id, 600) : Promise.resolve([])), [data, a?.id]);
  const sb = useAsync(() => (b ? data.samples(b.id, 600) : Promise.resolve([])), [data, b?.id]);

  if (trips.loading && !trips.value) return <Loading />;
  if (list.length < 2 || !a || !b) return <EmptyState title="Compare needs two trips" text="Record at least two trips." action={{ label: 'Connect', to: '/connect' }} />;

  const pick = (i: 0 | 1) => (
    <label className="field m-0 flex-1">
      Trip {i === 0 ? 'A' : 'B'}
      <select value={(i === 0 ? a : b).id} onChange={(e) => setIds(i === 0 ? [Number(e.target.value), ids[1]] : [ids[0], Number(e.target.value)])}>
        {list.map((t) => (
          <option key={t.id} value={t.id}>
            {dateTime(t.start)} · {fmt(t.distance_km, 1)} km
          </option>
        ))}
      </select>
    </label>
  );

  const rows: [string, (t: Trip) => string][] = [
    ['Date', (t) => dateTime(t.start)],
    ['Type', (t) => tripKind(t, s.cityHighwayKmh)],
    ['Distance', (t) => `${fmt(t.distance_km, 1)} km`],
    ['Time', (t) => duration(tripDurationS(t))],
    ['Average moving speed', (t) => `${fmt(t.distance_km / (Math.max(1, tripDurationS(t) - t.idle_s) / 3600), 0)} km/h`],
    ['Mileage', (t) => mileageText(mileageOf(t.distance_km, t.fuel_l), s.mileageUnit)],
    ['Fuel', (t) => `${fmt(t.fuel_l, 2)} L`],
    ['Cost', (t) => money(t.fuel_l * s.fuelPricePerL)],
    ['Idle', (t) => `${fmt((t.idle_s / Math.max(1, tripDurationS(t))) * 100, 0)}%`],
    ['Top speed', (t) => `${fmt(t.max_speed)} km/h`],
    ['Harsh braking per 100 km', (t) => fmt(drivingStyle([t]).brakesPer100, 1)],
  ];

  // Speed against minutes from the start, both trips on one chart.
  const byMinute = new Map<number, { minute: number; a: number | null; b: number | null }>();
  const add = (rowsIn: { time: number; speed: number | null }[], start: number, key: 'a' | 'b') => {
    for (const r of rowsIn) {
      const m = Math.round((r.time - start) / 60000);
      const e = byMinute.get(m) ?? { minute: m, a: null, b: null };
      e[key] = Math.max(e[key] ?? 0, r.speed ?? 0);
      byMinute.set(m, e);
    }
  };
  add(sa.value ?? [], a.start, 'a');
  add(sb.value ?? [], b.start, 'b');
  const chart = [...byMinute.values()].sort((x, y) => x.minute - y.minute);

  return (
    <div className="grid grid-cols-1 gap-gap">
      <section className="card">
        <div className="flex flex-wrap gap-3">
          {pick(0)}
          {pick(1)}
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th />
                <th className="num">Trip A</th>
                <th className="num">Trip B</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, f]) => (
                <tr key={label}>
                  <td className="text-muted">{label}</td>
                  <td className="num">{f(a)}</td>
                  <td className="num">{f(b)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {chart.length > 1 && (
        <LineCard
          title="Top speed in each minute"
          subtitle="Minutes from the start of each trip"
          data={chart.map((c) => ({ ...c, label: `${c.minute} min` }))}
          x="label"
          series={[
            { key: 'a', label: 'Trip A' },
            { key: 'b', label: 'Trip B' },
          ]}
          unit="km/h"
          decimals={0}
        />
      )}
    </div>
  );
}
