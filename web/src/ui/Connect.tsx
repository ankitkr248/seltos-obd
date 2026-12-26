import { useState } from 'react';
import { connectAdapter, connectSimulator, disconnect, sessionStore } from '../app/app';
import { useStore } from '../app/store';
import { SCENARIOS, type ScenarioId } from '../transport/simScenarios';
import { isSecureContextOk, isWebSerialSupported } from '../transport/WebSerial';
import { Card } from './common';
import { SaveLogs } from './SaveLogs';

export function Connect(props: { onConnected: () => void }) {
  const view = useStore(sessionStore);
  const [scenario, setScenario] = useState<ScenarioId>('city');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const serialOk = isWebSerialSupported();
  const secure = isSecureContextOk();
  const connected = view.status !== 'disconnected';

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      props.onConnected();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Closing the browser's port picker is not an error worth showing.
      if (!/No port selected|NotFoundError/i.test(msg)) setError(friendly(msg));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <Card title="Real adapter">
        {!serialOk && (
          <p className="notice bad">
            This browser has no Web Serial. Use Chrome or Edge on a computer, or a recent Chrome on Android. Safari and Firefox
            do not support it. The simulator below still works.
          </p>
        )}
        {serialOk && !secure && <p className="notice bad">Web Serial needs HTTPS or localhost. Open the app from http://localhost:5173.</p>}
        <ol className="steps">
          <li>Park in the open, plug in the ELM327 and turn the ignition on.</li>
          <li>Pair the adapter in the phone or computer Bluetooth settings first (PIN usually 1234 or 0000).</li>
          <li>Tap Connect adapter and pick it from the list.</li>
        </ol>
        <button className="primary" disabled={!serialOk || !secure || busy || connected} onClick={() => run(connectAdapter)}>
          Connect adapter
        </button>
      </Card>

      <Card title="Simulated Seltos">
        <label className="field">
          Scenario
          <select value={scenario} onChange={(e) => setScenario(e.target.value as ScenarioId)} disabled={busy || connected}>
            {SCENARIOS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <p className="muted">{SCENARIOS.find((s) => s.id === scenario)?.description}</p>
        <button disabled={busy || connected} onClick={() => run(() => connectSimulator(scenario))}>
          Use simulated Seltos
        </button>
      </Card>

      {busy && <p className="notice">Connecting and running the setup sequence… usually under 10 s. If the adapter cannot find the protocol on its own, the app tries each one by hand, which can take up to a minute.</p>}
      {error && <p className="notice bad">{error}</p>}

      {connected && (
        <Card title={view.transportName ?? 'Connected'}>
          <dl className="facts">
            <dt>Adapter</dt>
            <dd>{view.setup?.version ?? '–'}</dd>
            <dt>Protocol</dt>
            <dd>{view.setup?.protocolName ?? '–'}</dd>
          </dl>
          <div className="row">
            <button className="primary" onClick={props.onConnected}>
              Compatibility check
            </button>
            <button onClick={() => void disconnect()}>Disconnect</button>
          </div>
        </Card>
      )}

      <SaveLogs />

      <details className="card">
        <summary>Adapter log ({view.log.length} lines)</summary>
        <pre className="log">
          {view.log
            .slice(-150)
            .map((e) => `${new Date(e.time).toLocaleTimeString()} ${e.dir === 'tx' ? '→' : e.dir === 'rx' ? '←' : '·'} ${e.text}`)
            .join('\n')}
        </pre>
      </details>
    </div>
  );
}

function friendly(msg: string): string {
  if (/Failed to open serial port/i.test(msg)) {
    return 'Could not open the adapter. Make sure it is paired, powered (ignition on) and not connected to another app, then try again.';
  }
  if (/No reply to ATZ/i.test(msg)) return 'The adapter did not answer. Re-pair it, or try another phone or adapter.';
  return msg;
}
