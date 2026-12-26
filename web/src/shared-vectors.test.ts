// Runs every case in shared/test-vectors.json. The Android port must pass the same file.
import vectors from '@shared/test-vectors.json';
import { describe, expect, it } from 'vitest';
import { bytesToHex, cleanReply, parseFrames, protocolKindFromNumber, selectEngineMessage } from './elm/parser';
import { decodeReplyHex } from './obd/decode';
import { parseDtcReplyHex } from './obd/dtc';
import { vinFromMessages } from './obd/queries';
import { VEHICLE, type FuelId } from './shared';
import { kmPerLitre, lphFromMaf, mafFromSpeedDensity } from './trip/fuel';

describe('PID test vectors', () => {
  for (const v of vectors.pids) {
    it(`${v.reply} -> ${v.text}`, () => {
      const r = decodeReplyHex(v.reply);
      expect(r).not.toBeNull();
      expect(r!.pid).toBe(v.pid);
      expect(Math.abs(r!.value - v.expected)).toBeLessThanOrEqual(v.tolerance);
    });
  }
});

describe('DTC test vectors', () => {
  for (const v of vectors.dtc) {
    it(`${v.reply} -> [${v.expected.join(', ')}]`, () => {
      expect(parseDtcReplyHex(v.reply, v.can)).toEqual(v.expected);
    });
  }
});

describe('Raw ELM327 reply vectors', () => {
  for (const v of vectors.raw) {
    it(v.name, () => {
      const reply = cleanReply(v.raw, v.command);
      expect(reply.kind).toBe(v.expectedKind);
      if (v.expectedKind !== 'ok') return;
      const msgs = parseFrames(reply.lines, { headers: v.headers, protocol: protocolKindFromNumber(v.protocol) });
      const engine = selectEngineMessage(msgs);
      expect(engine).not.toBeNull();
      expect(engine!.ecu).toBe(v.expectedEcu);
      expect(bytesToHex(engine!.data)).toBe(v.expectedData);
      if ('expectedVin' in v) expect(vinFromMessages(msgs)).toBe(v.expectedVin);
    });
  }

  it('also parses every vector with the protocol unknown (header heuristics)', () => {
    for (const v of vectors.raw.filter((x) => x.expectedKind === 'ok' && x.headers)) {
      const reply = cleanReply(v.raw, v.command);
      const engine = selectEngineMessage(parseFrames(reply.lines, { headers: true, protocol: 'unknown' }));
      expect(bytesToHex(engine!.data), v.name).toBe(v.expectedData);
    }
  });
});

describe('Fuel worked checks (PLAN section 7)', () => {
  const tol = vectors.tolerances;
  for (const v of vectors.fuel) {
    it(v.name, () => {
      const fuel = VEHICLE.fuels[v.fuel as FuelId];
      let maf: number;
      if (v.method === 'maf') {
        maf = v.maf!;
      } else {
        maf = mafFromSpeedDensity({ rpm: v.rpm!, mapKpa: v.map!, iatC: v.iat!, ve: v.ve!, displacementL: VEHICLE.displacementL });
        expect(Math.abs(maf - v.expectedMaf!)).toBeLessThanOrEqual(tol.maf);
      }
      const lph = lphFromMaf(maf, fuel, v.lambda);
      expect(Math.abs(lph - v.expectedLph)).toBeLessThanOrEqual(tol.lph);
      const kmpl = kmPerLitre(v.speed, lph);
      if (v.expectedKmpl === null) expect(kmpl).toBeNull();
      else expect(Math.abs(kmpl! - v.expectedKmpl)).toBeLessThanOrEqual(tol.kmpl);
    });
  }
});
