import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { InventoryItem, MainShopSale, RegisteredShop, SaleSubmission } from '../types';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Recursively removes undefined values from objects/arrays before writing to Firestore.
 */
export function cleanForFirestore<T>(input: T): T {
  if (Array.isArray(input)) {
    return input.map(item => cleanForFirestore(item)) as unknown as T;
  }
  if (input !== null && typeof input === 'object' && !(input instanceof Date)) {
    const out: Record<string, unknown> = {};
    Object.entries(input as Record<string, unknown>).forEach(([k, v]) => {
      if (v !== undefined) {
        out[k] = cleanForFirestore(v);
      }
    });
    return out as T;
  }
  return input;
}

function toTimestampMs(val: unknown): number {
  if (typeof val === 'number' && !isNaN(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val);
    if (!isNaN(parsed)) return parsed;
  }
  return 0;
}

function toIsoDateTime(val: unknown, fallbackDate?: string): string {
  if (typeof val === 'number' && !isNaN(val)) return new Date(val).toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  if (fallbackDate) return fallbackDate;
  return new Date(0).toISOString();
}

export function normalizeShop(id: string, raw: Record<string, unknown>): RegisteredShop {
  const shopName = String(raw.shopName || raw.name || 'Unnamed Branch');
  const profitPercentage = Number(raw.profitPercentage ?? raw.shopOwnPercent ?? 7);
  const hoPercent = Number(raw.hoPercent ?? 4);
  const isCashier = Boolean(raw.isCashier || raw.role === 'headoffice_cashier');
  return {
    id,
    shopName,
    name: shopName,
    ownerName: String(raw.ownerName || raw.name || ''),
    email: String(raw.email || '').toLowerCase(),
    phone: String(raw.phone || ''),
    address: String(raw.address || raw.location || ''),
    location: String(raw.location || raw.address || ''),
    profitPercentage,
    shopOwnPercent: profitPercentage,
    hoPercent,
    loanCommission: Number(raw.loanCommission ?? profitPercentage),
    role: isCashier ? 'headoffice_cashier' : 'shop',
    isCashier,
    status: (raw.status as 'active' | 'inactive') || 'active',
    createdAt: String(raw.createdAt || raw.updatedAt || ''),
  };
}

export function normalizeInventory(id: string, raw: Record<string, unknown>): InventoryItem {
  const location = String(raw.currentLocation || raw.shop || 'Head Office').trim() || 'Head Office';
  const ts = toTimestampMs(raw.timestamp) || toTimestampMs(raw.createdAt);
  const rawStatus = String(raw.status || 'Available');
  const locLower = location.toLowerCase();
  const isHeadOfficeLoc = locLower === 'head office' || locLower === 'main shop' || locLower === 'main';

  // Legacy transferred stock often has status 'Available' with shop != 'Head Office'
  let normalizedStatus = rawStatus;
  if (rawStatus === 'Transferred' || (rawStatus === 'Available' && !isHeadOfficeLoc)) {
    normalizedStatus = 'Allocated';
  }

  return {
    id,
    brand: String(raw.brand || raw.category || raw.promoBrand || 'Generic'),
    model: String(raw.model || 'Unknown Model'),
    storage: String(raw.storage || 'Standard'),
    color: raw.color ? String(raw.color) : '',
    imei: String(raw.imei || '').trim(),
    imei2: raw.imei2 ? String(raw.imei2).trim() : '',
    buyPrice: Number(raw.buyPrice) || 0,
    mrp: Number(raw.mrp) || 0,
    status: normalizedStatus,
    currentLocation: location,
    shop: location,
    category: raw.category ? String(raw.category) : undefined,
    allocatedTo: raw.allocatedTo ? String(raw.allocatedTo) : (!isHeadOfficeLoc ? location : undefined),
    allocatedDate: raw.allocatedDate ? String(raw.allocatedDate) : undefined,
    batchName: raw.batchName ? String(raw.batchName) : undefined,
    createdAt: toIsoDateTime(raw.createdAt ?? raw.timestamp),
    timestampMs: ts,
    soldDate: raw.soldDate ? String(raw.soldDate) : (raw.soldAt ? toIsoDateTime(raw.soldAt) : undefined),
    saleDocId: raw.saleDocId ? String(raw.saleDocId) : (raw.salesDocId ? String(raw.salesDocId) : undefined),
    notes: raw.notes ? String(raw.notes) : undefined,
  };
}

