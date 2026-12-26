// Phase 1 "done when": every simulator scenario runs without a crash, through the real parser.
import { describe, expect, it } from 'vitest';
import { SCENARIOS, type ScenarioId } from '../transport/simScenarios';
import { SimulatorTransport } from '../transport/Simulator';
import type { Reading } from './decode';
import { ObdSession, type SessionStatus } from './session';

const FAST = {
  timeoutMs: 40,
  firstQueryTimeoutMs: 80,
  reconnectDelaysMs: [20, 40, 80, 160],
  measureMs: 150,
  slowIntervalMs: 100,
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runScenario(id: ScenarioId, liveMs: number, timeScale = 20, opts = FAST) {
  const sim = new SimulatorTransport({ scenario: id, latencyMs: 1, timeScale, seed: 7 });
  const session = new ObdSession(opts);
  const readings: Reading[] = [];
  const statuses: SessionStatus[] = [];
  session.on('reading', (r) => readings.push(r));
  session.on('status', (s) => statuses.push(s));
  const setup = await session.connect(sim);
  const report = await session.runCompatibility();
  if (report.result !== 'Not compatible') {
    session.startLive();
    await sleep(liveMs);
    await session.stopLive();
  }
  return { sim, session, setup, report, readings, statuses };
}

describe('simulated Seltos', () => {
  for (const s of SCENARIOS) {
    it(`scenario "${s.label}" runs without a crash`, async () => {
      const { session, report } = await runScenario(s.id, 400);
      expect(report.result).toBeDefined();
      await session.disconnect();
    });
  }

  it('city: full report, CAN 11-bit, speed-density, masked VIN available', async () => {
    const { session, setup, report, readings } = await runScenario('city', 600);
    expect(setup.protocolNumber).toBe('6');
    expect(setup.version).toBe('ELM327 v1.5');
    expect(report.result).toBe('Full');
    expect(report.mileageMethod).toBe('speedDensity');
    expect(report.vin).toBe('SIMSELTOS26000001');
    expect(report.supportedPids).toContain('0C');
    expect(report.supportedPids).not.toContain('10');
    expect(report.readingsPerSecond).toBeGreaterThan(0);
    const keys = new Set(readings.map((r) => r.key));
    for (const k of ['rpm', 'speed', 'map', 'throttle', 'coolant', 'batteryVoltage']) expect(keys).toContain(k);
    await session.disconnect();
  });

  it('unsupported car: Not compatible with CAN FD advice', async () => {
    const { session, report } = await runScenario('unsupported_car', 0);
    expect(report.result).toBe('Not compatible');
    expect(report.nextStep).toMatch(/CAN FD/);
    await session.disconnect();
  });

  it('broken auto search: sets CAN 11-bit by hand and gets a full report', async () => {
    const { session, setup, report } = await runScenario('broken_auto_search', 200);
    expect(setup.protocolNumber).toBe('6');
    expect(setup.protocolSetByHand).toBe('6');
    expect(setup.obdReachable).toBe(true);
    expect(setup.notes.join(' ')).toMatch(/Automatic search answered UNABLE TO CONNECT/);
    expect(setup.notes.join(' ')).toMatch(/by hand.*ATSP6/);
    expect(report.result).toBe('Full');
    await session.disconnect();
  });

  it('unsupported car: tries every protocol by hand before giving up', async () => {
    const { session, setup } = await runScenario('unsupported_car', 0);
    for (const p of ['6', '8', '7', '9', '3', '5', '4']) expect(setup.notes.join(' ')).toContain(`ATSP${p}`);
    expect(setup.protocolSetByHand).toBeNull();
    await session.disconnect();
  });

  it('Seltos 2026: coolant from PID 67 counts as coolant, report is Full', async () => {
    const { session, report, readings } = await runScenario('seltos_2026', 600);
    expect(report.supportedPids).toContain('67');
    expect(report.supportedPids).not.toContain('05');
    expect(report.result).toBe('Full');
    const coolant = readings.filter((r) => r.key === 'coolant');
    expect(coolant.length).toBeGreaterThan(0);
    expect(coolant[0].pid).toBe('67');
    expect(coolant[0].value).toBeGreaterThan(80);
    await session.disconnect();
  });

  it('ignition off: pauses polling, probes, and resumes when the car answers again', async () => {
    const sim = new SimulatorTransport({ scenario: 'ignition_off', latencyMs: 1, timeScale: 20, seed: 7 });
    const session = new ObdSession({ ...FAST, ignitionOffAfterMs: 200, ignitionOffAfterRequests: 5, probeEveryMs: 100 });
    const statuses: string[] = [];
    session.on('status', (s) => statuses.push(s));
    let sentWhileOff = 0;
    session.on('log', (e) => {
      if (e.dir === 'tx' && session.status === 'ignitionOff') sentWhileOff++;
    });
    await session.connect(sim);
    await session.runCompatibility();
    session.startLive();
    // Virtual 20 s to 50 s is real 1.0 s to 2.5 s at timeScale 20.
    await sleep(1800);
    expect(session.status).toBe('ignitionOff');
    const offAt = sentWhileOff;
    await sleep(1400);
    expect(session.status).toBe('live');
    expect(statuses).toContain('ignitionOff');
    // About one probe per 100 ms while off, not a full polling cycle: far fewer requests.
    expect(sentWhileOff).toBeGreaterThan(0);
    expect(sentWhileOff).toBeLessThan(40);
    expect(offAt).toBeGreaterThan(0);
    // PIDs that went quiet with the ignition are not dropped as unsupported.
    expect(session.supported.has('0C')).toBe(true);
    await session.stopLive();
    await session.disconnect();
  });

  it('known car with the ignition off: no search, no check, live as soon as it wakes up', async () => {
    const first = await runScenario('ignition_off', 0);
    await first.session.disconnect();
    const sim = new SimulatorTransport({ scenario: 'ignition_off', latencyMs: 1, timeScale: 20, seed: 7 });
    await sim.open();
    await sleep(1200); // virtual 24 s: off until 50 s
    const session = new ObdSession({ ...FAST, ignitionOffAfterMs: 200, ignitionOffAfterRequests: 5, probeEveryMs: 100 });
    const sent: string[] = [];
    const readings: Reading[] = [];
    session.on('log', (e) => e.dir === 'tx' && sent.push(e.text));
    session.on('reading', (r) => readings.push(r));
    const setup = await session.connect(sim, { fixedProtocol: '6' });
    expect(setup.obdReachable).toBe(false);
    expect(sent.filter((c) => c.startsWith('ATSP'))).toEqual(['ATSP6']);
    session.useReport(first.report);
    session.startLive();
    await sleep(600);
    expect(session.status).toBe('ignitionOff');
    await sleep(1500);
    expect(session.status).toBe('live');
    // Readings that stayed silent at the start are not dropped as unsupported.
    expect(session.supported.has('0C')).toBe(true);
    expect(readings.some((r) => r.key === 'rpm' && r.value > 400)).toBe(true);
    await session.disconnect();
  });

  it('disconnect does not wait for a long reconnect delay', async () => {
    const sim = new SimulatorTransport({ scenario: 'lost_connection', latencyMs: 1, timeScale: 20, seed: 7 });
    const session = new ObdSession({ ...FAST, reconnectDelaysMs: [60000] });
    await session.connect(sim);
    const recovering = session.recover('test');
    await sim.close();
    await sleep(300);
    const t0 = Date.now();
    await session.disconnect();
    await recovering;
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(session.status).toBe('disconnected');
  });

  it('a failed automatic search tries the protocol that worked last time first', async () => {
    const sim = new SimulatorTransport({ scenario: 'broken_auto_search', latencyMs: 1, timeScale: 20, seed: 7 });
    const session = new ObdSession({ ...FAST, preferProtocol: () => '6' });
    const sent: string[] = [];
    session.on('log', (e) => {
      if (e.dir === 'tx') sent.push(e.text);
    });
    const setup = await session.connect(sim);
    expect(setup.obdReachable).toBe(true);
    expect(setup.protocolSetByHand).toBe('6');
    expect(setup.notes.join(' ')).toMatch(/worked last time/);
    // Straight from the failed search to ATSP6: no second search, no other protocols.
    const afterSearch = sent.slice(sent.indexOf('ATSP0'));
    expect(afterSearch.slice(0, 4)).toEqual(['ATSP0', '0100', 'ATSP6', '0100']);
    expect(sent).not.toContain('ATSP8');
    await session.disconnect();
  });

  it('slow clone: ignores ? for ATAT1 and still connects', async () => {
    const { session, setup, report } = await runScenario('slow_clone', 200);
    expect(setup.notes.join(' ')).toMatch(/ATAT1/);
    expect(report.result).toBe('Full');
    await session.disconnect();
  });

  it('fault P0301: reads the code and freeze frame, refuses to clear with the engine running, clears with it off', async () => {
    const sim = new SimulatorTransport({ scenario: 'fault_p0301', latencyMs: 1, timeScale: 20, seed: 3 });
    const session = new ObdSession(FAST);
    await session.connect(sim);
    await session.runCompatibility();
    const faults = await session.readFaults();
    expect(faults.stored).toEqual(['P0301']);
    expect(faults.pending).toEqual(['P0301']);
    expect(faults.mil).toBe(true);
    expect(faults.freezeFrame?.code).toBe('P0301');
    expect(faults.freezeFrame?.values.find((v) => v.pid === '0C')?.value).toBe(780);

    await expect(session.clearFaults(true)).rejects.toThrow(/engine off/i);
    sim.setEngineRunning(false);
    await sleep(30);
    await session.clearFaults(true);
    const after = await session.readFaults();
    expect(after.stored).toEqual([]);
    expect(after.mil).toBe(false);
    await session.disconnect();
  });

  it('lost connection: restarts setup, reconnects and keeps polling', async () => {
    // timeScale 10: silent from 2 s to 3.5 s of real time, well after the compatibility check.
    // Reconnect waits (0.1 + 0.3 + 0.6 + 1.2 s) outlast the 1.5 s silence, like the real 2/5/10 s waits outlast 15 s.
    const opts = { ...FAST, reconnectDelaysMs: [100, 300, 600, 1200] };
    const { session, statuses, readings } = await runScenario('lost_connection', 5000, 10, opts);
    expect(statuses).toContain('recovering');
    expect(statuses.lastIndexOf('live')).toBeGreaterThan(statuses.indexOf('recovering'));
    const last = readings[readings.length - 1];
    expect(Date.now() - last.time).toBeLessThan(500);
    await session.disconnect();
  }, 15000);
});
