import type { InventoryItem, MainShopSale, RegisteredShop, SaleSubmission, StaffProfile } from '../types';
import { calculateBranchLoanFinancials, getStockSource, isCashSaleSubmission, roundCurrency } from './index';

export const LESI_PAY = 'Dialog Lesi Pay';
export const DEFAULT_LESI_PAY_PERCENT = 7;
/** Dialog pays the loan amount for our own phones sold on Lesi Pay after this many days */
export const DEFAULT_LESI_PAYBACK_DAYS = 14;
/** Dialog keeps this % of MRP when it pays us for our own phones sold on Lesi Pay */
export const DEFAULT_LESI_OWN_STOCK_FEE_PERCENT = 4;

export const isLesiPay = (name?: string) => String(name || '').trim().toLowerCase() === LESI_PAY.toLowerCase();

/** Stock that Dialog (or another finance company) supplied: no cost of ours, commission instead of profit. */
export const isCompanyStock = (item?: { companySupplied?: boolean; category?: string } | null) =>
  Boolean(item && (item.companySupplied || isLesiPay(item.category)));

/** Looks up the % a finance company pays us for phones it supplied. */
export type CommissionRateLookup = (companyName?: string) => number;

export interface ProfitResult {
  /** Selling value of the sale */
  revenue: number;
  /** What the phones cost us */
  cost: number;
  /** Commission a finance company (e.g. Dialog) pays us on phones it supplied */
  companyIncome: number;
  /** Commission we give the partner shop */
  partnerCommission: number;
  staffFee: number;
  /** Our profit. A phone with an unknown cost adds nothing here until its cost is entered. */
  profit: number;
  costMissing: boolean;
}

/**
 * Fee owed to the staff member for a sale: the amount saved on the sale,
 * or the profile's default fee when none was saved.
 */
export function effectiveStaffFee(
  sale: { staffName?: string; staffFee?: number; staffFeeSet?: boolean },
  profiles: StaffProfile[]
): number {
  const saved = Number(sale.staffFee) || 0;
  if (sale.staffFeeSet || saved > 0) return saved;
  const name = (sale.staffName || '').trim().toLowerCase();
  if (!name) return 0;
  return Number(profiles.find((p) => p.name.trim().toLowerCase() === name)?.defaultFee) || 0;
}

/** Profit on a main-shop (POS) bill. */
export function analyzeMainSale(sale: MainShopSale, rateFor: CommissionRateLookup, profiles: StaffProfile[]): ProfitResult {
  const company = isLesiPay(sale.paymentMethod) || isLesiPay(sale.source) ? LESI_PAY : sale.saleType || sale.paymentMethod;
  const staffFee = effectiveStaffFee(sale, profiles);
  const items = sale.items || [];
  let cost = 0;
  let companyIncome = 0;
  let grossProfit = 0;
  let costMissing = false;

  items.forEach((item) => {
    const buy = Number(item.buyPrice) || 0;
    // A one-phone bill may have been re-priced on the sale only, so the bill total wins there.
    const price = items.length === 1 ? Number(sale.netTotal) || 0 : Number(item.finalPrice ?? item.mrp) || 0;
    if (buy > 0 && !item.companySupplied) {
      cost += buy;
      grossProfit += price - buy;
      return;
    }
    const rate = item.commissionPercent ?? rateFor(company);
    if (rate > 0 && (item.companySupplied || isLesiPay(company))) {
      const income = roundCurrency(price * (rate / 100));
      companyIncome += income;
      grossProfit += income;
      return;
    }
    costMissing = true;
  });

  return {
    revenue: Number(sale.netTotal) || 0,
    cost: roundCurrency(cost),
    companyIncome: roundCurrency(companyIncome),
    partnerCommission: 0,
    staffFee,
    // The finance company's cut on our own phones (Lesi Pay keeps 4% of MRP)
    profit: roundCurrency(grossProfit - (Number(sale.leaseFee) || 0) - (Number(sale.companyFee) || 0) - staffFee),
    costMissing,
  };
}