export function normalizeSaleSubmission(
  id: string,
  raw: Record<string, unknown>,
  shops: RegisteredShop[] = []
): SaleSubmission {
  const rawShopId = String(raw.shopId || '').trim();
  const shopIdLow = rawShopId.toLowerCase();
  const matchedShop = shops.find(
    s => s.email.toLowerCase() === shopIdLow || s.id === rawShopId || s.shopName.toLowerCase() === shopIdLow
  );
  const resolvedShopName = String(
    raw.shopName ||
      matchedShop?.shopName ||
      (rawShopId.includes('@') ? rawShopId.split('@')[0].toUpperCase() : rawShopId) ||
      'Branch'
  );

  const rawStatus = String(raw.status || 'Pending');
  const payStatus = String(raw.paymentStatus || '');
  const isPaid =
    rawStatus === 'paid' ||
    payStatus === 'Paid' ||
    rawStatus === 'Payment Sent' ||
    rawStatus === 'Confirmed' ||
    rawStatus === 'Completed' ||
    rawStatus === 'Paid';
  const isCorrection =
    rawStatus === 'correction_requested' ||
    rawStatus === 'Correction Required' ||
    rawStatus === 'Correction';
  const isRejected = rawStatus === 'rejected' || rawStatus === 'Cancelled';

  const normalizedStatus: SaleSubmission['status'] = isPaid
    ? 'paid'
    : isCorrection
    ? 'correction_requested'
    : isRejected
    ? 'rejected'
    : 'pending';

  const mrp = Number(raw.mrp ?? raw.cashSalePrice ?? raw.loanAmount ?? 0);
  const downPayment = Number(raw.downPayment ?? 0);
  const docFee = Number(raw.docFee ?? raw.document ?? 0);
  const ts = toTimestampMs(raw.timestamp) || toTimestampMs(raw.systemDate) || toTimestampMs(raw.date);
  const dateStr = String(raw.originalDate || raw.date || '');

  return {
    id,
    shopId: rawShopId,
    shopName: resolvedShopName,
    customerName: String(raw.customerName || raw.name || 'Customer'),
    customerNic: String(raw.customerNic || raw.nic || ''),
    customerPhone: String(raw.customerPhone || raw.phone || ''),
    model: String(raw.model || ''),
    storage: raw.storage ? String(raw.storage) : undefined,
    color: raw.color ? String(raw.color) : undefined,
    imei: String(raw.imei || '').trim(),
    imei2: raw.imei2 ? String(raw.imei2).trim() : undefined,
    loanType: String(raw.loanType || raw.saleType || 'Loan'),
    saleType: raw.saleType ? String(raw.saleType) : undefined,
    loanAmount: Number(raw.loanAmount ?? mrp - downPayment),
    mrp,
    buyPrice: raw.buyPrice !== undefined ? Number(raw.buyPrice) : undefined,
    downPayment,
    docFee,
    document: docFee,
    settlement: raw.settlement !== undefined ? Number(raw.settlement) : undefined,
    cashSalePrice: raw.cashSalePrice !== undefined ? Number(raw.cashSalePrice) : undefined,
    shopCommission: raw.shopCommission !== undefined ? Number(raw.shopCommission) : undefined,
    headOfficeDue: raw.headOfficeDue !== undefined ? Number(raw.headOfficeDue) : undefined,
    stockSource: raw.stockSource ? String(raw.stockSource) : undefined,
    staffName: raw.staffName ? String(raw.staffName) : undefined,
    staffFee: raw.staffFee !== undefined ? Number(raw.staffFee) : undefined,
    staffPaid: Boolean(raw.staffPaid || raw.staffPaymentStatus === 'Paid'),
    staffPaidAt: raw.staffPaidAt ? String(raw.staffPaidAt) : undefined,
    status: normalizedStatus,
    rawStatus,
    paymentStatus: payStatus,
    nicClearStatus: raw.nicClearStatus ? String(raw.nicClearStatus) : undefined,
    nicClearReason: raw.nicClearReason ? String(raw.nicClearReason) : undefined,
    oldSpNumber: raw.oldSpNumber ? String(raw.oldSpNumber) : undefined,
    newSpNumber: raw.newSpNumber ? String(raw.newSpNumber) : undefined,
    correctionReason: raw.correctionReason ? String(raw.correctionReason) : undefined,
    inventoryDocId: raw.inventoryDocId ? String(raw.inventoryDocId) : undefined,
    systemDate: toIsoDateTime(raw.systemDate ?? raw.timestamp, dateStr),
    timestampMs: ts,
    originalDate: dateStr || undefined,
    settledAt: raw.settledAt ? String(raw.settledAt) : undefined,
    settledBy: raw.settledBy ? String(raw.settledBy) : undefined,
    notes: raw.notes ? String(raw.notes) : undefined,
    spNumber: raw.spNumber ? String(raw.spNumber) : undefined,
  };
}

