import React, { useState } from 'react';
import { X } from 'lucide-react';
import { db, doc, updateDoc } from '../../services/firebase';
import type { InventoryItem, RegisteredShop, SaleSubmission } from '../../types';
import { useT } from '../../i18n';
import {
  calculateBranchLoanFinancials,
  cleanForFirestore,
  financialsToFields,
  formatLKR,
  getStockSource,
  isCashSaleSubmission,
  playSound,
  roundCurrency,
  type StockSource,
} from '../../utils';
import { analyzeBranchSale, type CommissionRateLookup } from '../../utils/profit';

interface EditBranchSaleModalProps {
  sale: SaleSubmission;
  shop?: RegisteredShop;
  stock?: InventoryItem;
  rateFor: CommissionRateLookup;
  onClose: () => void;
}

/** Head Office sets the price, cost and commission of one branch sale. Once paid, only the cost can change. */
export const EditBranchSaleModal: React.FC<EditBranchSaleModalProps> = ({ sale, shop, stock, rateFor, onClose }) => {
  const t = useT();
  const isCash = isCashSaleSubmission(sale);
  const locked = sale.status === 'paid';
  const isOwn = shop?.ownership === 'own';
  const savedSource = getStockSource(sale);

  const [source, setSource] = useState<StockSource>(isOwn && savedSource === 'Shop' && !locked ? 'HO' : savedSource);
  const [mrp, setMrp] = useState(Number(isCash ? sale.cashSalePrice || sale.mrp : sale.mrp) || 0);
  const [downPayment, setDownPayment] = useState(Number(sale.downPayment) || 0);
  const [docFee, setDocFee] = useState(Number(sale.docFee ?? sale.document) || 0);
  const [cost, setCost] = useState(Number(sale.buyPrice) || Number(stock?.buyPrice) || 0);
  // Blank = use the shop's normal %
  const [manual, setManual] = useState<string>(
    isCash ? String(sale.shopCommission ?? 0) : sale.manualCommission !== undefined ? String(sale.manualCommission) : ''
  );
  const [companyPercent, setCompanyPercent] = useState(sale.companyCommissionPercent ?? rateFor(sale.loanType));
  const [isSaving, setIsSaving] = useState(false);

  const manualCommission = manual.trim() === '' ? undefined : parseFloat(manual) || 0;
  const normalPercent = source === 'Shop' ? shop?.shopOwnPercent : source === 'Company' ? shop?.lesiPercent : shop?.hoPercent;
  const fin = calculateBranchLoanFinancials({
    mrp,
    downPayment,
    docFee,
    stockSource: source,
    hoPercent: source === 'Company' ? shop?.lesiPercent : shop?.hoPercent,
    shopOwnPercent: shop?.shopOwnPercent,
    manualCommission,
  });

  const moneyFields: Partial<SaleSubmission> = locked
    ? {}
    : isCash
    ? {
        mrp,
        cashSalePrice: mrp,
        shopCommission: manualCommission ?? 0,
        headOfficeDue: roundCurrency(Math.max(0, mrp - (manualCommission ?? 0))),
      }
    : { mrp, downPayment, docFee, document: docFee, ...financialsToFields(fin) };

  const updated: SaleSubmission = {
    ...sale,
    ...moneyFields,
    ...(locked || isCash ? {} : { manualCommission }),
    buyPrice: cost,
    companyCommissionPercent: source === 'Company' ? companyPercent : sale.companyCommissionPercent,
  };
  const result = analyzeBranchSale(updated, shop, stock, rateFor, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      await updateDoc(
        doc(db, 'sales', sale.id),
        cleanForFirestore({
          ...moneyFields,
          ...(locked || isCash ? {} : { manualCommission: manualCommission ?? null }),
          ...(source !== 'Shop' || isCash ? { buyPrice: cost } : {}),
          ...(source === 'Company' ? { companyCommissionPercent: companyPercent } : {}),
        })
      );
      playSound('success');
      onClose();
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    } finally {
      setIsSaving(false);
    }
  };

  const input = 'w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold bg-white disabled:bg-slate-100 disabled:text-slate-500';
  const label = 'text-slate-600 font-semibold block mb-1';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <form onSubmit={handleSave} className="bg-white rounded-3xl p-6 max-w-lg w-full space-y-4 shadow-2xl border border-slate-200 text-xs max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">{t('Price, cost and commission')}</h3>
            <p className="text-slate-500">
              {sale.shopName} · {sale.customerName} · {sale.model}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label={t('Close')} className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-5 h-5" />
          </button>
        </div>

        {locked && (
          <p className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-700">
            {t('This sale is already settled, so only our cost can change. Reset it to pending to change the commission.')}
          </p>
        )}

        {!isCash && (
          <label className="block">
            <span className={label}>{t('Whose phone was it?')}</span>
            <select value={source} disabled={locked} onChange={(e) => setSource(e.target.value as StockSource)} className={input}>
              <option value="HO">{t('Our stock')}</option>
              <option value="Company">{t('Supplied by the finance company (Lesi Pay)')}</option>
              {(!isOwn || savedSource === 'Shop') && <option value="Shop">{t("The shop's own stock")}</option>}
            </select>
          </label>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <label>
            <span className={label}>{t('Selling price')}</span>
            <input type="number" step="0.01" disabled={locked} value={mrp || ''} onChange={(e) => setMrp(parseFloat(e.target.value) || 0)} className={input} />
          </label>
          {!isCash && (
            <>
              <label>
                <span className={label}>{t('Down payment')}</span>
                <input type="number" step="0.01" disabled={locked} value={downPayment || ''} onChange={(e) => setDownPayment(parseFloat(e.target.value) || 0)} className={input} />
              </label>
              <label>
                <span className={label}>{t('Document fee')}</span>
                <input type="number" step="0.01" disabled={locked} value={docFee || ''} onChange={(e) => setDocFee(parseFloat(e.target.value) || 0)} className={input} />
              </label>
            </>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {source === 'Company' && !isCash ? (
            <label>
              <span className={label}>{t('Company pays us (% of MRP)')}</span>
              <input type="number" step="0.1" value={companyPercent || ''} onChange={(e) => setCompanyPercent(parseFloat(e.target.value) || 0)} className={input} />
            </label>
          ) : source === 'HO' || isCash ? (
            <label>
              <span className={label}>{t('Our cost price')}</span>
              <input type="number" step="0.01" value={cost || ''} onChange={(e) => setCost(parseFloat(e.target.value) || 0)} className={input} />
            </label>
          ) : null}
          {!isOwn && (
            <label>
              <span className={label}>{source === 'Shop' && !isCash ? t('Our fee (LKR)') : t('Commission to shop (LKR)')}</span>
              <input
                type="number"
                step="0.01"
                min="0"
                disabled={locked}
                value={manual}
                onChange={(e) => setManual(e.target.value)}
                placeholder={isCash ? '0' : formatLKR(mrp * ((normalPercent ?? 0) / 100))}
                className={input}
              />
              {!isCash && <span className="text-slate-500 mt-1 block">{t("Leave empty to use this shop's normal {0}%.", normalPercent ?? 0)}</span>}
            </label>
          )}
        </div>

        <dl className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5 text-sm">
          {isCash ? (
            <div className="flex justify-between gap-2">
              <dt className="text-slate-600">{t('Shop must pay us')}</dt>
              <dd className="font-bold">{formatLKR(updated.headOfficeDue)}</dd>
            </div>
          ) : (
            <>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600">{t('We pay the shop')}</dt>
                <dd className="font-bold">{formatLKR(locked ? sale.settledAmount ?? sale.settlement : fin.settlement)}</dd>
              </div>
              {fin.cashHeldForHO > 0 && (
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-600">{t("Customer's cash the shop is holding for us")}</dt>
                  <dd className="font-bold">{formatLKR(fin.cashHeldForHO)}</dd>
                </div>
              )}
            </>
          )}
          <div className="flex justify-between gap-2 pt-1.5 border-t border-slate-200">
            <dt className="font-semibold text-slate-900">{t('Our profit')}</dt>
            <dd className="font-bold text-emerald-700">{result.costMissing ? t('Enter the cost') : formatLKR(result.profit)}</dd>
          </div>
        </dl>

        <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
          <button type="button" onClick={onClose} className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold">
            {t('Cancel')}
          </button>
          <button type="submit" disabled={isSaving} className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold disabled:opacity-50">
            {isSaving ? t('Saving...') : t('Save changes')}
          </button>
        </div>
      </form>
    </div>
  );
};
