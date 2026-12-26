import { useEffect, useState } from 'react';
import { useStore } from '../app/store';
import { sessionStore } from '../app/app';
import { canShareFiles, clearSavedLog, describeFiles, downloadFiles, exportFiles, savedLogCount, shareFiles } from '../app/logbook';
import { Card } from './common';

/** One tap to send the saved log and data off the phone, instead of screenshots. */
export function SaveLogs() {
  const view = useStore(sessionStore);
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; tone?: 'bad' | 'good' } | null>(null);
  // Files kept when the share sheet needs a second tap.
  const [ready, setReady] = useState<File[] | null>(null);
  const shareOk = canShareFiles();

  useEffect(() => {
    savedLogCount().then(setCount, () => setCount(null));
  }, [view.status, msg]);

  const share = async (files: File[]) => {
    const r = await shareFiles(files);
    if (r === 'shared') setMsg({ text: 'Sent.', tone: 'good' });
    else if (r === 'cancelled') setMsg(null);
    else if (r === 'blocked') {
      setReady(files);
      setMsg({ text: 'Files are ready. Tap Share now.' });
      return;
    } else {
      downloadFiles(files);
      setMsg({ text: `Sharing is not available here, so the files were downloaded: ${describeFiles(files)}.` });
    }
    setReady(null);
  };

  const run = async (mode: 'share' | 'download') => {
    setBusy(true);
    setMsg(null);
    setReady(null);
    try {
      const files = await exportFiles();
      if (mode === 'share') await share(files);
      else {
        downloadFiles(files);
        setMsg({ text: `Downloaded ${describeFiles(files)}. They are in the Downloads folder.`, tone: 'good' });
      }
    } catch (err) {
      setMsg({ text: `Export failed: ${err instanceof Error ? err.message : String(err)}`, tone: 'bad' });
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    if (!window.confirm('Delete the saved log? Trips, faults and reports are kept.')) return;
    await clearSavedLog();
    setMsg({ text: 'Saved log deleted.' });
  };

  return (
    <Card title="Save logs and data">
      <p className="muted">
        The app keeps a log of every adapter command and reply, status change and error on this phone
        {count !== null ? ` (${count.toLocaleString()} entries)` : ''}. Send it with the compatibility reports, fault codes and
        recent trips as two files: a readable log (.txt) and the data (.json). The VIN is hidden and GPS positions are left out.
      </p>
      <div className="row">
        {shareOk && (
          <button className="primary" disabled={busy} onClick={() => void (ready ? share(ready) : run('share'))}>
            {ready ? 'Share now' : 'Share logs & data'}
          </button>
        )}
        <button className={shareOk ? '' : 'primary'} disabled={busy} onClick={() => void run('download')}>
          Download files
        </button>
      </div>
      {busy && <p className="notice">Preparing files…</p>}
      {msg && <p className={`notice ${msg.tone ?? ''}`}>{msg.text}</p>}
      <button className="link" disabled={busy} onClick={() => void clear()}>
        Delete saved log
      </button>
    </Card>
  );
}
