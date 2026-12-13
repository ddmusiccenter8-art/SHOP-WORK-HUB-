import { useMemo } from 'react';
import { DEFAULT_LESI_OWN_STOCK_FEE_PERCENT, DEFAULT_LESI_PAYBACK_DAYS, DEFAULT_LESI_PAY_PERCENT, LESI_PAY } from '../utils/profit';
import { useCollection } from './liveData';

export interface FinanceCompany {
  id: string;
  name: string;
  useTenure: boolean;
  defaultDocFee: number;
  /** % of MRP the company pays us for selling a phone it supplied. 0 = no such income. */
  commissionPercent: number;
  /** Days until the company pays us the loan amount for a phone from our own stock. 0 = not tracked. */
  paybackDays: number;
  /** % of MRP the company keeps when it pays us for our own phones (Lesi Pay: 4) */
  ownStockFeePercent: number;
  isCustom: boolean;
  /** Firestore doc holding this company's settings, when one exists. */
  docId?: string;
}

const builtin = (id: string, name: string, useTenure: boolean, defaultDocFee = 0, commissionPercent = 0, paybackDays = 0, ownStockFeePercent = 0): FinanceCompany => ({
  id,
  name,
  useTenure,
  defaultDocFee,
  commissionPercent,
  paybackDays,
  ownStockFeePercent,
  isCustom: false,
});

const BUILTIN_COMPANIES: FinanceCompany[] = [
  builtin('cash', 'Cash Sale', false),
  builtin('lesi_pay', LESI_PAY, true, 0, DEFAULT_LESI_PAY_PERCENT, DEFAULT_LESI_PAYBACK_DAYS, DEFAULT_LESI_OWN_STOCK_FEE_PERCENT),
  // 'Dialog Finance' is the same as Dialog Lesi Pay, so it is not listed separately
  builtin('fintrex', 'Fintrex Loan', true, 2600),
  builtin('ez_cash', 'Dialog eZ Cash', false),
  builtin('helios', 'Helios', true),
  builtin('koko', 'KO KO', true),
  builtin('payeasy', 'PayEasy', true),
  builtin('credit_card', 'Credit Card', false),
  builtin('online', 'Online Payment', false),
];

/**
 * Built-in companies plus the ones saved in `pos_finance_companies`.
 * A saved doc with a built-in's name overrides that built-in's fee and commission.
 */
export function useFinanceCompanies(): FinanceCompany[] {
  const { docs } = useCollection('pos_finance_companies');
  return useMemo(() => {
    const map = new Map<string, FinanceCompany>();
    BUILTIN_COMPANIES.forEach((c) => map.set(c.name.toLowerCase(), c));
    docs.forEach(({ id, raw }) => {
      const name = String(raw.name || '').trim();
      if (!name) return;
      const base = map.get(name.toLowerCase());
      map.set(name.toLowerCase(), {
        id: base?.id ?? id,
        docId: id,
        name: base?.name ?? name,
        useTenure: raw.useTenure !== undefined ? Boolean(raw.useTenure) : base?.useTenure ?? false,
        defaultDocFee: raw.defaultDocFee !== undefined ? Number(raw.defaultDocFee) || 0 : base?.defaultDocFee ?? 0,
        commissionPercent:
          raw.commissionPercent !== undefined ? Number(raw.commissionPercent) || 0 : base?.commissionPercent ?? 0,
        paybackDays: raw.paybackDays !== undefined ? Number(raw.paybackDays) || 0 : base?.paybackDays ?? 0,
        ownStockFeePercent:
          raw.ownStockFeePercent !== undefined ? Number(raw.ownStockFeePercent) || 0 : base?.ownStockFeePercent ?? 0,
        isCustom: base ? base.isCustom : true,
      });
    });
    return Array.from(map.values());
  }, [docs]);
}

export function companyCommissionPercent(companies: FinanceCompany[], name?: string): number {
  const key = String(name || '').trim().toLowerCase();
  return companies.find((c) => c.name.toLowerCase() === key)?.commissionPercent ?? 0;
}

export function companyPaybackDays(companies: FinanceCompany[], name?: string): number {
  const key = String(name || '').trim().toLowerCase();
  return companies.find((c) => c.name.toLowerCase() === key)?.paybackDays ?? 0;
}

export function companyOwnStockFeePercent(companies: FinanceCompany[], name?: string): number {
  const key = String(name || '').trim().toLowerCase();
  return companies.find((c) => c.name.toLowerCase() === key)?.ownStockFeePercent ?? 0;
}
