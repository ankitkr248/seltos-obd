// Home (DASHBOARD_PLAN section 3). The period filter controls every card except the last trip and fuel level.
import { Clock, Droplet, IndianRupee, Route } from 'lucide-react';
import { settingsStore } from '../../app/app';
import { useStore } from '../../app/store';
import { AreaCard } from '../../charts/AreaCard';
import { BarCard } from '../../charts/BarCard';
import { DonutCard } from '../../charts/DonutCard';
import { LineCard } from '../../charts/LineCard';
import { EmptyState, Loading } from '../../components/EmptyState';
import { dateTime, duration, fmt, hoursMinutes, mileage, mileageValue, money } from '../../components/format';
import { HeadlineCard } from '../../components/HeadlineCard';
import { useLive } from '../../components/live';
import { Meter } from '../../components/Meter';
import { StatCard } from '../../components/StatCard';
import { ALL_TIME, inRange } from '../../data/DashboardData';
import { useAsync, useDashboardData, usePeriodRange } from '../../data/source';
import { changeFromLastMonth, kmSinceLastFill, monthlyMileage, timeSplit, totals, weekdayDistance } from '../../data/summaries';

/** Its own component, so live readings redraw this card only and not every chart on the page. */
function FuelLevelCard(props: { fill: ReturnType<typeof kmSinceLastFill> }) {
  const { read } = useLive();
  const fuelLive = read('fuelLevel');
  const { fill } = props;
  return (
    <section className="print-card card flex flex-col">
      <h2>{fuelLive.value !== null ? 'Fuel level' : 'Since last fill-up'}</h2>
      <div className="flex flex-1 items-center justify-center py-2">
        {fuelLive.value !== null ? (
          <Meter fraction={fuelLive.value / 100} label="Fuel level" value={`${fmt(fuelLive.value)}%`} sub={fuelLive.ageMs !== null ? 'last reading' : 'live'} />
        ) : fill ? (
          <Meter fraction={Math.min(1, fill.km / 600)} label="Distance since last fill-up" value={`${fmt(fill.km)} km`} sub={`since ${new Date(fill.since).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`} />
        ) : (
          <p className="text-center text-sm text-muted">Add a fill-up in Fuel, Fill-ups, or connect to read the fuel level.</p>
        )}
      </div>
    </section>
  );
}

