import { settingsStore, updateSettings } from '../../app/app';
import { useStore } from '../../app/store';
import { BarCard } from '../../charts/BarCard';
import { EmptyState, Loading } from '../../components/EmptyState';
import { duration, fmt } from '../../components/format';
import { useAsync, useDashboardData, usePeriodRange } from '../../data/source';
import { gearTime, shiftRpm } from '../../data/summaries';

export default function Gears() {
  const { data, version, isSample } = useDashboardData();
  const { range } = usePeriodRange();
  const s = useStore(settingsStore);
  const trips = useAsync(() => data.trips(range), [data, version, range.from, range.to]);
  const recent = (trips.value ?? []).filter((t) => t.end).slice(0, 8);
  // Gear changes need the per-second samples, so only the most recent trips are read.
  const samples = useAsync(async () => (await Promise.all(recent.map((t) => data.samples(t.id, Number.MAX_SAFE_INTEGER)))).flat(), [data, recent.map((t) => t.id).join(',')]);

  if (trips.loading && !trips.value) return <Loading />;
  const list = trips.value ?? [];
  if (list.length === 0) return <EmptyState title="No trips in this period" text="Gear use appears after the first trips." />;
  const time = gearTime(list);
  const total = time.reduce((a, g) => a + g.seconds, 0);
  const shifts = samples.value ? shiftRpm(samples.value) : [];

  return (
    <div className="grid grid-cols-1 gap-gap md:grid-cols-2 xl:grid-cols-3">
      {total > 0 ? (
        <BarCard
          className="md:col-span-2"
          title="Time in each gear"
          subtitle={`${duration(total)} in gear`}
          data={time.map((g) => ({ gear: g.gear, hours: g.seconds / 3600 }))}
          x="gear"
          xLabel="Gear"
          series={[{ key: 'hours', label: 'Time' }]}
          unit="h"
          valueFormat={(v) => `${duration(v * 3600)} (${fmt(total ? ((v * 3600) / total) * 100 : 0, 0)}%)`}
        />
      ) : (
        <div className="md:col-span-2">
          <EmptyState title="No gear time yet" text="Gears are estimated from RPM and speed once the trips have both." />
        </div>
      )}
      <section className="card">
        <h2 className="mb-2">Learned ratios</h2>
        <p className="mb-2 text-sm text-muted">RPM per km/h in each gear, learned from {fmt(s.gearObservations.length)} readings on this device.</p>
        <table className="table">
          <tbody>
            {s.gearRatios.map((r, i) => (
              <tr key={i}>
                <td>Gear {i + 1}</td>
                <td className="num">{fmt(r, 1)} rpm per km/h</td>
                <td className="num text-muted">{fmt(r * 60)} rpm at 60 km/h</td>
              </tr>
            ))}
          </tbody>
        </table>
        <label className="check mt-3">
          <input type="checkbox" checked={s.shiftHint} onChange={(e) => updateSettings({ shiftHint: e.target.checked })} />
          Show shift hints on the gauges
        </label>
      </section>
      <section className="card md:col-span-2 xl:col-span-3">
        <h2 className="mb-1">RPM at gear change</h2>
        <p className="mb-2 text-sm text-muted">
          Average RPM just before each upshift, from the last {recent.length} trips{isSample ? ' (sample data)' : ''}.
        </p>
        {samples.loading ? (
          <Loading />
        ) : shifts.every((x) => x.count === 0) ? (
          <p className="text-sm text-muted">No gear changes found in the saved samples.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {shifts.map((x) => (
              <div key={x.change} className="rounded-lg bg-page p-3">
                <p className="text-xs text-muted">{x.change}</p>
                <p className="text-2xl font-bold">{x.rpm ? fmt(x.rpm) : '–'}</p>
                <p className="text-xs text-muted">{x.count} changes</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
