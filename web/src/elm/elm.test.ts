import { describe, expect, it } from 'vitest';
import { Listeners, type Transport } from '../transport/Transport';
import { checkCommand } from './commands';
import { CommandNotAllowedError, ElmClient, TimeoutError } from './ElmClient';
import { cleanReply } from './parser';

/** Test double: replies are scripted per command and can arrive in pieces. */
class FakeTransport implements Transport {
  readonly name = 'fake';
  readonly kind = 'simulator' as const;
  isOpen = true;
  sent: string[] = [];
  replies = new Map<string, string[]>();
  private data = new Listeners<[string]>();
  private closed = new Listeners<[string]>();
  async open() {
    this.isOpen = true;
  }
  async close() {
    this.isOpen = false;
  }
  async write(text: string) {
    const cmd = text.replace(/\r$/, '');
    this.sent.push(cmd);
    const chunks = this.replies.get(cmd);
    if (chunks) chunks.forEach((c, i) => setTimeout(() => this.data.emit(c), 1 + i));
  }
  onData(l: (c: string) => void) {
    return this.data.add(l);
  }
  onClose(l: (r: string) => void) {
    return this.closed.add(l);
  }
  drop(reason: string) {
    this.isOpen = false;
    this.closed.emit(reason);
  }
}

describe('allowed commands', () => {
  it.each(['ATZ', 'ATE0', 'ATH1', 'ATDPN', 'ATRV', 'ATI', 'ATSP0', 'ATSP6', 'ATSP9', '010C', '01 0d', '0202', '020C00', '03', '07', '0A', '0902', '22F40C'])(
    'allows %s',
    (cmd) => expect(checkCommand(cmd).ok).toBe(true),
  );
  it.each(['04', 'ATMA', 'ATSH7E0', 'ATPP0CSV', '2E1234', '3101', '10', '27', '14FFFFFF', '22F190', '010C0D', 'AT WS', '01', 'ATSPA6', 'ATSP', 'ATTP6'])(
    'rejects %s',
    (cmd) => expect(checkCommand(cmd).ok).toBe(false),
  );
});

describe('cleanReply', () => {
  it('drops echo, SEARCHING and blank lines', () => {
    const r = cleanReply('0100\r\rSEARCHING...\r41 00 BE 3F A8 13\r\r', '0100');
    expect(r.kind).toBe('ok');
    expect(r.lines).toEqual(['41 00 BE 3F A8 13']);
  });
  it('BUS INIT: ...ERROR is a failed start-up, not data', () => {
    const r = cleanReply('BUS INIT: ...ERROR\r\r', '0100');
    expect(r.kind).toBe('busError');
    expect(r.lines).toEqual([]);
  });
  it('BUS INIT: ...OK is progress before the data', () => {
    const r = cleanReply('BUS INIT: ...OK\r48 6B 10 41 00 BE 1F B8 10 AA\r\r', '0100');
    expect(r.kind).toBe('ok');
    expect(r.lines).toEqual(['48 6B 10 41 00 BE 1F B8 10 AA']);
  });
  it('STOPPED wins even when part of the data arrived', () => {
    expect(cleanReply('7E804410C1AF8\rSTOPPED\r', '010C').kind).toBe('stopped');
  });
});

describe('ElmClient', () => {
  it('waits for the > prompt even when the reply arrives in pieces', async () => {
    const t = new FakeTransport();
    t.replies.set('010C', ['7E804410C', '1AF8AAAAAA\r', '\r>']);
    const client = new ElmClient(t, { timeoutMs: 200 });
    const r = await client.send('010C');
    expect(r.kind).toBe('ok');
    expect(r.lines).toEqual(['7E804410C1AF8AAAAAA']);
  });

  it('sends one command at a time', async () => {
    const t = new FakeTransport();
    t.replies.set('010C', ['7E804410C1AF8AAAAAA\r\r>']);
    t.replies.set('010D', ['7E803410D50AAAAAAAA\r\r>']);
    const client = new ElmClient(t, { timeoutMs: 200 });
    const [a, b] = await Promise.all([client.send('010C'), client.send('010D')]);
    expect(a.lines[0]).toContain('410C');
    expect(b.lines[0]).toContain('410D');
    expect(t.sent).toEqual(['010C', '010D']);
  });

  it('counts timeouts in a row and resets on a reply', async () => {
    const t = new FakeTransport();
    const client = new ElmClient(t, { timeoutMs: 20 });
    for (let i = 1; i <= 3; i++) {
      await expect(client.send('010C')).rejects.toBeInstanceOf(TimeoutError);
      expect(client.consecutiveTimeouts).toBe(i);
    }
    t.replies.set('ATI', ['ELM327 v1.5\r\r>']);
    await client.send('ATI');
    expect(client.consecutiveTimeouts).toBe(0);
  });

  it('rejects anything not on the allowed list before it reaches the adapter', async () => {
    const t = new FakeTransport();
    const client = new ElmClient(t);
    await expect(client.send('04')).rejects.toBeInstanceOf(CommandNotAllowedError);
    await expect(client.send('ATSH7E0')).rejects.toBeInstanceOf(CommandNotAllowedError);
    expect(t.sent).toEqual([]);
  });

  it('clears codes only with confirmation and the engine off', async () => {
    const t = new FakeTransport();
    t.replies.set('04', ['7E80144AAAAAAAAAAAA\r\r>']);
    const client = new ElmClient(t, { timeoutMs: 200 });
    await expect(client.clearCodes({ userConfirmed: false, engineRpm: 0 })).rejects.toBeInstanceOf(CommandNotAllowedError);
    await expect(client.clearCodes({ userConfirmed: true, engineRpm: 780 })).rejects.toBeInstanceOf(CommandNotAllowedError);
    expect(t.sent).toEqual([]);
    const r = await client.clearCodes({ userConfirmed: true, engineRpm: 0 });
    expect(r.kind).toBe('ok');
    expect(t.sent).toEqual(['04']);
  });

  it('retries once on STOPPED', async () => {
    const t = new FakeTransport();
    let n = 0;
    t.write = async (text: string) => {
      t.sent.push(text.trim());
      const reply = n++ === 0 ? 'STOPPED\r\r>' : '7E804410C1AF8AAAAAA\r\r>';
      setTimeout(() => (t as unknown as { data: Listeners<[string]> }).data.emit(reply), 1);
    };
    const client = new ElmClient(t, { timeoutMs: 200 });
    const r = await client.send('010C');
    expect(r.kind).toBe('ok');
    expect(t.sent).toEqual(['010C', '010C']);
  });

  it('fails the pending command when the link drops', async () => {
    const t = new FakeTransport();
    const client = new ElmClient(t, { timeoutMs: 1000 });
    const p = client.send('010C');
    setTimeout(() => t.drop('gone'), 5);
    await expect(p).rejects.toThrow('gone');
  });
});
