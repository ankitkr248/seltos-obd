// Dashboard colours (DASHBOARD_PLAN.md section 5). Tailwind and the charts both read this file.

export const colors = {
  page: '#0f1424',
  surface: '#161d31',
  selected: '#3a2a5c',
  line: '#2a334d',
  ink: '#f2f4fa',
  muted: '#a3acc4',
  /** Status only, always with an icon and a word. */
  good: '#0aac23',
  warn: '#fbb315',
  bad: '#dc3c3d',
} as const;

export const gradients = {
  headline1: ['#a8359f', '#6b45d6'],
  headline2: ['#00757f', '#2a5fc4'],
} as const;

/**
 * Chart colours, always in this order. The order passed a contrast and colour-blindness check against the
 * card colour; do not reorder without checking again.
 */
export const series = ['#00a9b5', '#7a5af0', '#cf8a1c', '#e0409a'] as const;

/** The second line of a chart is dashed as well as coloured. */
export const dashFor = (index: number): string | undefined => (index % 2 === 1 ? '6 4' : undefined);
