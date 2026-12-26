import { describe, expect, it } from 'vitest';
import { PID_BY_HEX, PID_BY_KEY } from '../shared';
import { type CompatibilityReport, planPids } from './compatibility';
import { decodePid } from './decode';

const report = (supportedPids: string[]) => ({ supportedPids, readingsPerSecond: 8 }) as CompatibilityReport;

describe('coolant on PID 67', () => {
  it('reads sensor A, or sensor B when only B is fitted, and nothing when neither is', () => {
    const def = PID_BY_HEX['67'];
    expect(decodePid(def, [0x01, 0x82, 0x00])?.value).toBe(90);
    expect(decodePid(def, [0x02, 0x00, 0x7d])?.value).toBe(85);
    expect(decodePid(def, [0x00, 0x82, 0x7d])).toBeNull();
  });

  it('polls 67 only when the car does not support 05', () => {
    expect(planPids(report(['0C', '67'])).map((p) => p.pid)).toContain('67');
    const both = planPids(report(['0C', '05', '67'])).map((p) => p.pid);
    expect(both).toContain('05');
    expect(both).not.toContain('67');
  });

  it('keeps 05 as the main coolant PID', () => {
    expect(PID_BY_KEY.coolant.pid).toBe('05');
  });
});
