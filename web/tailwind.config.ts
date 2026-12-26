import type { Config } from 'tailwindcss';
import { colors, gradients, series } from './src/theme/colors';
import { spacing } from './src/theme/spacing';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ...colors,
        chart: { cyan: series[0], violet: series[1], amber: series[2], pink: series[3] },
      },
      fontFamily: { sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'] },
      fontSize: { xs: ['12px', '16px'] },
      borderRadius: { card: `${spacing.cardRadius}px` },
      spacing: { card: `${spacing.cardPadding}px`, gap: `${spacing.gap}px`, menu: `${spacing.menuFull}px`, rail: `${spacing.menuIcons}px` },
      backgroundImage: {
        headline1: `linear-gradient(135deg, ${gradients.headline1[0]}, ${gradients.headline1[1]})`,
        headline2: `linear-gradient(135deg, ${gradients.headline2[0]}, ${gradients.headline2[1]})`,
      },
    },
  },
  plugins: [],
} satisfies Config;
