import { BarChart3, Table2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';

export interface TableData {
  columns: string[];
  rows: (string | number)[][];
}

/** A chart with a title and a "View as table" button (DASHBOARD_PLAN section 5). */
export function ChartCard(props: {
  title: string;
  subtitle?: ReactNode;
  table?: TableData;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className={`print-card card min-w-0 ${props.className ?? ''}`}>
      <div className="card-head">
        <div>
          <h2>{props.title}</h2>
          {props.subtitle && <p className="print-muted text-sm text-muted">{props.subtitle}</p>}
        </div>
        <div className="card-actions no-print">
          {props.actions}
          {props.table && (
            <button className="plain chip" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>
              {asTable ? <BarChart3 size={15} aria-hidden /> : <Table2 size={15} aria-hidden />}
              {asTable ? 'View as chart' : 'View as table'}
            </button>
          )}
        </div>
      </div>
      {asTable && props.table ? (
        <div className="max-h-80 overflow-auto">
          <table className="table">
            <thead>
              <tr>
                {props.table.columns.map((c, i) => (
                  <th key={c} className={i > 0 ? 'num' : ''}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {props.table.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j} className={j > 0 ? 'num' : ''}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        props.children
      )}
    </section>
  );
}
