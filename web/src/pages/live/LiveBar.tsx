import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { keepScreenOn, sessionStore, startLive } from '../../app/app';
import { useStore } from '../../app/store';

/** Above every Live page: start live data, or say what to do, and keep the screen on while live. */
export function LiveBar(props: { hasValues: boolean }) {
  const view = useStore(sessionStore);
  const [error, setError] = useState<string | null>(null);
  const live = view.status === 'live' || view.status === 'recovering';

  useEffect(() => {
    keepScreenOn(live);
    return () => keepScreenOn(false);
  }, [live]);

  if (view.status === 'live') return null;
  let body;
  if (view.status === 'ready' && view.report) {
    body = (
      <>
        <span>Connected. Live data is not running.</span>
        <button
          className="btn btn-primary"
          onClick={() => {
            try {
              startLive();
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            }
          }}
        >
          Start live data
        </button>
      </>
    );
  } else if (view.status === 'ready') {
    body = (
      <>
        <span>Connected. Run the compatibility check first.</span>
        <Link className="btn btn-primary" to="/system/compatibility">
          Compatibility check
        </Link>
      </>
    );
  } else if (view.status === 'ignitionOff') {
    // The screen may sleep now: keepScreenOn stays off unless live or reconnecting.
    body = (
      <span>
        Ignition off: the car is not answering, so live data is paused. The app checks every few seconds and carries on when the
        ignition is back on. Values below are the last ones read.
      </span>
    );
  } else if (view.status === 'recovering') {
    body = <span>Adapter not answering, reconnecting… Values below are the last ones read.</span>;
  } else {
    body = (
      <>
        <span>{props.hasValues ? 'Disconnected. Showing the last values, dimmed.' : 'Not connected.'}</span>
        <Link className="btn btn-primary" to="/connect">
          Connect
        </Link>
      </>
    );
  }
  return (
    <div className="card mb-gap flex flex-wrap items-center justify-between gap-3 py-3">
      {body}
      {error && <p className="notice bad w-full">{error}</p>}
    </div>
  );
}
