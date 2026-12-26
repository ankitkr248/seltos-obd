// One command at a time: send, wait for the '>' prompt, then send the next (PLAN.md section 4).
import type { Transport, Unsubscribe } from '../transport/Transport';
import { checkCommand, normalizeCommand } from './commands';
import { cleanReply, type CleanReply, type ProtocolKind } from './parser';

export class TimeoutError extends Error {
  constructor(readonly command: string) {
    super(`No reply to ${command}`);
    this.name = 'TimeoutError';
  }
}

export class DisconnectedError extends Error {
  constructor(message = 'Adapter disconnected') {
    super(message);
    this.name = 'DisconnectedError';
  }
}

export class CommandNotAllowedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'CommandNotAllowedError';
  }
}

export interface LogEntry {
  time: number;
  dir: 'tx' | 'rx' | 'info';
  text: string;
}

export interface ElmClientOptions {
  /** Normal reply timeout. PLAN: 2 s. */
  timeoutMs?: number;
  logger?: (entry: LogEntry) => void;
}

export interface ClearConfirmation {
  userConfirmed: boolean;
  /** RPM read just before clearing; null when the engine computer did not answer RPM. */
  engineRpm: number | null;
}

interface Pending {
  command: string;
  resolve: (raw: string) => void;
  reject: (err: Error) => void;
}

export class ElmClient {
  readonly timeoutMs: number;
  headers = false;
  protocol: ProtocolKind = 'unknown';
  consecutiveTimeouts = 0;

  private buffer = '';
  private pending: Pending | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly subs: Unsubscribe[];
  private readonly logger?: (entry: LogEntry) => void;

  constructor(
    readonly transport: Transport,
    opts: ElmClientOptions = {},
  ) {
    this.timeoutMs = opts.timeoutMs ?? 2000;
    this.logger = opts.logger;
    this.subs = [
      transport.onData((chunk) => this.handleData(chunk)),
      transport.onClose((reason) => this.handleClose(reason)),
    ];
  }

  dispose(): void {
    for (const unsub of this.subs) unsub();
    this.pending?.reject(new DisconnectedError('Client closed'));
    this.pending = null;
  }

  /**
   * Sends an allowed command and returns the cleaned reply.
   * STOPPED and CAN ERROR are retried once, as the plan asks.
   */
  async send(command: string, opts: { timeoutMs?: number; retry?: boolean } = {}): Promise<CleanReply> {
    const check = checkCommand(command);
    if (!check.ok) throw new CommandNotAllowedError(check.reason);
    const timeout = opts.timeoutMs ?? this.timeoutMs;
    const reply = await this.enqueue(check.command, timeout);
    if ((reply.kind === 'stopped' || reply.kind === 'canError') && opts.retry !== false) {
      this.log('info', `${reply.kind} on ${check.command}, retrying once`);
      return this.enqueue(check.command, timeout);
    }
    return reply;
  }

  /** Service 04. Only after the user confirms, and only with the engine off. */
  async clearCodes(confirm: ClearConfirmation): Promise<CleanReply> {
    if (confirm.userConfirmed !== true) throw new CommandNotAllowedError('Clearing codes needs user confirmation');
    if (confirm.engineRpm !== null && confirm.engineRpm > 0) {
      throw new CommandNotAllowedError('Turn the engine off (ignition on) before clearing codes');
    }
    return this.enqueue('04', 5000);
  }

  private enqueue(command: string, timeoutMs: number): Promise<CleanReply> {
    const run = () => this.exchange(command, timeoutMs);
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private exchange(command: string, timeoutMs: number): Promise<CleanReply> {
    return new Promise<CleanReply>((resolve, reject) => {
      if (!this.transport.isOpen) {
        reject(new DisconnectedError());
        return;
      }
      // Anything left over belongs to an earlier, timed-out command.
      this.buffer = '';
      const timer = setTimeout(() => {
        if (this.pending?.command !== command) return;
        this.pending = null;
        this.consecutiveTimeouts++;
        this.log('info', `timeout on ${command} (${this.consecutiveTimeouts} in a row)`);
        reject(new TimeoutError(command));
      }, timeoutMs);

      this.pending = {
        command,
        resolve: (raw) => {
          clearTimeout(timer);
          this.consecutiveTimeouts = 0;
          resolve(cleanReply(raw, command));
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      };
      this.log('tx', command);
      this.transport.write(normalizeCommand(command) + '\r').catch((err: unknown) => {
        const p = this.pending;
        this.pending = null;
        p?.reject(err instanceof Error ? err : new DisconnectedError(String(err)));
      });
    });
  }

  private handleData(chunk: string): void {
    this.buffer += chunk;
    let idx: number;
    while ((idx = this.buffer.indexOf('>')) >= 0) {
      const text = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 1);
      this.log('rx', text.replace(/\r/g, '\\r').replace(/\n/g, '\\n'));
      const p = this.pending;
      this.pending = null;
      p?.resolve(text); // A reply with nothing pending is stale and dropped.
    }
  }

  private handleClose(reason: string): void {
    this.log('info', `link closed: ${reason}`);
    const p = this.pending;
    this.pending = null;
    p?.reject(new DisconnectedError(reason));
  }

  private log(dir: LogEntry['dir'], text: string): void {
    this.logger?.({ time: Date.now(), dir, text });
  }
}
