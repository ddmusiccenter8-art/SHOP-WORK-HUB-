import React, { useState, useEffect } from 'react';
import { useT } from '../../i18n';
import {
  X,
  Upload,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Trash2,
  Send,
  ZoomIn,
  ShieldCheck,
  AlertCircle,
} from 'lucide-react';
import type { SaleSubmission } from '../../types';
import {
  compressReceiptImage,
  formatDateTime,
  formatLKR,
  isCashSaleSubmission,
  cashSaleDue,
  getStockSource,
  playSound,
} from '../../utils';
import {
  confirmSettlementByBranch,
  dispatchSettlementProof,
  loadSettlementReceiptImage,
} from '../../services/settlementReceipts';

import { SaleStatusBadge } from './SaleStatusBadge';

interface SettlementProofModalProps {
  sale: SaleSubmission | null;
  mode: 'admin' | 'branch';
  expectedSettlement: number;
  onClose: () => void;
}

export const SettlementProofModal: React.FC<SettlementProofModalProps> = ({
  sale,
  mode,
  expectedSettlement,
  onClose,
}) => {
  const t = useT();
  const [settledAmount, setSettledAmount] = useState<number>(0);
  const [referenceText, setReferenceText] = useState('');
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [receiptSizeKb, setReceiptSizeKb] = useState<number | undefined>(undefined);
  const [newReceiptUploaded, setNewReceiptUploaded] = useState(false);
  const [removeExistingReceipt, setRemoveExistingReceipt] = useState(false);
  const [isLoadingReceipt, setIsLoadingReceipt] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isZoomed, setIsZoomed] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!sale) return;
    const isCash = isCashSaleSubmission(sale);
    const defaultAmt =
      sale.settledAmount !== undefined
        ? sale.settledAmount
        : isCash
        ? cashSaleDue(sale)
        : expectedSettlement;

    setSettledAmount(defaultAmt);
    setReferenceText(sale.settlementReference || '');
    setReceiptPreview(null);
    setReceiptSizeKb(sale.receiptSizeKb);
    setNewReceiptUploaded(false);
    setRemoveExistingReceipt(false);
    setIsZoomed(false);
    setErrorMsg(null);

    if (sale.hasReceiptPhoto || sale.receiptImageData) {
      setIsLoadingReceipt(true);
      loadSettlementReceiptImage(sale)
        .then((img) => {
          setReceiptPreview(img);
        })
        .finally(() => setIsLoadingReceipt(false));
    }
  }, [sale, expectedSettlement]);

  if (!sale) return null;

  const isCash = isCashSaleSubmission(sale);
  const source = getStockSource(sale);
  const cashHeld = !isCash && source !== 'Shop' ? (Number(sale.downPayment) || 0) + (Number(sale.docFee ?? sale.document) || 0) : 0;
  const stage = sale.workflowStage || (sale.status === 'paid' ? 'completed' : 'pending');

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setIsCompressing(true);
    try {
      const result = await compressReceiptImage(file, 75);
      setReceiptPreview(result.dataUrl);
      setReceiptSizeKb(result.sizeKb);
      setNewReceiptUploaded(true);
      setRemoveExistingReceipt(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('Could not read the photo.'));
    } finally {
      setIsCompressing(false);
      e.target.value = '';
    }
  };

  const handleAdminDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const hasPhoto = Boolean(receiptPreview && !removeExistingReceipt);
    const hasRef = referenceText.trim().length > 0;
    if (!hasPhoto && !hasRef) {
      setErrorMsg(t('Please add a photo of the bank slip, or type a reference or note.'));
      return;
    }

    setIsSubmitting(true);
    try {
      await dispatchSettlementProof({
        sale,
        settledAmount: Number(settledAmount) || 0,
        settlementReference: referenceText.trim(),
        receiptDataUrl: newReceiptUploaded ? receiptPreview : undefined,
        receiptSizeKb,
        removeExistingReceipt,
      });
      playSound('success');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBranchConfirm = async () => {
    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      await confirmSettlementByBranch(sale.id);
      playSound('success');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl p-6 max-w-lg w-full space-y-4 shadow-2xl border border-slate-200 max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">
                {mode === 'admin' ? t('Settle this sale') : t('Payment from main shop')}
              </h3>
              <SaleStatusBadge sale={sale} />
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {sale.shopName} &bull; {sale.customerName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-100 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs space-y-1.5">
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">{t('Phone')}</span>
            <span className="font-bold text-slate-900 text-right">
              {sale.model} &bull; <span className="font-mono">{sale.imei}</span>
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">{t('Whose phone')}</span>
            <span className="font-semibold text-slate-800">
              {isCash ? t('Cash sale') : source === 'HO' ? t('Main shop stock') : source === 'Company' ? t('Supplied by the finance company (Lesi Pay)') : t("The shop's own stock")}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">{isCash ? t('Price / shop pays us') : t('Price / we pay the shop')}</span>
            <span className="font-bold text-emerald-700">
              {formatLKR(sale.mrp)} &bull;{' '}
              {formatLKR(
                isCash
                  ? cashSaleDue(sale)
                  : expectedSettlement
              )}
            </span>
          </div>
          {cashHeld > 0 && (
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">{t("Customer's cash the shop is holding for us")}</span>
              <span className="font-semibold text-amber-800">{formatLKR(cashHeld)}</span>
            </div>
          )}
          {sale.settledAt && (
            <div className="flex justify-between gap-2 text-[11px] text-slate-500 pt-1 border-t border-slate-200/80">
              <span>{t('Sent by main shop')}</span>
              <span>{formatDateTime(sale.settledAt)}</span>
            </div>
          )}
          {sale.branchConfirmedAt && (
            <div className="flex justify-between gap-2 text-[11px] text-emerald-700 font-semibold">
              <span>{t('Confirmed by the shop')}</span>
              <span>{formatDateTime(sale.branchConfirmedAt)}</span>
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-medium flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Admin Settle & Dispatch Form */}
        {mode === 'admin' ? (
          <form onSubmit={handleAdminDispatch} className="space-y-4 text-xs">
            <div>
              <label className="text-slate-700 font-semibold block mb-1">
                {isCash ? t('Amount received from the shop (LKR) *') : t('Amount paid to the shop (LKR) *')}
              </label>
              <input
                type="number"
                step="0.01"
                required
                value={settledAmount || ''}
                onChange={(e) => setSettledAmount(parseFloat(e.target.value) || 0)}
                className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-bold text-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              />
            </div>

            <div>
              <label className="text-slate-700 font-semibold block mb-1">{t('Reference or note')}</label>
              <textarea
                rows={2}
                value={referenceText}
                onChange={(e) => setReferenceText(e.target.value)}
                placeholder="e.g. BOC Transfer Ref #984210 — Paid full settlement (or reason if no bank slip photo)"
                className="w-full px-3.5 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500/30"
              />
              <p className="text-[11px] text-slate-400 mt-1">{t('No photo? A reference or note is enough.')}</p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-slate-700 font-semibold flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-slate-500" />
                  <span>{t('Photo of the bank slip')}</span>
                </label>
                {receiptSizeKb && receiptPreview && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                    {t('{0} KB', receiptSizeKb)}</span>
                )}
              </div>

              {isLoadingReceipt ? (
                <div className="p-6 text-center text-slate-400 border border-dashed border-slate-300 rounded-2xl">{t('Loading...')}</div>
              ) : receiptPreview ? (
                <div className="relative border border-slate-200 rounded-2xl overflow-hidden bg-slate-50">
                  <img
                    src={receiptPreview}
                    alt={t('Bank slip')}
                    onClick={() => setIsZoomed(!isZoomed)}
                    className={`w-full object-contain cursor-pointer transition ${
                      isZoomed ? 'max-h-[70vh]' : 'max-h-56'
                    }`}
                  />
                  <div className="flex items-center justify-between px-3 py-2 bg-white border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => setIsZoomed(!isZoomed)}
                      className="flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-800"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                      <span>{isZoomed ? t('Smaller') : t('Larger')}</span>
                    </button>
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{t('Replace')}</span>
                        <input type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setReceiptPreview(null);
                          setReceiptSizeKb(undefined);
                          setNewReceiptUploaded(false);
                          setRemoveExistingReceipt(true);
                        }}
                        className="flex items-center gap-1 text-[11px] font-semibold text-rose-600 hover:text-rose-800"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t('Remove')}</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <label className="flex flex-col items-center justify-center p-5 border-2 border-dashed border-slate-300 hover:border-red-400 rounded-2xl cursor-pointer bg-slate-50/70 hover:bg-red-50/30 transition text-center">
                  <Upload className="w-6 h-6 text-slate-400 mb-1.5" />
                  <span className="font-semibold text-slate-700">
                    {isCompressing ? t('Preparing photo...') : t('Choose a photo of the bank slip')}
                  </span>
                  <span className="text-[11px] text-slate-400 mt-0.5">{t('Any size. It is made smaller automatically.')}</span>
                  <input type="file" accept="image/*" onChange={handleFileChange} disabled={isCompressing} className="hidden" />
                </label>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold"
              >{t('Close')}</button>
              <button
                type="submit"
                disabled={isSubmitting || isCompressing}
                className="flex items-center gap-1.5 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold shadow-md transition disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                <span>
                  {isSubmitting ? t('Sending...') : stage === 'completed' || stage === 'payment_sent' ? t('Save changes') : t('Send to the shop')}
                </span>
              </button>
            </div>
          </form>
        ) : (
          /* Branch Verification & Confirmation View */
          <div className="space-y-4 text-xs">
            <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-2xl space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-emerald-900 font-semibold">{isCash ? t('Main shop received') : t('Main shop paid')}</span>
                <span className="text-lg font-bold text-emerald-700">
                  {formatLKR(sale.settledAmount ?? expectedSettlement)}
                </span>
              </div>
              {sale.settlementReference && (
                <div className="pt-2 border-t border-emerald-200/70">
                  <div className="text-[11px] font-semibold text-emerald-900 flex items-center gap-1 mb-0.5">
                    <FileText className="w-3.5 h-3.5" />{' '}{t('Reference or note')}</div>
                  <div className="text-xs text-slate-800 font-mono bg-white/80 p-2 rounded-lg border border-emerald-200">
                    {sale.settlementReference}
                  </div>
                </div>
              )}
            </div>

            {isLoadingReceipt ? (
              <div className="p-6 text-center text-slate-400 border border-dashed border-slate-300 rounded-2xl">{t('Loading...')}</div>
            ) : receiptPreview ? (
              <div className="border border-slate-200 rounded-2xl overflow-hidden bg-slate-50">
                <img
                  src={receiptPreview}
                  alt={t('Bank slip')}
                  onClick={() => setIsZoomed(!isZoomed)}
                  className={`w-full object-contain cursor-pointer transition ${
                    isZoomed ? 'max-h-[70vh]' : 'max-h-64'
                  }`}
                />
                <div className="flex items-center justify-between px-3 py-2 bg-white border-t border-slate-200">
                  <span className="text-[11px] text-slate-500">{t('Bank slip {0}', receiptSizeKb ? t('({0} KB)', receiptSizeKb) : '')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsZoomed(!isZoomed)}
                    className="flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-800"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                    <span>{isZoomed ? t('Smaller') : t('Larger')}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl text-slate-500 text-center">
                {sale.settlementReference ? t('No photo. Check the reference or note above.') : t('No bank slip or reference yet.')}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold"
              >{t('Close')}</button>

              {stage === 'payment_sent' ? (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleBranchConfirm}
                  className="flex items-center gap-1.5 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold shadow-md transition disabled:opacity-50"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{isSubmitting ? t('Confirming...') : t('Yes, we received the payment')}</span>
                </button>
              ) : stage === 'completed' ? (
                <span className="flex items-center gap-1.5 px-4 py-2 bg-emerald-100 text-emerald-800 rounded-xl font-bold">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{t('Completed')}</span>
                </span>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
