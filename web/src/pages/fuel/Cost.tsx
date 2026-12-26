import { settingsStore } from '../../app/app';
import { useStore } from '../../app/store';
import { BarCard } from '../../charts/BarCard';
import { EmptyState, Loading } from '../../components/EmptyState';
import { dateTime, fmt, money } from '../../components/format';
import { StatCard } from '../../components/StatCard';
import { useAsync, useDashboardData, usePeriodRange } from '../../data/source';
import { costPerMonth, totals } from '../../data/summaries';

export default function Cost() {
  const { data, version } = useDashboardData();
  const { range } = usePeriodRange();
  const s = useStore(settingsStore);
  const trips = useAsync(() => data.trips(range), [data, version, range.from, range.to]);
  const refuels = useAsync(() => data.refuels(range), [data, version, range.from, range.to]);
  if (trips.loading && !trips.value) return <Loading />;
  const list = trips.value ?? [];
  if (list.length === 0) return <EmptyState title="No trips in this period" text="Pick a longer period, or record a trip." />;

  const price = s.fuelPricePerL;
  const t = totals(list);
  const cost = t.fuelL * price;
  const paid = (refuels.value ?? []).reduce((a, r) => a + (r.price ?? 0), 0);
  const months = costPerMonth(list, refuels.value ?? [], price);

  return (
    <div className="grid grid-cols-1 gap-gap md:grid-cols-2 xl:grid-cols-3">
      <StatCard label="Fuel used" value={money(cost)} note={`${fmt(t.fuelL, 1)} L at ₹${fmt(price, 2)}/L`} />
      <StatCard label="Per km" value={t.distanceKm > 0 ? `₹${fmt(cost / t.distanceKm, 2)}` : '–'} note={`${fmt(t.distanceKm)} km`} />
      <StatCard label="Per trip" value={money(cost / list.length)} note={`${list.length} trips · paid at the pump ${money(paid)}`} />
      <BarCard
        className="md:col-span-2 xl:col-span-3"
        title="Cost per month"
        subtitle="Fuel used × price, and what the fill-ups cost at the pump"
        data={months}
        x="label"
        xLabel="Month"
        series={[
          { key: 'used', label: 'Fuel used' },
          { key: 'paid', label: 'Paid at pump' },
        ]}
        unit="₹"
        valueFormat={(v) => money(v)}
      />
      <section className="card md:col-span-2 xl:col-span-3">
        <h2 className="mb-2">Recent trips</h2>
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th className="num">Distance</th>
                <th className="num">Fuel</th>
                <th className="num">Cost</th>
                <th className="num">Per km</th>
              </tr>
            </thead>
            <tbody>
              {list.slice(0, 15).map((x) => (
                <tr key={x.id}>
                  <td>{dateTime(x.start)}</td>
                  <td className="num">{fmt(x.distance_km, 1)} km</td>
                  <td className="num">{fmt(x.fuel_l, 2)} L</td>
                  <td className="num">{money(x.fuel_l * price)}</td>
                  <td className="num">{x.distance_km > 0.1 ? `₹${fmt((x.fuel_l * price) / x.distance_km, 2)}` : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
