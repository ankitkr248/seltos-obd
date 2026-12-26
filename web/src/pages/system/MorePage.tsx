// Phone "More": every group and option, plus Connect and Download report.
import { ChevronRight, Download, Plug } from 'lucide-react';
import { Link } from 'react-router-dom';
import { MENU } from '../../app/menu';
import { ConnectionStatus } from '../../layout/ConnectionStatus';
import { useBadges } from '../../layout/useBadges';

export default function MorePage() {
  const badges = useBadges();
  return (
    <div className="grid grid-cols-1 gap-gap">
      <section className="card flex flex-wrap items-center justify-between gap-3">
        <ConnectionStatus />
        <div className="flex gap-2">
          <Link to="/connect" className="btn-connect w-auto">
            <Plug size={16} aria-hidden /> Connect
          </Link>
          <Link to="/report" className="btn">
            <Download size={16} aria-hidden /> Report
          </Link>
        </div>
      </section>
      {MENU.map((g) => (
        <section key={g.id} className="card p-0">
          <h2 className="px-card pb-1 pt-4 text-xs uppercase tracking-wide text-muted">{g.label}</h2>
          <ul className="m-0 list-none p-0">
            {g.items.map((i) => {
              const badge = i.badge ? badges[i.badge] : null;
              return (
                <li key={i.path} className="border-t border-line first:border-t-0">
                  <Link to={i.path} className="flex min-h-[52px] items-center gap-3 px-card hover:bg-page">
                    <i.icon size={18} aria-hidden className="text-muted" />
                    <span className="flex-1">{i.label}</span>
                    {badge && <span className={`rounded-full px-2 text-xs font-semibold ${i.badge === 'faults' ? 'bg-bad text-white' : 'bg-warn text-page'}`}>{badge}</span>}
                    <ChevronRight size={16} aria-hidden className="text-muted" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
