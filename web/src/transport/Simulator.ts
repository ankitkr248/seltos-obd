// A simulated Seltos behind a simulated ELM327. It answers with raw ELM327 text (echo, spaces,
// headers, CAN frames, prompts), so the real parser is exercised too.
import { bytesToHex } from '../elm/parser';
import { getScenario, type Scenario, type ScenarioId } from './simScenarios';
import { Listeners, type Transport } from './Transport';

export interface SimulatorOptions {
  scenario: ScenarioId;
  /** Real milliseconds before each reply. Defaults: 70 ms, or 180 ms for the slow clone. */
  latencyMs?: number;
  /** Virtual seconds per real second. Tests use large values. */
  timeScale?: number;
  seed?: number;
}

// The simulated gearbox is a little different from vehicle.json's starting guesses,
// so the app's ratio learning has something to learn.
const TRUE_RPM_PER_KMH = [123.3, 66.7, 43.9, 33.1, 27.1, 22.3];
const SHIFT_UP_KMH = [17, 30, 45, 60, 80];
const CLOSED_THROTTLE = 15.7;
const BARO = 99;
const VIN = 'SIMSELTOS26000001';
const SUPPORTED = ['01', '03', '04', '05', '06', '07', '0B', '0C', '0D', '0F', '11', '1F', '2F', '31', '33', '42', '44', '46'];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const u16 = (v: number) => {
  const n = clamp(Math.round(v), 0, 65535);
  return [n >> 8, n & 0xff];
};

interface CarState {
  t: number;
  engineOn: boolean;
  speed: number;
  gear: number;
  rpm: number;
  throttle: number;
  map: number;
  load: number;
  coolant: number;
  iat: number;
  ambient: number;
  batteryV: number;
  fuelLevel: number;
  runTime: number;
  distanceSinceClear: number;
  lambda: number;
  stft: number;
  ltft: number;
  fuelStatus: number;
}

export class SimulatorTransport implements Transport {
  readonly name: string;
  readonly kind = 'simulator' as const;
  readonly scenario: Scenario;
  private open_ = false;
  private readonly data = new Listeners<[string]>();
  private readonly closed = new Listeners<[string]>();
  private readonly latencyMs: number;
  private readonly timeScale: number;
  private readonly rand: () => number;
  private startReal: number | null = null;
  private inBuf = '';
  private timers = new Set<ReturnType<typeof setTimeout>>();

  // Adapter settings, reset by ATZ.
  private echo = true;
  private spaces = true;
  private headers = false;
  private linefeeds = true;
  private searched = false;
  /** '0' = automatic search, else the protocol set with ATSPn. The simulated car talks on 6. */
  private protocol = '0';

  private car: CarState;
  private manualEngine: boolean | null = null;
  private dtcs: { stored: string[]; pending: string[]; permanent: string[] };
  private freeze: Record<string, number[]> | null;
  private monitorsIncomplete = false;

  constructor(opts: SimulatorOptions) {
    this.scenario = getScenario(opts.scenario);
    this.name = `Simulated Seltos: ${this.scenario.label}`;
    this.latencyMs = opts.latencyMs ?? (this.scenario.slowClone ? 180 : 70);
    this.timeScale = opts.timeScale ?? 1;
    this.rand = mulberry32(opts.seed ?? 1);
    const s = this.scenario;
    this.car = {
      t: 0,
      engineOn: !s.unsupportedCar && (s.engineStartAtS ?? 0) <= 0,
      speed: 0,
      gear: 0,
      rpm: 0,
      throttle: CLOSED_THROTTLE,
      map: BARO,
      load: 0,
      coolant: s.startCoolantC,
      iat: 32,
      ambient: 30,
      batteryV: 12.5,
      fuelLevel: 62,
      runTime: 0,
      distanceSinceClear: s.fault ? 412 : 6120,
      lambda: 1,
      stft: 0,
      ltft: 1.6,
      fuelStatus: 0,
    };
    this.dtcs = s.fault
      ? { stored: ['P0301'], pending: ['P0301'], permanent: ['P0301'] }
      : { stored: [], pending: [], permanent: [] };
    this.freeze = s.fault
      ? {
          '04': [Math.round((26 * 255) / 100)],
          '05': [88 + 40],
          '06': [Math.round(((6.3 + 100) * 128) / 100)],
          '07': [Math.round(((2.3 + 100) * 128) / 100)],
          '0B': [36],
          '0C': u16(780 * 4),
          '0D': [0],
          '0F': [38 + 40],
          '11': [Math.round((CLOSED_THROTTLE * 255) / 100)],
        }
      : null;
  }

