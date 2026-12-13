import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { InventoryItem, MainShopSale, MainShopSaleItem, RegisteredShop, SaleSubmission } from '../types';
import { localDateStr } from './dates';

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

export const DEFAULT_HO_PROFIT_PERCENT = 4;
export const DEFAULT_SHOP_OWN_HO_CUT_PERCENT = 4;
export const ADMIN_DELETE_PIN = '12343';

/**
 * Returns true if a transaction belongs to the current calendar month OR the last `recentDays` days.
 */
export function isWithinCurrentMonthOrRecent(
  dateStr?: string,
  timestampMs?: number,
  isoDateTime?: string,
  recentDays = 3
): boolean {
  const now = new Date();
  const currentMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const recentCutoffMs = Date.now() - recentDays * 24 * 60 * 60 * 1000;

  if (typeof timestampMs === 'number' && timestampMs > 0) {
    if (timestampMs >= recentCutoffMs) return true;
    const d = new Date(timestampMs);
    const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (m === currentMonthPrefix) return true;
  }

  for (const s of [dateStr, isoDateTime]) {
    if (!s) continue;
    const str = String(s).trim();
    if (str.startsWith(currentMonthPrefix)) return true;
    const parsed = Date.parse(str);
    if (!Number.isNaN(parsed) && parsed >= recentCutoffMs) return true;
  }

  return false;
}

/**
 * Checks 15-digit GSMA IMEI Luhn checksum.
 */
export function passesImeiLuhn(imei15: string): boolean {
  if (!/^\d{15}$/.test(imei15)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let digit = imei15.charCodeAt(i) - 48;
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

/**
 * Extracts and validates a 15-digit numeric IMEI 1 barcode (rejecting alphanumeric serial numbers and EAN/UPC codes).
 */
export function extractValidImei1(raw: string, requireLuhn = true): string | null {
  const cleaned = String(raw || '').trim().replace(/^IMEI[:\s-]*/i, '');
  if (!/^\d{15}$/.test(cleaned)) {
    return null;
  }
  if (requireLuhn && !passesImeiLuhn(cleaned)) {
    return null;
  }
  return cleaned;
}

export interface CompressedReceiptResult {
  dataUrl: string;
  sizeKb: number;
  width: number;
  height: number;
}

/**
 * Compresses an uploaded bank receipt image in-browser so it stays small (typically 30-70 KB)
 * while remaining crisp enough to read transfer references and amounts.
 */
export async function compressReceiptImage(file: File, maxKb = 75): Promise<CompressedReceiptResult> {
  const imageUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read selected image file.'));
      el.src = imageUrl;
    });

    const maxDimensions = [900, 720, 560, 440];
    const qualities = [0.72, 0.56, 0.42, 0.32];
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context is not available.');

    let bestDataUrl = '';
    let bestWidth = img.naturalWidth || img.width;
    let bestHeight = img.naturalHeight || img.height;
    let bestSizeKb = Infinity;

    for (const maxDim of maxDimensions) {
      const origW = img.naturalWidth || img.width || 1;
      const origH = img.naturalHeight || img.height || 1;
      const scale = Math.min(1, maxDim / Math.max(origW, origH));
      const w = Math.max(1, Math.round(origW * scale));
      const h = Math.max(1, Math.round(origH * scale));
      canvas.width = w;
      canvas.height = h;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      for (const q of qualities) {
        const dataUrl = canvas.toDataURL('image/jpeg', q);
        const sizeKb = Math.max(1, Math.round(((dataUrl.length - 'data:image/jpeg;base64,'.length) * 3) / 4 / 1024));
        if (sizeKb < bestSizeKb) {
          bestDataUrl = dataUrl;
          bestWidth = w;
          bestHeight = h;
          bestSizeKb = sizeKb;
        }
        if (sizeKb <= maxKb) {
          return { dataUrl, sizeKb, width: w, height: h };
        }
      }
    }

    return { dataUrl: bestDataUrl, sizeKb: bestSizeKb, width: bestWidth, height: bestHeight };
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

export function roundCurrency(value: number): number {
  return Math.round(((Number(value) || 0) + Number.EPSILON) * 100) / 100;
}

export function normalizeShop(id: string, raw: Record<string, unknown>): RegisteredShop {
  const shopName = String(raw.shopName || raw.name || 'Unnamed Branch');
  // Enforce uniform 4% rule across all sub-branches unless explicitly customized under v2 rules
  const isV2Rule = raw.rateRuleVersion === 'v2';
  const profitPercentage = isV2Rule
    ? Number(raw.shopOwnPercent ?? raw.profitPercentage ?? DEFAULT_SHOP_OWN_HO_CUT_PERCENT)
    : DEFAULT_SHOP_OWN_HO_CUT_PERCENT;
  const hoPercent = isV2Rule
    ? Number(raw.hoPercent ?? DEFAULT_HO_PROFIT_PERCENT)
    : DEFAULT_HO_PROFIT_PERCENT;
  // Our own branches never earn commission, whatever rate was saved earlier
  const isOwn = raw.ownership === 'own';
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
    profitPercentage: isOwn ? 0 : profitPercentage,
    shopOwnPercent: isOwn ? 0 : profitPercentage,
    hoPercent: isOwn ? 0 : hoPercent,
    lesiPercent: isOwn ? 0 : Number(raw.lesiPercent ?? hoPercent),
    ownership: isOwn ? 'own' : 'partner',
    ownershipSet: raw.ownership === 'own' || raw.ownership === 'partner',
    loanCommission: isOwn ? 0 : profitPercentage,
    rateRuleVersion: isV2Rule ? 'v2' : undefined,
    role: isCashier ? 'headoffice_cashier' : 'shop',
    isCashier,
    status: (raw.status as 'active' | 'inactive') || 'active',
    createdAt: String(raw.createdAt || raw.updatedAt || ''),
  };
}

