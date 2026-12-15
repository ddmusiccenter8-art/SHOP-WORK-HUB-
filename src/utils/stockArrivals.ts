import type { InventoryItem } from '../types';
import { isSoldStatus } from './index';
import { localDateStr } from './dates';

/**
 * Each time stock comes in (the same model can arrive again next week), the phones are one "arrival":
 * the day they were added to stock, plus the batch name if one was given. Nothing new is saved;
 * it is read from the date every stock item already has.
 */
export interface Arrival {
  key: string;
  date: string;
  batchName: string;
  total: number;
  available: number;
  inBranches: number;
  sold: number;
}

const DEFAULT_BATCHES = ['retail stock', 'dialog lesi pay', 'excel upload', 'excel grn import'];

export function arrivalDate(item: InventoryItem): string {
  const ms = Number(item.timestampMs) || Date.parse(String(item.createdAt || '')) || 0;
  return ms ? localDateStr(ms) : '';
}

export function arrivalKey(item: InventoryItem): string {
  const name = String(item.batchName || '').trim();
  return `${arrivalDate(item)}__${DEFAULT_BATCHES.includes(name.toLowerCase()) ? '' : name}`;
}

/** The arrivals of one model, newest first, with how many of each are still here, in branches or sold. */
export function arrivalsOf(items: InventoryItem[]): Arrival[] {
  const map = new Map<string, Arrival>();
  items.forEach((item) => {
    const key = arrivalKey(item);
    const [date, batchName] = key.split('__');
    const a = map.get(key) || { key, date, batchName, total: 0, available: 0, inBranches: 0, sold: 0 };
    a.total++;
    if (isSoldStatus(item.status)) a.sold++;
    else if (item.status === 'Allocated') a.inBranches++;
    else a.available++;
    map.set(key, a);
  });
  return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
}

/** "2026-12-15" -> "15 Dec 2026" */
export function arrivalLabel(a: Pick<Arrival, 'date' | 'batchName'>): string {
  const [y, m, d] = a.date.split('-').map(Number);
  const day = y ? new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  return a.batchName ? `${day} • ${a.batchName}` : day;
}

/** Same spelling for the same storage: "4+64gb", "4 + 64 GB" -> "4+64GB" */
export function tidyStorage(raw: string): string {
  return raw.replace(/\s+/g, '').replace(/gb/gi, 'GB').replace(/tb/gi, 'TB');
}
