import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import type { RegisteredShop, SaleSubmission } from '../../types';
import { formatLKR, isCashSaleSubmission } from '../../utils';
import { useT } from '../../i18n';
import { localDateStr } from '../../utils/dates';
import methmiLogo from '../../assets/methmi-logo.png';

/** Head Office details printed under every shop's name (the licence is ours). */
const MAIN_BRANCH = {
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

interface Line {
  description: string;
  serial: string;
  price: number;
}

/** The printable bill for one branch / partner shop sale, built from what was entered in the form. */
export const BranchInvoice: React.FC<{ sale: SaleSubmission; shop?: RegisteredShop }> = ({ sale, shop }) => {
  const isCash = isCashSaleSubmission(sale);
  const plan = String(sale.loanType || '').trim();
  const price = isCash ? Number(sale.cashSalePrice) || Number(sale.mrp) || 0 : Number(sale.mrp) || 0;
  const docFee = isCash ? 0 : Number(sale.docFee ?? sale.document) || 0;
  const downPayment = isCash ? 0 : Number(sale.downPayment) || 0;
  const financed = isCash ? 0 : Math.max(0, price - downPayment);

  const lines: Line[] = [
    {
      description: [sale.model, sale.storage].filter(Boolean).join(' - '),
      serial: [sale.imei, sale.imei2].filter(Boolean).join(' / '),
      price,
    },
  ];
  if (docFee > 0) lines.push({ description: `Document charge for ${plan || 'finance'}`, serial: '', price: docFee });
  const subTotal = lines.reduce((s, l) => s + l.price, 0);

  const shopName = shop?.shopName || sale.shopName || 'Branch';
  const shopAddress = shop?.address || shop?.location || '';
  const date = sale.originalDate || (sale.timestampMs ? localDateStr(sale.timestampMs) : '');
  const months = isCash ? 0 : Number(sale.tenureMonths) || 0;
  const rental = isCash ? 0 : Number(sale.monthlyRental) || 0;
  const notes = [
    financed > 0 ? `Installment amount: ${money(financed)} (phone ${money(price)} - down payment ${money(downPayment)})` : '',
    rental > 0 ? `Monthly Rental: ${money(rental)}${months ? ` x ${months} months` : ''}` : '',
    docFee > 0 ? `Document: ${money(docFee)}` : '',
    // Finance bills always carry the SP line; left blank to write in by hand if it was not entered
    sale.spNumber ? `SP No: ${sale.spNumber}` : isCash ? '' : 'SP No: ____________',
    sale.notes || '',
  ]
    .filter(Boolean);

  return (
    <div id="branch-invoice" className="bg-white text-slate-900 text-[12px] leading-snug p-8 w-[794px] max-w-full mx-auto print:p-0 print:w-full">
      {/* Header: the shop first, our company under it as the main branch */}
      <div className="flex justify-between items-start gap-6 pb-4 border-b border-slate-300">
        <img src={methmiLogo} alt="Methmi Mobile (Pvt) Ltd" className="h-24 w-auto object-contain" />
        <div className="text-right">
          <div className="text-[22px] font-extrabold tracking-wide uppercase">{shopName}</div>
          {shopAddress && <div className="text-slate-700">{shopAddress}</div>}
          {shop?.phone && <div className="text-slate-700">Tel: {shop.phone}</div>}
          <div className="mt-2 pt-2 border-t border-dashed border-slate-300 text-[11px] text-slate-700 space-y-0.5">
            <div className="font-bold text-slate-900">
              {MAIN_BRANCH.name} <span className="font-semibold">- Main Branch</span>
            </div>
            <div>BR No: {MAIN_BRANCH.br}</div>
            <div>Email: {MAIN_BRANCH.email}</div>
            <div className="font-semibold">Tel: {MAIN_BRANCH.tel} &bull; {MAIN_BRANCH.address}</div>
          </div>
        </div>
      </div>

      {/* Billed to / invoice details */}
      <div className="flex justify-between items-start gap-6 mt-6">
        <div>
          <div className="text-[11px] font-bold text-slate-500 uppercase">Billed to:</div>
          <div className="font-bold text-[13px]">{sale.customerName || 'Cash Customer'}</div>
          {sale.customerPhone && <div>Phone: {sale.customerPhone}</div>}
          {sale.customerNic && <div>NIC: {sale.customerNic}</div>}
        </div>
        <div className="text-right">
          <div className="text-[22px] font-bold tracking-widest">TAX INVOICE</div>
          <div className="font-bold text-red-600">Invoice No: {invoiceNumberFor(sale)}</div>
          <div className="font-bold">Date: {date}</div>
          {sale.timestampMs ? <div>Time: {timeOf(sale.timestampMs)}</div> : null}
          <div className="text-[11px]">Mode: {isCash ? 'Cash' : `${plan} / Cash`}</div>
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
          {lines.map((l, i) => (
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
          {notes.length > 0 && (
            <>
              <div className="text-[11px] font-bold text-slate-500">Special Note / Instructions:</div>
              <div className="mt-1 p-2.5 bg-blue-50 border border-blue-200 rounded-lg space-y-0.5">
                {notes.map((n) => (
                  <div key={n}>{n}</div>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="w-80 tabular-nums">
          <div className="flex justify-between py-1.5 border-b border-slate-300">
            <span className="font-bold">Sub Total:</span>
            <span>Rs. {money(subTotal)}</span>
          </div>
          <div className="flex justify-between pt-3 text-[14px] font-extrabold">
            <span>GRAND TOTAL:</span>
            <span>Rs. {money(subTotal)}</span>
          </div>
          {isCash ? (
            <div className="flex justify-between font-semibold">
              <span>Paid via Cash:</span>
              <span>Rs. {money(price)}</span>
            </div>
          ) : (
            <>
              {docFee > 0 && (
                <div className="flex justify-between font-semibold">
                  <span>Paid via Cash (document):</span>
                  <span>Rs. {money(docFee)}</span>
                </div>
              )}
              {downPayment > 0 && (
                <div className="flex justify-between font-semibold">
                  <span>Paid via Cash (down payment):</span>
                  <span>Rs. {money(downPayment)}</span>
                </div>
              )}
              <div className="flex justify-between font-semibold">
                <span>Paid via {months ? `${months} Months Installment` : 'Installment'}{plan ? ` (${plan})` : ''}:</span>
                <span>Rs. {money(financed)}</span>
              </div>
              <div className="flex justify-between font-bold text-red-600 mt-1">
                <span>Balance / Due (Credit):</span>
                <span>Rs. {money(financed)}</span>
              </div>
            </>
          )}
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
          {sale.enteredBy && <div className="text-[11px] text-slate-600 mb-6">Sold by: {sale.enteredBy}</div>}
          <div className="border-t border-slate-900 w-48 pt-1 font-bold">Authorized Signature</div>
        </div>
      </div>

      <div className="mt-8 text-center text-slate-500 italic">
        Thank you for doing business with {shopName}!
      </div>
      <div className="text-center text-[10px] text-slate-400 mt-1">
        {shopName} &bull; Main branch: {MAIN_BRANCH.name} &bull; {MAIN_BRANCH.web}
      </div>
    </div>
  );
};

/** Preview with Print / Save as PDF. Opens over the page; only the bill goes to the printer. */
export const BranchInvoiceModal: React.FC<{ sale: SaleSubmission; shop?: RegisteredShop; onClose: () => void }> = ({
  sale,
  shop,
  onClose,
}) => {
  const t = useT();

  useEffect(() => {
    const done = () => document.body.classList.remove('printing-invoice');
    window.addEventListener('afterprint', done);
    return () => {
      window.removeEventListener('afterprint', done);
      done();
    };
  }, []);

  const print = () => {
    document.body.classList.add('printing-invoice');
    const prevTitle = document.title;
    // Browsers use the page title as the PDF file name
    document.title = `${invoiceNumberFor(sale)} ${sale.customerName || ''}`.trim();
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
          <div className="text-white text-sm font-semibold">{t('Invoice {0}', invoiceNumberFor(sale))}</div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={print}
              className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
            >
              <Printer className="w-4 h-4" /> {t('Print / Save as PDF')}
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
        <div className="rounded-xl overflow-hidden shadow-xl print:shadow-none print:rounded-none">
          <BranchInvoice sale={sale} shop={shop} />
        </div>
        <p className="text-[11px] text-slate-200 mt-2 print:hidden">
          {t('To save a PDF, choose "Save as PDF" as the printer.')}
        </p>
      </div>
    </div>,
    document.body
  );
};