export type StockSource = 'HO' | 'Shop' | 'Company';

export function getStockSource(sale: Pick<SaleSubmission, 'stockSource'>): StockSource {
  if (String(sale.stockSource || '').trim().toLowerCase() === 'company') return 'Company';
  return isHeadOfficeStockSale(sale) ? 'HO' : 'Shop';
}

/** Sold in any form, including 'Cash Sold (Pending HO Payment)'. */
export function isSoldStatus(status?: string): boolean {
  return String(status || '').toLowerCase().includes('sold');
}

export function isHeadOfficeStockSale(sale: Pick<SaleSubmission, 'stockSource'>): boolean {
  const src = String(sale.stockSource || '').trim().toLowerCase();
  return src === 'ho' || src === 'head office' || src === 'headoffice';
}

export function isCashSaleSubmission(sale: Pick<SaleSubmission, 'saleType' | 'loanType' | 'rawStatus'>): boolean {
  return (
    sale.saleType === 'Cash Sale' ||
    sale.loanType === 'Cash Sale' ||
    sale.rawStatus === 'Cash Payment Pending'
  );
}

export interface BranchLoanFinancials {
  stockSource: StockSource;
  mrp: number;
  downPayment: number;
  docFee: number;
  loanAmount: number;
  hoPercent: number;
  shopOwnPercent: number;
  /** Commission earned by the shop (our stock / company stock), or its share after our fee (its own stock) */
  shopProfit: number;
  hoCut: number;
  /** Amount Head Office must pay/settle to the shop */
  settlement: number;
  /** Customer cash (down payment + doc fee) the shop is holding for Head Office */
  cashHeldForHO: number;
  /** Net HQ -> shop effect for this sale (positive = HQ owes the shop) */
  netForSale: number;
}

/**
 * Splits one financed branch sale between Head Office and the shop.
 *
 * - HO / Company stock: the shop earns a commission and holds the customer's cash for us.
 * - Shop stock: we keep a fee and settle the rest, less the cash the shop already collected.
 *
 * `manualCommission` (LKR) replaces the % result: it is the shop's commission for HO / Company
 * stock, and our fee for the shop's own stock.
 */
