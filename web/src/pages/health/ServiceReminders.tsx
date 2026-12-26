// Service reminders: your own items with km or date limits. Not pre-filled with Kia figures;
// enter them from the owner's manual.
import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { dataVersion, settingsStore } from '../../app/app';
import { useStore } from '../../app/store';
import { EmptyState, Loading } from '../../components/EmptyState';
import { dateOnly, fmt } from '../../components/format';
import { StatusBadge } from '../../components/StatusBadge';
import { addMonths, reminderState } from '../../data/reminders';
import { useAsync } from '../../data/source';
import { type ReminderRecord, storage } from '../../trip/storage';

const blank = (km: number): ReminderRecord => ({
  id: `r-${Date.now()}`,
  name: '',
  everyKm: null,
  everyMonths: null,
  lastDoneDate: new Date().toISOString().slice(0, 10),
  lastDoneKm: km,
});

export default function ServiceReminders() {
  const version = useStore(dataVersion);
  const s = useStore(settingsStore);
  const reminders = useAsync(() => storage.listReminders(), [version]);
  const [edit, setEdit] = useState<ReminderRecord | null>(null);
  const [kmAgo, setKmAgo] = useState('0');
  const total = s.distanceTotalKm;

  const save = async () => {
    if (!edit || !edit.name.trim() || (!edit.everyKm && !edit.everyMonths)) return;
    const ago = Math.max(0, parseFloat(kmAgo) || 0);
    await storage.saveReminder({ ...edit, name: edit.name.trim(), lastDoneKm: total - ago });
    setEdit(null);
    dataVersion.set((v) => v + 1);
  };
  const done = async (r: ReminderRecord) => {
    await storage.saveReminder({ ...r, lastDoneDate: new Date().toISOString().slice(0, 10), lastDoneKm: total });
    dataVersion.set((v) => v + 1);
  };
  const remove = async (r: ReminderRecord) => {
    if (!window.confirm(`Delete the reminder "${r.name}"?`)) return;
    await storage.deleteReminder(r.id);
    dataVersion.set((v) => v + 1);
  };

  if (reminders.loading && !reminders.value) return <Loading />;
  const list = (reminders.value ?? []).map((r) => ({ r, st: reminderState(r, total) })).sort((a, b) => Number(b.st.due) - Number(a.st.due) || Number(b.st.soon) - Number(a.st.soon));

  return (
    <div className="grid grid-cols-1 gap-gap xl:grid-cols-3">
      <section className="card xl:col-span-2">
        <div className="card-head">
          <h2>Reminders</h2>
          <button
            className="primary"
            onClick={() => {
              setEdit(blank(total));
              setKmAgo('0');
            }}
          >
            <Plus size={16} aria-hidden /> Add reminder
          </button>
        </div>
        {list.length === 0 ? (
          <EmptyState title="No reminders yet" text="Add items such as engine oil, air filter or brake fluid, with the intervals from your owner's manual." />
        ) : (
          <ul className="m-0 list-none p-0">
            {list.map(({ r, st }) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3 last:border-0">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    {r.name}
                    {st.due ? <StatusBadge status="bad" word="Due" /> : st.soon ? <StatusBadge status="warn" word="Due soon" /> : <StatusBadge status="good" />}
                  </p>
                  <p className="text-sm text-muted">
                    {[r.everyKm ? `every ${fmt(r.everyKm)} km` : null, r.everyMonths ? `every ${r.everyMonths} months` : null].filter(Boolean).join(' or ')} · last done{' '}
                    {dateOnly(r.lastDoneDate)}
                  </p>
                  <p className="text-sm">
                    {st.kmLeft !== null && (st.kmLeft > 0 ? `${fmt(st.kmLeft)} km left` : `${fmt(-st.kmLeft)} km overdue`)}
                    {st.kmLeft !== null && st.daysLeft !== null && ' · '}
                    {st.daysLeft !== null &&
                      (st.daysLeft > 0 ? `by ${dateOnly(addMonths(r.lastDoneDate, r.everyMonths!).toISOString())}` : `${fmt(-st.daysLeft)} days overdue`)}
                  </p>
                </div>
                <div className="card-actions">
                  <button onClick={() => void done(r)}>
                    <Check size={16} aria-hidden /> Done today
                  </button>
                  <button
                    aria-label={`Edit ${r.name}`}
                    onClick={() => {
                      setEdit(r);
                      setKmAgo(String(Math.max(0, Math.round(total - r.lastDoneKm))));
                    }}
                  >
                    <Pencil size={16} aria-hidden />
                  </button>
                  <button aria-label={`Delete ${r.name}`} onClick={() => void remove(r)}>
                    <Trash2 size={16} aria-hidden />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        {edit ? (
          <>
            <h2 className="mb-2">{reminders.value?.some((r) => r.id === edit.id) ? 'Edit reminder' : 'New reminder'}</h2>
            <label className="field">
              Item
              <input value={edit.name} placeholder="e.g. Engine oil and filter" onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="field">
                Every (km)
                <input type="number" min="0" inputMode="numeric" value={edit.everyKm ?? ''} onChange={(e) => setEdit({ ...edit, everyKm: e.target.value ? Number(e.target.value) : null })} />
              </label>
              <label className="field">
                Every (months)
                <input type="number" min="0" inputMode="numeric" value={edit.everyMonths ?? ''} onChange={(e) => setEdit({ ...edit, everyMonths: e.target.value ? Number(e.target.value) : null })} />
              </label>
            </div>
            <label className="field">
              Last done on
              <input type="date" value={edit.lastDoneDate.slice(0, 10)} onChange={(e) => setEdit({ ...edit, lastDoneDate: e.target.value })} />
            </label>
            <label className="field">
              km driven since then (if you know)
              <input type="number" min="0" inputMode="numeric" value={kmAgo} onChange={(e) => setKmAgo(e.target.value)} />
            </label>
            <p className="text-xs text-muted">Distance counts the km this app records, so trips driven without it are not included.</p>
            <div className="row">
              <button className="primary" disabled={!edit.name.trim() || (!edit.everyKm && !edit.everyMonths)} onClick={() => void save()}>
                Save
              </button>
              <button onClick={() => setEdit(null)}>Cancel</button>
            </div>
          </>
        ) : (
          <>
            <h2 className="mb-2">How it works</h2>
            <p className="text-sm text-muted">
              Enter each item with the km or months from the owner's manual. A reminder is due when either limit is reached, and
              shows “due soon” in the last 10 %. Fault codes and this page show a badge in the menu when something is due.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
