import { Link } from 'react-router-dom';
import { settingsStore } from '../../app/app';
import { useStore } from '../../app/store';
import { LineCard } from '../../charts/LineCard';
import { EmptyState, Loading } from '../../components/EmptyState';
import { dateTime, fmt, mileage, mileageText, mileageValue } from '../../components/format';
import { StatCard } from '../../components/StatCard';
import { StatusBadge } from '../../components/StatusBadge';
import type { Trip } from '../../data/DashboardData';
import { useAsync, useDashboardData, usePeriodRange } from '../../data/source';
import { bestAndWorst, mileageOf, monthlyMileage, totals, tripKind } from '../../data/summaries';

export default function Mileage() {
  const { data, version } = useDashboardData();
  const { range } = usePeriodRange();
  const s = useStore(settingsStore);
  const trips = useAsync(() => data.trips(range), [data, version, range.from, range.to]);
  if (trips.loading && !trips.value) return <Loading />;
  const list = trips.value ?? [];
  if (list.length === 0) return <EmptyState title="No trips in this period" text="Pick a longer period, or record a trip." action={{ label: 'Connect', to: '/connect' }} />;

  const unit = s.mileageUnit;
  const unitLabel = unit === 'kmpl' ? 'km/l' : 'L/100 km';
  const all = totals(list);
  const city = totals(list.filter((t) => tripKind(t, s.cityHighwayKmh) === 'city'));
  const hw = totals(list.filter((t) => tripKind(t, s.cityHighwayKmh) === 'highway'));
  const monthly = monthlyMileage(list, s.cityHighwayKmh).map((m) => ({
    label: m.label,
    all: mileageValue(m.all, unit),
    city: mileageValue(m.city, unit),
    highway: mileageValue(m.highway, unit),
  }));
  const { best, worst } = bestAndWorst(list);
  const tripList = (title: string, items: Trip[]) => (
    <section className="card">
      <h2 className="mb-2">{title}</h2>
      {items.length === 0 ? (
        <p className="text-sm text-muted">Needs trips of 5 km or more.</p>
      ) : (
        <ul className="history">
          {items.map((t) => (
            <li key={t.id} className="flex justify-between gap-3">
              <span>
                {dateTime(t.start)}
                <span className="block text-xs text-muted">
                  {fmt(t.distance_km, 1)} km, {tripKind(t, s.cityHighwayKmh)}
                </span>
              </span>
              <strong>{mileageText(mileageOf(t.distance_km, t.fuel_l), unit)}</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div className="grid grid-cols-1 gap-gap md:grid-cols-2 xl:grid-cols-3">
      <StatCard label="Overall" value={mileage(all.kmpl, unit).value} unit={unitLabel} note={`${fmt(all.distanceKm)} km on ${fmt(all.fuelL, 1)} L`} />
      <StatCard label="City trips" value={mileage(city.kmpl, unit).value} unit={unitLabel} note={`${city.trips} trips under ${s.cityHighwayKmh} km/h`} />
      <StatCard label="Highway trips" value={mileage(hw.kmpl, unit).value} unit={unitLabel} note={`${hw.trips} trips`} />
      <LineCard
        className="md:col-span-2 xl:col-span-3"
        title="Mileage trend"
        subtitle="Each month: total km / total litres"
        data={monthly}
        x="label"
        series={[
          { key: 'all', label: 'All trips' },
          { key: 'city', label: 'City' },
          { key: 'highway', label: 'Highway' },
        ]}
        unit={unitLabel}
      />
      {tripList('Best trips', best)}
      {tripList('Worst trips', worst)}
      <section className="card">
        <div className="card-head">
          <h2>Calibration</h2>
          <StatusBadge status={s.calibrated ? 'good' : 'warn'} word={s.calibrated ? 'Calibrated' : 'Estimated'} />
        </div>
        <p className="text-sm">
          {s.calibrated
            ? `Calibrated with a tank fill. Factor ${s.calibrationFactor.toFixed(3)}.`
            : 'Mileage is calculated from the engine readings and labelled estimated until you calibrate with two full-tank fill-ups.'}
        </p>
        <Link className="btn mt-3" to="/fuel/fill-ups">
          Fill-ups
        </Link>
      </section>
    </div>
  );
}