export function calculateBranchLoanFinancials(params: {
  mrp: number;
  downPayment: number;
  docFee: number;
  stockSource: StockSource;
  hoPercent?: number;
  shopOwnPercent?: number;
  manualCommission?: number | null;
}): BranchLoanFinancials {
  const mrp = Math.max(0, Number(params.mrp) || 0);
  const downPayment = Math.max(0, Number(params.downPayment) || 0);
  const docFee = Math.max(0, Number(params.docFee) || 0);
  const hoPercent = Number(params.hoPercent ?? DEFAULT_HO_PROFIT_PERCENT);
  const shopOwnPercent = Number(params.shopOwnPercent ?? DEFAULT_SHOP_OWN_HO_CUT_PERCENT);
  const loanAmount = roundCurrency(Math.max(0, mrp - downPayment));
  const hasManual = params.manualCommission !== undefined && params.manualCommission !== null;
  const amountFor = (percent: number) =>
    roundCurrency(hasManual ? Math.max(0, Number(params.manualCommission) || 0) : mrp * (percent / 100));
  const common = { stockSource: params.stockSource, mrp, downPayment, docFee, loanAmount, hoPercent, shopOwnPercent };

  if (params.stockSource !== 'Shop') {
    const shopProfit = amountFor(hoPercent);
    const cashHeldForHO = roundCurrency(downPayment + docFee);
    return {
      ...common,
      shopProfit,
      hoCut: roundCurrency(Math.max(0, mrp - shopProfit)),
      settlement: shopProfit,
      cashHeldForHO,
      netForSale: roundCurrency(shopProfit - cashHeldForHO),
    };
  }

  const hoCut = amountFor(shopOwnPercent);
  const settlement = roundCurrency(Math.max(0, mrp - hoCut - downPayment - docFee));
  return {
    ...common,
    shopProfit: roundCurrency(Math.max(0, mrp - hoCut)),
    hoCut,
    settlement,
    cashHeldForHO: 0,
    netForSale: settlement,
  };
}

/** What the sale should settle at under the shop's current rates (or the typed-in commission). */
export function expectedFinancials(
  sale: SaleSubmission,
  shop?: Pick<RegisteredShop, 'hoPercent' | 'shopOwnPercent' | 'lesiPercent' | 'ownership'>,
  sourceOverride?: StockSource
): BranchLoanFinancials {
  let source = sourceOverride ?? getStockSource(sale);
  // Everything in our own branch is our stock
  if (shop?.ownership === 'own' && source === 'Shop') source = 'HO';
  return calculateBranchLoanFinancials({
    mrp: Number(sale.mrp) || 0,
    downPayment: Number(sale.downPayment) || 0,
    docFee: Number(sale.docFee ?? sale.document) || 0,
    stockSource: source,
    hoPercent: source === 'Company' ? shop?.lesiPercent ?? shop?.hoPercent : shop?.hoPercent,
    shopOwnPercent: shop?.shopOwnPercent,
    manualCommission: sale.manualCommission,
  });
}

/** Firestore fields to write when a pending sale is recalculated. */
export function financialsToFields(fin: BranchLoanFinancials) {
  return {
    stockSource: fin.stockSource,
    loanAmount: fin.loanAmount,
    settlement: fin.settlement,
    hoCut: fin.hoCut,
    hoPercent: fin.hoPercent,
    shopOwnPercent: fin.shopOwnPercent,
    calculationVersion: 'v3_shop_type',
  };
}

/** Amount a shop must hand to Head Office for a direct cash sale. */
export function cashSaleDue(sale: SaleSubmission): number {
  return Number(
    sale.headOfficeDue ?? Math.max(0, (Number(sale.cashSalePrice) || Number(sale.mrp) || 0) - (Number(sale.shopCommission) || 0))
  );
}

export function getSaleEffectiveSettlement(
  sale: SaleSubmission,
  shop?: Pick<RegisteredShop, 'hoPercent' | 'shopOwnPercent' | 'lesiPercent' | 'ownership'>
): number {
  if (isCashSaleSubmission(sale)) return 0;
  if (sale.settlement !== undefined && Number.isFinite(sale.settlement)) return sale.settlement;
  return expectedFinancials(sale, shop).settlement;
}

