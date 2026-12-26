// Fault codes: active, pending, permanent and past, with explanation, freeze frame and safe clearing.
import { Download, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { dataVersion, liveStore, session, sessionStore } from '../../app/app';
import { useStore } from '../../app/store';
import { EmptyState, Loading } from '../../components/EmptyState';
import { dateTime, fmt } from '../../components/format';
import { StatusBadge } from '../../components/StatusBadge';
import type { Fault, FaultStatus } from '../../data/DashboardData';
import { useAsync, useDashboardData } from '../../data/source';
import { explainDtc } from '../../obd/dtc';
import type { FaultSnapshot } from '../../obd/session';
import { storage } from '../../trip/storage';
import { downloadFile } from '../../ui/common';

const STATUS_TEXT: Record<FaultStatus, string> = {
  active: 'Active (stored)',
  pending: 'Pending: seen once, not confirmed yet',
  permanent: 'Permanent: clears itself after the car re-tests',
  past: 'Past: no longer reported',
};

function CodeRow(props: { f: Fault }) {
  const e = explainDtc(props.f.code);
  return (
    <li className="flex flex-col gap-1 border-b border-line py-3 last:border-0 sm:flex-row sm:items-start sm:gap-4">
      <div className="flex shrink-0 items-center gap-2 sm:w-44">
        <code className="dtc text-base">{props.f.code}</code>
        {props.f.status === 'active' && <StatusBadge status="bad" word="Active" />}
        {props.f.status === 'pending' && <StatusBadge status="warn" word="Pending" />}
      </div>
      <div className="min-w-0">
        <p>{e.text}</p>
        <p className="text-xs text-muted">
          {STATUS_TEXT[props.f.status]} · first seen {dateTime(props.f.firstSeen)} · last seen {dateTime(props.f.lastSeen)}
        </p>
      </div>
    </li>
  );
}

export default function FaultCodes() {
  const { data, version, isSample } = useDashboardData();
  const view = useStore(sessionStore);
  const live = useStore(liveStore);
  const faults = useAsync(() => data.faults(), [data, version]);
  const [snap, setSnap] = useState<FaultSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const [confirm, setConfirm] = useState({ saved: false, engineOff: false, readiness: false });
  const [, rerender] = useState(0);
  const connected = ['ready', 'live', 'checking'].includes(view.status);
  const sim = view.simulator;

  const read = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const s = await session.readFaults();
      setSnap(s);
      // Saved before anything can clear them.
      await storage.addFaultSnapshot(s).catch(() => undefined);
      dataVersion.set((v) => v + 1);
    } catch (err) {
      setMsg({ tone: 'bad', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await session.clearFaults(true);
      setConfirm({ saved: false, engineOff: false, readiness: false });
      const s = await session.readFaults();
      setSnap(s);
      await storage.addFaultSnapshot(s).catch(() => undefined);
      dataVersion.set((v) => v + 1);
      setMsg({ tone: 'good', text: 'Codes cleared. Readiness monitors have reset; the car re-tests them over the next drives.' });
    } catch (err) {
      setMsg({ tone: 'bad', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const list = faults.value ?? [];
  const current = list.filter((f) => f.status !== 'past');
  const past = list.filter((f) => f.status === 'past');
  const freeze = snap?.freezeFrame ?? list.find((f) => f.status === 'active' && f.freezeFrame)?.freezeFrame ?? null;
  const allConfirmed = confirm.saved && confirm.engineOff && confirm.readiness;
  const engineRunning = (live.snapshot?.rpm ?? 0) > 0;
  const clearable = snap ? snap.stored.length + snap.pending.length > 0 : false;

  return (
    <div className="grid grid-cols-1 gap-gap xl:grid-cols-3">
      <section className="card xl:col-span-2">
        <div className="card-head">
          <h2>Codes</h2>
          <div className="card-actions">
            <button className="primary" disabled={!connected || busy} onClick={() => void read()}>
              <RefreshCw size={16} aria-hidden /> Read codes now
            </button>
            {snap && (
              <button onClick={() => downloadFile(`seltos-faults-${snap.time.slice(0, 19).replace(/[:T]/g, '-')}.json`, JSON.stringify(snap, null, 2), 'application/json')}>
                <Download size={16} aria-hidden /> Download
              </button>
            )}
          </div>
        </div>
        {!connected && (
          <p className="mb-3 text-sm text-muted">
            {isSample ? 'Sample data shown. ' : ''}
            <Link className="text-[#a48bff] hover:underline" to="/connect">
              Connect
            </Link>{' '}
            to read the codes from the car.
          </p>
        )}
        {msg && <p className={`notice mb-3 ${msg.tone}`}>{msg.text}</p>}
        {snap && (
          <p className="mb-2">
            {snap.mil === null ? (
              <StatusBadge status="warn" word="Check-engine light unknown" />
            ) : snap.mil ? (
              <StatusBadge status="bad" word="Check-engine light ON" />
            ) : (
              <StatusBadge status="good" word="Check-engine light off" />
            )}
          </p>
        )}
        {faults.loading && !faults.value ? (
          <Loading />
        ) : current.length === 0 && past.length === 0 ? (
          <EmptyState title="No fault codes saved" text={connected ? 'Read the codes now to check the car.' : 'Connect and read the codes; every reading is saved here.'} />
        ) : (
          <>
            {current.length === 0 ? <p className="text-muted">No active, pending or permanent codes in the last reading.</p> : <ul className="m-0 list-none p-0">{current.map((f) => <CodeRow key={f.code} f={f} />)}</ul>}
            {past.length > 0 && (
              <>
                <h3>Past codes</h3>
                <ul className="m-0 list-none p-0">
                  {past.map((f) => (
                    <CodeRow key={f.code} f={f} />
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </section>

      <div className="grid grid-cols-1 content-start gap-gap">
        <section className="card">
          <h2 className="mb-1">Freeze frame</h2>
          <p className="mb-2 text-sm text-muted">Readings when the fault happened.</p>
          {freeze ? (
            <table className="table">
              <caption className="mb-1 text-left text-sm">{freeze.code}</caption>
              <tbody>
                {freeze.values.map((v) => (
                  <tr key={v.pid}>
                    <td>{v.name}</td>
                    <td className="num">
                      {fmt(v.value, v.unit === '%' ? 1 : 0)} {v.unit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-muted">None saved.</p>
          )}
        </section>

        {snap && snap.monitors.length > 0 && (
          <section className="card">
            <h2 className="mb-2">Readiness</h2>
            <ul className="monitors">
              {snap.monitors.map((m) => (
                <li key={m.name}>
                  {m.complete ? '✓' : '…'} {m.name}: {m.complete ? 'complete' : 'not complete'}
                </li>
              ))}
            </ul>
          </section>
        )}

        {clearable && (
          <section className="card">
            <h2 className="mb-2">Clear codes</h2>
            <p className="text-sm">Clearing also resets emission readiness and may hide a real problem. The codes above are saved on this device.</p>
            {sim && (
              <button
                className="mt-2"
                onClick={() => {
                  sim.setEngineRunning(!sim.engineRunning);
                  rerender((n) => n + 1);
                }}
              >
                Simulator: switch engine {sim.engineRunning ? 'off' : 'on'}
              </button>
            )}
            <label className="check">
              <input type="checkbox" checked={confirm.saved} onChange={(e) => setConfirm({ ...confirm, saved: e.target.checked })} />I have saved or downloaded the codes.
            </label>
            <label className="check">
              <input type="checkbox" checked={confirm.engineOff} onChange={(e) => setConfirm({ ...confirm, engineOff: e.target.checked })} />
              The engine is off and the ignition is on.
            </label>
            <label className="check">
              <input type="checkbox" checked={confirm.readiness} onChange={(e) => setConfirm({ ...confirm, readiness: e.target.checked })} />I understand readiness resets and a real fault may come back.
            </label>
            {engineRunning && <p className="notice bad mb-2">The engine seems to be running. Switch it off first.</p>}
            <button className="danger w-full" disabled={!allConfirmed || busy || !connected} onClick={() => void clear()}>
              Clear codes
            </button>
          </section>
        )}
      </div>
    </div>
  );
}
