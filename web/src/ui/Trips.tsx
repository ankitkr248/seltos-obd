import { useEffect, useState } from 'react';
import { dataVersion, liveStore, settingsStore } from '../app/app';
import { useStore } from '../app/store';
import { ALERT_TEXT } from '../obd/alerts';
import { samplesToCsv } from '../trip/csv';
import { tripAverageKmpl } from '../trip/fuel';
import { type AlertRecord, storage } from '../trip/storage';
import type { SampleRow, TripRecord } from '../trip/tripRecorder';
import { Card, downloadFile, fmt, LiveGraph } from './common';

function duration(t: TripRecord): string {
  if (!t.end) return 'not finished';
  const min = Math.round((t.end - t.start) / 60000);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

export function Trips() {
  const version = useStore(dataVersion);
  const live = useStore(liveStore);
  const settings = useStore(settingsStore);
  const [trips, setTrips] = useState<TripRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    storage.listTrips().then(
      (t) => {
        setTrips(t);
        setError(null);
      },
      (err: unknown) => setError(`Trips are unavailable in this browser (${String(err)}).`),
    );
  }, [version, live.trip?.id]);

  const trip = trips.find((t) => t.id === selected) ?? null;

  return (
    <div className="stack">
      {error && <p className="notice bad">{error}</p>}
      {trip ? (
        <TripDetails trip={trip} activeId={live.trip?.id ?? null} price={settings.fuelPricePerL} onBack={() => setSelected(null)} />
      ) : (
        <Card title="Trips">
          <p className="muted">Saved in this browser only. Clearing browser data deletes them, so export CSV files you want to keep.</p>
          {trips.length === 0 ? (
            <p>No trips yet. A trip records automatically while the dashboard is live.</p>
          ) : (
            <table className="clickable">
              <thead>
                <tr>
                  <th>Date</th>
                  <th className="num">Distance</th>
                  <th className="num">Fuel</th>
                  <th className="num">Average</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {trips.map((saved) => {
                  // The trip being recorded is saved at start; show its live totals.
                  const t = live.trip && saved.id === live.trip.id ? live.trip : saved;
                  const avg = tripAverageKmpl(t.distance_km, t.fuel_l);
                  return (
                    <tr key={t.id} onClick={() => setSelected(t.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSelected(t.id)}>
                      <td>
                        {new Date(t.start).toLocaleString()}
                        <div className="muted">{t.id === live.trip?.id ? 'recording now' : duration(t)}</div>
                      </td>
                      <td className="num">{fmt(t.distance_km, 1)} km</td>
                      <td className="num">{fmt(t.fuel_l, 2)} L</td>
                      <td className="num">{avg !== null ? `${fmt(avg, 1)} km/l` : '–'}</td>
                      <td>
                        {t.incomplete && <span className="badge warn">gaps</span>}
                        {t.estimated && <span className="badge">est.</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>
      )}
    </div>
  );
}

function TripDetails(props: { trip: TripRecord; activeId: number | null; price: number; onBack: () => void }) {
  const { trip } = props;
  const [samples, setSamples] = useState<SampleRow[]>([]);
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [withLocation, setWithLocation] = useState(false);
  const avg = tripAverageKmpl(trip.distance_km, trip.fuel_l);
  const gearTotal = Object.values(trip.gear_s).reduce((a, b) => a + b, 0);

  useEffect(() => {
    storage.getSamples(trip.id).then(setSamples, () => setSamples([]));
    storage.getTripAlerts(trip.id).then(setAlerts, () => setAlerts([]));
  }, [trip.id]);

  const exportCsv = () =>
    downloadFile(`seltos-trip-${new Date(trip.start).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`, samplesToCsv(samples, withLocation), 'text/csv');

  const remove = async () => {
    if (!window.confirm('Delete this trip and its samples? This cannot be undone.')) return;
    await storage.deleteTrip(trip.id);
    props.onBack();
  };

  return (
    <>
      <Card
        title={new Date(trip.start).toLocaleString()}
        actions={
          <>
            <button onClick={props.onBack}>Back</button>
            <button onClick={exportCsv} disabled={samples.length === 0}>
              Export CSV
            </button>
            <button className="danger" onClick={remove} disabled={trip.id === props.activeId}>
              Delete
            </button>
          </>
        }
      >
        <dl className="facts">
          <dt>Duration</dt>
          <dd>{duration(trip)}</dd>
          <dt>Distance</dt>
          <dd>{fmt(trip.distance_km, 2)} km (from speed)</dd>
          <dt>Fuel</dt>
          <dd>
            {fmt(trip.fuel_l, 2)} L{trip.estimated ? ' (estimated)' : ''}
          </dd>
          <dt>Average</dt>
          <dd>{avg !== null ? `${fmt(avg, 1)} km/l` : '–'}</dd>
          <dt>Cost</dt>
          <dd>₹{fmt(trip.fuel_l * props.price, 0)}</dd>
          <dt>Idle</dt>
          <dd>{fmt(trip.idle_s / 60, 1)} min</dd>
          <dt>Top speed</dt>
          <dd>{fmt(trip.max_speed)} km/h</dd>
          <dt>Harsh braking / acceleration</dt>
          <dd>
            {trip.harsh_brakes} / {trip.harsh_accels}
          </dd>
        </dl>
        {trip.incomplete && <p className="notice">Some readings were missing for more than 3 s; those gaps are not counted.</p>}
        <label className="check">
          <input type="checkbox" checked={withLocation} onChange={(e) => setWithLocation(e.target.checked)} />
          Include location columns (empty on the website; the Android app fills them)
        </label>
      </Card>

      {samples.length > 1 && (
        <Card title="Speed and RPM">
          <LiveGraph points={samples.slice(-120).map((s) => ({ t: s.time, speed: s.speed, rpm: s.rpm }))} />
          <p className="muted">Last 2 minutes of the trip. The CSV has every second.</p>
        </Card>
      )}

      {gearTotal > 0 && (
        <Card title="Time in each gear">
          <div className="bars">
            {[1, 2, 3, 4, 5, 6].map((g) => {
              const sec = trip.gear_s[String(g)] ?? 0;
              return (
                <div key={g} className="bar-row">
                  <span>{g}</span>
                  <div className="bar">
                    <div style={{ width: `${(sec / gearTotal) * 100}%` }} />
                  </div>
                  <span className="num">{fmt(sec / 60, 1)} min</span>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {alerts.length > 0 && (
        <Card title="Alerts">
          <ul className="history">
            {alerts.map((a) => (
              <li key={a.id}>
                {new Date(a.time).toLocaleTimeString()}: {ALERT_TEXT[a.type]} ({fmt(a.value, 1)})
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
