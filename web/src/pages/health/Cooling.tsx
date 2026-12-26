// Cooling: temperature trend and warm-up time (PID 05, or 67 on cars without 05).
import { settingsStore } from '../../app/app';
import { useStore } from '../../app/store';
import { AreaCard } from '../../charts/AreaCard';
import { BarCard } from '../../charts/BarCard';
import { EmptyState, Loading, NotSupported } from '../../components/EmptyState';
import { dateTime, duration, fmt } from '../../components/format';
import { LiveTile, useLive } from '../../components/live';
import { statusFor } from '../../components/StatusBadge';
import { useAsync, useDashboardData, usePeriodRange } from '../../data/source';

/** Its own component, so live readings do not redraw the charts. */
function CoolantNow() {
  const l = useStore(settingsStore).limits;
  const coolant = useLive().read('coolant');
  return (
    <LiveTile label="Coolant now" read={coolant} unit="°C" size="lg" status={statusFor(coolant.value, l.coolantWarnC, l.coolantCriticalC)} note={`Warning at ${l.coolantWarnC} °C, critical at ${l.coolantCriticalC} °C`} />
  );
}

export default function Cooling() {
  const { data, version } = useDashboardData();
  const { range } = usePeriodRange();
  const s = useStore(settingsStore);
  const caps = useAsync(() => data.capabilities(), [data, version]);
  const trips = useAsync(() => data.trips(range), [data, version, range.from, range.to]);
  const list = (trips.value ?? []).filter((t) => t.end).sort((a, b) => b.start - a.start);
  const last = list[0];
  const samples = useAsync(() => (last ? data.samples(last.id, 800) : Promise.resolve([])), [data, last?.id]);
  const l = s.limits;

  if (caps.value?.known && !caps.value.pids.some((p) => p === '05' || p === '67')) return <NotSupported what="coolant temperature" />;
  if (trips.loading && !trips.value) return <Loading />;

  const warm = list.filter((t) => typeof t.warmup_s === 'number').slice(0, 30).reverse();
  const warmRows = warm.map((t) => ({ label: new Date(t.start).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), min: (t.warmup_s as number) / 60 }));
  const avgWarm = warm.length ? warm.reduce((a, t) => a + (t.warmup_s as number), 0) / warm.length : null;
  const maxEver = list.reduce<number | null>((m, t) => (t.coolant_max != null ? Math.max(m ?? -Infinity, t.coolant_max) : m), null);
  const curve = (samples.value ?? []).filter((x) => x.coolant !== null).map((x) => ({ min: (x.time - last!.start) / 60000, c: x.coolant }));

  return (
    <div className="grid grid-cols-1 gap-gap md:grid-cols-2 xl:grid-cols-3">
      <CoolantNow />
      <section className="card">
        <h2 className="text-sm font-medium text-muted">Average warm-up</h2>
        <p className="mt-2 text-3xl font-bold">{duration(avgWarm)}</p>
        <p className="text-sm text-muted">From a cold start to 80 °C, over {warm.length} trips.</p>
      </section>
      <section className="card">
        <h2 className="text-sm font-medium text-muted">Highest in this period</h2>
        <p className="mt-2 text-3xl font-bold">{maxEver !== null ? `${fmt(maxEver)} °C` : '–'}</p>
        <p className="text-sm text-muted">{maxEver !== null && maxEver >= l.coolantWarnC ? 'Above the warning limit: check the coolant level.' : 'Within the normal range.'}</p>
      </section>
      {curve.length > 1 ? (
        <AreaCard
          className="md:col-span-2"
          title="Temperature on the last trip"
          subtitle={dateTime(last!.start)}
          data={curve}
          x="min"
          xLabel="Minute"
          y="c"
          yLabel="Coolant"
          unit="°C"
          colorIndex={2}
          markMax
          xFormat={(v) => `${fmt(v, 0)} min`}
        />
      ) : (
        <div className="md:col-span-2">
          <EmptyState title="No temperature samples yet" text="Record a trip to see the warm-up curve." />
        </div>
      )}
      {warmRows.length > 0 ? (
        <BarCard title="Warm-up time per cold start" data={warmRows} x="label" xLabel="Trip" series={[{ key: 'min', label: 'Warm-up' }]} unit="min" decimals={1} />
      ) : (
        <EmptyState title="No cold starts yet" text="Warm-up is measured on trips that start below 70 °C." />
      )}
    </div>
  );
}
