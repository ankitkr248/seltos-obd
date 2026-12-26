// Scenarios for the simulated Seltos (PLAN.md section 9, "Simulated Seltos").

export type ScenarioId =
  | 'cold_start'
  | 'city'
  | 'highway'
  | 'coasting'
  | 'overheating'
  | 'weak_battery'
  | 'fault_p0301'
  | 'lost_connection'
  | 'slow_clone'
  | 'broken_auto_search'
  | 'seltos_2026'
  | 'ignition_off'
  | 'unsupported_car';

export interface Scenario {
  id: ScenarioId;
  label: string;
  description: string;
  /** Target speed in km/h at virtual time t (s). */
  targetSpeed: (t: number) => number;
  /** True while the driver lifts off in gear (fuel cut). */
  coasting?: (t: number) => boolean;
  startCoolantC: number;
  /** Coolant the cooling system holds; overheating scenario climbs past it. */
  coolantTargetC: number;
  coolantRisePerS?: number;
  engineStartAtS?: number;
  weakBattery?: boolean;
  fault?: boolean;
  /** Adapter stops answering during [from, to) seconds. */
  silentWindowS?: [number, number];
  /** Ignition off during [from, to) seconds: the adapter answers, the car does not (NO DATA). */
  ignitionOffS?: [number, number];
  slowClone?: boolean;
  /** Clone whose ATSP0 search always ends in UNABLE TO CONNECT; ATSP6 works. */
  brokenAutoSearch?: boolean;
  /** Coolant on PID 67 only, as the real 2026 Seltos (26 Dec 2026 test). */
  coolantPid67?: boolean;
  unsupportedCar?: boolean;
}

// City: 0 -> 45 km/h, cruise, slow down, stop. 45 s loop.
function cityProfile(t: number): number {
  const p = t % 45;
  if (p < 12) return (p / 12) * 45;
  if (p < 27) return 45 + 5 * Math.sin(p);
  if (p < 35) return 45 * (1 - (p - 27) / 8);
  return 0;
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'cold_start',
    label: 'Cold start',
    description: 'Coolant starts at 22 °C, high idle while warming up, then gentle city driving.',
    targetSpeed: (t) => (t < 60 ? 0 : cityProfile(t - 60)),
    startCoolantC: 22,
    coolantTargetC: 90,
    coolantRisePerS: 0.6,
  },
  {
    id: 'city',
    label: 'City traffic',
    description: 'Stop and go up to about 45 km/h.',
    targetSpeed: cityProfile,
    startCoolantC: 88,
    coolantTargetC: 90,
  },
  {
    id: 'highway',
    label: 'Highway',
    description: 'Builds up to 90 to 100 km/h in 6th gear.',
    targetSpeed: (t) => (t < 30 ? (t / 30) * 95 : 95 + 5 * Math.sin(t / 10)),
    startCoolantC: 90,
    coolantTargetC: 92,
  },
  {
    id: 'coasting',
    label: 'Coasting',
    description: 'Cruise at 70 km/h, then lift off in gear (fuel cut) down to 25 km/h. 40 s loop.',
    targetSpeed: (t) => {
      const p = t % 40;
      if (p < 15) return Math.min(70, 25 + p * 5);
      return 70 - ((p - 15) / 25) * 45;
    },
    coasting: (t) => t % 40 >= 15,
    startCoolantC: 90,
    coolantTargetC: 90,
  },
  {
    id: 'overheating',
    label: 'Overheating',
    description: 'City driving while coolant climbs past 108 °C and then 115 °C.',
    targetSpeed: cityProfile,
    startCoolantC: 100,
    coolantTargetC: 125,
    coolantRisePerS: 0.25,
  },
  {
    id: 'weak_battery',
    label: 'Weak battery',
    description: 'Battery at 11.6 V with the engine off for 20 s; charging stays low after start.',
    targetSpeed: (t) => (t < 30 ? 0 : cityProfile(t - 30)),
    startCoolantC: 30,
    coolantTargetC: 90,
    coolantRisePerS: 0.4,
    engineStartAtS: 20,
    weakBattery: true,
  },
  {
    id: 'fault_p0301',
    label: 'Fault P0301',
    description: 'Check-engine light on with a cylinder 1 misfire stored, rough idle.',
    targetSpeed: cityProfile,
    startCoolantC: 88,
    coolantTargetC: 90,
    fault: true,
  },
  {
    id: 'lost_connection',
    label: 'Lost connection',
    description: 'Highway; the adapter stops answering from 20 s to 35 s, then comes back.',
    targetSpeed: (t) => (t < 30 ? (t / 30) * 95 : 95),
    startCoolantC: 90,
    coolantTargetC: 92,
    silentWindowS: [20, 35],
  },
  {
    id: 'slow_clone',
    label: 'Slow clone',
    description: 'City traffic through a slow clone that does not know ATAT1.',
    targetSpeed: cityProfile,
    startCoolantC: 88,
    coolantTargetC: 90,
    slowClone: true,
  },
  {
    id: 'broken_auto_search',
    label: 'Clone with broken auto search',
    description: 'A v2.1 clone: automatic search ends in UNABLE TO CONNECT, but the car answers when the protocol is set by hand.',
    targetSpeed: cityProfile,
    startCoolantC: 88,
    coolantTargetC: 90,
    slowClone: true,
    brokenAutoSearch: true,
  },
  {
    id: 'seltos_2026',
    label: 'Seltos 2026 (as tested)',
    description: 'As the real car answered on 26 Dec 2026: v2.1 clone, coolant only on PID 67, not 05.',
    targetSpeed: cityProfile,
    startCoolantC: 88,
    coolantTargetC: 90,
    slowClone: true,
    coolantPid67: true,
  },
  {
    id: 'ignition_off',
    label: 'Ignition off and on again',
    description: 'City traffic, then the ignition is off from 20 s to 50 s: the car answers NO DATA, the adapter still answers.',
    targetSpeed: cityProfile,
    startCoolantC: 88,
    coolantTargetC: 90,
    ignitionOffS: [20, 50],
  },
  {
    id: 'unsupported_car',
    label: 'Unsupported car',
    description: 'Adapter works, but the car never answers: UNABLE TO CONNECT.',
    targetSpeed: () => 0,
    startCoolantC: 30,
    coolantTargetC: 30,
    unsupportedCar: true,
  },
];

export function getScenario(id: ScenarioId): Scenario {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) throw new Error(`Unknown scenario ${id}`);
  return s;
}
