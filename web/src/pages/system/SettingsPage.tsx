// Settings: fuel type and price, limits, units, data source, import, export, delete all.
import { Download, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { dataVersion, settingsStore, updateSettings } from '../../app/app';
import { noteBackup, storageStatus } from '../../app/persistence';
import { useStore } from '../../app/store';
import { dateTime, fmt } from '../../components/format';
import { importBackup, makeBackup, parseBackup } from '../../data/backup';
import { rebuildDaily } from '../../data/daily';
import { hasTripsStore } from '../../data/source';
import type { AlertLimits } from '../../obd/alerts';
import { type FuelId, VEHICLE } from '../../shared';
import { METHOD_LABELS, type MileageMethod } from '../../trip/fuel';
import { defaultSettings } from '../../trip/settings';
import { storage } from '../../trip/storage';
import { downloadFile } from '../../ui/common';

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
        {props.unit && <span className="w-12 shrink-0 text-sm text-muted">{props.unit}</span>}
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

function Section(props: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`card ${props.className ?? ''}`}>
      <h2 className="mb-2">{props.title}</h2>
      {props.children}
    </section>
  );
}

export default function SettingsPage() {
  const s = useStore(settingsStore);
  const hasTrips = useStore(hasTripsStore);
  const saved = useStore(storageStatus);
  const fileInput = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ tone: 'good' | 'bad' | ''; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const exportBackup = async () => {
    const withLocation = window.confirm(
      'The backup can include where each trip went (GPS positions), which shows places you visit.\n\nOK: include locations.\nCancel: leave them out.',
    );
    setBusy(true);
    try {
      const b = await makeBackup(withLocation);
      downloadFile(`seltos-obd-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(b), 'application/json');
      noteBackup();
      setMsg({ tone: 'good', text: `Exported ${b.trips.length} trips, ${b.refuels.length} fill-ups and ${b.reminders.length} reminders${withLocation ? ', with locations' : ', without locations'}.` });
    } catch (err) {
      setMsg({ tone: 'bad', text: `Export failed: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const importFile = async (file: File) => {
    setBusy(true);
    setMsg(null);
    try {
      const counts = await importBackup(parseBackup(await file.text()), s.cityHighwayKmh);
      if (counts.settings) updateSettings(counts.settings);
      dataVersion.set((v) => v + 1);
      setMsg({
        tone: 'good',
        text: `Imported ${counts.trips} trips (${fmt(counts.samples)} samples), ${counts.refuels} fill-ups, ${counts.faults} fault readings and ${counts.reminders} reminders. ${counts.skippedTrips ? `${counts.skippedTrips} trips were already here and were skipped.` : ''}${counts.settings ? ' Settings and calibration were restored too.' : ''}`,
      });
    } catch (err) {
      setMsg({ tone: 'bad', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const deleteAll = async () => {
    if (!window.confirm('Delete all trips, fill-ups, fault readings, reminders, reports, logs and settings on this device?')) return;
    if (!window.confirm('This cannot be undone. Export a backup first if you want to keep anything. Delete everything now?')) return;
    await storage.deleteEverything();
    try {
      localStorage.clear();
    } catch {
      /* storage blocked */
    }
    location.reload();
  };

  return (
    <div className="grid grid-cols-1 gap-gap md:grid-cols-2 xl:grid-cols-3">
      <Section title="Fuel">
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
            <option value="auto">Automatic (from the compatibility check)</option>
            {(['fuelRate', 'maf', 'speedDensity'] as MileageMethod[]).map((m) => (
              <option key={m} value={m}>
                {METHOD_LABELS[m]}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <NumberField label="VE driving" step={0.01} value={s.ve.driving} onChange={(v) => updateSettings({ ve: { ...s.ve, driving: v } })} />
          <NumberField label="VE idle" step={0.01} value={s.ve.idle} onChange={(v) => updateSettings({ ve: { ...s.ve, idle: v } })} />
        </div>
        <p className="text-xs text-muted">Tank calibration is in Fuel, Fill-ups.</p>
      </Section>

      <Section title="Units and trips">
        <label className="field">
          Mileage shown as
          <select value={s.mileageUnit} onChange={(e) => updateSettings({ mileageUnit: e.target.value as 'kmpl' | 'l100km' })}>
            <option value="kmpl">km/l</option>
            <option value="l100km">L/100 km</option>
          </select>
        </label>
        <NumberField
          label="City / highway limit"
          unit="km/h"
          value={s.cityHighwayKmh}
          onChange={(v) => {
            updateSettings({ cityHighwayKmh: Math.max(10, Math.min(120, v)) });
          }}
        />
        <p className="text-xs text-muted">Moving below this 2-minute average speed counts as city driving, at or above it as highway.</p>
        <button
          className="link mt-2"
          onClick={() =>
            void rebuildDaily(settingsStore.get().cityHighwayKmh).then(() => {
              dataVersion.set((v) => v + 1);
              setMsg({ tone: 'good', text: 'Daily summaries rebuilt with the new limit.' });
            })
          }
        >
          Rebuild summaries with this limit
        </button>
      </Section>

      <Section title="Gearbox">
        <label className="check">
          <input type="checkbox" checked={s.shiftHint} onChange={(e) => updateSettings({ shiftHint: e.target.checked })} />
          Show shift hints
        </label>
        <p className="text-sm text-muted">
          Learned RPM per km/h: {s.gearRatios.map((r, i) => `${i + 1}: ${r}`).join(' · ')} ({fmt(s.gearObservations.length)} readings)
        </p>
        <button className="link mt-2" onClick={() => updateSettings({ gearRatios: [...VEHICLE.gearbox.initialRpmPerKmh], gearObservations: [] })}>
          Forget learned ratios
        </button>
      </Section>

      <Section title="Alert limits" className="md:col-span-2">
        <p className="mb-1 text-sm text-muted">Starting values for the Seltos 1.5. The owner's manual takes priority.</p>
        <div className="grid2">
          {LIMIT_FIELDS.map((f) => (
            <NumberField key={f.key} label={f.label} unit={f.unit} step={f.step} value={s.limits[f.key]} onChange={(v) => updateSettings({ limits: { ...s.limits, [f.key]: v } })} />
          ))}
        </div>
        <button className="link" onClick={() => updateSettings({ limits: defaultSettings().limits })}>
          Restore defaults
        </button>
      </Section>

      <Section title="Data">
        <label className="field">
          Show
          <select value={s.dataSource} onChange={(e) => updateSettings({ dataSource: e.target.value as 'auto' | 'local' | 'sample' })}>
            <option value="auto">Sample data until the first trip, then mine</option>
            <option value="local">My trips only</option>
            <option value="sample">Sample data</option>
          </select>
        </label>
        <p className="mb-3 text-xs text-muted">{hasTrips ? 'Trips are recorded on this device.' : 'No trips recorded on this device yet.'} Everything stays on this device; nothing is uploaded.</p>
        <dl className="facts mb-3">
          <dt>Storage</dt>
          <dd>
            {saved.persisted === null
              ? 'The browser does not say'
              : saved.persisted
                ? 'Permanent: the browser will not remove it by itself'
                : 'Not permanent: the browser may remove it when the disk is full'}
            {saved.usedBytes !== null && ` · ${fmt(saved.usedBytes / 1e6, 1)} MB used`}
          </dd>
          <dt>Last backup</dt>
          <dd>{saved.lastBackup ? dateTime(saved.lastBackup) : 'Never'}</dd>
        </dl>
        <p className="mb-3 text-xs text-muted">Clearing this site's data in the browser deletes your trips. Only a backup file protects against that, or against a lost phone.</p>
        <div className="flex flex-col gap-2">
          <button onClick={() => void exportBackup()} disabled={busy}>
            <Download size={16} aria-hidden /> Export backup (.json)
          </button>
          <button onClick={() => fileInput.current?.click()} disabled={busy}>
            <Upload size={16} aria-hidden /> Import backup
          </button>
          <input ref={fileInput} type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && void importFile(e.target.files[0])} />
          <button className="danger" onClick={() => void deleteAll()} disabled={busy}>
            <Trash2 size={16} aria-hidden /> Delete all data
          </button>
        </div>
        <p className="mt-2 text-xs text-muted">Moving trips from the phone: Export backup there, copy the file here, Import. Importing twice adds nothing twice.</p>
        {msg && <p className={`notice mt-3 ${msg.tone}`}>{msg.text}</p>}
      </Section>
    </div>
  );
}
