import { LineCard } from '../../charts/LineCard';
import { EmptyState, Loading } from '../../components/EmptyState';
import { duration, fmt } from '../../components/format';
import { StatCard } from '../../components/StatCard';
import { VEHICLE } from '../../shared';
import { useAsync, useDashboardData, usePeriodRange } from '../../data/source';
import { drivingStyle, drivingStylePerMonth, totals } from '../../data/summaries';

export default function DrivingStyle() {
  const { data, version } = useDashboardData();
  const { range } = usePeriodRange();
  const trips = useAsync(() => data.trips(range), [data, version, range.from, range.to]);
  if (trips.loading && !trips.value) return <Loading />;
  const list = trips.value ?? [];
  if (list.length === 0) return <EmptyState title="No trips in this period" text="Pick a longer period, or record a trip." />;
  const st = drivingStyle(list);
  const t = totals(list);
  const months = drivingStylePerMonth(list).map((m) => ({ label: m.label, brakes: m.brakesPer100, accels: m.accelsPer100 }));
  const idleMonths = drivingStylePerMonth(list).map((m) => ({ label: m.label, idle: m.idlePct }));

  return (
    <div className="grid grid-cols-1 gap-gap md:grid-cols-2 xl:grid-cols-3">
      <StatCard label="Harsh braking" value={fmt(st.brakesPer100, 1)} unit="per 100 km" note={`more than ${VEHICLE.harshBrakeKmhPerS} km/h lost in 1 s`} />
      <StatCard label="Harsh acceleration" value={fmt(st.accelsPer100, 1)} unit="per 100 km" note={`more than ${VEHICLE.harshAccelKmhPerS} km/h gained in 1 s`} />
      <StatCard label="Idle time" value={fmt(st.idlePct, 0)} unit="%" note={`${duration(t.idleS)} with the engine running and the car still`} />
      <LineCard
        className="md:col-span-2"
        title="Harsh events per 100 km"
        subtitle="By month"
        data={months}
        x="label"
        series={[
          { key: 'brakes', label: 'Braking' },
          { key: 'accels', label: 'Acceleration' },
        ]}
        unit="per 100 km"
      />
      <LineCard title="Idle share" subtitle="By month" data={idleMonths} x="label" series={[{ key: 'idle', label: 'Idle' }]} unit="%" decimals={0} />
      <section className="card md:col-span-2 xl:col-span-3">
        <h2 className="mb-1">Tips</h2>
        <ul className="notes">
          <li>Leave a longer gap in traffic: fewer harsh stops also mean less fuel.</li>
          <li>Lift off early before a stop. In gear above 1300 RPM the engine cuts fuel completely.</li>
          <li>Switch the engine off for long waits; idling uses about 0.7 L per hour.</li>
        </ul>
      </section>
    </div>
  );
}
