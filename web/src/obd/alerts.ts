// Alert limits from vehicle.json (PLAN.md section 8). Each alert fires once when its condition
// becomes true (after its hold time) and re-arms when the condition clears.

export type AlertType =
  | 'coolant_warning'
  | 'coolant_critical'
  | 'low_voltage_off'
  | 'low_voltage_running'
  | 'high_voltage'
  | 'high_rpm'
  | 'harsh_brake'
  | 'harsh_accel';

export const ALERT_TEXT: Record<AlertType, string> = {
  coolant_warning: 'Coolant is hot',
  coolant_critical: 'Coolant critical: stop safely and let the engine cool',
  low_voltage_off: 'Battery low with the engine off',
  low_voltage_running: 'Charging voltage low with the engine running',
  high_voltage: 'Charging voltage too high',
  high_rpm: 'High RPM',
  harsh_brake: 'Harsh braking',
  harsh_accel: 'Harsh acceleration',
};

export interface AlertEvent {
  time: number;
  type: AlertType;
  value: number;
}

export interface AlertLimits {
  coolantWarnC: number;
  coolantCriticalC: number;
  lowEngineOffV: number;
  lowRunningV: number;
  lowRunningForS: number;
  highV: number;
  highForS: number;
  highRpm: number;
}

export interface AlertInputs {
  rpm?: number;
  coolant?: number;
  voltage?: number;
}

export class AlertMonitor {
  private since = new Map<AlertType, number>();
  private fired = new Set<AlertType>();

  constructor(public limits: AlertLimits) {}

  check(s: AlertInputs, now: number): AlertEvent[] {
    const l = this.limits;
    const running = s.rpm !== undefined && s.rpm > 400;
    const out: AlertEvent[] = [];
    const rule = (type: AlertType, active: boolean, value: number | undefined, holdS = 0) => {
      if (!active || value === undefined) {
        this.since.delete(type);
        this.fired.delete(type);
        return;
      }
      if (!this.since.has(type)) this.since.set(type, now);
      if (!this.fired.has(type) && now - (this.since.get(type) ?? now) >= holdS * 1000) {
        this.fired.add(type);
        out.push({ time: now, type, value });
      }
    };
    const c = s.coolant;
    rule('coolant_critical', c !== undefined && c >= l.coolantCriticalC, c);
    rule('coolant_warning', c !== undefined && c >= l.coolantWarnC && c < l.coolantCriticalC, c);
    const v = s.voltage;
    rule('low_voltage_off', v !== undefined && !running && v < l.lowEngineOffV, v);
    // The alternator may lower voltage on purpose to save fuel, hence the low limit and the delay.
    rule('low_voltage_running', v !== undefined && running && v < l.lowRunningV, v, l.lowRunningForS);
    rule('high_voltage', v !== undefined && v > l.highV, v, l.highForS);
    rule('high_rpm', s.rpm !== undefined && s.rpm > l.highRpm, s.rpm);
    return out;
  }
}
