// Setup sequence from PLAN.md section 4.
import type { ElmClient } from './ElmClient';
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
  notes: string[];
}

export interface SetupOptions {
  /** The first 0100 can take long while the adapter searches. PLAN: 10 s. */
  firstQueryTimeoutMs?: number;
}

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

  await client.send('ATSP0', { retry: false });

  const first0100 = await client.send('0100', { timeoutMs: opts.firstQueryTimeoutMs ?? 10000 });

  let protocolNumber: string | null = null;
  const dpn = await client.send('ATDPN', { retry: false });
  const parsed = parseProtocolNumber(dpn.lines);
  if (parsed && parsed.number !== '0') protocolNumber = parsed.number;
  const protocolKind = protocolKindFromNumber(protocolNumber);
  client.protocol = protocolKind;

  const obdReachable = first0100.kind === 'ok' && first0100.lines.length > 0;
  if (!obdReachable) notes.push(`First 0100 answered ${first0100.errorText ?? first0100.kind}`);

  return {
    version,
    protocolNumber,
    protocolName: protocolNumber ? (PROTOCOL_NAMES[protocolNumber] ?? `Protocol ${protocolNumber}`) : 'None found',
    protocolKind,
    obdReachable,
    first0100,
    notes,
  };
}
