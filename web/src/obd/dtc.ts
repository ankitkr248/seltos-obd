// Fault code decoding and plain explanations.
import { hexToBytes } from '../elm/parser';
import { DTC_GROUPS, DTC_SUBSYSTEMS, DTC_TEXT } from '../shared';

const LETTERS = ['P', 'C', 'B', 'U'];

/** Two bytes -> "P0301". Returns null for the 0000 filler. */
export function decodeDtcBytes(b1: number, b2: number): string | null {
  if (b1 === 0 && b2 === 0) return null;
  const letter = LETTERS[(b1 >> 6) & 0x03];
  const digit = (b1 >> 4) & 0x03;
  const rest = ((b1 & 0x0f) << 8) | b2;
  return `${letter}${digit}${rest.toString(16).toUpperCase().padStart(3, '0')}`;
}

/**
 * Parses a service 03 / 07 / 0A reply (first byte 43 / 47 / 4A).
 * CAN replies carry a count byte after the service byte; older protocols send 3 codes per line.
 * Pass `can` when known; otherwise even length means CAN.
 */
export function parseDtcData(data: number[], can?: boolean): string[] {
  if (data.length < 1) return [];
  const isCan = can ?? data.length % 2 === 0;
  const codes: string[] = [];
  const start = isCan ? 2 : 1;
  for (let i = start; i + 1 < data.length; i += 2) {
    const code = decodeDtcBytes(data[i], data[i + 1]);
    if (code) codes.push(code);
  }
  return codes;
}

export function parseDtcReplyHex(hex: string, can?: boolean): string[] {
  return parseDtcData(hexToBytes(hex), can);
}

export interface DtcExplanation {
  code: string;
  text: string;
  known: boolean;
}

export function explainDtc(code: string): DtcExplanation {
  const exact = DTC_TEXT[code];
  if (exact) return { code, text: exact, known: true };
  const sub = DTC_SUBSYSTEMS[code.slice(0, 3)];
  const group = DTC_GROUPS[code.slice(0, 2)] ?? DTC_GROUPS[code.slice(0, 1)] ?? 'Unknown fault group.';
  return { code, text: sub ? `${group} Area: ${sub}` : group, known: false };
}
