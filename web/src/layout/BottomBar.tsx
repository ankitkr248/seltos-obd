import { MoreHorizontal } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { BOTTOM_BAR, itemFor } from '../app/menu';
import { useBadges } from './useBadges';

/** Phone: Home, Live, Trips, Fuel and More (DASHBOARD_PLAN section 2). */
export function BottomBar() {
  const location = useLocation();
  const current = itemFor(location.pathname)?.group.id ?? (location.pathname === '/more' ? 'more' : null);
  const badges = useBadges();
  const moreBadge = badges.faults ?? badges.reminders;
  const tabs = [...BOTTOM_BAR, { label: 'More', path: '/more', icon: MoreHorizontal, group: 'more' as const }];
  return (
    <nav className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="Main menu">
      <ul className="m-0 grid list-none grid-cols-5 p-0">
        {tabs.map((t) => {
          const active = current === t.group || (t.group === 'more' && current !== null && !BOTTOM_BAR.some((b) => b.group === current));
          return (
            <li key={t.label}>
              <NavLink
                to={t.path}
                className={`relative flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-xs ${active ? 'text-ink' : 'text-muted'}`}
                aria-current={active ? 'page' : undefined}
              >
                {active && <span className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-headline1" aria-hidden />}
                <t.icon size={20} aria-hidden />
                {t.label}
                {t.group === 'more' && moreBadge && <span className="absolute right-4 top-1.5 h-2 w-2 rounded-full bg-bad" aria-label="needs attention" />}
              </NavLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
