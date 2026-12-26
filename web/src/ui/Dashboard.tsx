import { useEffect } from 'react';
import { keepScreenOn, liveStore, sessionStore, settingsStore, startLive, tracker } from '../app/app';
import { useStore } from '../app/store';
import { ALERT_TEXT } from '../obd/alerts';
import { VEHICLE } from '../shared';
import { METHOD_LABELS, tripAverageKmpl } from '../trip/fuel';
import { Card, fmt, LiveGraph, Tile, useMoving } from './common';

export function Dashboard(props: { onCompat: () => void }) {
  const live = useStore(liveStore);
  const view = useStore(sessionStore);
  const settings = useStore(settingsStore);
  const moving = useMoving();
  const s = live.snapshot;
  const polling = view.status === 'live' || view.status === 'ignitionOff' || view.status === 'recovering' || view.status === 'lost';
  // With the ignition off the phone may sleep again; the screen stays on only while there is data to show.
  const awake = polling && view.status !== 'ignitionOff';

  useEffect(() => {
    keepScreenOn(awake);
    return () => keepScreenOn(false);
  }, [awake]);

  if (!polling) {
    return (
      <Card title="Dashboard">
        {view.report && view.status === 'ready' ? (
          <button className="primary" onClick={() => startLive()}>
            Start live data
          </button>
        ) : (
          <>
            <p>Connect and run the compatibility check first.</p>
            <button onClick={props.onCompat}>Compatibility check</button>
          </>
        )}
      </Card>
    );
  }

  const lim = settings.limits;
  const coolantTone = s?.coolant === undefined ? undefined : s.coolant >= lim.coolantCriticalC ? 'bad' : s.coolant >= lim.coolantWarnC ? 'warn' : undefined;
  const running = (s?.rpm ?? 0) > 400;
  const voltTone =
    s?.voltage === undefined
      ? undefined
      : s.voltage > lim.highV || (running ? s.voltage < lim.lowRunningV : s.voltage < lim.lowEngineOffV)
        ? 'warn'
        : undefined;
  const rpmTone = s?.rpm !== undefined && s.rpm > lim.highRpm ? 'bad' : undefined;
  const estimated = !settings.calibrated;
  const stationary = (s?.speed ?? 0) < 3;
  const mileageValue = s?.coasting ? 'Fuel cut' : stationary ? '–' : fmt(s?.kmpl, 1);
  const trip = live.trip;
  const tripKmpl = trip ? tripAverageKmpl(trip.distance_km, trip.fuel_l) : null;

  return (
    <div className="stack">
      {view.status === 'ignitionOff' && (
        <p className="notice">
          Ignition off: the car is not answering, so live data is paused. The app checks every few seconds and carries on when
          the ignition is back on. The screen may turn off now.
        </p>
      )}
      {(view.status === 'recovering' || view.status === 'lost') && (
        <p className="notice bad">{view.status === 'recovering' ? 'Adapter not answering, reconnecting…' : 'Connection lost. Go to Connect to try again.'}</p>
      )}
      {live.recentAlerts.length > 0 && (
        <div className="alerts" role="alert">
          {live.recentAlerts.map((a) => (
            <div key={`${a.type}-${a.time}`} className={`alert ${a.type === 'coolant_critical' ? 'bad' : 'warn'}`}>
              <strong>{ALERT_TEXT[a.type]}</strong> <span>{fmt(a.value, a.type.includes('voltage') ? 1 : 0)}</span>
              <span className="muted"> {new Date(a.time).toLocaleTimeString()}</span>
            </div>
          ))}
          <button className="link" onClick={() => tracker.dismissAlerts()}>
            Dismiss
          </button>
        </div>
      )}

      <div className={`gauges${moving ? ' moving' : ''}`}>
        <Tile big label="Speed" value={fmt(s?.speed)} unit="km/h" />
        <Tile big label="RPM" value={fmt(s?.rpm)} tone={rpmTone} />
        <Tile big label="Gear" value={s?.gear ? String(s.gear) : '-'} note={s?.shift ? (s.shift === 'up' ? 'Shift up ↑' : 'Shift down ↓') : undefined} />
        <Tile label="Coolant" value={fmt(s?.coolant)} unit="°C" tone={coolantTone} />
        <Tile
          big={moving}
          label={stationary ? 'Fuel use' : 'Mileage'}
          value={stationary ? fmt(s?.lph, 2) : mileageValue}
          unit={stationary ? 'L/h' : s?.coasting ? undefined : 'km/l'}
          note={estimated ? 'estimated' : undefined}
        />
        {!moving && (
          <>
            <Tile label="Voltage" value={fmt(s?.voltage, 1)} unit="V" tone={voltTone} />
            {!stationary && <Tile label="Fuel use" value={fmt(s?.lph, 2)} unit="L/h" />}
            <Tile label="Fuel level" value={fmt(s?.fuelLevel)} unit="%" />
            <Tile label="Throttle" value={fmt(s?.throttle)} unit="%" />
            <Tile label="Load" value={fmt(s?.load)} unit="%" />
            <Tile label="Manifold" value={fmt(s?.map)} unit="kPa" />
            <Tile label="Intake air" value={fmt(s?.iat)} unit="°C" />
          </>
        )}
      </div>

      {!moving && (
        <>
          <Card>
            <LiveGraph points={live.history} />
          </Card>

          <Card title={trip ? 'Recording trip' : 'Trip'}>
            {trip ? (
              <dl className="facts">
                <dt>Started</dt>
                <dd>{new Date(trip.start).toLocaleTimeString()}</dd>
                <dt>Distance</dt>
                <dd>{fmt(trip.distance_km, 2)} km</dd>
                <dt>Fuel</dt>
                <dd>
                  {fmt(trip.fuel_l, 2)} L{estimated ? ' (estimated)' : ''}
                </dd>
                <dt>Average</dt>
                <dd>{tripKmpl !== null ? `${fmt(tripKmpl, 1)} km/l` : '–'}</dd>
                <dt>Cost</dt>
                <dd>₹{fmt(trip.fuel_l * settings.fuelPricePerL, 0)}</dd>
                <dt>Idle</dt>
                <dd>{fmt(trip.idle_s / 60, 1)} min</dd>
              </dl>
            ) : (
              <p className="muted">A trip starts after the engine runs above {VEHICLE.trip.startRpm} RPM for {VEHICLE.trip.startForS} s.</p>
            )}
            <p className="muted">
              Mileage: {s ? METHOD_LABELS[s.method] : '–'}
              {s?.fuelStatusText ? ` · Fuel system: ${s.fuelStatusText}` : ''}
            </p>
          </Card>
        </>
      )}
      {view.warnings.length > 0 && !moving && (
        <ul className="notes">
          {view.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
