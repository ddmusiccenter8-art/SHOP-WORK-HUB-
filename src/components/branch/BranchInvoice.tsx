import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, MessageCircle, Printer, X } from 'lucide-react';
import type { RegisteredShop, SaleSubmission } from '../../types';
import { formatLKR, isCashSaleSubmission } from '../../utils';
import { useT } from '../../i18n';
import { localDateStr } from '../../utils/dates';
import methmiLogo from '../../assets/methmi-logo.png';
import { invoiceFileName, makeInvoicePdf } from './invoicePdf';

/** Head Office details printed under every shop's name (the licence is ours). */
export const MAIN_BRANCH = {
  name: 'METHMI MOBILE (PVT) LTD',
  br: 'PV 00352350',
  email: 'Methmimobile2014@gmail.com',
  tel: '0752335533, 0773705309',
  address: 'Main Street, Mutur 07',
  web: 'methmimobilepvtltd.lk',
};

const money = (n: number) => formatLKR(n).replace(/^Rs\.\s?/, '');

export const invoiceNumberFor = (sale: SaleSubmission) => `INV-${String(sale.id || '').slice(-8).toUpperCase()}`;

const timeOf = (ms?: number) => {
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
};

export interface Line {
  description: string;
  serial: string;
  price: number;
}

/** "Redmi A5 64GB" + "64GB" -> "Redmi A5 64GB" (no storage twice) */
export const modelWithStorage = (model?: string, storage?: string) => {
  const m = String(model || '').trim();
  const s = String(storage || '').trim();
  if (!s || m.toLowerCase().replace(/\s/g, '').includes(s.toLowerCase().replace(/\s/g, ''))) return m;
  return [m, s].filter(Boolean).join(' - ');
};

export interface InvoiceModel {
  isCash: boolean;
  plan: string;
  price: number;
  docFee: number;
  downPayment: number;
  financed: number;
  lines: Line[];
  subTotal: number;
  shopName: string;
  shopAddress: string;
  shopPhone: string;
  date: string;
  time: string;
  months: number;
  rental: number;
  notes: string[];
  invoiceNo: string;
  mode: string;
  customerName: string;
  customerPhone: string;
  customerNic: string;
  soldBy: string;
  /** Payment lines under the grand total; `due` is shown in red */
  payments: Array<{ label: string; amount: number; due?: boolean }>;
  /** Discount taken off the sub total (main shop cash sales) */
  discount: number;
  discountLabel: string;
  grandTotal: number;
  /** Main shop bill: our company is the shop itself, shown as Head Office */
  headOffice?: boolean;
}

