// Card and layout sizes (DASHBOARD_PLAN.md section 5).
export const spacing = {
  cardRadius: 16,
  cardPadding: 20,
  gap: 16,
  menuFull: 240,
  menuIcons: 72,
} as const;

/** Layout breakpoints: full menu at 1280 px and up, icon menu from 768 px, bottom bar below. */
export const breakpoints = { tablet: 768, desktop: 1280 } as const;
