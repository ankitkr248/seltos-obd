// Battery: engine-off, starting and charging voltage over time (PID 42 or ATRV).
import { settingsStore } from '../../app/app';
import { useStore } from '../../app/store';
import { LineCard } from '../../charts/LineCard';
import { EmptyState, Loading } from '../../components/EmptyState';
import { dateOnly, fmt } from '../../components/format';
import { LiveTile, useLive } from '../../components/live';
import { type Status, StatusBadge } from '../../components/StatusBadge';
import { useAsync, useDashboardData, usePeriodRange } from '../../data/source';

/** Its own component, so live readings do not redraw the chart. */
function VoltageNow() {
  const l = useStore(settingsStore).limits;
  const { read } = useLive();
  const voltage = read('voltage');
  const running = (read('rpm').value ?? 0) > 400;
  return (
    <LiveTile
      label={running ? 'Voltage now (charging)' : 'Voltage now'}
      read={voltage}
      unit="V"
      decimals={2}
      size="lg"
      status={voltage.value === null ? null : voltage.value > l.highV ? 'bad' : voltage.value < (running ? l.lowRunningV : l.lowEngineOffV) ? 'warn' : 'good'}
    />
  );
}

export default function Battery() {
  const { data, version } = useDashboardData();
  const { range } = usePeriodRange();
  const s = useStore(settingsStore);
  const trips = useAsync(() => data.trips(range), [data, version, range.from, range.to]);
  const l = s.limits;

  if (trips.loading && !trips.value) return <Loading />;
  const withV = (trips.value ?? []).filter((t) => t.rest_v != null || t.charge_v != null).sort((a, b) => a.start - b.start);
  const latest = withV[withV.length - 1];
  const rows = withV.map((t) => ({
    label: new Date(t.start).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
    rest: t.rest_v ?? null,
    start: t.crank_v ?? null,
    charge: t.charge_v ?? null,
  }));
  const restStatus: Status | null = latest?.rest_v == null ? null : latest.rest_v < l.lowEngineOffV ? 'warn' : 'good';
  const chargeStatus: Status | null =
    latest?.charge_v == null ? null : latest.charge_v > l.highV ? 'bad' : latest.charge_v < l.lowRunningV ? 'warn' : 'good';

  return (
    <div className="grid grid-cols-1 gap-gap md:grid-cols-2 xl:grid-cols-3">
      <VoltageNow />
      <section className="card">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-muted">Engine off, last start</h2>
          {restStatus && <StatusBadge status={restStatus} />}
        </div>
        <p className="mt-2 text-3xl font-bold">{latest?.rest_v != null ? `${fmt(latest.rest_v, 2)} V` : '–'}</p>
        <p className="text-sm text-muted">Below {fmt(l.lowEngineOffV, 1)} V the battery is low. Lowest at start: {latest?.crank_v != null ? `${fmt(latest.crank_v, 1)} V` : '–'}</p>
      </section>
      <section className="card">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-muted">Charging, last trip</h2>
          {chargeStatus && <StatusBadge status={chargeStatus} />}
        </div>
        <p className="mt-2 text-3xl font-bold">{latest?.charge_v != null ? `${fmt(latest.charge_v, 2)} V` : '–'}</p>
        <p className="text-sm text-muted">
          {latest ? dateOnly(latest.start) : ''} The alternator may lower its voltage on purpose to save fuel, so 12.5 to 13 V can be normal.
        </p>
      </section>
      {rows.length === 0 ? (
        <div className="md:col-span-2 xl:col-span-3">
          <EmptyState title="No battery readings yet" text="Voltage is saved with each trip recorded by this version of the app." action={{ label: 'Connect', to: '/connect' }} />
        </div>
      ) : (
        <LineCard
          className="md:col-span-2 xl:col-span-3"
          title="Battery over time"
          subtitle="One point per trip. Voltage is read about every 10 s, so the true dip while starting can be lower than shown."
          data={rows}
          x="label"
          series={[
            { key: 'charge', label: 'Charging' },
            { key: 'rest', label: 'Engine off' },
            { key: 'start', label: 'Lowest at start' },
          ]}
          unit="V"
          decimals={2}
        />
      )}
    </div>
  );
}