  get isOpen(): boolean {
    return this.open_;
  }

  /** Virtual seconds since the simulator was first opened. */
  get virtualTime(): number {
    return this.startReal === null ? 0 : ((Date.now() - this.startReal) * this.timeScale) / 1000;
  }

  get engineRunning(): boolean {
    return this.manualEngine ?? this.car.engineOn;
  }

  /** Lets the user switch the engine off (ignition stays on), e.g. before clearing codes. */
  setEngineRunning(on: boolean): void {
    if (this.scenario.unsupportedCar) return;
    this.manualEngine = on;
  }

  async open(): Promise<void> {
    if (this.startReal === null) this.startReal = Date.now();
    this.open_ = true;
    this.inBuf = '';
  }

  async close(): Promise<void> {
    this.open_ = false;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  onData(listener: (chunk: string) => void) {
    return this.data.add(listener);
  }

  onClose(listener: (reason: string) => void) {
    return this.closed.add(listener);
  }

  async write(text: string): Promise<void> {
    if (!this.open_) throw new Error('Simulator is closed');
    this.inBuf += text;
    let idx: number;
    while ((idx = this.inBuf.indexOf('\r')) >= 0) {
      const cmd = this.inBuf.slice(0, idx);
      this.inBuf = this.inBuf.slice(idx + 1);
      this.receive(cmd);
    }
  }

  private silentNow(): boolean {
    const w = this.scenario.silentWindowS;
    const t = this.virtualTime;
    return !!w && t >= w[0] && t < w[1];
  }

  private receive(rawCmd: string): void {
    if (this.silentNow()) return; // the adapter has gone quiet
    const echoed = this.echo;
    const lines = this.respond(rawCmd);
    const eol = this.linefeeds ? '\r\n' : '\r';
    const out = (echoed ? rawCmd + eol : '') + lines.map((l) => l + eol).join('') + eol + '>';
    const jitter = this.latencyMs > 0 ? this.rand() * this.latencyMs * 0.3 : 0;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (this.open_) this.data.emit(out);
    }, this.latencyMs + jitter);
    this.timers.add(timer);
  }

  // ---- ELM327 command handling ----

  private respond(rawCmd: string): string[] {
    const cmd = rawCmd.replace(/\s+/g, '').toUpperCase();
    if (cmd === '') return [];
    if (cmd.startsWith('AT')) return this.respondAt(cmd);
    if (!/^[0-9A-F]+$/.test(cmd) || cmd.length % 2 !== 0) return ['?'];

    const off = this.scenario.ignitionOffS;
    const t = this.virtualTime;
    if (off && t >= off[0] && t < off[1]) return ['NO DATA'];

    const prefix: string[] = [];
    if (this.protocol === '0') {
      if (!this.searched) prefix.push('SEARCHING...');
      if (this.scenario.unsupportedCar || this.scenario.brokenAutoSearch) return [...prefix, 'UNABLE TO CONNECT'];
    } else if (this.protocol !== '6' || this.scenario.unsupportedCar) {
      // Wrong protocol set by hand, as a real adapter answers it.
      if (['3', '4', '5'].includes(this.protocol)) return ['BUS INIT: ...ERROR'];
      return [this.protocol === '8' ? 'CAN ERROR' : 'NO DATA'];
    }
    this.searched = true;

    this.updateCar();
    const engine = this.ecuReply(cmd);
    if (engine === null) return [...prefix, 'NO DATA'];
    const out = [...prefix, ...this.formatCan('7E8', engine)];
    // A second computer also answers the supported-PIDs request, as real cars do.
    if (cmd === '0100') out.unshift(...this.formatCan('7EB', [0x41, 0x00, 0x80, 0x00, 0x00, 0x01]));
    return out;
  }

  private respondAt(cmd: string): string[] {
    const s = this.scenario;
    switch (cmd) {
      case 'ATZ':
        this.echo = true;
        this.spaces = true;
        this.headers = false;
        this.linefeeds = true;
        this.searched = false;
        this.protocol = '0';
        return ['', s.slowClone ? 'ELM327 v2.1' : 'ELM327 v1.5'];
      case 'ATI':
        return [s.slowClone ? 'ELM327 v2.1' : 'ELM327 v1.5'];
      case 'ATE0':
      case 'ATE1':
        this.echo = cmd === 'ATE1';
        return ['OK'];
      case 'ATL0':
      case 'ATL1':
        this.linefeeds = cmd === 'ATL1';
        return ['OK'];
      case 'ATS0':
      case 'ATS1':
        this.spaces = cmd === 'ATS1';
        return ['OK'];
      case 'ATH0':
      case 'ATH1':
        this.headers = cmd === 'ATH1';
        return ['OK'];
      case 'ATAT1':
        return s.slowClone ? ['?'] : ['OK'];
      case 'ATSP0':
        this.searched = false;
        this.protocol = '0';
        return ['OK'];
      case 'ATDPN':
        if (this.protocol !== '0') return [this.protocol];
        return [this.searched && !s.unsupportedCar ? 'A6' : 'A0'];
      case 'ATRV':
        this.updateCar();
        return [`${this.car.batteryV.toFixed(1)}V`];
      default:
        if (/^ATSP[1-9]$/.test(cmd)) {
          this.protocol = cmd.slice(4);
          this.searched = true;
          return ['OK'];
        }
        return ['?'];
    }
  }

  private formatCan(header: string, data: number[]): string[] {
    const hex = (bytes: number[]) =>
      this.spaces ? bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ') : bytesToHex(bytes);
    const join = (h: string, body: string) => (this.spaces ? `${h} ${body}` : h + body);
    const pad = (frame: number[]) => [...frame, ...Array(Math.max(0, 8 - frame.length)).fill(0xaa)];

    if (data.length <= 7) {
      return this.headers ? [join(header, hex(pad([data.length, ...data])))] : [hex(data)];
    }
    // Multi-frame (ISO-TP): first frame carries 6 bytes, consecutive frames 7 bytes each.
    const frames: number[][] = [[0x10 | (data.length >> 8), data.length & 0xff, ...data.slice(0, 6)]];
    for (let i = 6, seq = 1; i < data.length; i += 7, seq++) frames.push([0x20 | (seq & 0x0f), ...data.slice(i, i + 7)]);
    if (this.headers) return frames.map((f) => join(header, hex(pad(f))));
    const lines = [data.length.toString(16).toUpperCase().padStart(3, '0')];
    lines.push(`0:${this.spaces ? ' ' : ''}${hex(data.slice(0, 6))}`);
    for (let i = 6, seq = 1; i < data.length; i += 7, seq++) {
      lines.push(`${(seq & 0x0f).toString(16).toUpperCase()}:${this.spaces ? ' ' : ''}${hex(data.slice(i, i + 7))}`);
    }
    return lines;
  }

  // ---- Engine computer ----

  private ecuReply(cmd: string): number[] | null {
    const bytes: number[] = [];
    for (let i = 0; i < cmd.length; i += 2) bytes.push(parseInt(cmd.slice(i, i + 2), 16));
    const mode = bytes[0];
    switch (mode) {
      case 0x01: {
        if (bytes.length !== 2) return null;
        const value = this.pidBytes(bytes[1]);
        return value ? [0x41, bytes[1], ...value] : null;
      }
      case 0x02: {
        if (!this.freeze || bytes.length < 2) return null;
        const frame = bytes[2] ?? 0;
        if (bytes[1] === 0x02) {
          const code = this.encodeDtc(this.dtcs.stored[0] ?? 'P0301');
          return [0x42, 0x02, frame, ...code];
        }
        const v = this.freeze[bytes[1].toString(16).toUpperCase().padStart(2, '0')];
        return v ? [0x42, bytes[1], frame, ...v] : null;
      }
      case 0x03:
        return [0x43, this.dtcs.stored.length, ...this.dtcs.stored.flatMap((c) => this.encodeDtc(c))];
      case 0x07:
        return [0x47, this.dtcs.pending.length, ...this.dtcs.pending.flatMap((c) => this.encodeDtc(c))];
      case 0x0a:
        return [0x4a, this.dtcs.permanent.length, ...this.dtcs.permanent.flatMap((c) => this.encodeDtc(c))];
      case 0x04:
        if (this.car.engineOn) return [0x7f, 0x04, 0x22]; // conditions not correct
        // Stored and pending codes clear; permanent codes stay until the car re-tests itself.
        this.dtcs.stored = [];
        this.dtcs.pending = [];
        this.freeze = null;
        this.car.distanceSinceClear = 0;
        this.monitorsIncomplete = true;
        return [0x44];
      case 0x09:
        if (bytes[1] === 0x02) return [0x49, 0x02, 0x01, ...[...VIN].map((c) => c.charCodeAt(0))];
        if (bytes[1] === 0x00) return [0x49, 0x00, 0x54, 0x40, 0x00, 0x00];
        return null;
      case 0x22: {
        if (bytes[1] !== 0xf4 || bytes.length !== 3) return null;
        const v = this.pidBytes(bytes[2]);
        return v ? [0x62, 0xf4, bytes[2], ...v] : null;
      }
      default:
        return null;
    }
  }

  private encodeDtc(code: string): number[] {
    const letter = 'PCBU'.indexOf(code[0]);
    const digit = parseInt(code[1], 16);
    const rest = parseInt(code.slice(2), 16);
    return [(letter << 6) | (digit << 4) | (rest >> 8), rest & 0xff];
  }

  /** The 2026 Seltos answers coolant on PID 67 (sensor A/B) and not on 05. */
  private get supported(): string[] {
    return this.scenario.coolantPid67 ? [...SUPPORTED.filter((p) => p !== '05'), '67'] : SUPPORTED;
  }

  private supportMask(base: number): number[] {
    const mask = [0, 0, 0, 0];
    const set = (pid: number) => {
      const i = pid - base - 1;
      if (i >= 0 && i < 32) mask[i >> 3] |= 0x80 >> (i & 7);
    };
    for (const p of this.supported) set(parseInt(p, 16));
    const maxSupported = Math.max(...this.supported.map((p) => parseInt(p, 16)));
    if (maxSupported > base + 0x20) set(base + 0x20);
    return mask;
  }

  private pidBytes(pid: number): number[] | null {
    if (pid % 0x20 === 0) {
      const maxSupported = Math.max(...this.supported.map((p) => parseInt(p, 16)));
      return pid <= maxSupported ? this.supportMask(pid) : null;
    }
    const hex = pid.toString(16).toUpperCase().padStart(2, '0');
    if (!this.supported.includes(hex)) return null;
    const c = this.car;
    const temp = (v: number) => [clamp(Math.round(v + 40), 0, 255)];
    const pct = (v: number) => [clamp(Math.round((v * 255) / 100), 0, 255)];
    const trim = (v: number) => [clamp(Math.round(((v + 100) * 128) / 100), 0, 255)];
    switch (hex) {
      case '01': {
        const a = (this.dtcs.stored.length > 0 ? 0x80 : 0) | this.dtcs.stored.length;
        const b = 0x07 | (this.monitorsIncomplete ? 0x70 : 0);
        return [a, b, 0x65, this.monitorsIncomplete ? 0x65 : 0x00];
      }
      case '03':
        return [c.fuelStatus, 0];
      case '04':
        return pct(c.load);
      case '05':
        return temp(c.coolant);
      case '67':
        return [0x01, ...temp(c.coolant), 0];
      case '06':
        return trim(c.stft);
      case '07':
        return trim(c.ltft);
      case '0B':
        return [clamp(Math.round(c.map), 0, 255)];
      case '0C':
        return u16(c.rpm * 4);
      case '0D':
        return [clamp(Math.round(c.speed), 0, 255)];
      case '0F':
        return temp(c.iat);
      case '11':
        return pct(c.throttle);
      case '1F':
        return u16(c.runTime);
      case '2F':
        return pct(c.fuelLevel);
      case '31':
        return u16(c.distanceSinceClear);
      case '33':
        return [BARO];
      case '42':
        return u16((c.batteryV - 0.1) * 1000);
      case '44':
        return u16(c.lambda * 32768);
      case '46':
        return temp(c.ambient);
      default:
        return null;
    }
  }

  // ---- Car model ----

  private updateCar(): void {
    const target = this.virtualTime;
    // Small steps so long gaps (silent windows, slow polling) still integrate sensibly.
    while (this.car.t < target) {
      const dt = Math.min(0.5, target - this.car.t);
      this.step(this.car.t + dt, dt);
    }
  }

  private step(t: number, dt: number): void {
    const s = this.scenario;
    const c = this.car;
    c.t = t;
    const noise = (amp: number) => (this.rand() - 0.5) * 2 * amp;

    const autoEngine = !s.unsupportedCar && t >= (s.engineStartAtS ?? 0);
    c.engineOn = this.manualEngine ?? autoEngine;

    if (!c.engineOn) {
      c.speed = Math.max(0, c.speed - 6 * dt);
      c.gear = 0;
      c.rpm = 0;
      c.throttle = CLOSED_THROTTLE;
      c.map = BARO;
      c.load = 0;
      c.fuelStatus = 0;
      c.batteryV = (s.weakBattery ? 11.6 : 12.5) + noise(0.03);
      c.coolant = Math.max(c.ambient, c.coolant - 0.02 * dt);
      return;
    }

    c.runTime += dt;
    const coasting = s.coasting?.(t) ?? false;
    const target = s.targetSpeed(t);
    const diff = target - c.speed;
    c.speed = clamp(c.speed + clamp(diff, -4 * dt, 3 * dt), 0, 200);
    const accelerating = diff > 1;
    const slowing = diff < -1;

    // Gear: up/down by speed, held in 4th while coasting.
    if (c.speed < 2) c.gear = 0;
    else if (coasting && c.gear >= 3) c.gear = Math.min(c.gear, 4);
    else c.gear = SHIFT_UP_KMH.filter((v) => c.speed >= v).length + 1;

    const idleRpm = Math.max(750, c.coolant < 60 ? 1150 - (c.coolant - 20) * 10 : 750);
    let rpm = c.gear > 0 ? c.speed * TRUE_RPM_PER_KMH[c.gear - 1] : idleRpm;
    if (c.gear > 0 && rpm < 800) {
      c.gear = 0; // clutch down
      rpm = idleRpm;
    }
    if (s.fault && c.gear === 0) rpm += noise(60);
    c.rpm = clamp(rpm + noise(8), 0, 7000);

    const fuelCut = (coasting || slowing) && c.gear > 0 && c.rpm > 1300;
    if (c.gear === 0) c.throttle = CLOSED_THROTTLE + 0.4;
    else if (fuelCut) c.throttle = CLOSED_THROTTLE;
    else if (accelerating) c.throttle = CLOSED_THROTTLE + 18 + noise(2);
    else c.throttle = CLOSED_THROTTLE + 6 + c.speed * 0.08 + noise(0.5);

    if (c.gear === 0) c.map = (s.fault ? 36 : 33) + noise(1);
    else if (fuelCut) c.map = 24 + noise(1);
    else c.map = clamp(35 + c.speed * 0.25 + (accelerating ? 25 : 0) + noise(1.5), 20, 98);
    c.load = clamp((c.map / BARO) * 85, 0, 100);

    c.fuelStatus = c.coolant < 40 ? 1 : fuelCut ? 4 : 2;
    c.lambda = c.coolant < 40 || (accelerating && c.map > 85) ? 0.95 : 1;
    c.stft = clamp(noise(3) + (s.fault ? 5 : 0), -25, 25);
    c.ltft = s.fault ? 4.7 : 1.6;

    const rise = s.coolantRisePerS ?? 0.3;
    if (c.coolant < s.coolantTargetC) c.coolant = Math.min(s.coolantTargetC, c.coolant + rise * dt);
    c.iat += ((c.ambient + 8 + (c.speed < 5 ? 6 : 0)) - c.iat) * Math.min(1, 0.05 * dt);
    c.batteryV = (s.weakBattery ? 12.1 : 14.0 + 0.2 * Math.sin(t / 30)) + noise(0.03);
    c.fuelLevel = Math.max(0, c.fuelLevel - 0.0015 * dt);
  }
}
