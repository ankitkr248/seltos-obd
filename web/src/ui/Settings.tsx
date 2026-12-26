import { useEffect, useState } from 'react';
import { dataVersion, liveStore, settingsStore, updateSettings } from '../app/app';
import { useStore } from '../app/store';
import type { AlertLimits } from '../obd/alerts';
import { type FuelId, VEHICLE } from '../shared';
import { METHOD_LABELS, type MileageMethod, newCalibrationFactor } from '../trip/fuel';
import { defaultSettings } from '../trip/settings';
import { type RefuelRecord, storage } from '../trip/storage';
import { Card, fmt } from './common';

function NumberField(props: { label: string; value: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="field">
      {props.label}
      <span className="with-unit">
        <input
          type="number"
          inputMode="decimal"
          step={props.step ?? 1}
          value={props.value}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            if (Number.isFinite(v)) props.onChange(v);
          }}
        />
        {props.unit && <span className="muted">{props.unit}</span>}
      </span>
    </label>
  );
}

const LIMIT_FIELDS: { key: keyof AlertLimits; label: string; unit: string; step: number }[] = [
  { key: 'coolantWarnC', label: 'Coolant warning', unit: '°C', step: 1 },
  { key: 'coolantCriticalC', label: 'Coolant critical', unit: '°C', step: 1 },
  { key: 'lowEngineOffV', label: 'Low voltage, engine off', unit: 'V', step: 0.1 },
  { key: 'lowRunningV', label: 'Low voltage, engine running', unit: 'V', step: 0.1 },
  { key: 'lowRunningForS', label: '… for at least', unit: 's', step: 10 },
  { key: 'highV', label: 'High voltage', unit: 'V', step: 0.1 },
  { key: 'highForS', label: '… for at least', unit: 's', step: 1 },
  { key: 'highRpm', label: 'High RPM', unit: 'rpm', step: 100 },
];

