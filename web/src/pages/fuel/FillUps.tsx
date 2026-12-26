// Fill-ups: litres, price, full tank or not. A full tank after a previous full tank calibrates the
// mileage (PLAN.md section 7); partial fills in between are counted in.
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { dataVersion, liveStore, settingsStore, updateSettings } from '../../app/app';
import { useStore } from '../../app/store';
import { EmptyState, Loading } from '../../components/EmptyState';
import { dateTime, fmt, money } from '../../components/format';
import { StatusBadge } from '../../components/StatusBadge';
import { ALL_TIME } from '../../data/DashboardData';
import { useAsync, useDashboardData } from '../../data/source';
import { VEHICLE } from '../../shared';
import { newCalibrationFactor } from '../../trip/fuel';
import { storage } from '../../trip/storage';

const localNow = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

export default function FillUps() {
  const { data, version, isSample } = useDashboardData();
  const s = useStore(settingsStore);
  const live = useStore(liveStore);
  const refuels = useAsync(() => data.refuels(ALL_TIME), [data, version]);
  const [form, setForm] = useState({ when: localNow(), litres: '', paid: '', full: true });
  const [msg, setMsg] = useState<{ tone: 'good' | 'bad' | ''; text: string } | null>(null);

  const rawNow = s.rawLitresTotal + (live.trip?.fuel_raw_l ?? 0);
  const distNow = s.distanceTotalKm + (live.trip?.distance_km ?? 0);
  const mark = s.fullTankMark;
  const kmSinceMark = mark ? distNow - mark.distanceTotalKm : 0;
  const appLitres = mark ? (rawNow - mark.rawLitresTotal) * s.calibrationFactor : 0;

  const save = async () => {
    const litres = parseFloat(form.litres);
    const paid = parseFloat(form.paid);
    if (!Number.isFinite(litres) || litres <= 0) {
      setMsg({ tone: 'bad', text: 'Enter the litres filled.' });
      return;
    }
    const date = new Date(form.when).toISOString();
    const price = Number.isFinite(paid) && paid > 0 ? paid : null;
    const before = s.calibrationFactor;
    let after = before;
    let text = `Saved ${fmt(litres, 2)} L.`;
    const newMark = { date, rawLitresTotal: rawNow, distanceTotalKm: distNow };

    if (form.full && mark) {
      const partials = (refuels.value ?? []).filter((r) => !r.full_tank && r.date > mark.date).reduce((a, r) => a + r.litres, 0);
      const filled = litres + partials;
      if (appLitres <= 0) {
        text = 'Saved. The app recorded no fuel since the last full tank, so it could not calibrate; this fill is the new starting point.';
      } else {
        if (kmSinceMark < VEHICLE.calibration.minDistanceKm) {
          const ok = window.confirm(`Only ${fmt(kmSinceMark)} km recorded since the last full tank; 300 km or more gives a reliable factor. Calibrate anyway?`);
          if (!ok) return;
        }
        after = newCalibrationFactor(before, filled, appLitres);
        text = `Calibrated: factor ${before.toFixed(3)} → ${after.toFixed(3)}. Tank mileage ${fmt(kmSinceMark / filled, 1)} km/l.`;
      }
    } else if (form.full) {
      text = 'Full tank saved. Drive at least 300 km with the app recording, then add the next full fill-up to calibrate.';
    }

    await storage.addRefuel({
      date,
      litres,
      price,
      full_tank: form.full,
      app_litres: form.full && mark ? appLitres : null,
      distance_km: form.full && mark ? kmSinceMark : null,
      factor_before: before,
      factor_after: after,
    });
    updateSettings({
      ...(form.full ? { fullTankMark: newMark } : {}),
      ...(after !== before ? { calibrationFactor: after, calibrated: true } : {}),
      ...(price ? { fuelPricePerL: Math.round((price / litres) * 100) / 100 } : {}),
    });
    dataVersion.set((v) => v + 1);
    setForm({ when: localNow(), litres: '', paid: '', full: true });
    setMsg({ tone: 'good', text });
  };

  const remove = async (id: number | undefined) => {
    if (id === undefined || !window.confirm('Delete this fill-up? The calibration factor stays as it is.')) return;
    await storage.deleteRefuel(id);
    dataVersion.set((v) => v + 1);
  };

  return (
    <div className="grid grid-cols-1 gap-gap xl:grid-cols-3">
      <section className="card">
        <h2 className="mb-2">Add a fill-up</h2>
        {isSample ? (
          <p className="notice">Sample data is read-only. Switch to your own data in Settings, Data, to add fill-ups.</p>
        ) : (
          <>
            <label className="field">
              When
              <input type="datetime-local" value={form.when} onChange={(e) => setForm({ ...form, when: e.target.value })} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="field">
                Litres
                <input type="number" inputMode="decimal" step="0.01" min="0" value={form.litres} onChange={(e) => setForm({ ...form, litres: e.target.value })} />
              </label>
              <label className="field">
                Amount paid (₹)
                <input type="number" inputMode="decimal" step="1" min="0" value={form.paid} onChange={(e) => setForm({ ...form, paid: e.target.value })} />
              </label>
            </div>
            <label className="check">
              <input type="checkbox" checked={form.full} onChange={(e) => setForm({ ...form, full: e.target.checked })} />
              Full tank (filled to the first click)
            </label>
            <button className="btn btn-primary w-full" onClick={() => void save()}>
              Save fill-up
            </button>
          </>
        )}
        {msg && <p className={`notice mt-3 ${msg.tone}`}>{msg.text}</p>}
      </section>

      <section className="card xl:col-span-2">
        <div className="card-head">
          <h2>Calibration</h2>
          <StatusBadge status={s.calibrated ? 'good' : 'warn'} word={s.calibrated ? 'Calibrated' : 'Estimated'} />
        </div>
        <p>
          Factor <strong>{s.calibrationFactor.toFixed(3)}</strong>.{' '}
          {s.calibrated ? 'Every L/h value is multiplied by it.' : 'Until a tank calibration is done, mileage is labelled “estimated”.'}
        </p>
        {mark ? (
          <p className="mt-2 text-sm text-muted">
            Since the full tank on {dateTime(mark.date)}: {fmt(kmSinceMark)} km recorded, the app calculated {fmt(appLitres, 2)} L.
            {kmSinceMark < VEHICLE.calibration.minDistanceKm ? ` Drive ${fmt(VEHICLE.calibration.minDistanceKm - kmSinceMark)} km more before the next full fill-up.` : ' Ready to calibrate at the next full fill-up.'}
          </p>
        ) : (
          <ol className="steps mt-2 text-sm">
            <li>Fill to the first click and save it here as a full tank.</li>
            <li>Drive at least 300 km with the app recording.</li>
            <li>Fill again at the same pump and save it as a full tank.</li>
          </ol>
        )}
        {!isSample && (
          <button
            className="link mt-2"
            onClick={() => {
              if (window.confirm('Reset the calibration factor to 1?')) updateSettings({ calibrationFactor: 1, calibrated: false });
            }}
          >
            Reset calibration
          </button>
        )}
      </section>

      <section className="card xl:col-span-3">
        <h2 className="mb-2">Fill-ups</h2>
        {refuels.loading && !refuels.value ? (
          <Loading />
        ) : (refuels.value ?? []).length === 0 ? (
          <EmptyState title="No fill-ups yet" text="Add your next fill-up above; a full tank starts the calibration." />
        ) : (
          <div className="overflow-x-auto">
            <table className="table min-w-[560px]">
              <thead>
                <tr>
                  <th>Date</th>
                  <th className="num">Litres</th>
                  <th className="num">Paid</th>
                  <th className="num">₹/L</th>
                  <th>Tank</th>
                  <th className="num">Tank mileage</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(refuels.value ?? []).map((r) => (
                  <tr key={r.id ?? r.date}>
                    <td>{dateTime(r.date)}</td>
                    <td className="num">{fmt(r.litres, 2)}</td>
                    <td className="num">{money(r.price)}</td>
                    <td className="num">{r.price ? fmt(r.price / r.litres, 2) : '–'}</td>
                    <td>{r.full_tank ? 'Full' : 'Partial'}</td>
                    <td className="num">{r.distance_km && r.full_tank ? `${fmt(r.distance_km / r.litres, 1)} km/l` : '–'}</td>
                    <td className="num">
                      {!isSample && (
                        <button className="plain text-muted hover:text-ink" aria-label="Delete fill-up" onClick={() => void remove(r.id)}>
                          <Trash2 size={16} aria-hidden />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