export default function Home() {
  const { data, version } = useDashboardData();
  const { range } = usePeriodRange();
  const s = useStore(settingsStore);
  const all = useAsync(() => data.trips(ALL_TIME), [data, version]);
  const days = useAsync(() => data.daily(range), [data, version, range.from, range.to]);
  const refuels = useAsync(() => data.refuels(ALL_TIME), [data, version]);
  const lastTrip = all.value?.filter((t) => t.end).sort((a, b) => b.start - a.start)[0];
  const lastSamples = useAsync(() => (lastTrip ? data.samples(lastTrip.id, 1000) : Promise.resolve([])), [data, lastTrip?.id]);

  if (all.loading && !all.value) return <Loading />;
  const allTrips = all.value ?? [];
  if (allTrips.length === 0) {
    return (
      <EmptyState
        title="Record your first trip"
        text="Connect the adapter, run the compatibility check and open Live, Gauges. A trip records by itself once the engine runs."
        action={{ label: 'Connect', to: '/connect' }}
      />
    );
  }

  const trips = allTrips.filter((t) => inRange(t.start, range));
  const tot = totals(trips);
  const unit = s.mileageUnit;
  const avg = mileage(tot.kmpl, unit);
  const hm = hoursMinutes(tot.driveS);
  const price = s.fuelPricePerL;
  const costChange = changeFromLastMonth(allTrips, (l) => totals(l).fuelL * price);
  const distChange = changeFromLastMonth(allTrips, (l) => totals(l).distanceKm);
  const estimated = trips.some((t) => t.estimated);

  const monthly = monthlyMileage(trips, s.cityHighwayKmh).map((m) => ({
    label: m.label,
    city: mileageValue(m.city, unit),
    highway: mileageValue(m.highway, unit),
  }));
  const split = timeSplit(days.value ?? []);
  const splitData = [
    { name: 'City', value: split.city },
    { name: 'Highway', value: split.highway },
    { name: 'Idle', value: split.idle },
    { name: 'Coasting', value: split.coasting },
  ];
  const splitTotal = splitData.reduce((a, d) => a + d.value, 0);
  const speedData = (lastSamples.value ?? []).map((x) => ({ min: (x.time - (lastTrip?.start ?? 0)) / 60000, speed: x.speed }));

  const fill = kmSinceLastFill(refuels.value ?? [], allTrips);

  return (
    <div className="grid grid-cols-1 gap-gap md:grid-cols-2 xl:grid-cols-3">
      <HeadlineCard
        tone={1}
        label="Average mileage"
        icon={Droplet}
        value={
          <>
            {avg.value} <span className="text-lg font-medium">{avg.unit}</span>
          </>
        }
        sub={`${fmt(tot.distanceKm)} km on ${fmt(tot.fuelL, 1)} L${estimated ? ' · estimated' : ''}`}
      />
      <HeadlineCard
        tone={2}
        label="Driving time"
        icon={Clock}
        value={
          <>
            {hm.h} <span className="text-lg font-medium">h</span> {hm.m} <span className="text-lg font-medium">min</span>
          </>
        }
        sub={`${tot.trips} trip${tot.trips === 1 ? '' : 's'}`}
      />
      <div className="grid grid-cols-1 gap-gap md:col-span-2 md:grid-cols-2 xl:col-span-1 xl:grid-cols-1">
        <StatCard label="Fuel cost" icon={IndianRupee} value={money(tot.fuelL * price)} changePct={costChange.changePct} note={costChange.changePct === null ? `at ₹${fmt(price, 1)}/L` : undefined} />
        <StatCard label="Distance" icon={Route} value={fmt(tot.distanceKm)} unit="km" changePct={distChange.changePct} />
      </div>

      {trips.length === 0 ? (
        <div className="md:col-span-2 xl:col-span-3">
          <EmptyState title="No trips in this period" text="Pick a longer period above." />
        </div>
      ) : (
        <>
          <LineCard
            className="md:col-span-2"
            title="City and highway mileage"
            subtitle={`By month. City trips average under ${s.cityHighwayKmh} km/h when moving.`}
            data={monthly}
            x="label"
            series={[
              { key: 'city', label: 'City' },
              { key: 'highway', label: 'Highway' },
            ]}
            unit={unit === 'kmpl' ? 'km/l' : 'L/100 km'}
            highlightMax={unit === 'kmpl' ? 'highway' : undefined}
          />
          <DonutCard
            title="Driving time split"
            data={splitData}
            format={(v) => duration(v)}
            center={{ value: duration(splitTotal), label: 'engine on' }}
          />
        </>
      )}

      {lastTrip && speedData.length > 1 ? (
        <AreaCard
          className="md:col-span-2"
          title="Speed on the last trip"
          subtitle={`${dateTime(lastTrip.start)} · ${fmt(lastTrip.distance_km, 1)} km`}
          data={speedData}
          x="min"
          xLabel="Minute"
          y="speed"
          yLabel="Speed"
          unit="km/h"
          markMax
          xFormat={(v) => `${fmt(v, 0)} min`}
        />
      ) : (
        <div className="md:col-span-2">
          <EmptyState title="No samples for the last trip" text="Speed is drawn from the readings saved each second while recording." />
        </div>
      )}

      <FuelLevelCard fill={fill} />

      {trips.length > 0 && (
        <BarCard
          className="md:col-span-2 xl:col-span-3"
          title="Distance by weekday"
          data={weekdayDistance(trips)}
          x="day"
          xLabel="Day"
          series={[{ key: 'km', label: 'Distance' }]}
          unit="km"
        />
      )}
    </div>
  );
}
