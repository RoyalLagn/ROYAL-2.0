import { revenueDateKey } from './adminRevenue';
export type DashboardPeriodMode = 'daily' | 'monthly' | 'yearly';
export type DashboardPeriod = { start: Date; endExclusive: Date; label: string };
export function dashboardPeriod(mode: DashboardPeriodMode, day: string): DashboardPeriod {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || new Date(`${day}T00:00:00Z`).toISOString().slice(0,10) !== day) throw new Error('Select a valid calendar date.');
  const [year,month,date] = day.split('-').map(Number);
  const offset = 19800000;
  const start = new Date(Date.UTC(year, mode === 'yearly' ? 0 : month-1, mode === 'daily' ? date : 1)-offset);
  const endExclusive = new Date(mode === 'yearly' ? Date.UTC(year+1,0,1)-offset : mode === 'monthly' ? Date.UTC(year,month,1)-offset : start.getTime()+86400000);
  return { start, endExclusive, label: mode === 'yearly' ? String(year) : mode === 'monthly' ? day.slice(0,7) : day };
}
export const dashboardToday = () => revenueDateKey(new Date().toISOString());
export function inDashboardPeriod(value: string | null | undefined, period: DashboardPeriod) {
  const time = value ? Date.parse(value) : NaN;
  return time >= period.start.getTime() && time < period.endExclusive.getTime();
}
