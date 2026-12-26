// While the car moves, only the simple driving view is shown (DASHBOARD_PLAN section 10).
// Moving above 5 km/h; stopped again at 2 km/h or less, so it does not flicker in slow traffic.
import { liveStore, sessionStore } from './app';
import { Store, useStore } from './store';

export const movingStore = new Store(false);
/** Simulator only: lets you explore the dashboard while the simulated car drives. */
export const simUnlockStore = new Store(false);

liveStore.subscribe(() => {
  const speed = liveStore.get().snapshot?.speed;
  const moving = movingStore.get();
  if (speed === undefined) {
    if (moving) movingStore.set(false);
  } else if (!moving && speed > 5) movingStore.set(true);
  else if (moving && speed <= 2) movingStore.set(false);
});

sessionStore.subscribe(() => {
  if (!sessionStore.get().simulator && simUnlockStore.get()) simUnlockStore.set(false);
});

/** True when the driving view must replace the dashboard. */
export function useDrivingLock(): boolean {
  const moving = useStore(movingStore);
  const unlocked = useStore(simUnlockStore);
  const view = useStore(sessionStore);
  return moving && !(unlocked && view.simulator);
}