export function SettingsScreen() {
  const s = useStore(settingsStore);
  const live = useStore(liveStore);
  const version = useStore(dataVersion);
  const [refuels, setRefuels] = useState<RefuelRecord[]>([]);
  const [litres, setLitres] = useState('');
  const [price, setPrice] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    storage.listRefuels().then(setRefuels, () => setRefuels([]));
  }, [version, msg]);

  // Include the trip being recorded right now.
  const rawNow = s.rawLitresTotal + (live.trip?.fuel_raw_l ?? 0);
  const distNow = s.distanceTotalKm + (live.trip?.distance_km ?? 0);
  const mark = s.fullTankMark;
  const rawSinceMark = mark ? rawNow - mark.rawLitresTotal : 0;
  const kmSinceMark = mark ? distNow - mark.distanceTotalKm : 0;
  const appLitres = rawSinceMark * s.calibrationFactor;

  const markFull = () => {
    updateSettings({ fullTankMark: { date: new Date().toISOString(), rawLitresTotal: rawNow, distanceTotalKm: distNow } });
    setMsg('Full tank marked. Drive at least 300 km with the app recording, then fill again at the same pump.');
  };

  const saveFill = async () => {
    const filled = parseFloat(litres);
    if (!mark || !Number.isFinite(filled) || filled <= 0) return;
    if (kmSinceMark < VEHICLE.calibration.minDistanceKm) {
      const ok = window.confirm(`Only ${fmt(kmSinceMark, 0)} km recorded since the full tank; 300 km or more gives a reliable factor. Use it anyway?`);
      if (!ok) return;
    }
    if (appLitres <= 0) {
      setMsg('The app has not recorded any fuel since the full tank, so it cannot calibrate.');
      return;
    }
    const before = s.calibrationFactor;
    const after = newCalibrationFactor(before, filled, appLitres);
    const p = parseFloat(price);
    await storage
      .addRefuel({
        date: new Date().toISOString(),
        litres: filled,
        price: Number.isFinite(p) ? p : null,
        full_tank: true,
        app_litres: appLitres,
        distance_km: kmSinceMark,
        factor_before: before,
        factor_after: after,
      })
      .catch(() => undefined);
    updateSettings({
      calibrationFactor: after,
      calibrated: true,
      // Filled to full again: the next calibration starts here.
      fullTankMark: { date: new Date().toISOString(), rawLitresTotal: rawNow, distanceTotalKm: distNow },
      ...(Number.isFinite(p) && filled > 0 ? { fuelPricePerL: Math.round((p / filled) * 100) / 100 } : {}),
    });
    setLitres('');
    setPrice('');
    setMsg(`Calibrated: factor ${before.toFixed(3)} → ${after.toFixed(3)}. Tank mileage ${fmt(kmSinceMark / filled, 1)} km/l.`);
  };

  return (
    <div className="stack">
      <Card title="Fuel">
        <label className="field">
          Fuel type
          <select value={s.fuel} onChange={(e) => updateSettings({ fuel: e.target.value as FuelId })}>
            {(Object.keys(VEHICLE.fuels) as FuelId[]).map((id) => (
              <option key={id} value={id}>
                {VEHICLE.fuels[id].label} (AFR {VEHICLE.fuels[id].afr})
              </option>
            ))}
          </select>
        </label>
        <NumberField label="Fuel price" unit="₹/L" step={0.1} value={s.fuelPricePerL} onChange={(v) => updateSettings({ fuelPricePerL: v })} />
        <label className="field">
          Mileage method
          <select value={s.mileageMethod} onChange={(e) => updateSettings({ mileageMethod: e.target.value as MileageMethod | 'auto' })}>
            <option value="auto">Automatic (from the compatibility report)</option>
            {(['fuelRate', 'maf', 'speedDensity'] as MileageMethod[]).map((m) => (
              <option key={m} value={m}>
                {METHOD_LABELS[m]}
              </option>
            ))}
          </select>
        </label>
        <NumberField label="VE while driving" step={0.01} value={s.ve.driving} onChange={(v) => updateSettings({ ve: { ...s.ve, driving: v } })} />
        <NumberField label="VE at idle" step={0.01} value={s.ve.idle} onChange={(v) => updateSettings({ ve: { ...s.ve, idle: v } })} />
      </Card>

      <Card title="Tank calibration">
        <p>
          Factor <strong>{s.calibrationFactor.toFixed(3)}</strong> · {s.calibrated ? 'calibrated' : 'not calibrated yet: mileage is labelled “estimated”'}
        </p>
        <ol className="steps">
          <li>Fill to the first click and tap Full tank.</li>
          <li>Drive at least 300 km with the app recording.</li>
          <li>Fill again at the same pump and enter the litres.</li>
        </ol>
        <div className="row">
          <button onClick={markFull}>Full tank</button>
        </div>
        {mark && (
          <>
            <p className="muted">
              Since {new Date(mark.date).toLocaleDateString()}: {fmt(kmSinceMark, 0)} km, app calculated {fmt(appLitres, 2)} L.
            </p>
            <div className="row">
              <label className="field">
                Litres filled
                <input type="number" inputMode="decimal" step={0.01} value={litres} onChange={(e) => setLitres(e.target.value)} />
              </label>
              <label className="field">
                Amount paid (₹, optional)
                <input type="number" inputMode="decimal" step={1} value={price} onChange={(e) => setPrice(e.target.value)} />
              </label>
            </div>
            <button className="primary" disabled={!litres} onClick={saveFill}>
              Save fill and calibrate
            </button>
          </>
        )}
        {msg && <p className="notice">{msg}</p>}
        {refuels.length > 0 && (
          <ul className="history">
            {refuels.slice(0, 5).map((r) => (
              <li key={r.id}>
                {new Date(r.date).toLocaleDateString()}: {fmt(r.litres, 2)} L filled, app {fmt(r.app_litres, 2)} L, factor {r.factor_before.toFixed(3)} →{' '}
                {r.factor_after.toFixed(3)}
              </li>
            ))}
          </ul>
        )}
        <button
          className="link"
          onClick={() => {
            if (window.confirm('Reset the calibration factor to 1?')) updateSettings({ calibrationFactor: 1, calibrated: false });
          }}
        >
          Reset calibration
        </button>
      </Card>

      <Card title="Alert limits">
        <p className="muted">Starting values for the Seltos 1.5. The owner's manual takes priority.</p>
        <div className="grid2">
          {LIMIT_FIELDS.map((f) => (
            <NumberField
              key={f.key}
              label={f.label}
              unit={f.unit}
              step={f.step}
              value={s.limits[f.key]}
              onChange={(v) => updateSettings({ limits: { ...s.limits, [f.key]: v } })}
            />
          ))}
        </div>
        <button className="link" onClick={() => updateSettings({ limits: defaultSettings().limits })}>
          Restore defaults
        </button>
      </Card>

      <Card title="Gearbox">
        <label className="check">
          <input type="checkbox" checked={s.shiftHint} onChange={(e) => updateSettings({ shiftHint: e.target.checked })} />
          Show shift hints
        </label>
        <p className="muted">
          RPM per km/h, learned from {s.gearObservations.length} readings: {s.gearRatios.map((r, i) => `${i + 1}: ${r}`).join(' · ')}
        </p>
        <button
          className="link"
          onClick={() => updateSettings({ gearRatios: [...VEHICLE.gearbox.initialRpmPerKmh], gearObservations: [] })}
        >
          Forget learned ratios
        </button>
      </Card>
    </div>
  );
}
