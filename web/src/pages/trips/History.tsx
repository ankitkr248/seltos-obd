import { ArrowDown, ArrowUp, Download, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { dataVersion, liveStore, settingsStore } from '../../app/app';
import { useStore } from '../../app/store';
import { AreaCard } from '../../charts/AreaCard';
import { BarCard } from '../../charts/BarCard';
import { EmptyState, Loading } from '../../components/EmptyState';
import { dateTime, duration, fmt, mileageText, money } from '../../components/format';
import { ALL_TIME, type Trip } from '../../data/DashboardData';
import { useAsync, useDashboardData } from '../../data/source';
import { mileageOf, tripDurationS, tripKind } from '../../data/summaries';
import { samplesToCsv } from '../../trip/csv';
import { storage } from '../../trip/storage';
import { downloadFile } from '../../ui/common';

type SortKey = 'start' | 'distance' | 'duration' | 'mileage' | 'fuel' | 'cost';

export default function History() {
  const { data, version, isSample } = useDashboardData();
  const s = useStore(settingsStore);
  const live = useStore(liveStore);
  const trips = useAsync(() => data.trips(ALL_TIME), [data, version]);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'start', desc: true });
  const [selected, setSelected] = useState<number | null>(null);

  const rows = useMemo(() => {
    const list = (trips.value ?? []).map((t) => (live.trip && t.id === live.trip.id ? live.trip : t));
    const q = query.trim().toLowerCase();
    const filtered = q
      ? list.filter((t) => {
          const kind = tripKind(t, s.cityHighwayKmh);
          const text = `${dateTime(t.start)} ${new Date(t.start).toLocaleDateString('en-IN', { weekday: 'long', month: 'long' })} ${kind} ${t.incomplete ? 'gaps incomplete' : ''} ${t.estimated ? 'estimated' : ''}`;
          return text.toLowerCase().includes(q);
        })
      : list;
    const value = (t: Trip): number => {
      switch (sort.key) {
        case 'start':
          return t.start;
        case 'distance':
          return t.distance_km;
        case 'duration':
          return tripDurationS(t);
        case 'mileage':
          return mileageOf(t.distance_km, t.fuel_l) ?? -1;
        case 'fuel':
        case 'cost':
          return t.fuel_l;
      }
    };
    return [...filtered].sort((a, b) => (sort.desc ? value(b) - value(a) : value(a) - value(b)));
  }, [trips.value, live.trip, query, sort, s.cityHighwayKmh]);

  if (trips.loading && !trips.value) return <Loading />;
  if ((trips.value ?? []).length === 0) {
    return <EmptyState title="Record your first trip" text="Trips record by themselves while Live data is running." action={{ label: 'Connect', to: '/connect' }} />;
  }

  const trip = rows.find((t) => t.id === selected) ?? (trips.value ?? []).find((t) => t.id === selected);
  if (trip) return <TripDetails trip={trip} onBack={() => setSelected(null)} readOnly={isSample} activeId={live.trip?.id ?? null} />;

  const header = (key: SortKey, label: string, num = true) => (
    <th className={num ? 'num' : ''} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button className="plain inline-flex items-center gap-1 font-medium text-muted hover:text-ink" onClick={() => setSort({ key, desc: sort.key === key ? !sort.desc : true })}>
        {label}
        {sort.key === key && (sort.desc ? <ArrowDown size={13} aria-hidden /> : <ArrowUp size={13} aria-hidden />)}
      </button>
    </th>
  );

  return (
    <section className="card">
      <div className="card-head">
        <label className="relative w-full max-w-sm">
          <span className="sr-only">Search trips</span>
          <Search size={16} aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input className="input pl-9" placeholder="Search: date, month, weekday, city, highway…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <p className="text-sm text-muted">{rows.length} trips</p>
      </div>
      <div className="overflow-x-auto">
        <table className="table min-w-[640px]">
          <thead>
            <tr>
              {header('start', 'Date', false)}
              {header('distance', 'Distance')}
              {header('duration', 'Time')}
              {header('mileage', 'Mileage')}
              {header('fuel', 'Fuel')}
              {header('cost', 'Cost')}
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className="cursor-pointer hover:bg-page" onClick={() => setSelected(t.id)}>
                <td>
                  <button className="plain text-left text-ink hover:underline" onClick={() => setSelected(t.id)}>
                    {dateTime(t.start)}
                  </button>
                  <div className="text-xs text-muted">
                    {t.id === live.trip?.id ? 'recording now' : tripKind(t, s.cityHighwayKmh)}
                    {t.simulated ? ' · simulated' : ''}
                    {t.incomplete ? ' · gaps' : ''}
                    {t.estimated ? ' · estimated' : ''}
                  </div>
                </td>
                <td className="num">{fmt(t.distance_km, 1)} km</td>
                <td className="num">{duration(tripDurationS(t))}</td>
                <td className="num">{mileageText(mileageOf(t.distance_km, t.fuel_l), s.mileageUnit)}</td>
                <td className="num">{fmt(t.fuel_l, 2)} L</td>
                <td className="num">{money(t.fuel_l * s.fuelPricePerL)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function TripDetails(props: { trip: Trip; onBack: () => void; readOnly: boolean; activeId: number | null }) {
  const { trip } = props;
  const { data } = useDashboardData();
  const s = useStore(settingsStore);
  const samples = useAsync(() => data.samples(trip.id, 1000), [data, trip.id]);
  const [busy, setBusy] = useState(false);
  const kmpl = mileageOf(trip.distance_km, trip.fuel_l);
  const gears = [1, 2, 3, 4, 5, 6].map((g) => ({ gear: String(g), min: (trip.gear_s[String(g)] ?? 0) / 60 }));

  const exportCsv = async () => {
    setBusy(true);
    try {
      // The CSV has every second, not the reduced chart points.
      const rows = props.readOnly ? await data.samples(trip.id, Number.MAX_SAFE_INTEGER) : await storage.getSamples(trip.id);
      downloadFile(`seltos-trip-${new Date(trip.start).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`, samplesToCsv(rows, true), 'text/csv');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm('Delete this trip and its samples? This cannot be undone.')) return;
    await storage.deleteTrip(trip.id);
    dataVersion.set((v) => v + 1);
    props.onBack();
  };

  return (
    <div className="grid grid-cols-1 gap-gap xl:grid-cols-3">
      <section className="card xl:col-span-3">
        <div className="card-head">
          <h2>{dateTime(trip.start)}</h2>
          <div className="card-actions">
            <button onClick={props.onBack}>Back to list</button>
            <button onClick={() => void exportCsv()} disabled={busy}>
              <Download size={16} aria-hidden /> Export CSV
            </button>
            <button className="danger" onClick={() => void remove()} disabled={props.readOnly || trip.id === props.activeId} title={props.readOnly ? 'Sample data cannot be deleted' : undefined}>
              <Trash2 size={16} aria-hidden /> Delete
            </button>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ['Distance', `${fmt(trip.distance_km, 2)} km`],
            ['Time', duration(tripDurationS(trip))],
            ['Mileage', `${mileageText(kmpl, s.mileageUnit)}${trip.estimated ? ' (est.)' : ''}`],
            ['Fuel', `${fmt(trip.fuel_l, 2)} L`],
            ['Cost', money(trip.fuel_l * s.fuelPricePerL)],
            ['Idle', duration(trip.idle_s)],
            ['Top speed', `${fmt(trip.max_speed)} km/h`],
            ['Harsh braking / acceleration', `${trip.harsh_brakes} / ${trip.harsh_accels}`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg bg-page p-3">
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="m-0 text-lg font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
        {trip.incomplete && <p className="notice mt-3">Some readings were missing for more than 3 s; those gaps are not counted.</p>}
      </section>
      {samples.value && samples.value.length > 1 ? (
        <AreaCard
          className="xl:col-span-2"
          title="Speed"
          data={samples.value.map((x) => ({ min: (x.time - trip.start) / 60000, speed: x.speed }))}
          x="min"
          xLabel="Minute"
          y="speed"
          yLabel="Speed"
          unit="km/h"
          markMax
          xFormat={(v) => `${fmt(v, 0)} min`}
        />
      ) : (
        <div className="xl:col-span-2">
          <EmptyState title="No samples saved for this trip" />
        </div>
      )}
      <BarCard title="Time in each gear" data={gears} x="gear" xLabel="Gear" series={[{ key: 'min', label: 'Time' }]} unit="min" decimals={1} />
    </div>
  );
}
