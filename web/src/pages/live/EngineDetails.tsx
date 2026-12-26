import { LiveTile, useLive } from '../../components/live';
import { LiveBar } from './LiveBar';

export default function EngineDetails() {
  const { read } = useLive();
  const tiles = [
    { label: 'Engine load', key: 'load', unit: '%', decimals: 0 },
    { label: 'Throttle', key: 'throttle', unit: '%', decimals: 1 },
    { label: 'Manifold pressure', key: 'map', unit: 'kPa', decimals: 0 },
    { label: 'Intake air', key: 'iat', unit: '°C', decimals: 0 },
    { label: 'Short fuel trim', key: 'stft', unit: '%', decimals: 1 },
    { label: 'Long fuel trim', key: 'ltft', unit: '%', decimals: 1 },
    { label: 'Commanded lambda', key: 'lambda', unit: '', decimals: 3 },
    { label: 'Airflow (MAF)', key: 'maf', unit: 'g/s', decimals: 2 },
  ] as const;
  const reads = tiles.map((t) => ({ ...t, read: read(t.key) }));
  return (
    <>
      <LiveBar hasValues={reads.some((r) => r.read.value !== null)} />
      <div className="grid grid-cols-1 gap-gap sm:grid-cols-2 xl:grid-cols-4">
        {reads.map((t) => (
          <LiveTile key={t.key} label={t.label} read={t.read} unit={t.unit} decimals={t.decimals} />
        ))}
      </div>
      <p className="mt-gap text-sm text-muted">
        Fuel trims are the engine computer's own corrections. Small values (within ±10 %) are normal; the mileage maths
        does not add them, because they correct the injectors and not the measured airflow.
      </p>
    </>
  );
}