export interface ShopLedgerSummary {
  totalLoans: number;
  totalEarnedShopShare: number;
  paidSettlement: number;
  pendingSettlement: number;
  downPaymentHeldHO: number;
  docFeeHeldHO: number;
  pendingHODpDocTotal: number;
  pendingDirectCashDueToHO: number;
  totalCashHeldByAgent: number;
  netBalancePosition: number;
}

export function calculateShopLedgerSummary(
  submissions: SaleSubmission[],
  shop?: Pick<RegisteredShop, 'hoPercent' | 'shopOwnPercent' | 'lesiPercent' | 'ownership'>
): ShopLedgerSummary {
  let totalLoans = 0;
  let totalEarnedShopShare = 0;
  let paidSettlement = 0;
  let pendingSettlement = 0;
  let downPaymentHeldHO = 0;
  let docFeeHeldHO = 0;
  let pendingDirectCashDueToHO = 0;

  submissions.forEach((sale) => {
    if (sale.status === 'rejected') return;
    const saleMrp = Number(sale.mrp) || 0;
    const downPay = Number(sale.downPayment) || 0;
    const docCharge = Number(sale.docFee ?? sale.document) || 0;
    const isCash = isCashSaleSubmission(sale);
    const holdsCashForHO = getStockSource(sale) !== 'Shop';

    totalLoans += saleMrp;
    const saleSettlement = getSaleEffectiveSettlement(sale, shop);

    if (!isCash) {
      totalEarnedShopShare += saleSettlement;
    }

    if (sale.status === 'paid') {
      // What was actually sent can differ from the calculated amount
      if (!isCash) paidSettlement += sale.settledAmount ?? saleSettlement;
    } else if (sale.status === 'pending') {
      if (isCash) {
        pendingDirectCashDueToHO += cashSaleDue(sale);
      } else {
        pendingSettlement += saleSettlement;
        if (holdsCashForHO) {
          downPaymentHeldHO += downPay;
          docFeeHeldHO += docCharge;
        }
      }
    }
  });

  const pendingHODpDocTotal = roundCurrency(downPaymentHeldHO + docFeeHeldHO);
  const totalCashHeldByAgent = roundCurrency(pendingDirectCashDueToHO + pendingHODpDocTotal);
  const netBalancePosition = roundCurrency(pendingSettlement - totalCashHeldByAgent);

  return {
    totalLoans: roundCurrency(totalLoans),
    totalEarnedShopShare: roundCurrency(totalEarnedShopShare),
    paidSettlement: roundCurrency(paidSettlement),
    pendingSettlement: roundCurrency(pendingSettlement),
    downPaymentHeldHO: roundCurrency(downPaymentHeldHO),
    docFeeHeldHO: roundCurrency(docFeeHeldHO),
    pendingHODpDocTotal,
    pendingDirectCashDueToHO: roundCurrency(pendingDirectCashDueToHO),
    totalCashHeldByAgent,
    netBalancePosition,
  };
}