/** Everything the bill shows, worked out once for the screen, the printer and the PDF. */
export function invoiceModel(sale: SaleSubmission, shop?: RegisteredShop): InvoiceModel {
  const isCash = isCashSaleSubmission(sale);
  const plan = String(sale.loanType || '').trim();
  const price = isCash ? Number(sale.cashSalePrice) || Number(sale.mrp) || 0 : Number(sale.mrp) || 0;
  const docFee = isCash ? 0 : Number(sale.docFee ?? sale.document) || 0;
  const downPayment = isCash ? 0 : Number(sale.downPayment) || 0;
  const financed = isCash ? 0 : Math.max(0, price - downPayment);

  const lines: Line[] = [
    {
      description: modelWithStorage(sale.model, sale.storage),
      serial: [sale.imei, sale.imei2].filter(Boolean).join(' / '),
      price,
    },
  ];
  if (docFee > 0) lines.push({ description: `Document charge for ${plan || 'finance'}`, serial: '', price: docFee });
  const subTotal = lines.reduce((s, l) => s + l.price, 0);

  const months = isCash ? 0 : Number(sale.tenureMonths) || 0;
  const rental = isCash ? 0 : Number(sale.monthlyRental) || 0;
  const notes = [
    financed > 0 ? `Installment amount: ${money(financed)} (phone ${money(price)} - down payment ${money(downPayment)})` : '',
    rental > 0 ? `Monthly Rental: ${money(rental)}${months ? ` x ${months} months` : ''}` : '',
    docFee > 0 ? `Document: ${money(docFee)}` : '',
    // Finance bills always carry the SP line; left blank to write in by hand if it was not entered
    sale.spNumber ? `SP No: ${sale.spNumber}` : isCash ? '' : 'SP No: ____________',
    sale.notes || '',
  ].filter(Boolean);

  const payments: InvoiceModel['payments'] = isCash
    ? [{ label: 'Paid via Cash:', amount: price }]
    : [
        ...(docFee > 0 ? [{ label: 'Paid via Cash (document):', amount: docFee }] : []),
        ...(downPayment > 0 ? [{ label: 'Paid via Cash (down payment):', amount: downPayment }] : []),
        { label: `Paid via ${months ? `${months} Months Installment` : 'Installment'}${plan ? ` (${plan})` : ''}:`, amount: financed },
        { label: 'Balance / Due (Credit):', amount: financed, due: true },
      ];

  return {
    isCash,
    plan,
    price,
    docFee,
    downPayment,
    financed,
    lines,
    subTotal,
    shopName: shop?.shopName || sale.shopName || 'Branch',
    shopAddress: shop?.address || shop?.location || '',
    shopPhone: shop?.phone || '',
    date: sale.originalDate || (sale.timestampMs ? localDateStr(sale.timestampMs) : ''),
    time: timeOf(sale.timestampMs),
    months,
    rental,
    notes,
    invoiceNo: invoiceNumberFor(sale),
    mode: isCash ? 'Cash' : `${plan} / Cash`,
    customerName: sale.customerName || 'Cash Customer',
    customerPhone: sale.customerPhone || '',
    customerNic: sale.customerNic || '',
    soldBy: sale.enteredBy || '',
    payments,
    discount: 0,
    discountLabel: '',
    grandTotal: subTotal,
  };
}

