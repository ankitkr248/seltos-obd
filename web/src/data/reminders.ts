// Service reminders: your own items with km or date limits. Nothing is pre-filled as a Kia figure.
import type { ReminderRecord } from '../trip/storage';

export interface ReminderState {
  kmLeft: number | null;
  daysLeft: number | null;
  due: boolean;
  /** Within 10 % of either limit. */
  soon: boolean;
}

export function addMonths(iso: string, months: number): Date {
  const d = new Date(iso);
  d.setMonth(d.getMonth() + months);
  return d;
}

export function reminderState(r: ReminderRecord, totalKm: number, now = Date.now()): ReminderState {
  const kmLeft = r.everyKm ? r.everyKm - (totalKm - r.lastDoneKm) : null;
  let daysLeft: number | null = null;
  let monthsSpan = 0;
  if (r.everyMonths) {
    const dueAt = addMonths(r.lastDoneDate, r.everyMonths).getTime();
    daysLeft = Math.ceil((dueAt - now) / 86_400_000);
    monthsSpan = r.everyMonths * 30;
  }
  const due = (kmLeft !== null && kmLeft <= 0) || (daysLeft !== null && daysLeft <= 0);
  const soon = !due && ((kmLeft !== null && r.everyKm !== null && kmLeft <= r.everyKm * 0.1) || (daysLeft !== null && daysLeft <= monthsSpan * 0.1));
  return { kmLeft, daysLeft, due, soon };
}
