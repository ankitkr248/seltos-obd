import { FlaskConical } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { sessionStore } from '../app/app';
import { itemFor } from '../app/menu';
import { useStore } from '../app/store';
import { PERIODS } from '../data/DashboardData';
import { periodStore, useDashboardData } from '../data/source';
import { ConnectionStatus } from './ConnectionStatus';

const EXTRA_TITLES: Record<string, string> = { '/connect': 'Connect', '/more': 'More', '/report': 'Monthly report' };

/** "Sample data" label (DASHBOARD_PLAN section 4): visible whenever the numbers are not from your car. */
export function SimulatedLabel() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-chart-amber/60 px-2 py-0.5 text-xs font-semibold text-chart-amber">
      <FlaskConical size={13} aria-hidden />
      Simulated
    </span>
  );
}

export function PeriodFilter() {
  const period = useStore(periodStore);
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label="Period">
      {PERIODS.map((p) => (
        <button key={p.id} className="plain chip min-h-[32px] px-2.5 text-xs" aria-pressed={period === p.id} onClick={() => periodStore.set(p.id)}>
          {p.label}
        </button>
      ))}
    </div>
  );
}

export function TopBar() {
  const location = useLocation();
  const item = itemFor(location.pathname);
  const { isSample } = useDashboardData();
  const view = useStore(sessionStore);
  const title = item?.label ?? EXTRA_TITLES[location.pathname] ?? '';
  const siblings = item && item.group.items.length > 1 ? item.group.items : null;

  return (
    <header className="no-print sticky top-0 z-30 border-b border-line bg-page md:bg-page/95 md:backdrop-blur">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 md:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <h1 className="truncate">{title}</h1>
          {(isSample || view.simulator) && <SimulatedLabel />}
        </div>
        <div className="md:hidden">
          <ConnectionStatus compact />
        </div>
        {/* Own row on phones, so the title always has room. */}
        {item?.period && (
          <div className="w-full md:w-auto">
            <PeriodFilter />
          </div>
        )}
      </div>
      {/* On phones the group's other pages are tabs here; on larger screens the side menu shows them. */}
      {siblings && (
        <nav className="flex gap-1 overflow-x-auto px-4 pb-2 md:hidden" aria-label={item!.group.label}>
          {siblings.map((s) => (
            <NavLink
              key={s.path}
              to={s.path}
              className={({ isActive }) => `whitespace-nowrap rounded-full px-3 py-1.5 text-sm ${isActive ? 'bg-selected text-ink' : 'text-muted'}`}
            >
              {s.label}
            </NavLink>
          ))}
        </nav>
      )}
      {isSample && location.pathname !== '/connect' && (
        <p className="mx-4 mb-2 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-muted md:mx-6">
          Showing six months of sample data until your first trip is recorded. Change this in Settings, Data.
        </p>
      )}
    </header>
  );
}
