// The only commands the app may send to the car (PLAN.md section 4, "Allowed commands").
// Everything else is rejected before it reaches the adapter.

export const SETUP_COMMANDS = ['ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATAT1', 'ATSP0', 'ATDPN'] as const;
// ATSP1 to ATSP9: set the protocol by hand when the adapter's automatic search fails.
const MANUAL_PROTOCOLS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => `ATSP${n}`);
const ALLOWED_AT = new Set<string>([...SETUP_COMMANDS, ...MANUAL_PROTOCOLS, 'ATRV', 'ATI']);

export function normalizeCommand(cmd: string): string {
  return cmd.replace(/\s+/g, '').toUpperCase();
}

export type CommandCheck = { ok: true; command: string } | { ok: false; command: string; reason: string };

const HEX_BYTE = '[0-9A-F]{2}';
const OBD_RULES: { re: RegExp; label: string }[] = [
  { re: new RegExp(`^01${HEX_BYTE}$`), label: 'live data' },
  { re: new RegExp(`^02${HEX_BYTE}(${HEX_BYTE})?$`), label: 'freeze frame' },
  { re: /^(03|07|0A)$/, label: 'fault codes' },
  { re: new RegExp(`^09${HEX_BYTE}$`), label: 'vehicle info' },
  { re: new RegExp(`^22F4${HEX_BYTE}$`), label: 'service 22 read' },
];

export function checkCommand(raw: string): CommandCheck {
  const command = normalizeCommand(raw);
  if (command.startsWith('AT')) {
    return ALLOWED_AT.has(command)
      ? { ok: true, command }
      : { ok: false, command, reason: `AT command ${command} is not on the allowed list` };
  }
  if (command === '04') {
    return { ok: false, command, reason: 'Clearing codes needs confirmation; use ElmClient.clearCodes()' };
  }
  if (OBD_RULES.some((r) => r.re.test(command))) return { ok: true, command };
  return { ok: false, command, reason: `${command} is not a read-only request on the allowed list` };
}
