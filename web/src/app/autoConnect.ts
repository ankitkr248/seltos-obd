// Connects to the known adapter by itself while the app is open, so drives record without any taps.
// Plain logic with everything passed in, so it can be tested without a browser.
import type { SessionStatus } from '../obd/session';

export type AutoState =
  /** Switched off in Settings, or the user pressed Disconnect. */
  | 'off'
  /** No adapter was ever picked in this browser (or Chrome forgot it). */
  | 'noAdapter'
  | 'trying'
  /** Adapter not reachable; trying again soon. */
  | 'waiting'
  | 'connected';

export interface AutoConnectDeps<P> {
  enabled: () => boolean;
  status: () => SessionStatus;
  ports: () => Promise<P[]>;
  /** Connects and starts live data. Rejects when the adapter or car cannot be used yet. */
  connect: (port: P) => Promise<void>;
  onState: (s: AutoState) => void;
  /** Waits between attempts; the last one repeats. */
  delaysMs?: number[];
}

const DELAYS_MS = [5000, 10000, 20000, 30000, 60000];

export class AutoConnector<P> {
  private started = false;
  private paused = false;
  private busy = false;
  private failures = 0;
  private lastGood: P | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: AutoConnectDeps<P>) {}

  get isPaused(): boolean {
    return this.paused;
  }

  /** Nothing happens before this: only one tab may use the adapter. */
  start(): void {
    this.started = true;
    this.kick();
  }

  /** The user disconnected, or is connecting by hand. */
  pause(): void {
    this.paused = true;
    this.clearTimer();
    this.deps.onState('off');
  }

  resume(): void {
    this.paused = false;
    this.kick();
  }

  /** The user picked this adapter: use it from now on. */
  remember(port: P): void {
    this.lastGood = port;
  }

  /** Try now: app opened, screen back on, adapter seen, setting changed. */
  kick(): void {
    this.failures = 0;
    this.clearTimer();
    void this.attempt();
  }

  /** Call on every session status change. */
  statusChanged(): void {
    if (!this.started || this.busy || this.paused) return;
    if (!this.idle()) {
      this.clearTimer();
      this.deps.onState('connected');
    } else if (!this.timer) {
      this.retryLater();
    }
  }

  private idle(): boolean {
    const s = this.deps.status();
    return s === 'disconnected' || s === 'lost';
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private retryLater(): void {
    if (this.paused || !this.deps.enabled()) {
      this.deps.onState('off');
      return;
    }
    const delays = this.deps.delaysMs ?? DELAYS_MS;
    const delay = delays[Math.min(this.failures, delays.length - 1)];
    this.failures++;
    this.deps.onState('waiting');
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.attempt();
    }, delay);
  }

  private async attempt(): Promise<void> {
    if (!this.started || this.busy) return;
    if (this.paused || !this.deps.enabled()) {
      this.deps.onState('off');
      return;
    }
    if (!this.idle()) {
      this.deps.onState('connected');
      return;
    }
    this.busy = true;
    try {
      const ports = await this.deps.ports().catch(() => [] as P[]);
      // The user may have pressed a button while the ports were listed.
      if (this.paused || !this.idle()) return;
      if (ports.length === 0) {
        this.deps.onState('noAdapter');
        return;
      }
      const port = this.lastGood && ports.includes(this.lastGood) ? this.lastGood : ports[this.failures % ports.length];
      this.deps.onState('trying');
      await this.deps.connect(port);
      this.lastGood = port;
      this.failures = 0;
      if (!this.paused) this.deps.onState('connected');
    } catch {
      this.busy = false;
      // Not when a connection made by hand took over.
      if (this.idle()) this.retryLater();
    } finally {
      this.busy = false;
    }
  }
}