export function normalizeMainShopSale(id: string, raw: Record<string, unknown>): MainShopSale {
  const mrp = Number(raw.totalMrp ?? raw.mrp ?? raw.sellingPrice ?? 0);
  const netTotal = Number(raw.netTotal ?? raw.sellingPrice ?? raw.mrp ?? 0);
  const buyPrice = Number(raw.buyPrice ?? 0);
  const discount = Number(raw.totalDiscount ?? raw.discount ?? 0);
  const rawItems = Array.isArray(raw.items) ? raw.items : null;

  const items = rawItems
    ? rawItems
    : [
        {
          imei: String(raw.imei || ''),
          model: String(raw.model || 'Mobile Device'),
          storage: raw.storage ? String(raw.storage) : undefined,
          mrp,
          buyPrice,
          discount,
          finalPrice: netTotal,
        },
      ];

  const ts = toTimestampMs(raw.timestamp) || toTimestampMs(raw.createdAt) || toTimestampMs(raw.date);
  const dateStr = String(raw.date || (ts ? new Date(ts).toISOString().split('T')[0] : ''));

  return {
    id,
    invoiceNumber: String(raw.invoiceNumber || raw.invoiceNo || raw.spNumber || id.slice(0, 8).toUpperCase()),
    saleType: raw.saleType ? String(raw.saleType) : (raw.source ? String(raw.source) : undefined),
    source: raw.source ? String(raw.source) : undefined,
    customerName: String(raw.customerName || raw.custName || 'Customer'),
    customerNic: raw.customerNic ? String(raw.customerNic) : (raw.custNic ? String(raw.custNic) : undefined),
    customerPhone: raw.customerPhone ? String(raw.customerPhone) : (raw.custPhone ? String(raw.custPhone) : undefined),
    items,
    paymentMethod: String(raw.paymentMethod || raw.source || 'Cash'),
    totalMrp: mrp,
    totalDiscount: discount,
    netTotal,
    netProfit: raw.netProfit !== undefined ? Number(raw.netProfit) : undefined,
    downPayment: raw.downPayment !== undefined ? Number(raw.downPayment) : undefined,
    docFee: raw.docFee !== undefined ? Number(raw.docFee) : undefined,
    staffName: raw.staffName ? String(raw.staffName) : undefined,
    staffFee: Number(raw.staffFee ?? raw.activatorCommission ?? 0),
    staffPaid: Boolean(raw.staffPaid || raw.staffPaymentStatus === 'Paid'),
    staffPaidAt: raw.staffPaidAt ? String(raw.staffPaidAt) : undefined,
    nicClearStatus: raw.nicClearStatus ? String(raw.nicClearStatus) : undefined,
    nicClearReason: raw.nicClearReason ? String(raw.nicClearReason) : undefined,
    oldSpNumber: raw.oldSpNumber ? String(raw.oldSpNumber) : undefined,
    newSpNumber: raw.newSpNumber ? String(raw.newSpNumber) : undefined,
    spNumber: raw.spNumber ? String(raw.spNumber) : undefined,
    cashPaid: Number(raw.cashPaid ?? raw.amountReceived ?? netTotal),
    changeAmount: Number(raw.changeAmount ?? raw.changeGiven ?? 0),
    cashierName: String(raw.cashierName || raw.staffName || raw.cashierEmail || 'Cashier'),
    branch: String(raw.branch || 'HEAD OFFICE'),
    timestamp: String(raw.time || (typeof raw.timestamp === 'string' ? raw.timestamp : '')),
    timestampMs: ts,
    date: dateStr,
    notes: raw.notes ? String(raw.notes) : (raw.remarks ? String(raw.remarks) : undefined),
  };
}

export function doesInventoryMatchShop(item: InventoryItem, shop: RegisteredShop): boolean {
  const itemShop = (item.currentLocation || item.shop || '').toLowerCase().trim();
  const sName = (shop.shopName || shop.name || '').toLowerCase().trim();
  const sLoc = (shop.location || shop.address || '').toLowerCase().trim();
  const sEmail = (shop.email || '').toLowerCase().trim();
  const sPrefix = sEmail ? sEmail.split('@')[0].trim() : '';

  return Boolean(
    (sName && (itemShop === sName || itemShop.includes(sName))) ||
      (sLoc && (itemShop === sLoc || itemShop.includes(sLoc))) ||
      (sEmail && itemShop === sEmail) ||
      (sPrefix && itemShop === sPrefix)
  );
}

export function formatLKR(amount: number | string | undefined | null): string {
  if (amount === undefined || amount === null || isNaN(Number(amount))) return 'Rs. 0.00';
  const val = Number(amount);
  return 'Rs. ' + val.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatDateTime(dateStr: string | Date | number | undefined | null): string {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleString('en-GB', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function formatDate(dateStr: string | Date | number | undefined | null): string {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleDateString('en-GB', {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
}

// Web Audio API beep sound for scanner & success
export function playSound(type: 'beep' | 'error' | 'success') {
  try {
    const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();

    if (type === 'beep') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1400, ctx.currentTime);
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } else if (type === 'error') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(280, ctx.currentTime);
      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } else if (type === 'success') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    }
  } catch {
    // Ignore audio errors on muted browser
  }
}
