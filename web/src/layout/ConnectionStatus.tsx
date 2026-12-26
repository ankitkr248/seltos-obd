import { Plug, PlugZap, Radio, RefreshCw, Unplug } from 'lucide-react';
import { sessionStore } from '../app/app';
import { useStore } from '../app/store';

const META: Record<string, { word: string; Icon: typeof Plug; cls: string }> = {
  disconnected: { word: 'Not connected', Icon: Unplug, cls: 'text-muted' },
  connecting: { word: 'Connecting…', Icon: RefreshCw, cls: 'text-warn' },
  checking: { word: 'Checking…', Icon: RefreshCw, cls: 'text-warn' },
  ready: { word: 'Connected', Icon: PlugZap, cls: 'text-good' },
  live: { word: 'Live', Icon: Radio, cls: 'text-good' },
  ignitionOff: { word: 'Ignition off', Icon: Plug, cls: 'text-warn' },
  recovering: { word: 'Reconnecting…', Icon: RefreshCw, cls: 'text-warn' },
  lost: { word: 'Connection lost', Icon: Unplug, cls: 'text-bad' },
};

/** Connection state as an icon and a word; the colour is never the only signal. */
export function ConnectionStatus(props: { compact?: boolean }) {
  const view = useStore(sessionStore);
  const m = META[view.status] ?? META.disconnected;
  return (
    <div className={`flex min-w-0 items-center gap-2 text-sm ${m.cls}`} title={view.detail ?? m.word} role="status">
      <m.Icon size={16} aria-hidden className="shrink-0" />
      <span className={props.compact ? 'sr-only' : 'truncate'}>
        {m.word}
        {view.status === 'live' && view.readingsPerSecond !== null && <span className="text-muted"> · {view.readingsPerSecond}/s</span>}
      </span>
      {view.simulator && !props.compact && <span className="rounded-md bg-selected px-1.5 py-0.5 text-xs text-ink">Simulator</span>}
    </div>
  );
}
