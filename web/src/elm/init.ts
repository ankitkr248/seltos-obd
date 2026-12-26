// Setup sequence from PLAN.md section 4.
import { type ElmClient, TimeoutError } from './ElmClient';
import {
  type CleanReply,
  PROTOCOL_NAMES,
  parseProtocolNumber,
  protocolKindFromNumber,
  type ProtocolKind,
} from './parser';

export interface SetupResult {
  version: string | null;
  protocolNumber: string | null;
  protocolName: string;
  protocolKind: ProtocolKind;
  /** True when the first 0100 got real data back. */
  obdReachable: boolean;
  first0100: CleanReply | null;
  /** Set when the automatic search failed and this protocol was set with ATSPn. */
  protocolSetByHand: string | null;
  notes: string[];
}

export interface SetupOptions {
  /** The first 0100 can take long while the adapter searches. PLAN: 10 s. Also used for K-line protocols. */
  firstQueryTimeoutMs?: number;
  /** 0100 on a CAN protocol set by hand. Default 5 s. */
  fallbackTimeoutMs?: number;
  /** Start with this protocol instead of the automatic search (a reconnect after it was found by hand). */
  startProtocol?: string;
}

/** Tried one by one when the automatic search fails: CAN first (every BS6 car in India), then K-line. */
export const PROTOCOL_FALLBACK = ['6', '8', '7', '9', '3', '5', '4'] as const;

/** A reply, or a timeout turned into a reply, so the fallback can go on. */
async function query0100(client: ElmClient, timeoutMs: number): Promise<CleanReply> {
  try {
    return await client.send('0100', { timeoutMs });
  } catch (err) {
    if (err instanceof TimeoutError) return { command: '0100', kind: 'nodata', lines: [], raw: '', errorText: 'no reply (timeout)' };
    throw err;
  }
}

const answered = (r: CleanReply) => r.kind === 'ok' && r.lines.length > 0;
const describe = (r: CleanReply) => r.errorText ?? r.kind;

export async function runSetup(client: ElmClient, opts: SetupOptions = {}): Promise<SetupResult> {
  const notes: string[] = [];
  client.headers = false;
  client.protocol = 'unknown';

  const atz = await client.send('ATZ', { retry: false });
  const version = atz.lines.find((l) => /ELM327/i.test(l)) ?? atz.lines[atz.lines.length - 1] ?? null;

  for (const cmd of ['ATE0', 'ATL0', 'ATS0', 'ATH1'] as const) {
    const r = await client.send(cmd, { retry: false });
    if (r.kind !== 'ok') notes.push(`${cmd} answered ${r.errorText ?? r.kind}`);
    else if (cmd === 'ATH1') client.headers = true;
  }

  const at1 = await client.send('ATAT1', { retry: false });
  if (at1.kind === 'unknown') notes.push('Adapter does not know ATAT1 (normal for some clones)');

  const start = opts.startProtocol && /^[1-9]$/.test(opts.startProtocol) ? opts.startProtocol : '0';
  await client.send(`ATSP${start}`, { retry: false });

  const firstTimeout = opts.firstQueryTimeoutMs ?? 10000;
  const auto0100 = await query0100(client, firstTimeout);
  let first0100 = auto0100;
  let forced: string | null = start === '0' ? null : start;

  if (!answered(auto0100)) {
    forced = null;
    // Many cheap clones (often labelled v2.1) cannot auto-search, though the car answers fine on a fixed
    // protocol. Scanner apps work around it the same way: ask once more, then set each protocol by hand.
    notes.push(`${start === '0' ? 'Automatic search' : `ATSP${start}`} answered ${describe(auto0100)}`);
    const again = await query0100(client, firstTimeout);
    if (answered(again)) {
      first0100 = again;
      forced = start === '0' ? null : start;
      notes.push('The second 0100 answered: the adapter needed a second try');
    } else {
      for (const p of PROTOCOL_FALLBACK) {
        await client.send(`ATSP${p}`, { retry: false });
        const r = await query0100(client, Number(p) >= 6 ? (opts.fallbackTimeoutMs ?? 5000) : firstTimeout);
        if (answered(r)) {
          first0100 = r;
          forced = p;
          notes.push(`Found by setting the protocol by hand: ${PROTOCOL_NAMES[p]} (ATSP${p})`);
          break;
        }
        notes.push(`ATSP${p} ${PROTOCOL_NAMES[p]}: ${describe(r)}`);
      }
      if (!forced) {
        // Back to automatic, so a later retry starts from a clean state.
        await client.send('ATSP0', { retry: false });
      }
    }
  }

  let protocolNumber: string | null = null;
  const dpn = await client.send('ATDPN', { retry: false });
  const parsed = parseProtocolNumber(dpn.lines);
  if (parsed && parsed.number !== '0') protocolNumber = parsed.number;
  else if (forced) protocolNumber = forced;
  const protocolKind = protocolKindFromNumber(protocolNumber);
  client.protocol = protocolKind;

  const obdReachable = answered(first0100);
  if (!obdReachable) notes.push(`First 0100 answered ${describe(first0100)}`);

  return {
    version,
    protocolNumber,
    protocolName: protocolNumber ? (PROTOCOL_NAMES[protocolNumber] ?? `Protocol ${protocolNumber}`) : 'None found',
    protocolKind,
    obdReachable,
    first0100,
    protocolSetByHand: obdReachable ? forced : null,
    notes,
  };
}
