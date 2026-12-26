// Read-only requests built on ElmClient. Shared by the compatibility check, the live poller and the faults screen.
import type { ElmClient } from '../elm/ElmClient';
import { type EcuMessage, parseFrames, type ReplyKind, selectEngineMessage } from '../elm/parser';
import { PID_BY_HEX, PIDS, SUPPORT_BLOCKS } from '../shared';
import { decodePid, parseSupportedPids, type Reading } from './decode';
import { decodeDtcBytes, parseDtcData } from './dtc';

export type QueryResult =
  | { status: 'ok'; data: number[] }
  | { status: 'nodata' }
  /** A reply arrived but did not match the request (stale reply after a timeout). */
  | { status: 'mismatch' }
  | { status: 'error'; kind: ReplyKind; text?: string };

function messages(client: ElmClient, lines: string[]): EcuMessage[] {
  return parseFrames(lines, { headers: client.headers, protocol: client.protocol });
}

/** Sends a request and returns the engine computer's data bytes after the reply prefix. */
export async function request(client: ElmClient, command: string, prefix: number[]): Promise<QueryResult> {
  const reply = await client.send(command);
  if (reply.kind === 'nodata') return { status: 'nodata' };
  if (reply.kind !== 'ok') return { status: 'error', kind: reply.kind, text: reply.errorText };
  const msg = selectEngineMessage(messages(client, reply.lines), (d) => prefix.every((p, i) => d[i] === p));
  if (!msg) return { status: 'mismatch' };
  return { status: 'ok', data: msg.data.slice(prefix.length) };
}

export function pidNumber(pid: string): number {
  return parseInt(pid, 16);
}

export function queryPid(client: ElmClient, pid: string): Promise<QueryResult> {
  return request(client, `01${pid}`, [0x41, pidNumber(pid)]);
}

export async function readPid(client: ElmClient, pid: string): Promise<Reading | null> {
  const def = PID_BY_HEX[pid];
  if (!def) return null;
  const r = await queryPid(client, pid);
  return r.status === 'ok' ? decodePid(def, r.data) : null;
}

/** Walks 0100, 0120, ... stopping when a block says the next one does not exist. */
export async function readSupportedPids(client: ElmClient): Promise<{ pids: Set<string>; service01: boolean }> {
  const pids = new Set<string>();
  let service01 = false;
  for (const block of SUPPORT_BLOCKS) {
    const r = await queryPid(client, block);
    if (r.status !== 'ok') break;
    service01 = true;
    const parsed = parseSupportedPids(pidNumber(block), r.data);
    parsed.pids.forEach((p) => pids.add(p));
    if (!parsed.nextBlock) break;
  }
  return { pids, service01 };
}

/** Known PIDs (from pids.json) that the car says it supports. */
export function knownSupported(supported: Set<string>) {
  return PIDS.filter((p) => supported.has(p.pid));
}

export async function readVin(client: ElmClient): Promise<string | null> {
  const reply = await client.send('0902', { timeoutMs: Math.max(client.timeoutMs, 3000) });
  if (reply.kind !== 'ok') return null;
  return vinFromMessages(messages(client, reply.lines));
}

/** Handles CAN (one joined message) and older protocols (one line per 4 characters). */
export function vinFromMessages(msgs: EcuMessage[]): string | null {
  const vinMsgs = msgs.filter((m) => m.data[0] === 0x49 && m.data[1] === 0x02);
  if (vinMsgs.length === 0) return null;
  const engineEcu = selectEngineMessage(vinMsgs)?.ecu ?? vinMsgs[0].ecu;
  const own = vinMsgs.filter((m) => m.ecu === engineEcu);
  let bytes: number[];
  if (own.length === 1 && own[0].data.length >= 20) {
    bytes = own[0].data.slice(3);
  } else {
    bytes = [...own].sort((a, b) => a.data[2] - b.data[2]).flatMap((m) => m.data.slice(3));
  }
  const text = String.fromCharCode(...bytes.filter((b) => b >= 0x20 && b < 0x7f)).trim();
  return text.length >= 11 ? text.slice(-17) : null;
}

const DTC_SERVICES = { '03': 0x43, '07': 0x47, '0A': 0x4a } as const;

export async function readDtcs(client: ElmClient, service: keyof typeof DTC_SERVICES): Promise<string[]> {
  const reply = await client.send(service);
  if (reply.kind !== 'ok') return [];
  const isCan = client.protocol === 'can11' || client.protocol === 'can29' ? true : client.protocol === 'legacy' ? false : undefined;
  const codes = new Set<string>();
  for (const m of messages(client, reply.lines)) {
    if (m.data[0] !== DTC_SERVICES[service]) continue;
    parseDtcData(m.data, isCan).forEach((c) => codes.add(c));
  }
  return [...codes];
}

export interface FreezeFrame {
  code: string | null;
  values: { pid: string; name: string; unit: string; value: number }[];
}

const FREEZE_PIDS = ['04', '05', '06', '07', '0B', '0C', '0D', '0F', '11'];

export async function readFreezeFrame(client: ElmClient, supported: Set<string>): Promise<FreezeFrame | null> {
  const first = await request(client, '020200', [0x42, 0x02, 0x00]);
  if (first.status !== 'ok') return null;
  const code = first.data.length >= 2 ? decodeDtcBytes(first.data[0], first.data[1]) : null;
  if (!code) return null;
  const values: FreezeFrame['values'] = [];
  for (const pid of FREEZE_PIDS) {
    if (supported.size > 0 && !supported.has(pid)) continue;
    const r = await request(client, `02${pid}00`, [0x42, pidNumber(pid), 0x00]);
    const def = PID_BY_HEX[pid];
    if (r.status === 'ok' && def) {
      const reading = decodePid(def, r.data);
      if (reading) values.push({ pid, name: def.name, unit: def.unit, value: reading.value });
    }
  }
  return { code, values };
}

/** Adapter-measured battery voltage, e.g. "12.6V". */
export async function readBatteryVoltage(client: ElmClient): Promise<number | null> {
  const reply = await client.send('ATRV');
  if (reply.kind !== 'ok') return null;
  for (const line of reply.lines) {
    const m = /(\d+(?:\.\d+)?)\s*V?$/i.exec(line);
    if (m) return parseFloat(m[1]);
  }
  return null;
}

/** Service 22 F40C fallback (PLAN section 5, step 6). */
export async function readRpmService22(client: ElmClient): Promise<number | null> {
  const r = await request(client, '22F40C', [0x62, 0xf4, 0x0c]);
  if (r.status !== 'ok' || r.data.length < 2) return null;
  return (256 * r.data[0] + r.data[1]) / 4;
}
