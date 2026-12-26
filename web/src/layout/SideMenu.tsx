// Side menu: 240 px with groups from 1280 px, a 72 px icon rail with tooltips from 768 px (DASHBOARD_PLAN section 2).
import { ChevronDown, Download, Gauge as Logo, Plug } from 'lucide-react';
import { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { type GroupId, MENU } from '../app/menu';
import { ConnectionStatus } from './ConnectionStatus';
import { useBadges } from './useBadges';

const OPEN_KEY = 'seltos-obd.menu-closed';

function loadClosed(): GroupId[] {
  try {
    return JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]') as GroupId[];
  } catch {
    return [];
  }
}

export function SideMenu() {
  const badges = useBadges();
  const location = useLocation();
  const [closed, setClosed] = useState<GroupId[]>(loadClosed);

  const toggle = (id: GroupId) => {
    const next = closed.includes(id) ? closed.filter((g) => g !== id) : [...closed, id];
    setClosed(next);
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(next));
    } catch {
      /* storage blocked */
    }
  };

  return (
    <aside className="no-print sticky top-0 hidden h-screen w-rail shrink-0 flex-col border-r border-line bg-surface md:flex xl:w-menu" aria-label="Main menu">
      <div className="flex items-center gap-2 px-5 py-5 xl:px-5">
        <span className="rounded-lg bg-headline1 p-1.5 text-white">
          <Logo size={18} aria-hidden />
        </span>
        <span className="hidden font-semibold xl:inline">Seltos OBD</span>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pb-3">
        {MENU.map((g) => {
          const isClosed = closed.includes(g.id);
          const hasCurrent = g.items.some((i) => location.pathname.startsWith(i.path));
          return (
            <div key={g.id} className="mb-1 border-t border-line pt-2 first:border-t-0 first:pt-0 xl:border-0 xl:pt-0">
              <button
                className="plain hidden w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted hover:text-ink xl:flex"
                aria-expanded={!isClosed}
                aria-controls={`menu-${g.id}`}
                onClick={() => toggle(g.id)}
              >
                {g.label}
                <ChevronDown size={14} aria-hidden className={`transition-transform ${isClosed ? '-rotate-90' : ''}`} />
              </button>
              <ul id={`menu-${g.id}`} className={`m-0 list-none p-0 ${isClosed && !hasCurrent ? 'xl:hidden' : ''}`}>
                {g.items.map((item) => {
                  const badge = item.badge ? badges[item.badge] : null;
                  return (
                    <li key={item.path} className="group relative">
                      <NavLink
                        to={item.path}
                        aria-label={badge ? `${item.label} (${badge})` : item.label}
                        className={({ isActive }) =>
                          `relative my-0.5 flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${
                            isActive ? 'bg-selected text-ink' : 'text-muted hover:bg-page hover:text-ink'
                          } justify-center xl:justify-start`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            {isActive && <span className="absolute inset-y-1.5 left-0 w-1 rounded-full bg-headline1" aria-hidden />}
                            <item.icon size={18} aria-hidden className="shrink-0" />
                            <span className="hidden flex-1 truncate xl:inline">{item.label}</span>
                            {badge && (
                              <span
                                className={`rounded-full px-1.5 text-xs font-semibold ${
                                  item.badge === 'faults' ? 'bg-bad text-white' : 'bg-warn text-page'
                                } absolute right-1 top-0.5 xl:static`}
                              >
                                {badge}
                              </span>
                            )}
                          </>
                        )}
                      </NavLink>
                      {/* Icon rail: the label as a tooltip on hover and keyboard focus. */}
                      <span
                        role="tooltip"
                        className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 -translate-y-1/2 whitespace-nowrap rounded-md border border-line bg-page px-2 py-1 text-xs text-ink opacity-0 shadow-lg group-focus-within:opacity-100 group-hover:opacity-100 xl:hidden"
                      >
                        {item.label}
                        {badge ? ` (${badge})` : ''}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="space-y-3 border-t border-line p-3">
        <div className="hidden xl:block">
          <ConnectionStatus />
        </div>
        <div className="flex justify-center xl:hidden">
          <ConnectionStatus compact />
        </div>
        <NavLink to="/connect" className="btn-connect" aria-label="Connect">
          <Plug size={16} aria-hidden />
          <span className="hidden xl:inline">Connect</span>
        </NavLink>
        <NavLink
          to="/report"
          className="flex items-center justify-center gap-2 rounded-lg border border-line px-3 py-2 text-sm text-muted hover:text-ink"
          aria-label="Download report"
        >
          <Download size={16} aria-hidden />
          <span className="hidden xl:inline">Download report</span>
        </NavLink>
      </div>
    </aside>
  );
}