/** The printable bill, drawn from the invoice figures (branch / partner sale or main shop bill). */
export const BranchInvoice: React.FC<{ model: InvoiceModel }> = ({ model: m }) => {
  return (
    <div id="branch-invoice" className="bg-white text-slate-900 text-[12px] leading-snug p-8 w-[794px] max-w-full mx-auto print:p-0 print:w-full">
      {/* Header: the shop first, our company under it as the main branch (or as Head Office on a main shop bill) */}
      <div className="flex justify-between items-start gap-6 pb-4 border-b border-slate-300">
        <img src={methmiLogo} alt="Methmi Mobile (Pvt) Ltd" className="h-24 w-auto object-contain" />
        <div className="text-right">
          <div className="text-[22px] font-extrabold tracking-wide uppercase">{m.headOffice ? MAIN_BRANCH.name : m.shopName}</div>
          {m.headOffice ? (
            <div className="text-[11px] text-slate-700 space-y-0.5">
              <div className="font-bold text-slate-900">Head Office</div>
              <div>BR No: {MAIN_BRANCH.br}</div>
              <div>Email: {MAIN_BRANCH.email}</div>
              <div className="font-semibold">Tel: {MAIN_BRANCH.tel} &bull; {MAIN_BRANCH.address}</div>
            </div>
          ) : (
            <>
              {m.shopAddress && <div className="text-slate-700">{m.shopAddress}</div>}
              {m.shopPhone && <div className="text-slate-700">Tel: {m.shopPhone}</div>}
              <div className="mt-2 pt-2 border-t border-dashed border-slate-300 text-[11px] text-slate-700 space-y-0.5">
                <div className="font-bold text-slate-900">
                  {MAIN_BRANCH.name} <span className="font-semibold">- Main Branch</span>
                </div>
                <div>BR No: {MAIN_BRANCH.br}</div>
                <div>Email: {MAIN_BRANCH.email}</div>
                <div className="font-semibold">Tel: {MAIN_BRANCH.tel} &bull; {MAIN_BRANCH.address}</div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Billed to / invoice details */}
      <div className="flex justify-between items-start gap-6 mt-6">
        <div>
          <div className="text-[11px] font-bold text-slate-500 uppercase">Billed to:</div>
          <div className="font-bold text-[13px]">{m.customerName}</div>
          {m.customerPhone && <div>Phone: {m.customerPhone}</div>}
          {m.customerNic && <div>NIC: {m.customerNic}</div>}
        </div>
        <div className="text-right">
          <div className="text-[22px] font-bold tracking-widest">TAX INVOICE</div>
          <div className="font-bold text-red-600">Invoice No: {m.invoiceNo}</div>
          <div className="font-bold">Date: {m.date}</div>
          {m.time ? <div>Time: {m.time}</div> : null}
          <div className="text-[11px]">Mode: {m.mode}</div>
        </div>
      </div>

      {/* Items */}
      <table className="w-full mt-6 border-collapse">
        <thead>
          <tr className="border-b-2 border-slate-900 text-left">
            <th className="py-2 pr-2 w-8">No</th>
            <th className="py-2 pr-2">Item Description</th>
            <th className="py-2 pr-2">IMEI / Serial No</th>
            <th className="py-2 pr-2 text-center w-10">Qty</th>
            <th className="py-2 pr-2 text-right">Unit Price</th>
            <th className="py-2 text-right">Total Amount</th>
          </tr>
        </thead>
        <tbody>
          {m.lines.map((l, i) => (
            <tr key={i} className="border-b border-slate-200">
              <td className="py-2.5 pr-2">{i + 1}</td>
              <td className="py-2.5 pr-2">{l.description}</td>
              <td className="py-2.5 pr-2 font-mono text-[11px]">{l.serial}</td>
              <td className="py-2.5 pr-2 text-center">1</td>
              <td className="py-2.5 pr-2 text-right tabular-nums">{money(l.price)}</td>
              <td className="py-2.5 text-right tabular-nums">{money(l.price)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Notes + totals */}
      <div className="flex justify-between items-start gap-6 mt-5">
        <div className="w-64">
          {m.notes.length > 0 && (
            <>
              <div className="text-[11px] font-bold text-slate-500">Special Note / Instructions:</div>
              <div className="mt-1 p-2.5 bg-blue-50 border border-blue-200 rounded-lg space-y-0.5">
                {m.notes.map((n) => (
                  <div key={n}>{n}</div>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="w-80 tabular-nums">
          <div className="flex justify-between py-1.5 border-b border-slate-300">
            <span className="font-bold">Sub Total:</span>
            <span>Rs. {money(m.subTotal)}</span>
          </div>
          {m.discount > 0 && (
            <div className="flex justify-between py-1.5 border-b border-slate-300 text-rose-700">
              <span className="font-bold">{m.discountLabel || 'Discount:'}</span>
              <span>- Rs. {money(m.discount)}</span>
            </div>
          )}
          <div className="flex justify-between pt-3 text-[14px] font-extrabold">
            <span>GRAND TOTAL:</span>
            <span>Rs. {money(m.grandTotal)}</span>
          </div>
          {m.payments.map((p) => (
            <div key={p.label} className={`flex justify-between ${p.due ? 'font-bold text-red-600 mt-1' : 'font-semibold'}`}>
              <span>{p.label}</span>
              <span>Rs. {money(p.amount)}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Terms + signature */}
      <div className="flex justify-between items-end gap-6 mt-10">
        <div className="text-[11px] w-72">
          <div className="font-bold underline">Warranty Terms &amp; Conditions:</div>
          <div>1. Warranty is void without the original invoice.</div>
          <div>2. Physical damage, liquid damage, and display damages are not covered.</div>
          <div>3. Goods sold are not returnable or refundable.</div>
        </div>
        <div className="text-center">
          {m.soldBy && <div className="text-[11px] text-slate-600 mb-6">Sold by: {m.soldBy}</div>}
          <div className="border-t border-slate-900 w-48 pt-1 font-bold">Authorized Signature</div>
        </div>
      </div>

      <div className="mt-8 text-center text-slate-500 italic">
        Thank you for doing business with {m.headOffice ? 'Methmi Mobile' : m.shopName}!
      </div>
      <div className="text-center text-[10px] text-slate-400 mt-1">
        {m.headOffice ? `${MAIN_BRANCH.name} • Head Office` : `${m.shopName} • Main branch: ${MAIN_BRANCH.name}`} &bull; {MAIN_BRANCH.web}
      </div>
    </div>
  );
};

/** Preview with Print / Save as PDF. Opens over the page; only the bill goes to the printer. */
export const BranchInvoiceModal: React.FC<{ sale?: SaleSubmission; shop?: RegisteredShop; model?: InvoiceModel; onClose: () => void }> = ({
  sale,
  shop,
  model,
  onClose,
}) => {
  const m = React.useMemo(() => model ?? invoiceModel(sale as SaleSubmission, shop), [model, sale, shop]);
  const t = useT();

  useEffect(() => {
    const done = () => document.body.classList.remove('printing-invoice');
    window.addEventListener('afterprint', done);
    return () => {
      window.removeEventListener('afterprint', done);
      done();
    };
  }, []);

  // The PDF is made as soon as the bill opens, so Share works straight away on phones
  const [pdf, setPdf] = useState<File | null>(null);
  const [pdfError, setPdfError] = useState('');
  const [preview, setPreview] = useState('');
  useEffect(() => {
    let alive = true;
    makeInvoicePdf(m, methmiLogo)
      .then(({ blob, image }) => {
        if (!alive) return;
        setPdf(new File([blob], invoiceFileName(m), { type: 'application/pdf' }));
        setPreview(image);
      })
      .catch((err) => alive && setPdfError(String(err)));
    return () => {
      alive = false;
    };
  }, [m]);

  const canShareFile = (() => {
    try {
      return !!pdf && typeof navigator.canShare === 'function' && navigator.canShare({ files: [pdf] });
    } catch {
      return false;
    }
  })();

  const downloadPdf = () => {
    if (!pdf) return;
    const url = URL.createObjectURL(pdf);
    const a = document.createElement('a');
    a.href = url;
    a.download = pdf.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  const sharePdf = async () => {
    if (!pdf) return;
    try {
      await navigator.share({ files: [pdf], title: pdf.name, text: `${m.invoiceNo} - ${m.customerName}`.trim() });
    } catch (err) {
      // Closing the share sheet is not an error; anything else falls back to a download
      if ((err as Error)?.name !== 'AbortError') downloadPdf();
    }
  };

  const print = () => {
    document.body.classList.add('printing-invoice');
    const prevTitle = document.title;
    // Browsers use the page title as the PDF file name
    document.title = `${m.invoiceNo} ${m.customerName}`.trim();
    setTimeout(() => {
      window.print();
      document.title = prevTitle;
    }, 50);
  };

  return createPortal(
    <div
      className="invoice-overlay fixed inset-0 z-50 bg-slate-900/60 overflow-y-auto p-4 print:static print:bg-white print:p-0 print:overflow-visible"
      role="dialog"
      aria-modal="true"
      aria-label={t('Invoice')}
    >
      <div className="max-w-[830px] mx-auto print:max-w-none">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 print:hidden">
          <div className="text-white text-sm font-semibold">{t('Invoice {0}', m.invoiceNo)}</div>
          <div className="flex flex-wrap gap-2">
            {canShareFile && (
              <button
                type="button"
                onClick={sharePdf}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
              >
                <MessageCircle className="w-4 h-4" /> {t('Share PDF (WhatsApp)')}
              </button>
            )}
            <button
              type="button"
              onClick={downloadPdf}
              disabled={!pdf}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-4 h-4" /> {pdf ? t('Download PDF') : pdfError ? t('PDF not available') : t('Making PDF...')}
            </button>
            <button
              type="button"
              onClick={print}
              className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
            >
              <Printer className="w-4 h-4" /> {t('Print')}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Close')}
              className="px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1"
            >
              <X className="w-4 h-4" /> {t('Close')}
            </button>
          </div>
        </div>
        {/* On screen: a picture of the PDF, so it looks the same on a phone as on paper.
            For printing: the bill itself. */}
        {preview && (
          <img src={preview} alt={t('Invoice {0}', m.invoiceNo)} className="w-full h-auto rounded-xl shadow-xl bg-white print:hidden" />
        )}
        <div className={`rounded-xl overflow-hidden shadow-xl print:shadow-none print:rounded-none ${preview ? 'hidden print:block' : ''}`}>
          <BranchInvoice model={m} />
        </div>
        <p className="text-[11px] text-slate-200 mt-2 print:hidden">
          {canShareFile
            ? t('Share sends the PDF to WhatsApp or any app. Download saves it on this device.')
            : t('Download saves the PDF on this device; you can then send it on WhatsApp.')}
        </p>
      </div>
    </div>,
    document.body
  );
};
