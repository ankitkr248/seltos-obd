// Turns raw ELM327 text into clean lines, an error kind, and per-computer messages.

export type ProtocolKind = 'can11' | 'can29' | 'legacy' | 'unknown';

export type ReplyKind =
  | 'ok'
  | 'nodata'
  | 'unable'
  | 'canError'
  | 'bufferFull'
  | 'stopped'
  | 'unknown'
  | 'busError';

export interface CleanReply {
  command: string;
  kind: ReplyKind;
  /** Lines with echo, prompts, SEARCHING... and error lines removed. */
  lines: string[];
  raw: string;
  errorText?: string;
}

export interface EcuMessage {
  /** Header that identifies the sending computer, e.g. 7E8. Empty when headers are off. */
  ecu: string;
  data: number[];
}

export const PROTOCOL_NAMES: Record<string, string> = {
  '0': 'Automatic (none found)',
  '1': 'SAE J1850 PWM',
  '2': 'SAE J1850 VPW',
  '3': 'ISO 9141-2',
  '4': 'ISO 14230-4 KWP (5 baud init)',
  '5': 'ISO 14230-4 KWP (fast init)',
  '6': 'ISO 15765-4 CAN (11 bit, 500 kbaud)',
  '7': 'ISO 15765-4 CAN (29 bit, 500 kbaud)',
  '8': 'ISO 15765-4 CAN (11 bit, 250 kbaud)',
  '9': 'ISO 15765-4 CAN (29 bit, 250 kbaud)',
  A: 'SAE J1939 CAN',
  B: 'User1 CAN',
  C: 'User2 CAN',
};

export function protocolKindFromNumber(n: string | null | undefined): ProtocolKind {
  switch ((n ?? '').toUpperCase()) {
    case '6':
    case '8':
    case 'B':
    case 'C':
      return 'can11';
    case '7':
    case '9':
    case 'A':
      return 'can29';
    case '1':
    case '2':
    case '3':
    case '4':
    case '5':
      return 'legacy';
    default:
      return 'unknown';
  }
}

/** Parses an ATDPN reply such as "A6" or "6". */
export function parseProtocolNumber(lines: string[]): { number: string; auto: boolean } | null {
  for (const line of lines) {
    const m = /^(A?)([0-9A-C])$/i.exec(line.trim());
    if (m) return { number: m[2].toUpperCase(), auto: m[1] !== '' };
  }
  return null;
}

const ERRORS: { re: RegExp; kind: ReplyKind }[] = [
  { re: /^NO ?DATA$/, kind: 'nodata' },
  { re: /UNABLE TO CONNECT/, kind: 'unable' },
  { re: /^CAN ERROR$/, kind: 'canError' },
  { re: /^BUFFER FULL$/, kind: 'bufferFull' },
  { re: /^STOPPED$/, kind: 'stopped' },
  { re: /^\?$/, kind: 'unknown' },
  { re: /^BUS INIT ERROR$/, kind: 'busError' },
  { re: /^(ERROR|BUS ERROR|BUS BUSY|DATA ERROR|<DATA ERROR|<RX ERROR|FB ERROR|LV RESET|ACT ALERT|ERR\d{2})$/, kind: 'busError' },
];

// These mean the reply was cut short, so they win even when some data arrived.
const DOMINANT: ReplyKind[] = ['stopped', 'bufferFull'];

export function cleanReply(raw: string, command = ''): CleanReply {
  const cmd = command.replace(/\s+/g, '').toUpperCase();
  const text = raw.replace(/\0/g, '').replace(/>/g, '');
  let lines = text
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  // Echo: the first line repeats the command when ATE0 has not taken effect yet.
  if (lines.length > 0 && cmd && lines[0].replace(/\s+/g, '').toUpperCase() === cmd) lines = lines.slice(1);

  lines = lines
    .map((l) => l.replace(/^SEARCHING\.\.\.\s*/i, ''))
    // "BUS INIT: ...OK" is progress, "BUS INIT: ...ERROR" is a failed K-line start-up.
    .map((l) => (/^BUS INIT:.*ERROR/i.test(l) ? 'BUS INIT ERROR' : l.replace(/^BUS INIT:\s*\.*\s*(OK)?\s*/i, '')))
    .filter((l) => l.length > 0);

  const dataLines: string[] = [];
  const errorKinds: { kind: ReplyKind; text: string }[] = [];
  for (const line of lines) {
    const upper = line.toUpperCase();
    const err = ERRORS.find((e) => e.re.test(upper));
    if (err) errorKinds.push({ kind: err.kind, text: line });
    else dataLines.push(line);
  }

  const dominant = errorKinds.find((e) => DOMINANT.includes(e.kind));
  if (dominant) return { command: cmd, kind: dominant.kind, lines: dataLines, raw, errorText: dominant.text };
  if (dataLines.length === 0 && errorKinds.length > 0) {
    return { command: cmd, kind: errorKinds[0].kind, lines: [], raw, errorText: errorKinds[0].text };
  }
  return { command: cmd, kind: 'ok', lines: dataLines, raw };
}

