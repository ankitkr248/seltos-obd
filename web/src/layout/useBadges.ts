import { settingsStore } from '../app/app';
import type { BadgeId } from '../app/menu';
import { useStore } from '../app/store';
import { reminderState } from '../data/reminders';
import { useAsync, useDashboardData } from '../data/source';
import { storage } from '../trip/storage';

/** Fault codes: number of active codes. Service reminders: "due". */
export function useBadges(): Record<BadgeId, string | null> {
  const { data, version } = useDashboardData();
  const settings = useStore(settingsStore);
  const faults = useAsync(() => data.faults(), [data, version]);
  const reminders = useAsync(() => storage.listReminders().catch(() => []), [version]);
  const active = faults.value?.filter((f) => f.status === 'active').length ?? 0;
  const due = (reminders.value ?? []).some((r) => reminderState(r, settings.distanceTotalKm).due);
  return { faults: active > 0 ? String(active) : null, reminders: due ? 'due' : null };
}
