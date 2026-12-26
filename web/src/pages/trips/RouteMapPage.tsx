import { lazy, Suspense, useState } from 'react';
import { EmptyState, Loading } from '../../components/EmptyState';
import { dateTime, fmt } from '../../components/format';
import { ALL_TIME } from '../../data/DashboardData';
import { useAsync, useDashboardData } from '../../data/source';
import { SPEED_BANDS } from '../../charts/speedBands';

// Leaflet and the map tiles load only when this page opens.
const RouteMap = lazy(() => import('../../charts/RouteMap'));

export default function RouteMapPage() {
  const { data, version } = useDashboardData();
  const trips = useAsync(() => data.trips(ALL_TIME), [data, version]);
  const gpsTrips = (trips.value ?? []).filter((t) => t.gps_distance_km !== null).slice(0, 50);
  const [chosen, setChosen] = useState<number | null>(null);
  const tripId = chosen ?? gpsTrips[0]?.id ?? null;
  const samples = useAsync(() => (tripId ? data.samples(tripId, 1500) : Promise.resolve([])), [data, tripId]);

  if (trips.loading && !trips.value) return <Loading />;
  if (gpsTrips.length === 0) {
    return (
      <EmptyState
        title="No trips with a route yet"
        text="The website cannot read GPS while it records. Trips recorded by the Android app have routes; import them in Settings, Data."
        action={{ label: 'Import a backup', to: '/system/settings' }}
      />
    );
  }
  const points = (samples.value ?? []).filter((s) => s.lat !== null && s.lon !== null).map((s) => ({ lat: s.lat!, lon: s.lon!, speed: s.speed }));

  return (
    <section className="card">
      <div className="card-head">
        <label className="field m-0 w-full max-w-sm">
          Trip
          <select value={tripId ?? ''} onChange={(e) => setChosen(Number(e.target.value))}>
            {gpsTrips.map((t) => (
              <option key={t.id} value={t.id}>
                {dateTime(t.start)} · {fmt(t.distance_km, 1)} km
              </option>
            ))}
          </select>
        </label>
        <ul className="m-0 flex list-none flex-wrap gap-3 p-0 text-sm" aria-label="Speed colours">
          {SPEED_BANDS.map((b) => (
            <li key={b.label} className="flex items-center gap-1.5">
              <span className="inline-block h-1.5 w-5 rounded-full" style={{ background: b.color }} aria-hidden />
              {b.label}
            </li>
          ))}
        </ul>
      </div>
      {points.length < 2 ? (
        <Loading />
      ) : (
        <Suspense fallback={<Loading />}>
          <RouteMap points={points} />
        </Suspense>
      )}
      <p className="mt-3 text-xs text-muted">Map tiles come from OpenStreetMap over the internet; the map provider sees which area is viewed.</p>
    </section>
  );
}
