import { useEffect, useState } from 'react';
import { runCompatibility, sessionStore, startLive } from '../app/app';
import { useStore } from '../app/store';
import { type CompatibilityReport, maskVin } from '../obd/compatibility';
import { Card, downloadFile, fmt } from './common';

export function Compatibility(props: { onOpenDashboard: () => void; onConnect: () => void }) {
  const view = useStore(sessionStore);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showVin, setShowVin] = useState(false);
  const report = view.report;
  const canRun = view.status === 'ready' && !!view.setup;

  const run = () => {
    setError(null);
    setStep('Starting');
    runCompatibility(setStep)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setStep(null));
  };

  // The check is the first screen after connecting: run it automatically once.
  useEffect(() => {
    if (canRun && !report) run();
  }, [canRun, report]);

  if (view.status === 'disconnected') {
    return (
      <Card title="Compatibility check">
        <p>Connect the adapter or the simulator first.</p>
        <button className="primary" onClick={props.onConnect}>
          Go to Connect
        </button>
      </Card>
    );
  }

  const download = (r: CompatibilityReport) => {
    const out = { ...r, vin: showVin ? r.vin : maskVin(r.vin) };
    downloadFile(`seltos-compatibility-${r.createdAt.slice(0, 19).replace(/[:T]/g, '-')}.json`, JSON.stringify(out, null, 2), 'application/json');
  };

  const open = () => {
    try {
      startLive();
      props.onOpenDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="stack">
      {step && <p className="notice">Checking: {step}…</p>}
      {error && <p className="notice bad">{error}</p>}

      {report && (
        <>
          <Card
            title="Result"
            actions={
              <>
                <button onClick={() => download(report)}>Download JSON</button>
                <button onClick={run} disabled={!canRun || !!step}>
                  Run again
                </button>
              </>
            }
          >
            <div className={`verdict ${report.result === 'Full' ? 'good' : report.result === 'Partial' ? 'warn' : 'bad'}`}>{report.result}</div>
            <p>{report.reason}</p>
            <p>
              <strong>Next step:</strong> {report.nextStep}
            </p>
            {report.result !== 'Not compatible' && report.service01 && (
              <button className="primary" onClick={open} disabled={view.status === 'live' || view.status === 'ignitionOff'}>
                Open dashboard
              </button>
            )}
          </Card>

          <Card title="Details">
            <dl className="facts">
              <dt>Adapter</dt>
              <dd>{report.adapterVersion ?? '–'} {report.adapterInfo && report.adapterInfo !== report.adapterVersion ? `(${report.adapterInfo})` : ''}</dd>
              <dt>Battery</dt>
              <dd>{report.batteryVoltage !== null ? `${fmt(report.batteryVoltage, 1)} V` : '–'}</dd>
              <dt>Protocol</dt>
              <dd>
                {report.protocol.name}
                {report.protocol.number ? ` (${report.protocol.number})` : ''}
              </dd>
              <dt>Readings per second</dt>
              <dd>{report.readingsPerSecond ?? '–'}</dd>
              <dt>Mileage method</dt>
              <dd>{report.mileageMethodLabel}</dd>
              <dt>VIN</dt>
              <dd>
                <code>{showVin ? (report.vin ?? '–') : maskVin(report.vin)}</code>{' '}
                {report.vin && (
                  <button className="link" onClick={() => setShowVin(!showVin)}>
                    {showVin ? 'Hide' : 'Show'}
                  </button>
                )}
              </dd>
              {report.service22Rpm !== null && (
                <>
                  <dt>Service 22 RPM</dt>
                  <dd>{fmt(report.service22Rpm)}</dd>
                </>
              )}
            </dl>
            {report.notes.length > 0 && (
              <ul className="notes">
                {report.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </Card>

          {report.readings.length > 0 && (
            <Card title={`Supported readings (${report.readings.length})`}>
              <table>
                <thead>
                  <tr>
                    <th>PID</th>
                    <th>Reading</th>
                    <th className="num">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {report.readings.map((r) => (
                    <tr key={r.pid}>
                      <td>
                        <code>{r.pid}</code>
                      </td>
                      <td>{r.name}</td>
                      <td className="num">
                        {r.value} {r.unit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted">All supported PIDs: {report.supportedPids.join(' ')}</p>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
