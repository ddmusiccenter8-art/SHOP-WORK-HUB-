import React, { useState } from 'react';
import { CheckCircle2, Landmark } from 'lucide-react';
import { db, doc, updateDoc } from '../../services/firebase';
import type { MainShopSale, SaleSubmission } from '../../types';
import { useT } from '../../i18n';
import { formatLKR, getStockSource, playSound, roundCurrency } from '../../utils';
import { localDateStr, shiftDay } from '../../utils/dates';
import { companyPaybackDays, type FinanceCompany } from '../../services/financeCompanies';

export interface CompanyPayment {
  id: string;
  collectionName: 'main_shop_sales' | 'sales';
  company: string;
  label: string;
  amount: number;
  dueDate: string;
}

/**
 * Money a finance company still owes us for our own phones sold on its plan (Dialog Lesi Pay: 14 days).
 * Only sales saved since this was added are listed, so old sales are never shown as unpaid.
 */
export function listCompanyPayments(
  mainSales: MainShopSale[],
  branchSales: SaleSubmission[],
  companies: FinanceCompany[]
): CompanyPayment[] {
  const list: CompanyPayment[] = [];
  mainSales.forEach((s) => {
    if (!(Number(s.companyDue) > 0) || s.companyDueReceived) return;
    list.push({
      id: s.id,
      collectionName: 'main_shop_sales',
      company: s.saleType || s.paymentMethod,
      label: `${s.invoiceNumber} · ${s.customerName}`,
      amount: Number(s.companyDue),
      dueDate: s.companyDueDate || s.date,
    });
  });
  branchSales.forEach((s) => {
    if (s.companyDueReceived !== false || s.status === 'rejected' || getStockSource(s) !== 'HO') return;
    const days = companyPaybackDays(companies, s.loanType);
    if (days <= 0) return;
    const day = s.originalDate || localDateStr(s.timestampMs);
    list.push({
      id: s.id,
      collectionName: 'sales',
      company: s.loanType || '',
      label: `${s.shopName} · ${s.customerName}`,
      amount: roundCurrency(
        Math.max(0, (Number(s.mrp) || 0) * (1 - (Number(s.companyFeePercent) || 0) / 100) - (Number(s.downPayment) || 0))
      ),
      dueDate: shiftDay(day, days),
    });
  });
  return list.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

export const CompanyPayments: React.FC<{ payments: CompanyPayment[]; today: string }> = ({ payments, today }) => {
  const t = useT();
  const [busyId, setBusyId] = useState<string | null>(null);
  if (payments.length === 0) return null;

  const total = payments.reduce((sum, p) => sum + p.amount, 0);
  const overdue = payments.filter((p) => p.dueDate < today);

  const markReceived = async (p: CompanyPayment) => {
    if (!window.confirm(t('Mark {0} from {1} as received?', formatLKR(p.amount), p.company))) return;
    setBusyId(p.id);
    try {
      await updateDoc(doc(db, p.collectionName, p.id), { companyDueReceived: true, companyDueReceivedAt: new Date().toISOString() });
      playSound('success');
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="glass-panel p-5 rounded-3xl space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Landmark className="w-5 h-5 text-blue-700" />
            {t('Finance companies still to pay us')}
          </h2>
          <p className="text-xs text-slate-500">{t('Our own phones sold on Lesi Pay: the company pays the price, less the down payment and its cut (Lesi Pay 4%).')}</p>
        </div>
        <div className="text-right">
          <div className="text-lg font-bold text-slate-900">{formatLKR(total)}</div>
          {overdue.length > 0 && <div className="text-xs font-bold text-rose-700">{t('{0} overdue', overdue.length)}</div>}
        </div>
      </div>
      <div className="divide-y divide-slate-100 text-sm">
        {payments.map((p) => {
          const late = p.dueDate < today;
          return (
            <div key={p.id} className="py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1">
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-slate-900 break-words">{p.label}</div>
                <div className="text-xs text-slate-500">{p.company}</div>
              </div>
              <div className="text-right tabular-nums">
                <div className="font-bold text-slate-900">{formatLKR(p.amount)}</div>
                <div className={`text-xs ${late ? 'font-bold text-rose-700' : 'text-slate-500'}`}>
                  {late ? t('Overdue since {0}', p.dueDate) : t('Due {0}', p.dueDate)}
                </div>
              </div>
              <button
                type="button"
                disabled={busyId === p.id}
                onClick={() => markReceived(p)}
                className="flex items-center gap-1 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-bold disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {t('Received')}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
};
