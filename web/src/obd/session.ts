// Connection lifecycle: setup, compatibility check, live polling, faults, recovery.
// UI-free so the same flow can be mirrored in the Android app.
import { CommandNotAllowedError, ElmClient, type LogEntry } from '../elm/ElmClient';
import { runSetup, type SetupOptions, type SetupResult } from '../elm/init';
import { parseFrames, selectEngineMessage } from '../elm/parser';
import type { Transport } from '../transport/Transport';
import { type CompatibilityReport, planPids, runCompatibilityCheck } from './compatibility';
import type { MonitorStatus, Reading } from './decode';
import { type FreezeFrame, readDtcs, readFreezeFrame, readPid, request } from './queries';
import { PollScheduler } from './scheduler';

export type SessionStatus =
  | 'disconnected'
  | 'connecting'
  | 'ready'
  | 'checking'
  | 'live'
  /** Live, but the car stopped answering: polling paused until it wakes up. */
  | 'ignitionOff'
  | 'recovering'
  | 'lost';

export interface FaultSnapshot {
  time: string;
  stored: string[];
  pending: string[];
  permanent: string[];
  freezeFrame: FreezeFrame | null;
  mil: boolean | null;
  monitors: MonitorStatus['monitors'];
  distanceSinceClearKm: number | null;
}

export interface SessionOptions {
  timeoutMs?: number;
  firstQueryTimeoutMs?: number;
  /** 0100 on a CAN protocol set by hand during setup. */
  fallbackTimeoutMs?: number;
  /** Protocol that worked last time (saved on the device), tried first if the automatic search fails. */
  preferProtocol?: () => string | null;
  /** Ignition-off detection, see SchedulerOptions. */
  ignitionOffAfterMs?: number;
  ignitionOffAfterRequests?: number;
  probeEveryMs?: number;
  /** Waits before each reconnect attempt. */
  reconnectDelaysMs?: number[];
  /** Readings-per-second measurement length in the compatibility check. */
  measureMs?: number;
  slowIntervalMs?: number;
}

type Events = {
  status: (s: SessionStatus, detail?: string) => void;
  reading: (r: Reading) => void;
  log: (e: LogEntry) => void;
  stats: (s: { readingsPerSecond: number }) => void;
  warning: (kind: string, text: string) => void;
  unsupported: (pid: string) => void;
};

