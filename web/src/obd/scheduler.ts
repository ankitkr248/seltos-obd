// Live polling. Fast: every cycle. Medium: every 5th cycle. Slow: about every 10 s. Once: at start.
// When the car stops answering (ignition off), polling pauses and one small probe checks for it to wake up.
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
  /** false: the car stopped answering (ignition off) and polling paused. true: it answers again. */
  onIgnition?: (on: boolean) => void;
  /** The car counts as asleep after this long without an answer... Default 5 s. */
  ignitionOffAfterMs?: number;
  /** ...and at least this many unanswered requests in a row. Default 8. */
  ignitionOffAfterRequests?: number;
  /** While asleep: one 0100 probe this often. Default 3 s. */
  probeEveryMs?: number;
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
  /** Last time the car answered with data, and unanswered requests since. */
  private lastAnswer = Date.now();
  private silentInRow = 0;
  /** False until the first answer: polling can start with the ignition off, when silence says nothing about a PID. */
  private answered = false;
  private asleep = false;

  constructor(private readonly opts: SchedulerOptions) {}

  get isRunning(): boolean {
    return this.running;
  }

  /** True while the car is not answering and polling is paused. */
  get isAsleep(): boolean {
    return this.asleep;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastAnswer = Date.now();
    this.silentInRow = 0;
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
        let keepGoing = await this.poll(item);
        if (keepGoing && this.carSilent()) {
          keepGoing = await this.waitForCar();
          if (keepGoing) {
            // Fresh start: slow readings at once, then the normal rhythm.
            lastSlow = -Infinity;
            break;
          }
        }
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

  private carSilent(): boolean {
    return (
      this.silentInRow >= (this.opts.ignitionOffAfterRequests ?? 8) &&
      Date.now() - this.lastAnswer >= (this.opts.ignitionOffAfterMs ?? 5000)
    );
  }

  private noteAnswer(): void {
    this.lastAnswer = Date.now();
    this.silentInRow = 0;
    this.answered = true;
  }

  /**
   * Ignition off: stop asking for every reading (the 26 Dec test sent 1,091 unanswered requests in 2 minutes).
   * Probe with 0100 until the car answers. Returns false when polling must stop.
   */
  private async waitForCar(): Promise<boolean> {
    const { client } = this.opts;
    const probeEvery = this.opts.probeEveryMs ?? 3000;
    this.asleep = true;
    this.opts.onIgnition?.(false);
    let probes = 0;
    try {
      while (this.running) {
        // Sleep in small steps so stop() is not held up.
        const until = Date.now() + probeEvery;
        while (this.running && Date.now() < until) await sleep(Math.min(250, until - Date.now()));
        if (!this.running) return true;
        try {
          // The adapter itself still answers: keep the battery voltage (engine off) up to date.
          if (this.opts.readBattery && probes % 10 === 0) {
            const v = await readBatteryVoltage(client);
            if (v !== null) this.emit({ pid: 'ATRV', key: BATTERY_KEY, value: v, time: Date.now() });
          }
          probes++;
          const r = await queryPid(client, '00');
          if (r.status === 'ok') {
            this.noteAnswer();
            this.opts.onIgnition?.(true);
            return true;
          }
        } catch (err) {
          if (err instanceof TimeoutError) {
            if (client.consecutiveTimeouts >= 3 && !(await this.opts.recover())) return false;
            continue;
          }
          if (err instanceof DisconnectedError) {
            if (!(await this.opts.recover())) return false;
            continue;
          }
          throw err;
        }
      }
      return true;
    } finally {
      this.asleep = false;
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
          this.noteAnswer();
          const reading = decodePid(def, r.data);
          if (reading) {
            this.seen.add(def.pid);
            this.emit(reading);
          }
          break;
        }
        case 'nodata':
          this.silentInRow++;
          // Only drop a PID that never answered while others do; a PID that worked before, or any PID while
          // the whole car is quiet (ignition off), is just missing for now.
          if (this.answered && !this.seen.has(def.pid) && Date.now() - this.lastAnswer < 3000) {
            this.removed.add(def.pid);
            this.opts.onUnsupported?.(def.pid);
          }
          break;
        case 'mismatch':
          break;
        case 'error':
          if (r.kind !== 'bufferFull') this.silentInRow++;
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
    // Needs a few readings: right after a start or a pause, one reading over 1 ms would read as 1000/s.
    if (now - this.lastStats >= 1000 && this.stamps.length >= 5) {
      this.lastStats = now;
      const span = Math.max(0.5, (now - this.stamps[0]) / 1000);
      this.opts.onStats?.({ readingsPerSecond: (this.stamps.length - 1) / span, cycle: 0 });
    }
  }
}