const optionalNumber = (val: unknown): number | undefined =>
  val === undefined || val === null || val === '' || isNaN(Number(val)) ? undefined : Number(val);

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
    soldByShop: raw.soldByShop ? String(raw.soldByShop) : undefined,
    warrantyMonths: optionalNumber(raw.warrantyMonths),
    notes: raw.notes ? String(raw.notes) : undefined,
    companySupplied:
      raw.companySupplied === true ||
      String(raw.category || '').trim().toLowerCase() === 'dialog lesi pay' ||
      String(raw.stockType || '') === 'lesi_pay',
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
  const branchConfirmed = Boolean(
    raw.branchConfirmed === true ||
    rawStatus === 'Confirmed' ||
    rawStatus === 'Completed'
  );
  const isPaymentSentOnly = rawStatus === 'Payment Sent' && !branchConfirmed;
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

  const workflowStage: SaleSubmission['workflowStage'] = isPaymentSentOnly
    ? 'payment_sent'
    : isPaid
    ? 'completed'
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
    buyPrice: optionalNumber(raw.buyPrice),
    downPayment,
    docFee,
    document: docFee,
    settlement: optionalNumber(raw.settlement),
    hoCut: optionalNumber(raw.hoCut),
    hoPercent: optionalNumber(raw.hoPercent),
    shopOwnPercent: optionalNumber(raw.shopOwnPercent),
    calculationVersion: raw.calculationVersion ? String(raw.calculationVersion) : undefined,
    cashSalePrice: optionalNumber(raw.cashSalePrice),
    shopCommission: optionalNumber(raw.shopCommission),
    headOfficeDue: optionalNumber(raw.headOfficeDue),
    stockSource: raw.stockSource ? String(raw.stockSource) : undefined,
    staffName: raw.staffName ? String(raw.staffName) : undefined,
    staffFee: optionalNumber(raw.staffFee),
    staffFeeSet: raw.staffFeeSet === true,
    manualCommission: optionalNumber(raw.manualCommission),
    companyCommissionPercent: optionalNumber(raw.companyCommissionPercent),
    enteredBy: raw.enteredBy ? String(raw.enteredBy) : undefined,
    companyDueReceived: raw.companyDueReceived === true,
    companyFeePercent: optionalNumber(raw.companyFeePercent),
    staffPaid: Boolean(raw.staffPaid || raw.staffPaymentStatus === 'Paid'),
    staffPaidAt: raw.staffPaidAt ? String(raw.staffPaidAt) : undefined,
    status: normalizedStatus,
    workflowStage,
    rawStatus,
    paymentStatus: payStatus,
    settledAmount: raw.settledAmount !== undefined && raw.settledAmount !== null ? Number(raw.settledAmount) : undefined,
    settlementReference: raw.settlementReference
      ? String(raw.settlementReference)
      : raw.fintrexPayment
      ? String(raw.fintrexPayment)
      : undefined,
    hasReceiptPhoto: Boolean(raw.hasReceiptPhoto || raw.receiptImageData),
    receiptSizeKb: raw.receiptSizeKb !== undefined && raw.receiptSizeKb !== null ? Number(raw.receiptSizeKb) : undefined,
    receiptImageData: raw.receiptImageData ? String(raw.receiptImageData) : undefined,
    branchConfirmed,
    branchConfirmedAt: raw.branchConfirmedAt ? String(raw.branchConfirmedAt) : undefined,
    completedAt: raw.completedAt !== undefined && raw.completedAt !== null ? Number(raw.completedAt) : undefined,
    autoDeleteAt: raw.autoDeleteAt !== undefined && raw.autoDeleteAt !== null ? Number(raw.autoDeleteAt) : undefined,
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
    tenureMonths: optionalNumber(raw.tenureMonths),
    monthlyRental: optionalNumber(raw.monthlyRental),
    warrantyMonths: optionalNumber(raw.warrantyMonths),
    nicMessages: raw.nicMessages,
  };
}

