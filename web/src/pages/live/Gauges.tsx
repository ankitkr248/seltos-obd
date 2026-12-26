import { settingsStore } from '../../app/app';
import { useStore } from '../../app/store';
import { fmt, mileage } from '../../components/format';
import { LiveTile, useLive } from '../../components/live';
import { type Status, statusFor } from '../../components/StatusBadge';
import { LiveBar } from './LiveBar';

export default function Gauges() {
  const s = useStore(settingsStore);
  const { read } = useLive();
  const l = s.limits;
  const speed = read('speed');
  const rpm = read('rpm');
  const coolant = read('coolant');
  const voltage = read('voltage');
  const kmpl = read('kmpl');
  const lph = read('lph');
  const gear = read('gear');
  const running = (rpm.value ?? 0) > 400;
  const voltStatus: Status | null =
    voltage.value === null ? null : voltage.value > l.highV || voltage.value < (running ? l.lowRunningV : l.lowEngineOffV) ? 'warn' : 'good';
  const stationary = (speed.value ?? 0) < 3;
  const m = mileage(kmpl.value, s.mileageUnit);
  const hasValues = [speed, rpm, coolant].some((r) => r.value !== null);

  return (
    <>
      <LiveBar hasValues={hasValues} />
      <div className="grid grid-cols-1 gap-gap sm:grid-cols-2 xl:grid-cols-3">
        <LiveTile label="Speed" read={speed} unit="km/h" size="xl" />
        <LiveTile label="RPM" read={rpm} size="xl" status={rpm.value !== null && rpm.value > l.highRpm ? 'bad' : null} />
        <LiveTile label="Gear" read={gear} size="xl" format={(v) => (v ? String(v) : '-')} note="Estimated from RPM and speed" />
        <LiveTile label="Coolant" read={coolant} unit="°C" size="lg" status={statusFor(coolant.value, l.coolantWarnC, l.coolantCriticalC)} />
        <LiveTile label="Voltage" read={voltage} unit="V" size="lg" decimals={1} status={voltStatus} />
        {stationary ? (
          <LiveTile label="Fuel use (stationary)" read={lph} unit="L/h" size="lg" decimals={2} note={s.calibrated ? undefined : 'estimated'} />
        ) : (
          <LiveTile
            label="Mileage"
            read={kmpl}
            size="lg"
            unit={m.unit}
            format={(v) => (v === Infinity ? 'Fuel cut' : mileage(v, s.mileageUnit).value)}
            note={`${fmt(lph.value, 2)} L/h${s.calibrated ? '' : ' · estimated'}`}
          />
        )}
      </div>
    </>
  );
}
