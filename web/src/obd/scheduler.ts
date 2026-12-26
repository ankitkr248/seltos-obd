// Live polling. Fast: every cycle. Medium: every 5th cycle. Slow: about every 10 s. Once: at start.
import { DisconnectedError, type ElmClient, TimeoutError } from '../elm/ElmClient';
import type { PidDef } from '../shared';
import { decodePid, type Reading } from './decode';
import { queryPid, readBatteryVoltage } from './queries';

export const BATTERY_KEY = 'batteryVoltage';

export interface SchedulerOptions {
  client: ElmClient;
  pids: PidDef[];
  /** Also read ATRV with the slow group. */
  readBattery?: boolean;
  mediumEvery?: number;
  slowIntervalMs?: number;
  onReading: (r: Reading) => void;
  onUnsupported?: (pid: string) => void;
  onStats?: (s: { readingsPerSecond: number; cycle: number }) => void;
  onWarning?: (kind: string, text: string) => void;
  /** Called after repeated timeouts or a lost link. Resolve true to keep polling. */
  recover: () => Promise<boolean>;
  onStopped?: (reason: 'user' | 'lost') => void;
}

type Item = { type: 'pid'; def: PidDef } | { type: 'battery' };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class PollScheduler {
  private running = false;
  private loopDone: Promise<void> = Promise.resolve();
  private readonly seen = new Set<string>();
  private readonly removed = new Set<string>();
  private readonly onceDone = new Set<string>();
  private delayMs = 0;
  private stamps: number[] = [];
  private lastStats = 0;

  constructor(private readonly opts: SchedulerOptions) {}

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.loopDone = this.loop().catch((err: unknown) => {
      this.opts.onWarning?.('crash', String(err));
      this.running = false;
      this.opts.onStopped?.('lost');
    });
  }

  async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    await this.loopDone;
    this.opts.onStopped?.('user');
  }

  private groups(): Record<'fast' | 'medium' | 'slow' | 'once', PidDef[]> {
    const g = { fast: [] as PidDef[], medium: [] as PidDef[], slow: [] as PidDef[], once: [] as PidDef[] };
    for (const def of this.opts.pids) if (!this.removed.has(def.pid)) g[def.refresh].push(def);
    return g;
  }

  private async loop(): Promise<void> {
    const mediumEvery = this.opts.mediumEvery ?? 5;
    const slowInterval = this.opts.slowIntervalMs ?? 10000;
    let cycle = 0;
    let lastSlow = -Infinity;

    while (this.running) {
      const g = this.groups();
      const batch: Item[] = g.fast.map((def) => ({ type: 'pid', def }));
      if (cycle % mediumEvery === 0) batch.push(...g.medium.map((def): Item => ({ type: 'pid', def })));
      const now = Date.now();
      if (now - lastSlow >= slowInterval) {
        lastSlow = now;
        batch.push(...g.slow.map((def): Item => ({ type: 'pid', def })));
        if (this.opts.readBattery) batch.push({ type: 'battery' });
      }
      for (const def of g.once) if (!this.onceDone.has(def.pid)) batch.push({ type: 'pid', def });

      if (batch.length === 0) {
        await sleep(500);
        cycle++;
        continue;
      }

      for (const item of batch) {
        if (!this.running) return;
        const keepGoing = await this.poll(item);
        if (!keepGoing) {
          this.running = false;
          this.opts.onStopped?.('lost');
          return;
        }
        if (this.delayMs > 0) await sleep(this.delayMs);
      }
      cycle++;
    }
  }

  /** Returns false when polling must stop. */
  private async poll(item: Item): Promise<boolean> {
    const { client } = this.opts;
    try {
      if (item.type === 'battery') {
        const v = await readBatteryVoltage(client);
        if (v !== null) this.emit({ pid: 'ATRV', key: BATTERY_KEY, value: v, time: Date.now() });
        return true;
      }
      const { def } = item;
      const r = await queryPid(client, def.pid);
      if (def.refresh === 'once' && r.status === 'ok') this.onceDone.add(def.pid);
      switch (r.status) {
        case 'ok': {
          const reading = decodePid(def, r.data);
          if (reading) {
            this.seen.add(def.pid);
            this.emit(reading);
          }
          break;
        }
        case 'nodata':
          // Only drop a PID that never answered; a PID that worked before is just missing now (engine off).
          if (!this.seen.has(def.pid)) {
            this.removed.add(def.pid);
            this.opts.onUnsupported?.(def.pid);
          }
          break;
        case 'mismatch':
          break;
        case 'error':
          if (r.kind === 'bufferFull') {
            this.delayMs = Math.min(this.delayMs + 50, 300);
            this.opts.onWarning?.('bufferFull', `Adapter buffer full; slowing down to ${this.delayMs} ms between requests`);
          } else if (r.kind === 'canError') {
            this.opts.onWarning?.('canError', 'CAN ERROR after a retry. The adapter may be a poor clone or the bus does not match.');
          } else if (r.kind === 'unable') {
            this.opts.onWarning?.('unable', 'UNABLE TO CONNECT. Is the ignition on?');
            await sleep(1000);
          }
          break;
      }
      return true;
    } catch (err) {
      if (err instanceof TimeoutError) {
        if (client.consecutiveTimeouts >= 3) return this.opts.recover();
        return true;
      }
      if (err instanceof DisconnectedError) return this.opts.recover();
      throw err;
    }
  }

  private emit(r: Reading): void {
    this.opts.onReading(r);
    const now = Date.now();
    this.stamps.push(now);
    while (this.stamps.length > 0 && now - this.stamps[0] > 5000) this.stamps.shift();
    if (now - this.lastStats >= 1000) {
      this.lastStats = now;
      const span = Math.max(1, Math.min(5000, now - (this.stamps[0] ?? now))) / 1000;
      this.opts.onStats?.({ readingsPerSecond: this.stamps.length / span, cycle: 0 });
    }
  }
}