export function normalizeMainShopSale(id: string, raw: Record<string, unknown>): MainShopSale {
  const mrp = Number(raw.totalMrp ?? raw.mrp ?? raw.sellingPrice ?? 0);
  const netTotal = Number(raw.netTotal ?? raw.sellingPrice ?? raw.mrp ?? 0);
  const buyPrice = Number(raw.buyPrice ?? 0);
  const discount = Number(raw.totalDiscount ?? raw.discount ?? 0);
  const rawItems = Array.isArray(raw.items) ? raw.items : null;

  const items = rawItems
    ? (rawItems as MainShopSaleItem[]).map((it) => ({
        ...it,
        imei: String(it.imei || ''),
        model: String(it.model || ''),
        companySupplied: it.companySupplied === true,
      }))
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
  const dateStr = String(raw.date || (ts ? localDateStr(ts) : ''));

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
    discountPercent: optionalNumber(raw.discountPercent),
    nicMessages: raw.nicMessages,
    netTotal,
    netProfit: raw.netProfit !== undefined ? Number(raw.netProfit) : undefined,
    downPayment: raw.downPayment !== undefined ? Number(raw.downPayment) : undefined,
    docFee: raw.docFee !== undefined ? Number(raw.docFee) : undefined,
    tenureMonths: raw.tenureMonths !== undefined ? Number(raw.tenureMonths) : undefined,
    monthlyRental: raw.monthlyRental !== undefined ? Number(raw.monthlyRental) : undefined,
    warranty: raw.warranty ? String(raw.warranty) : undefined,
    companySupplied: Boolean(raw.companySupplied),
    isNonInventory: Boolean(raw.isNonInventory),
    staffName: raw.staffName ? String(raw.staffName) : undefined,
    leaseFee: optionalNumber(raw.leaseFee),
    companyDue: optionalNumber(raw.companyDue),
    companyFee: optionalNumber(raw.companyFee),
    companyDueDate: raw.companyDueDate ? String(raw.companyDueDate) : undefined,
    companyDueReceived: raw.companyDueReceived === true,
    staffFee: Number(raw.staffFee ?? raw.activatorCommission ?? 0),
    staffFeeSet: raw.staffFeeSet === true,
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

export function doesInventoryMatchShop(item: InventoryItem, shop: RegisteredShop, allShops: RegisteredShop[] = []): boolean {
  const itemShop = (item.currentLocation || item.shop || '').toLowerCase().trim();
  // Stock filed under another shop's exact name or email is that shop's, even when the names overlap
  // ("Methmi Mobile" / "Methmi Mobile - Mutur") or both shops are in the same town.
  const isExact = (s: RegisteredShop) =>
    Boolean(itemShop) && (s.shopName.toLowerCase().trim() === itemShop || s.email.toLowerCase().trim() === itemShop);
  if (isExact(shop)) return true;
  if (allShops.some((s) => s.id !== shop.id && isExact(s))) return false;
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

/** Reads amounts as people type them in spreadsheets: "32,000", "Rs. 32,000.00". */
export function parseMoney(val: unknown): number {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const cleaned = String(val ?? '').replace(/^\s*(rs\.?|lkr)\s*/i, '').replace(/[,\s]/g, '');
  return parseFloat(cleaned) || 0;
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

/**
 * Who owes whom for one branch sale.
 * - Our stock (HO / finance-company supplied): the shop's cashier collected the cash,
 *   keeps its commission and hands the rest to the main shop.
 * - The shop's own stock: the main shop pays the shop what is left after its cut.
 */
export interface SaleBalance {
  /** cash the shop's cashier took from the customer */
  collected: number;
  /** what the shop keeps / earns on this sale */
  shopShare: number;
  /** what the shop must hand to the main shop */
  toMainShop: number;
  /** what the main shop must pay the shop */
  toShop: number;
}

export function saleBalance(sale: SaleSubmission, settlement: number): SaleBalance {
  if (isCashSaleSubmission(sale)) {
    const collected = Number(sale.cashSalePrice) || Number(sale.mrp) || 0;
    return { collected, shopShare: Number(sale.shopCommission) || 0, toMainShop: cashSaleDue(sale), toShop: 0 };
  }
  const collected = roundCurrency((Number(sale.downPayment) || 0) + (Number(sale.docFee ?? sale.document) || 0));
  const share = Number(settlement) || 0;
  if (getStockSource(sale) === 'Shop') {
    return { collected, shopShare: share, toMainShop: 0, toShop: roundCurrency(Math.max(0, share)) };
  }
  const net = roundCurrency(share - collected);
  return { collected, shopShare: share, toMainShop: Math.max(0, -net), toShop: Math.max(0, net) };
}

/** Finance activations (Lesi Pay, Fintrex, ...) in one month, by company. Cash sales and rejected ones are left out. */
export function monthlyActivations(sales: SaleSubmission[], month: string): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  sales.forEach((s) => {
    if (s.status === 'rejected' || isCashSaleSubmission(s)) return;
    const day = s.originalDate || localDateStr(s.timestampMs);
    if (!day || !day.startsWith(month)) return;
    const name = String(s.loanType || '').trim() || 'Other';
    counts.set(name, (counts.get(name) || 0) + 1);
  });
  return Array.from(counts, ([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}
