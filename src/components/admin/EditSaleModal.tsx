import React, { useState } from 'react';
import { X } from 'lucide-react';
import { db, doc, updateDoc } from '../../services/firebase';
import type { MainShopSale } from '../../types';
import { useT } from '../../i18n';
import { cleanForFirestore, formatLKR, playSound, roundCurrency } from '../../utils';
import { analyzeMainSale, effectiveStaffFee, isLesiPay, type CommissionRateLookup } from '../../utils/profit';
import { useStaffProfiles } from '../../services/liveData';

interface EditSaleModalProps {
  sale: MainShopSale;
  rateFor: CommissionRateLookup;
  onClose: () => void;
}

/** Corrects the money side of a main-shop bill: price, cost or company commission per phone, and the staff fee. */
export const EditSaleModal: React.FC<EditSaleModalProps> = ({ sale, rateFor, onClose }) => {
  const t = useT();
  const staffProfiles = useStaffProfiles();
  const company = isLesiPay(sale.paymentMethod) || isLesiPay(sale.source) ? sale.paymentMethod : sale.saleType || sale.paymentMethod;
  const [customerName, setCustomerName] = useState(sale.customerName || '');
  const [staffFee, setStaffFee] = useState(() => effectiveStaffFee(sale, staffProfiles));
  const [items, setItems] = useState(() =>
    sale.items.map((it) => {
      const supplied = Boolean(it.companySupplied || (isLesiPay(company) && !(Number(it.buyPrice) > 0)));
      return {
        ...it,
        finalPrice: sale.items.length === 1 ? sale.netTotal : Number(it.finalPrice ?? it.mrp) || 0,
        buyPrice: Number(it.buyPrice) || 0,
        companySupplied: supplied,
        commissionPercent: it.commissionPercent ?? rateFor(company),
      };
    })
  );
  const [isSaving, setIsSaving] = useState(false);

  const patch = (idx: number, change: Partial<(typeof items)[number]>) =>
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...change } : it)));

  const netTotal = roundCurrency(items.reduce((sum, it) => sum + it.finalPrice, 0));
  const preview = analyzeMainSale({ ...sale, items, netTotal, staffFee, staffFeeSet: true }, rateFor, staffProfiles);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      await updateDoc(
        doc(db, 'main_shop_sales', sale.id),
        cleanForFirestore({
          customerName: customerName.trim(),
          custName: customerName.trim(),
          items: items.map((it) => (it.companySupplied ? it : { ...it, commissionPercent: undefined })),
          netTotal,
          sellingPrice: netTotal,
          buyPrice: roundCurrency(items.reduce((sum, it) => sum + (it.companySupplied ? 0 : it.buyPrice), 0)),
          netProfit: preview.profit,
          staffFee,
          staffFeeSet: true,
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

  const numberInput = 'w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <form onSubmit={handleSave} className="bg-white rounded-3xl p-6 max-w-lg w-full space-y-4 shadow-2xl border border-slate-200 text-xs max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="text-base font-bold text-slate-900">{t('Edit bill {0}', sale.invoiceNumber)}</h3>
          <button type="button" onClick={onClose} aria-label={t('Close')} className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-5 h-5" />
          </button>
        </div>

        <label className="block">
          <span className="text-slate-600 font-semibold block mb-1">{t('Customer name')}</span>
          <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm" />
        </label>

        {items.map((it, idx) => (
          <div key={idx} className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
            <div className="font-bold text-slate-900">
              {it.model} {it.imei && <span className="font-mono font-normal text-slate-500">{it.imei}</span>}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label>
                <span className="text-slate-600 font-semibold block mb-1">{t('Selling price')}</span>
                <input type="number" step="0.01" value={it.finalPrice || ''} onChange={(e) => patch(idx, { finalPrice: parseFloat(e.target.value) || 0 })} className={numberInput} />
              </label>
              <label>
                <span className="text-slate-600 font-semibold block mb-1">{t('We earn from')}</span>
                <select
                  value={it.companySupplied ? 'commission' : 'cost'}
                  onChange={(e) => patch(idx, { companySupplied: e.target.value === 'commission' })}
                  className="w-full px-2 py-2 border border-slate-300 rounded-xl text-sm bg-white"
                >
                  <option value="cost">{t('Price - cost')}</option>
                  <option value="commission">{t('Company commission')}</option>
                </select>
              </label>
              {it.companySupplied ? (
                <label>
                  <span className="text-slate-600 font-semibold block mb-1">{t('Commission %')}</span>
                  <input type="number" step="0.1" value={it.commissionPercent || ''} onChange={(e) => patch(idx, { commissionPercent: parseFloat(e.target.value) || 0 })} className={numberInput} />
                </label>
              ) : (
                <label>
                  <span className="text-slate-600 font-semibold block mb-1">{t('Cost price')}</span>
                  <input type="number" step="0.01" value={it.buyPrice || ''} onChange={(e) => patch(idx, { buyPrice: parseFloat(e.target.value) || 0 })} className={numberInput} />
                </label>
              )}
            </div>
          </div>
        ))}

        <label className="block">
          <span className="text-slate-600 font-semibold block mb-1">
            {t('Staff fee')} {sale.staffName ? `(${sale.staffName})` : ''}
          </span>
          <input type="number" step="0.01" value={staffFee || ''} onChange={(e) => setStaffFee(parseFloat(e.target.value) || 0)} className={numberInput} />
        </label>

        <div className="flex items-center justify-between p-3 bg-emerald-50 border border-emerald-200 rounded-xl">
          <span className="font-semibold text-emerald-900">{t('Profit on this bill')}</span>
          <span className="text-sm font-bold text-emerald-800">{preview.costMissing ? t('Enter the cost') : formatLKR(preview.profit)}</span>
        </div>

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