export function hexToBytes(hex: string): number[] {
  const clean = hex.replace(/\s+/g, '');
  const out: number[] = [];
  for (let i = 0; i + 1 < clean.length; i += 2) out.push(parseInt(clean.slice(i, i + 2), 16));
  return out;
}

export function bytesToHex(bytes: number[]): string {
  return bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join('');
}

function guessKind(line: string): ProtocolKind {
  if (line.length % 2 === 1) return 'can11';
  if (line.startsWith('18DA') || line.startsWith('18DB')) return 'can29';
  return 'legacy';
}

export interface ParseOptions {
  headers: boolean;
  protocol: ProtocolKind;
}

/** Splits the data lines into one message per computer, joining multi-frame CAN replies. */
export function parseFrames(lines: string[], opts: ParseOptions): EcuMessage[] {
  return opts.headers ? parseWithHeaders(lines, opts.protocol) : parseWithoutHeaders(lines);
}

function parseWithHeaders(lines: string[], protocol: ProtocolKind): EcuMessage[] {
  const out: EcuMessage[] = [];
  const multi = new Map<string, { length: number; data: number[] }>();

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/g, '').toUpperCase();
    if (!/^[0-9A-F]+$/.test(line)) continue;
    const kind = protocol === 'unknown' ? guessKind(line) : protocol;

    if (kind === 'legacy') {
      if (line.length < 10) continue;
      const bytes = hexToBytes(line.slice(6));
      out.push({ ecu: line.slice(0, 6), data: bytes.slice(0, -1) }); // last byte is the checksum
      continue;
    }

    const headerLen = kind === 'can29' ? 8 : 3;
    if (line.length < headerLen + 2) continue;
    const ecu = line.slice(0, headerLen);
    const bytes = hexToBytes(line.slice(headerLen));
    const pci = bytes[0];
    const frameType = pci >> 4;

    if (frameType === 0) {
      const len = pci & 0x0f;
      out.push({ ecu, data: bytes.slice(1, 1 + len) });
    } else if (frameType === 1) {
      const len = ((pci & 0x0f) << 8) | (bytes[1] ?? 0);
      multi.set(ecu, { length: len, data: bytes.slice(2) });
    } else if (frameType === 2) {
      const m = multi.get(ecu);
      if (m) m.data.push(...bytes.slice(1));
    }
    // Flow-control frames (type 3) carry no data.
  }

  for (const [ecu, m] of multi) out.push({ ecu, data: m.data.slice(0, m.length) });
  return out;
}

function parseWithoutHeaders(lines: string[]): EcuMessage[] {
  const out: EcuMessage[] = [];
  let multiLength: number | null = null;
  const segments: { index: number; bytes: number[] }[] = [];

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/g, '').toUpperCase();
    if (/^[0-9A-F]{3}$/.test(line)) {
      multiLength = parseInt(line, 16);
      continue;
    }
    const seg = /^([0-9A-F]):([0-9A-F]*)$/.exec(line);
    if (seg) {
      segments.push({ index: parseInt(seg[1], 16), bytes: hexToBytes(seg[2]) });
      continue;
    }
    if (/^[0-9A-F]+$/.test(line) && line.length % 2 === 0) out.push({ ecu: '', data: hexToBytes(line) });
  }

  if (segments.length > 0) {
    // Segment numbers wrap 0..F; keep arrival order, which the adapter preserves.
    const data = segments.flatMap((s) => s.bytes);
    out.push({ ecu: '', data: multiLength !== null ? data.slice(0, multiLength) : data });
  }
  return out;
}

/** CAN 11-bit 7E8, CAN 29-bit 18DAF110, or an older-protocol header whose source byte is 10. */
function isEngineHeader(ecu: string): boolean {
  if (ecu === '7E8' || ecu === '18DAF110') return true;
  return ecu.length === 6 && ecu.endsWith('10');
}

/** Picks the engine computer's message among those that pass the filter. */
export function selectEngineMessage(
  messages: EcuMessage[],
  accept: (data: number[]) => boolean = () => true,
): EcuMessage | null {
  const ok = messages.filter((m) => accept(m.data));
  if (ok.length === 0) return null;
  const engine = ok.find((m) => isEngineHeader(m.ecu));
  if (engine) return engine;
  return [...ok].sort((a, b) => a.ecu.localeCompare(b.ecu))[0];
}
