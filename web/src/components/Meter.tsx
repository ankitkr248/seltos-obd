import { colors, series } from '../theme/colors';

/** Ring meter, e.g. fuel level. `fraction` is 0..1. */
export function Meter(props: { fraction: number; label: string; value: string; sub?: string; color?: string }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const f = Math.max(0, Math.min(1, props.fraction));
  return (
    <figure className="m-0 flex flex-col items-center gap-2" role="img" aria-label={`${props.label}: ${props.value}`}>
      <svg viewBox="0 0 128 128" width="148" height="148">
        <circle cx="64" cy="64" r={r} fill="none" stroke={colors.line} strokeWidth="12" />
        <circle
          cx="64"
          cy="64"
          r={r}
          fill="none"
          stroke={props.color ?? series[0]}
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={`${c * f} ${c}`}
          transform="rotate(-90 64 64)"
        />
        <text x="64" y="62" textAnchor="middle" fill={colors.ink} fontSize="24" fontWeight="700">
          {props.value}
        </text>
        {props.sub && (
          <text x="64" y="82" textAnchor="middle" fill={colors.muted} fontSize="12">
            {props.sub}
          </text>
        )}
      </svg>
    </figure>
  );
}