/** Head Office profit on a sale sent in by a branch or partner shop. */
export function analyzeBranchSale(
  sale: SaleSubmission,
  shop: RegisteredShop | undefined,
  stock: InventoryItem | undefined,
  rateFor: CommissionRateLookup,
  profiles: StaffProfile[]
): ProfitResult {
  const source = getStockSource(sale);
  const mrp = Number(sale.mrp) || 0;
  const staffFee = effectiveStaffFee(sale, profiles);
  const cost = Number(sale.buyPrice) > 0 ? Number(sale.buyPrice) : Number(stock?.buyPrice) || 0;
  const base = { revenue: mrp, cost: 0, companyIncome: 0, partnerCommission: 0, staffFee, costMissing: false };

  if (isCashSaleSubmission(sale)) {
    const price = Number(sale.cashSalePrice || mrp) || 0;
    const commission = Number(sale.shopCommission) || 0;
    const received = Number(sale.headOfficeDue ?? Math.max(0, price - commission)) || 0;
    return {
      ...base,
      revenue: price,
      cost,
      partnerCommission: commission,
      profit: roundCurrency((cost > 0 ? received - cost : 0) - staffFee),
      costMissing: cost <= 0,
    };
  }

  const fin = calculateBranchLoanFinancials({
    mrp,
    downPayment: Number(sale.downPayment) || 0,
    docFee: Number(sale.docFee ?? sale.document) || 0,
    stockSource: source,
    hoPercent: source === 'Company' ? sale.hoPercent ?? shop?.lesiPercent : sale.hoPercent ?? shop?.hoPercent,
    shopOwnPercent: sale.shopOwnPercent ?? shop?.shopOwnPercent,
    manualCommission: sale.manualCommission,
  });

  if (source === 'Shop') {
    const fee = sale.hoCut ?? fin.hoCut;
    return { ...base, companyIncome: 0, profit: roundCurrency(fee - staffFee) };
  }

  const commission = sale.settlement ?? fin.shopProfit;
  if (source === 'Company') {
    const rate = sale.companyCommissionPercent ?? rateFor(sale.loanType);
    const income = roundCurrency(mrp * (rate / 100));
    return {
      ...base,
      companyIncome: income,
      partnerCommission: commission,
      profit: roundCurrency((rate > 0 ? income : 0) - commission - staffFee),
      costMissing: rate <= 0,
    };
  }

  // Our phone on Lesi Pay: Dialog keeps a % of MRP before paying us
  const companyFee = roundCurrency(mrp * ((Number(sale.companyFeePercent) || 0) / 100));
  return {
    ...base,
    cost,
    partnerCommission: commission,
    profit: roundCurrency((cost > 0 ? mrp - cost - commission - companyFee : 0) - staffFee),
    costMissing: cost <= 0,
  };
}

/** Inventory record behind a branch sale, matched by saved id first and IMEI second. */
export function findStockForSale(
  sale: { inventoryDocId?: string; imei?: string },
  byId: Map<string, InventoryItem>,
  byImei: Map<string, InventoryItem>
): InventoryItem | undefined {
  return (sale.inventoryDocId ? byId.get(sale.inventoryDocId) : undefined) || (sale.imei ? byImei.get(sale.imei) : undefined);
}

export function indexInventory(items: InventoryItem[]) {
  const byId = new Map<string, InventoryItem>();
  const byImei = new Map<string, InventoryItem>();
  items.forEach((i) => {
    byId.set(i.id, i);
    if (i.imei) byImei.set(i.imei, i);
    if (i.imei2 && !byImei.has(i.imei2)) byImei.set(i.imei2, i);
  });
  return { byId, byImei };
}

/** The registered shop a branch sale belongs to. */
export function findShopForSale(sale: SaleSubmission, shops: RegisteredShop[]): RegisteredShop | undefined {
  const id = sale.shopId.toLowerCase();
  return (
    shops.find((s) => s.email && s.email.toLowerCase() === id) ||
    shops.find((s) => s.id === sale.shopId || s.shopName.toLowerCase() === sale.shopName.toLowerCase())
  );
}
