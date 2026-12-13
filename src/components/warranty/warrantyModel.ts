import type { InventoryItem, MainShopSale, SaleSubmission } from '../../types';
import { isCashSaleSubmission } from '../../utils';
import { localDateStr } from '../../utils/dates';

/**
 * Warranty claims live in their own Firestore collections, so nothing in sales or stock changes:
 *  - warranty_claims: the full claim (customer, issue, screen lock...) for signed-in staff
 *  - warranty_tracking/{token}: a small public copy (no NIC, no lock code) for the customer's tracking link
 */
export const CLAIMS = 'warranty_claims';
export const TRACKING = 'warranty_tracking';

export const DEFAULT_WARRANTY_MONTHS = 12;
export const SERVICE_WORKING_DAYS = 14;
export const WARRANTY_MONTH_CHOICES = [0, 1, 3, 6, 12, 18, 24, 36];

/** The steps a claim goes through, in order. */
export const STEPS = [
  { id: 'received', label: 'Received at shop' },
  { id: 'with_rep', label: 'Handed to brand rep' },
  { id: 'at_service', label: 'At the service center' },
  { id: 'job_started', label: 'Repair started' },
  { id: 'job_done', label: 'Repair completed' },
  { id: 'back_to_rep', label: 'Sent back to the rep' },
  { id: 'at_shop', label: 'Ready to collect at the shop' },
  { id: 'delivered', label: 'Delivered to customer' },
] as const;
export type StepId = (typeof STEPS)[number]['id'];
export const stepIndex = (id: string) => Math.max(0, STEPS.findIndex((s) => s.id === id));
export const stepLabel = (id: string) => STEPS.find((s) => s.id === id)?.label || id;

export type LockType = 'none' | 'pin' | 'password' | 'pattern';

export interface HistoryEntry {
  step: StepId;
  at: number;
  by: string;
  note?: string;
}

/** A question from Head Office to the shop about a claim, and the shop's answer */
export interface AdminMessage {
  at: number;
  by: string;
  text: string;
  reply?: string;
  repliedAt?: number;
  repliedBy?: string;
}

export function normalizeMessages(raw: unknown): AdminMessage[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Array<Record<string, unknown>>).map((m) => ({
    at: Number(m.at) || 0,
    by: str(m.by),
    text: str(m.text),
    // Only keys with a value, so the list can be saved back to Firestore
    ...(m.reply ? { reply: str(m.reply), repliedAt: Number(m.repliedAt) || 0, repliedBy: str(m.repliedBy) } : {}),
  }));
}

export const unanswered = (msgs: AdminMessage[]) => msgs.filter((m) => !m.reply).length;

export interface WarrantyClaim {
  id: string;
  claimNo: string;
  token: string;
  createdAt: number;
  createdBy: string;
  shopName: string;
  shopPhone: string;
  shopAddress: string;
  /** 'main' for the main shop, otherwise the shop's registered id */
  shopKey: string;
  imei: string;
  model: string;
  storage: string;
  customerName: string;
  customerPhone: string;
  customerNic: string;
  whatsapp: string;
  spNumber: string;
  invoiceNo: string;
  scheme: string;
  saleDate: string;
  soldAt: string;
  warrantyMonths: number;
  warrantyUntil: string;
  inWarranty: boolean;
  issue: string;
  receivedWith: string;
  lockType: LockType;
  lockCode: string;
  status: StepId;
  history: HistoryEntry[];
  expectedBy: string;
  /** Where the sale details came from: found in our records, or typed in */
  source: 'main_sale' | 'branch_sale' | 'manual';
  /** Questions from Head Office (newest last) */
  messages: AdminMessage[];
}

const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));

