import { useEffect, useState } from 'react';
import { dataVersion, liveStore, session, sessionStore } from '../app/app';
import { useStore } from '../app/store';
import { explainDtc } from '../obd/dtc';
import type { FaultSnapshot } from '../obd/session';
import { type FaultRecord, storage } from '../trip/storage';
import { Card, downloadFile, fmt, useMoving } from './common';

function CodeList(props: { title: string; codes: string[]; empty: string }) {
  return (
    <div className="codes">
      <h3>{props.title}</h3>
      {props.codes.length === 0 ? (
        <p className="muted">{props.empty}</p>
      ) : (
        <ul>
          {props.codes.map((c) => {
            const e = explainDtc(c);
            return (
              <li key={c}>
                <code className="dtc">{c}</code> {e.text}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function Faults() {
  const view = useStore(sessionStore);
  const live = useStore(liveStore);
  const version = useStore(dataVersion);
  const moving = useMoving();
  const [snap, setSnap] = useState<FaultSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const [confirm, setConfirm] = useState({ saved: false, engineOff: false, readiness: false });
  const [history, setHistory] = useState<FaultRecord[]>([]);
  const connected = ['ready', 'live', 'checking'].includes(view.status);
  const sim = view.simulator;
  const [, rerender] = useState(0);
  const simEngine = sim?.engineRunning ?? true;

  useEffect(() => {
    storage.listFaultSnapshots().then(setHistory, () => setHistory([]));
  }, [version, snap]);

  const read = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const s = await session.readFaults();
      setSnap(s);
      // Save the codes before anything can clear them.
      await storage.addFaultSnapshot(s).catch(() => undefined);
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
      setMsg({ tone: 'good', text: 'Codes cleared. Readiness monitors have reset; the car re-tests them over the next drives.' });
      setConfirm({ saved: false, engineOff: false, readiness: false });
      const s = await session.readFaults();
      setSnap(s);
    } catch (err) {
      setMsg({ tone: 'bad', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const allConfirmed = confirm.saved && confirm.engineOff && confirm.readiness;
  const engineRunning = (live.snapshot?.rpm ?? 0) > 0;

  return (
    <div className="stack">
      <Card
        title="Fault codes"
        actions={
          <>
            <button className="primary" disabled={!connected || busy} onClick={read}>
              Read codes
            </button>
            {snap && (
              <button onClick={() => downloadFile(`seltos-faults-${snap.time.slice(0, 19).replace(/[:T]/g, '-')}.json`, JSON.stringify(snap, null, 2), 'application/json')}>
                Download
              </button>
            )}
          </>
        }
      >
        {!connected && <p className="muted">Connect first.</p>}
        {msg && <p className={`notice ${msg.tone}`}>{msg.text}</p>}
        {snap && (
          <>
            <div className={`verdict ${snap.mil ? 'bad' : 'good'}`}>{snap.mil === null ? 'Check-engine light: unknown' : snap.mil ? 'Check-engine light ON' : 'Check-engine light off'}</div>
            <CodeList title="Stored" codes={snap.stored} empty="No stored codes." />
            <CodeList title="Pending" codes={snap.pending} empty="No pending codes." />
            <CodeList title="Permanent" codes={snap.permanent} empty="No permanent codes." />
            {snap.permanent.length > 0 && <p className="muted">Permanent codes cannot be cleared; they go once the car re-tests and passes.</p>}
            {snap.freezeFrame && (
              <>
                <h3>Freeze frame ({snap.freezeFrame.code})</h3>
                <p className="muted">Readings when the fault happened.</p>
                <table>
                  <tbody>
                    {snap.freezeFrame.values.map((v) => (
                      <tr key={v.pid}>
                        <td>{v.name}</td>
                        <td className="num">
                          {fmt(v.value, v.unit === '%' ? 1 : 0)} {v.unit}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            {snap.monitors.length > 0 && (
              <>
                <h3>Readiness</h3>
                <ul className="monitors">
                  {snap.monitors.map((m) => (
                    <li key={m.name} className={m.complete ? 'good' : 'warn'}>
                      {m.name}: {m.complete ? 'complete' : 'not complete'}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {snap.distanceSinceClearKm !== null && <p className="muted">Distance since codes were last cleared: {snap.distanceSinceClearKm} km</p>}
          </>
        )}
      </Card>

      {snap && snap.stored.length + snap.pending.length > 0 && (
        <Card title="Clear codes">
          {moving ? (
            <p className="notice bad">Locked while the car is moving.</p>
          ) : (
            <>
              <p>
                Clearing also resets emission readiness and may hide a real problem. The codes above are saved on this device and
                can be downloaded first.
              </p>
              {sim && (
                <div className="row">
                  <button
                    onClick={() => {
                      sim.setEngineRunning(!simEngine);
                      rerender((n) => n + 1);
                    }}
                  >
                    Simulator: switch engine {simEngine ? 'off' : 'on'}
                  </button>
                </div>
              )}
              <label className="check">
                <input type="checkbox" checked={confirm.saved} onChange={(e) => setConfirm({ ...confirm, saved: e.target.checked })} />
                I have saved or downloaded the codes.
              </label>
              <label className="check">
                <input type="checkbox" checked={confirm.engineOff} onChange={(e) => setConfirm({ ...confirm, engineOff: e.target.checked })} />
                The engine is off and the ignition is on.
              </label>
              <label className="check">
                <input type="checkbox" checked={confirm.readiness} onChange={(e) => setConfirm({ ...confirm, readiness: e.target.checked })} />
                I understand readiness resets and a real fault may come back.
              </label>
              {engineRunning && <p className="notice bad">The engine seems to be running. Switch it off first.</p>}
              <button className="danger" disabled={!allConfirmed || busy || !connected} onClick={clear}>
                Clear codes
              </button>
            </>
          )}
        </Card>
      )}

      {history.length > 0 && (
        <Card title="Saved readings">
          <ul className="history">
            {history.slice(0, 10).map((h) => (
              <li key={h.id}>
                {new Date(h.time).toLocaleString()}: {h.stored.length ? h.stored.join(', ') : 'no stored codes'}
                {h.pending.length ? ` · pending ${h.pending.join(', ')}` : ''}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
