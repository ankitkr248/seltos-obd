// While the car is moving, only this simple view is shown (DASHBOARD_PLAN section 10):
// speed, RPM, coolant and alerts. Menus, charts and settings unlock when the car stops.
import { Lock } from 'lucide-react';
import { liveStore, settingsStore } from '../app/app';
import { simUnlockStore } from '../app/moving';
import { useStore } from '../app/store';
import { ALERT_TEXT } from '../obd/alerts';
import { fmt } from '../components/format';
import { statusFor, StatusBadge } from '../components/StatusBadge';
import { useLive } from '../components/live';

export function DrivingView() {
  const live = useStore(liveStore);
  const settings = useStore(settingsStore);
  const { read, simulator } = useLive();
  const speed = read('speed');
  const rpm = read('rpm');
  const coolant = read('coolant');
  const gear = read('gear');
  const coolStatus = statusFor(coolant.value, settings.limits.coolantWarnC, settings.limits.coolantCriticalC);

  return (
    <div className="flex min-h-screen flex-col gap-4 bg-page p-4 md:p-8">
      <header className="flex items-center justify-between text-sm text-muted">
        <span className="inline-flex items-center gap-2">
          <Lock size={16} aria-hidden /> Driving view. Menus unlock when the car stops.
        </span>
        {simulator && (
          <button className="btn" onClick={() => simUnlockStore.set(true)}>
            Unlock (simulator only)
          </button>
        )}
      </header>

      {live.recentAlerts.length > 0 && (
        <div className="space-y-2" role="alert">
          {live.recentAlerts.slice(0, 2).map((a) => (
            <div key={`${a.type}-${a.time}`} className="flex items-center gap-3 rounded-card border border-bad/60 bg-bad/15 p-4 text-xl font-semibold">
              <StatusBadge status={a.type === 'coolant_critical' ? 'bad' : 'warn'} />
              {ALERT_TEXT[a.type]}
            </div>
          ))}
        </div>
      )}

      <div className="grid flex-1 grid-cols-1 gap-4 sm:grid-cols-2 sm:grid-rows-[1fr_auto]">
        <section className="card flex flex-col items-center justify-center">
          <h2 className="text-lg text-muted">Speed</h2>
          <p className="text-[96px] font-bold leading-none md:text-[140px]">{fmt(speed.value)}</p>
          <p className="text-xl text-muted">km/h</p>
        </section>
        <section className="card flex flex-col items-center justify-center">
          <h2 className="text-lg text-muted">RPM</h2>
          <p className="text-[96px] font-bold leading-none md:text-[140px]">{fmt(rpm.value)}</p>
          <p className="text-xl text-muted">Gear {gear.value ? gear.value : '-'}</p>
        </section>
        <section className="card flex items-center justify-between gap-4 sm:col-span-2">
          <div>
            <h2 className="text-lg text-muted">Coolant</h2>
            <p className="text-5xl font-bold">
              {coolant.supported ? fmt(coolant.value) : '–'} <span className="text-xl text-muted">°C</span>
            </p>
          </div>
          {coolStatus && <StatusBadge status={coolStatus} className="px-3 py-1 text-base" />}
        </section>
      </div>
    </div>
  );
}