export function normalizeClaim(id: string, raw: Record<string, unknown>): WarrantyClaim {
  const history = Array.isArray(raw.history)
    ? (raw.history as Array<Record<string, unknown>>).map((h) => ({
        step: str(h.step) as StepId,
        at: Number(h.at) || 0,
        by: str(h.by),
        // No 'note: undefined' here: Firestore refuses undefined values when the history is saved again
        ...(h.note ? { note: str(h.note) } : {}),
      }))
    : [];
  return {
    id,
    claimNo: str(raw.claimNo),
    token: str(raw.token),
    createdAt: Number(raw.createdAt) || 0,
    createdBy: str(raw.createdBy),
    shopName: str(raw.shopName),
    shopPhone: str(raw.shopPhone),
    shopAddress: str(raw.shopAddress),
    shopKey: str(raw.shopKey),
    imei: str(raw.imei),
    model: str(raw.model),
    storage: str(raw.storage),
    customerName: str(raw.customerName),
    customerPhone: str(raw.customerPhone),
    customerNic: str(raw.customerNic),
    whatsapp: str(raw.whatsapp),
    spNumber: str(raw.spNumber),
    invoiceNo: str(raw.invoiceNo),
    scheme: str(raw.scheme),
    saleDate: str(raw.saleDate),
    soldAt: str(raw.soldAt),
    warrantyMonths: Number(raw.warrantyMonths) || 0,
    warrantyUntil: str(raw.warrantyUntil),
    inWarranty: raw.inWarranty === true,
    issue: str(raw.issue),
    receivedWith: str(raw.receivedWith),
    lockType: (['pin', 'password', 'pattern'].includes(str(raw.lockType)) ? str(raw.lockType) : 'none') as LockType,
    lockCode: str(raw.lockCode),
    status: (STEPS.some((s) => s.id === raw.status) ? raw.status : 'received') as StepId,
    history,
    expectedBy: str(raw.expectedBy),
    source: (['main_sale', 'branch_sale'].includes(str(raw.source)) ? raw.source : 'manual') as WarrantyClaim['source'],
    messages: normalizeMessages(raw.messages),
  };
}

/** "1 Year Company" -> 12, "6 Months Company" -> 6, "7 Days Checking" -> 0.25, "No Warranty" -> 0 */
export function monthsFromLabel(label?: string): number | undefined {
  const s = String(label || '').toLowerCase();
  if (!s) return undefined;
  if (s.includes('no warranty')) return 0;
  const n = parseFloat(s) || 1;
  if (s.includes('year')) return n * 12;
  if (s.includes('month')) return n;
  if (s.includes('day')) return Math.round((n / 30) * 100) / 100;
  return undefined;
}

/** The last day the warranty covers: the sale date plus the warranty period. */
export function warrantyEnd(saleDate: string, months: number): string {
  if (!saleDate || !(months > 0)) return '';
  const [y, m, d] = saleDate.split('-').map(Number);
  if (!y || !m || !d) return '';
  const whole = Math.floor(months);
  const end = new Date(y, m - 1 + whole, d);
  const extraDays = Math.round((months - whole) * 30);
  if (extraDays) end.setDate(end.getDate() + extraDays);
  return localDateStr(end.getTime());
}