type Handlers = { [K in keyof Events]: Set<Events[K]> };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class ObdSession {
  status: SessionStatus = 'disconnected';
  transport: Transport | null = null;
  client: ElmClient | null = null;
  setup: SetupResult | null = null;
  report: CompatibilityReport | null = null;
  supported = new Set<string>();

  private scheduler: PollScheduler | null = null;
  private recovering: Promise<boolean> | null = null;
  private userClosed = false;
  /** On a reconnect, go straight to a protocol that earlier had to be set by hand. */
  private setupOptions(previous: SetupResult | null): SetupOptions {
    return {
      firstQueryTimeoutMs: this.opts.firstQueryTimeoutMs,
      fallbackTimeoutMs: this.opts.fallbackTimeoutMs,
      startProtocol: previous?.protocolSetByHand ?? undefined,
      preferProtocol: previous?.protocolNumber ?? this.opts.preferProtocol?.() ?? undefined,
    };
  }

  private readonly handlers: Handlers = {
    status: new Set(),
    reading: new Set(),
    log: new Set(),
    stats: new Set(),
    warning: new Set(),
    unsupported: new Set(),
  };
  private unsubClose: (() => void) | null = null;

  constructor(private readonly opts: SessionOptions = {}) {}

  on<K extends keyof Events>(event: K, fn: Events[K]): () => void {
    (this.handlers[event] as Set<Events[K]>).add(fn);
    return () => (this.handlers[event] as Set<Events[K]>).delete(fn);
  }

  private emit<K extends keyof Events>(event: K, ...args: Parameters<Events[K]>): void {
    for (const fn of this.handlers[event] as Set<(...a: Parameters<Events[K]>) => void>) fn(...args);
  }

  private setStatus(s: SessionStatus, detail?: string): void {
    this.status = s;
    this.emit('status', s, detail);
  }

  get isLive(): boolean {
    return this.scheduler?.isRunning ?? false;
  }

  /** `fixedProtocol`: skip the protocol search, see SetupOptions. */
  async connect(transport: Transport, connectOpts: { fixedProtocol?: string } = {}): Promise<SetupResult> {
    await this.disconnect();
    this.userClosed = false;
    this.transport = transport;
    this.setStatus('connecting', transport.name);
    this.client = new ElmClient(transport, {
      timeoutMs: this.opts.timeoutMs,
      logger: (e) => this.emit('log', e),
    });
    this.unsubClose = transport.onClose((reason) => {
      if (!this.userClosed) void this.recover(reason);
    });
    try {
      await transport.open();
      // Opening Bluetooth can take many seconds; the user may have disconnected meanwhile.
      if (this.transport !== transport) throw new Error('Connection cancelled');
      this.setup = await runSetup(this.client, { ...this.setupOptions(null), ...connectOpts });
    } catch (err) {
      if (this.transport === transport) await this.disconnect();
      else await transport.close().catch(() => undefined);
      throw err;
    }
    this.setStatus('ready', this.setup.protocolName);
    return this.setup;
  }

  /** Uses the report of an earlier check of the same car, so live data can start without checking again. */
  useReport(report: CompatibilityReport): void {
    this.requireConnected();
    this.report = report;
    this.supported = new Set(report.supportedPids);
  }

  async runCompatibility(progress?: (step: string) => void): Promise<CompatibilityReport> {
    const { client, setup } = this.requireConnected();
    this.setStatus('checking');
    try {
      this.report = await runCompatibilityCheck(client, setup, { progress, measureMs: this.opts.measureMs });
      this.supported = new Set(this.report.supportedPids);
      return this.report;
    } finally {
      if (this.status === 'checking') this.setStatus('ready');
    }
  }

  /** Starts polling the PIDs the compatibility report found. */
  startLive(): void {
    const { client } = this.requireConnected();
    if (!this.report) throw new Error('Run the compatibility check first');
    if (this.scheduler?.isRunning) return;
    this.scheduler = new PollScheduler({
      client,
      pids: planPids(this.report),
      readBattery: true,
      slowIntervalMs: this.opts.slowIntervalMs,
      onReading: (r) => this.emit('reading', r),
      onUnsupported: (pid) => {
        this.supported.delete(pid);
        this.emit('unsupported', pid);
      },
      onStats: (s) => this.emit('stats', s),
      onWarning: (k, t) => this.emit('warning', k, t),
      recover: () => this.recover('no replies'),
      onStopped: (reason) => {
        if (reason === 'lost') this.setStatus('lost', 'Adapter not answering');
      },
      onIgnition: (on) => {
        this.emit('log', { time: Date.now(), dir: 'info', text: on ? 'car answers again: polling resumed' : 'car not answering: ignition off? polling paused' });
        this.setStatus(on ? 'live' : 'ignitionOff', on ? 'Ignition on' : 'The car is not answering');
      },
      ignitionOffAfterMs: this.opts.ignitionOffAfterMs,
      ignitionOffAfterRequests: this.opts.ignitionOffAfterRequests,
      probeEveryMs: this.opts.probeEveryMs,
    });
    this.scheduler.start();
    this.setStatus('live');
  }

  async stopLive(): Promise<void> {
    await this.scheduler?.stop();
    this.scheduler = null;
    if (this.status === 'live' || this.status === 'ignitionOff') this.setStatus('ready');
  }

  /**
   * 3 timeouts in a row: restart the setup sequence. After 3 failed restarts (or a dropped link):
   * reconnect with increasing waits. Single-flight.
   */
  recover(reason: string): Promise<boolean> {
    if (this.recovering) return this.recovering;
    this.recovering = this.doRecover(reason).finally(() => {
      this.recovering = null;
    });
    return this.recovering;
  }

  private async doRecover(reason: string): Promise<boolean> {
    const { transport, client } = this;
    if (!transport || !client || this.userClosed) return false;
    this.setStatus('recovering', reason);

    const restored = (setup: SetupResult) => {
      this.setup = setup;
      this.setStatus(this.scheduler?.isRunning ? (this.scheduler.isAsleep ? 'ignitionOff' : 'live') : 'ready', 'Reconnected');
      return true;
    };

    if (transport.isOpen) {
      for (let i = 1; i <= 3 && !this.userClosed; i++) {
        this.emit('log', { time: Date.now(), dir: 'info', text: `restart setup, attempt ${i}` });
        try {
          const setup = await runSetup(client, this.setupOptions(this.setup));
          if (setup.obdReachable) return restored(setup);
          this.emit('log', { time: Date.now(), dir: 'info', text: `restart setup ${i}: car did not answer` });
        } catch (err) {
          this.emit('log', { time: Date.now(), dir: 'info', text: `restart setup ${i} failed: ${String(err)}` });
        }
      }
    }

    for (const delay of this.opts.reconnectDelaysMs ?? [2000, 5000, 10000]) {
      if (this.userClosed) return false;
      this.emit('log', { time: Date.now(), dir: 'info', text: `reconnect in ${delay} ms` });
      // In small steps, so Disconnect is not held up by a long wait.
      const until = Date.now() + delay;
      while (!this.userClosed && Date.now() < until) await sleep(Math.min(250, until - Date.now()));
      if (this.userClosed) return false;
      try {
        await transport.close().catch(() => undefined);
        await transport.open();
        const setup = await runSetup(client, this.setupOptions(this.setup));
        if (setup.obdReachable) return restored(setup);
        this.emit('log', { time: Date.now(), dir: 'info', text: 'reconnected to the adapter, but the car did not answer' });
      } catch (err) {
        this.emit('log', { time: Date.now(), dir: 'info', text: `reconnect failed: ${String(err)}` });
      }
    }
    this.setStatus('lost', 'Could not reconnect');
    return false;
  }

  async readFaults(): Promise<FaultSnapshot> {
    const { client } = this.requireConnected();
    const stored = await readDtcs(client, '03');
    const pending = await readDtcs(client, '07');
    const permanent = await readDtcs(client, '0A');
    const freezeFrame = stored.length > 0 ? await readFreezeFrame(client, this.supported) : null;
    const status = await readPid(client, '01');
    const monitor = status?.detail && 'mil' in status.detail ? status.detail : null;
    const dist = this.supported.has('31') ? await readPid(client, '31') : null;
    return {
      time: new Date().toISOString(),
      stored,
      pending,
      permanent,
      freezeFrame,
      mil: monitor ? monitor.mil : null,
      monitors: monitor ? monitor.monitors : [],
      distanceSinceClearKm: dist ? dist.value : null,
    };
  }

  /** Clears codes only with confirmation and with the engine off (RPM 0 or no RPM reply). */
  async clearFaults(userConfirmed: boolean): Promise<void> {
    const { client } = this.requireConnected();
    if (!userConfirmed) throw new CommandNotAllowedError('Clearing codes needs confirmation');
    const rpm = await request(client, '010C', [0x41, 0x0c]);
    const engineRpm = rpm.status === 'ok' ? (256 * rpm.data[0] + rpm.data[1]) / 4 : null;
    const reply = await client.clearCodes({ userConfirmed, engineRpm });
    if (reply.kind !== 'ok') throw new Error(`The car refused: ${reply.errorText ?? reply.kind}`);
    const msgs = parseFrames(reply.lines, { headers: client.headers, protocol: client.protocol });
    const engine = selectEngineMessage(msgs, (d) => d[0] === 0x44 || (d[0] === 0x7f && d[1] === 0x04));
    if (!engine || engine.data[0] !== 0x44) {
      throw new Error('The car refused to clear the codes. Switch the engine off, keep the ignition on, and try again.');
    }
  }

  async disconnect(): Promise<void> {
    this.userClosed = true;
    await this.scheduler?.stop();
    this.scheduler = null;
    this.unsubClose?.();
    this.unsubClose = null;
    this.client?.dispose();
    this.client = null;
    if (this.transport) await this.transport.close().catch(() => undefined);
    this.transport = null;
    this.setup = null;
    if (this.status !== 'disconnected') this.setStatus('disconnected');
  }

  private requireConnected(): { client: ElmClient; setup: SetupResult } {
    if (!this.client || !this.setup) throw new Error('Not connected');
    return { client: this.client, setup: this.setup };
  }
}
