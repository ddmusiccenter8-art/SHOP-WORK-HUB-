import { useEffect, useState } from 'react';

const SHOP_TIME_ZONE = 'Asia/Colombo';
const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: SHOP_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Calendar day in Sri Lanka as YYYY-MM-DD.
 * (Date.toISOString() gives the UTC day, which is still "yesterday" until 5:30 AM here.)
 */
export function localDateStr(value: Date | number = new Date()): string {
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  const parts = dayFormatter.formatToParts(d);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

/** Adds whole days to a YYYY-MM-DD string. */
export function shiftDay(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Today's date, refreshed while the page stays open so a till left on overnight rolls over. */
export function useToday(): string {
  const [today, setToday] = useState(() => localDateStr());
  useEffect(() => {
    const id = window.setInterval(() => setToday(localDateStr()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  return today;
}

export type DateRangeKey = 'today' | 'yesterday' | 'week' | 'month' | 'last_month' | 'all' | 'custom';

export function isDayInRange(
  day: string,
  range: DateRangeKey,
  today: string,
  customStart = '',
  customEnd = ''
): boolean {
  if (range === 'all') return true;
  if (!day) return false;
  const d = day.slice(0, 10);
  switch (range) {
    case 'today':
      return d === today;
    case 'yesterday':
      return d === shiftDay(today, -1);
    case 'week':
      return d >= shiftDay(today, -6) && d <= today;
    case 'month':
      return d.slice(0, 7) === today.slice(0, 7);
    case 'last_month':
      return d.slice(0, 7) === shiftDay(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
    case 'custom':
      return (!customStart || d >= customStart) && (!customEnd || d <= customEnd);
    default:
      return true;
  }
}