/** Adds working days (Monday to Friday). Public holidays are not known here, so they are not skipped. */
export function addWorkingDays(fromMs: number, days: number): string {
  const d = new Date(fromMs);
  let left = days;
  while (left > 0) {
    d.setDate(d.getDate() + 1);
    const wd = d.getDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return localDateStr(d.getTime());
}

export interface FoundSale {
  source: 'main_sale' | 'branch_sale';
  imei: string;
  model: string;
  storage: string;
  customerName: string;
  customerPhone: string;
  customerNic: string;
  spNumber: string;
  invoiceNo: string;
  scheme: string;
  saleDate: string;
  soldAt: string;
  /** shop id / email of the shop that sold it ('main' for the main shop) */
  soldByKey: string;
  warrantyMonths: number;
}

/** Finds the latest sale of this IMEI in the main shop bills and the branch / partner sales. */
export function findSaleByImei(
  imei: string,
  mainSales: MainShopSale[],
  branchSales: SaleSubmission[],
  inventory: InventoryItem[]
): FoundSale | undefined {
  const code = imei.trim();
  if (!code) return undefined;
  const stock = inventory.find((i) => i.imei === code || i.imei2 === code);
  const stockMonths = stock?.warrantyMonths;
  const found: FoundSale[] = [];

  mainSales.forEach((s) => {
    const item = (s.items || []).find((it) => it.imei === code || it.imei2 === code);
    if (!item) return;
    found.push({
      source: 'main_sale',
      imei: code,
      model: item.model || '',
      storage: item.storage || '',
      customerName: s.customerName || '',
      customerPhone: s.customerPhone || '',
      customerNic: s.customerNic && s.customerNic !== '-' ? s.customerNic : '',
      spNumber: s.spNumber && s.spNumber !== s.invoiceNumber ? s.spNumber : '',
      invoiceNo: s.invoiceNumber || '',
      scheme: s.saleType || s.paymentMethod || '',
      saleDate: s.date || '',
      soldAt: 'Main shop',
      soldByKey: 'main',
      warrantyMonths: monthsFromLabel(item.warranty || s.warranty) ?? stockMonths ?? DEFAULT_WARRANTY_MONTHS,
    });
  });

  branchSales.forEach((s) => {
    if (s.status === 'rejected') return;
    if (s.imei !== code && s.imei2 !== code) return;
    found.push({
      source: 'branch_sale',
      imei: code,
      model: s.model || '',
      storage: s.storage || '',
      customerName: s.customerName || '',
      customerPhone: s.customerPhone || '',
      customerNic: s.customerNic || '',
      spNumber: s.spNumber || '',
      invoiceNo: s.id ? `INV-${s.id.slice(-8).toUpperCase()}` : '',
      scheme: isCashSaleSubmission(s) ? 'Cash Sale' : s.loanType || '',
      saleDate: s.originalDate || localDateStr(s.timestampMs),
      soldAt: s.shopName || '',
      soldByKey: (s.shopId || s.shopName || '').toLowerCase(),
      warrantyMonths: s.warrantyMonths ?? stockMonths ?? DEFAULT_WARRANTY_MONTHS,
    });
  });

  return found.sort((a, b) => b.saleDate.localeCompare(a.saleDate))[0];
}

/** Long random id for the public tracking link (cannot be guessed). */
export function newToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 24);
}

export const newClaimNo = () => `WC-${Date.now().toString(36).toUpperCase().slice(-6)}`;

export function trackingUrl(token: string): string {
  const base = `${window.location.origin}${window.location.pathname.replace(/[^/]*$/, '')}`;
  return `${base}?track=${encodeURIComponent(token)}`;
}

/** Sri Lankan numbers: 0771234567 -> 94771234567 */
export function whatsappNumber(raw?: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('94')) return digits;
  if (digits.startsWith('0')) return `94${digits.slice(1)}`;
  if (digits.length === 9) return `94${digits}`;
  return digits;
}

export function openWhatsAppTo(raw: string, message: string) {
  const n = whatsappNumber(raw);
  const url = n ? `https://wa.me/${n}?text=${encodeURIComponent(message)}` : `https://wa.me/?text=${encodeURIComponent(message)}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** What the customer's tracking page may show (no NIC, no lock code, no address). */
export function publicCopy(c: Omit<WarrantyClaim, 'id'>) {
  return {
    claimNo: c.claimNo,
    model: c.model,
    imeiEnd: c.imei.slice(-4),
    customerFirstName: c.customerName.split(' ')[0] || '',
    shopName: c.shopName,
    shopPhone: c.shopPhone,
    status: c.status,
    history: c.history.map((h) => ({ step: h.step, at: h.at, ...(h.note ? { note: h.note } : {}) })),
    createdAt: c.createdAt,
    expectedBy: c.expectedBy,
    inWarranty: c.inWarranty,
    warrantyUntil: c.warrantyUntil,
  };
}
