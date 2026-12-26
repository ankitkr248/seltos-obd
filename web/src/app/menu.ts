// The side menu as one list (DASHBOARD_PLAN section 2 and 8). Adding an option is one line here and one page file.
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  BatteryMedium,
  Car,
  Cog,
  Cpu,
  Droplet,
  Fuel,
  Gauge,
  HeartPulse,
  History,
  Home,
  IndianRupee,
  LayoutDashboard,
  LineChart,
  type LucideIcon,
  Map as MapIcon,
  Route,
  Settings,
  Settings2,
  ShieldCheck,
  Thermometer,
  Wrench,
} from 'lucide-react';
import { type ComponentType, lazy, type LazyExoticComponent } from 'react';

export type GroupId = 'overview' | 'live' | 'trips' | 'fuel' | 'health' | 'driving' | 'system';
export type BadgeId = 'faults' | 'reminders';

export interface MenuItem {
  path: string;
  label: string;
  icon: LucideIcon;
  page: LazyExoticComponent<ComponentType>;
  /** Shows the period filter in the top bar. */
  period?: boolean;
  badge?: BadgeId;
}

export interface MenuGroup {
  id: GroupId;
  label: string;
  icon: LucideIcon;
  items: MenuItem[];
}

const page = (load: () => Promise<{ default: ComponentType }>) => lazy(load);

export const MENU: MenuGroup[] = [
  {
    id: 'overview',
    label: 'Overview',
    icon: LayoutDashboard,
    items: [{ path: '/overview/home', label: 'Home', icon: Home, period: true, page: page(() => import('../pages/overview/Home')) }],
  },
  {
    id: 'live',
    label: 'Live',
    icon: Activity,
    items: [
      { path: '/live/gauges', label: 'Gauges', icon: Gauge, page: page(() => import('../pages/live/Gauges')) },
      { path: '/live/graphs', label: 'Graphs', icon: LineChart, page: page(() => import('../pages/live/Graphs')) },
      { path: '/live/engine', label: 'Engine details', icon: Cpu, page: page(() => import('../pages/live/EngineDetails')) },
    ],
  },
  {
    id: 'trips',
    label: 'Trips',
    icon: Route,
    items: [
      { path: '/trips/history', label: 'History', icon: History, page: page(() => import('../pages/trips/History')) },
      { path: '/trips/map', label: 'Route map', icon: MapIcon, page: page(() => import('../pages/trips/RouteMapPage')) },
      { path: '/trips/compare', label: 'Compare trips', icon: ArrowLeftRight, page: page(() => import('../pages/trips/Compare')) },
    ],
  },
  {
    id: 'fuel',
    label: 'Fuel',
    icon: Fuel,
    items: [
      { path: '/fuel/mileage', label: 'Mileage', icon: Droplet, period: true, page: page(() => import('../pages/fuel/Mileage')) },
      { path: '/fuel/fill-ups', label: 'Fill-ups', icon: Fuel, page: page(() => import('../pages/fuel/FillUps')) },
      { path: '/fuel/cost', label: 'Cost', icon: IndianRupee, period: true, page: page(() => import('../pages/fuel/Cost')) },
    ],
  },
  {
    id: 'health',
    label: 'Car health',
    icon: HeartPulse,
    items: [
      { path: '/health/faults', label: 'Fault codes', icon: AlertTriangle, badge: 'faults', page: page(() => import('../pages/health/FaultCodes')) },
      { path: '/health/battery', label: 'Battery', icon: BatteryMedium, period: true, page: page(() => import('../pages/health/Battery')) },
      { path: '/health/cooling', label: 'Cooling', icon: Thermometer, period: true, page: page(() => import('../pages/health/Cooling')) },
      { path: '/health/service', label: 'Service reminders', icon: Wrench, badge: 'reminders', page: page(() => import('../pages/health/ServiceReminders')) },
    ],
  },
  {
    id: 'driving',
    label: 'Driving',
    icon: Car,
    items: [
      { path: '/driving/style', label: 'Driving style', icon: Activity, period: true, page: page(() => import('../pages/driving/DrivingStyle')) },
      { path: '/driving/gears', label: 'Gears', icon: Cog, period: true, page: page(() => import('../pages/driving/Gears')) },
    ],
  },
  {
    id: 'system',
    label: 'System',
    icon: Settings2,
    items: [
      { path: '/system/compatibility', label: 'Compatibility', icon: ShieldCheck, page: page(() => import('../pages/system/CompatibilityPage')) },
      { path: '/system/settings', label: 'Settings', icon: Settings, page: page(() => import('../pages/system/SettingsPage')) },
    ],
  },
];

export const ALL_ITEMS: (MenuItem & { group: MenuGroup })[] = MENU.flatMap((g) => g.items.map((i) => ({ ...i, group: g })));

export const HOME_PATH = '/overview/home';

/** Phone bottom bar (DASHBOARD_PLAN section 2). */
export const BOTTOM_BAR: { label: string; path: string; icon: LucideIcon; group: GroupId | 'more' }[] = [
  { label: 'Home', path: '/overview/home', icon: Home, group: 'overview' },
  { label: 'Live', path: '/live/gauges', icon: Activity, group: 'live' },
  { label: 'Trips', path: '/trips/history', icon: Route, group: 'trips' },
  { label: 'Fuel', path: '/fuel/mileage', icon: Fuel, group: 'fuel' },
];

export function itemFor(pathname: string) {
  return ALL_ITEMS.find((i) => pathname === i.path || pathname.startsWith(`${i.path}/`)) ?? null;
}
