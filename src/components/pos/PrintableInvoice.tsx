import React from 'react';
import type { MainShopSale } from '../../types';
import { formatLKR } from '../../utils';
import methmiLogo from '../../assets/methmi-logo.png';

interface PrintableInvoiceProps {
  sale: MainShopSale | null;
  branchName?: string;
}

export const PrintableInvoice: React.FC<PrintableInvoiceProps> = ({ sale, branchName = 'PERIYAPALAM, SERUNUWARA' }) => {
  if (!sale) return null;

  return (
    <div id="printable-receipt" className="p-6 max-w-[800px] mx-auto bg-white text-slate-900 text-sm leading-snug border border-slate-200 shadow-sm print:border-none print:shadow-none print:p-0 print:max-w-none">
      {/* Top Header */}
      <div className="flex justify-between items-center pb-3 border-b-2 border-red-600 gap-4">
        <div className="flex items-center">
          <img
            src={methmiLogo}
            alt="Methmi Mobile (Pvt) Ltd"
            className="h-24 w-auto object-contain"
          />
        </div>

        <div className="text-right text-xs space-y-0.5 text-slate-600">
          <h2 className="text-sm font-bold text-slate-900">METHMI MOBILE PVT LTD</h2>
          <p><span className="font-medium text-slate-700">Branch:</span> {branchName}</p>
          <p><span className="font-medium text-slate-700">BR No:</span> PV 00352350</p>
          <p><span className="font-medium text-slate-700">Email:</span> Methmimobile2014@gmail.com</p>
          <p><span className="font-medium text-slate-700">Web:</span> https://methmimobilepvtltd.lk/</p>
          <p><span className="font-medium text-slate-700">Tel:</span> 0752335533, 0753020100, 0768364413</p>
          <p><span className="font-bold text-slate-900">Owner:</span> 0773705309 &bull; Main Street Mutur 07</p>
        </div>
      </div>

      {/* Invoice Meta Grid */}
      <div className="grid grid-cols-2 gap-6 my-3 py-2.5 bg-slate-50 rounded-lg p-3 print:bg-slate-50 border border-slate-100 print:border-slate-200">
        <div>
          <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Billed To</div>
          <div className="font-bold text-slate-900 text-base">{sale.customerName || 'Cash Customer'}</div>
          {sale.customerPhone && <div className="text-xs text-slate-600">Tel: {sale.customerPhone}</div>}
          {sale.customerNic && <div className="text-xs text-slate-600">NIC: {sale.customerNic}</div>}
        </div>

        <div className="text-right">
          <div className="inline-block bg-red-600 text-white font-bold text-xs uppercase px-2.5 py-0.5 rounded tracking-wide mb-1">
            Tax Invoice
          </div>
          <div className="font-mono font-bold text-red-600 text-base">{sale.invoiceNumber}</div>
          {sale.spNumber && sale.spNumber !== sale.invoiceNumber && (
            <div className="text-xs font-mono font-semibold text-slate-800">SP No: {sale.spNumber}</div>
          )}
          <div className="text-xs text-slate-600">Date: {sale.date} {sale.timestamp ? `(${sale.timestamp})` : ''}</div>
          <div className="text-xs text-slate-600">
            Plan: <span className="font-semibold text-slate-900">{sale.saleType || sale.paymentMethod}</span>
            {sale.tenureMonths ? <span className="font-semibold text-blue-700"> ({sale.tenureMonths} Months)</span> : null}
          </div>
          <div className="text-xs text-slate-600">Payment: <span className="font-semibold text-slate-900">{sale.paymentMethod}</span></div>
          <div className="text-xs text-slate-600">Cashier: <span className="font-medium">{sale.cashierName}</span></div>
        </div>
      </div>

      {/* Items Table */}
      <table className="w-full text-xs border-collapse my-3">
        <thead>
          <tr className="border-b-2 border-slate-300 bg-slate-100 text-slate-700 font-bold uppercase tracking-wider">
            <th className="py-2 px-2 text-center w-8">#</th>
            <th className="py-2 px-3 text-left">Item Description</th>
            <th className="py-2 px-3 text-left font-mono">IMEI / Serial</th>
            <th className="py-2 px-2 text-center">Warranty</th>
            <th className="py-2 px-2 text-center w-12">Qty</th>
            <th className="py-2 px-3 text-right">Price</th>
            <th className="py-2 px-3 text-right">Total</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {sale.items.map((item, idx) => (
            <tr key={idx}>
              <td className="py-2 px-2 text-center text-slate-500">{idx + 1}</td>
              <td className="py-2 px-3">
                <div className="font-bold text-slate-900">{item.model}</div>
                <div className="text-[11px] text-slate-500">
                  {[item.storage, item.color].filter(Boolean).join(' • ')}
                </div>
              </td>
              <td className="py-2 px-3 font-mono text-[11px] text-slate-700">
                <div>{item.imei}</div>
                {item.imei2 && <div className="text-slate-400">{item.imei2}</div>}
              </td>
              <td className="py-2 px-2 text-center text-slate-600">{item.warranty || sale.warranty || '1 Year Company'}</td>
              <td className="py-2 px-2 text-center font-bold">1</td>
              <td className="py-2 px-3 text-right font-medium">{formatLKR(item.mrp)}</td>
              <td className="py-2 px-3 text-right font-bold text-slate-900">{formatLKR(item.finalPrice)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Totals Section */}
      <div className="flex justify-end my-3">
        <div className="w-72 space-y-1 text-xs">
          <div className="flex justify-between py-1 border-b border-slate-100 text-slate-600">
            <span>Phone Price (MRP):</span>
            <span className="font-semibold text-slate-900">{formatLKR(sale.totalMrp)}</span>
          </div>
          {(sale.downPayment && sale.downPayment > 0) || (sale.docFee && sale.docFee > 0) || sale.tenureMonths ? (
            <>
              <div className="flex justify-between py-1 border-b border-slate-100 text-blue-700 font-medium">
                <span>Down Payment:</span>
                <span>{formatLKR(sale.downPayment || 0)}</span>
              </div>
              {sale.docFee && sale.docFee > 0 ? (
                <div className="flex justify-between py-1 border-b border-slate-100 text-amber-700 font-medium">
                  <span>Document Fees ({sale.saleType || 'Loan'}):</span>
                  <span>{formatLKR(sale.docFee)}</span>
                </div>
              ) : null}
              <div className="flex justify-between py-1 border-b border-slate-100 text-slate-600">
                <span>Financed Balance:</span>
                <span className="font-semibold text-slate-900">
                  {formatLKR(Math.max(0, sale.totalMrp - (sale.downPayment || 0)))}
                </span>
              </div>
              {sale.tenureMonths && sale.monthlyRental && sale.monthlyRental > 0 ? (
                <div className="flex justify-between py-1 border-b border-slate-100 text-slate-700">
                  <span>Installment ({sale.tenureMonths}M):</span>
                  <span className="font-semibold">{formatLKR(sale.monthlyRental)}/mo</span>
                </div>
              ) : null}
              <div className="flex justify-between py-1.5 border-b-2 border-slate-900 text-base font-bold text-slate-900">
                <span>Amount Received:</span>
                <span className="text-emerald-700">{formatLKR(sale.cashPaid)}</span>
              </div>
              <div className="text-[10px] text-right text-slate-500">
                (Down Payment + Document Fees)
              </div>
            </>
          ) : (
            <>
              {sale.totalDiscount > 0 && (
                <div className="flex justify-between py-1 border-b border-slate-100 text-rose-700 font-medium">
                  <span>Discount{sale.discountPercent ? ` (${sale.discountPercent}%)` : ''}:</span>
                  <span>- {formatLKR(sale.totalDiscount)}</span>
                </div>
              )}
              <div className="flex justify-between py-1.5 border-b-2 border-slate-900 text-base font-bold text-slate-900">
                <span>Net Total:</span>
                <span className="text-red-600">{formatLKR(sale.netTotal)}</span>
              </div>
              <div className="flex justify-between py-1 text-slate-700">
                <span>Amount Received:</span>
                <span className="font-semibold">{formatLKR(sale.cashPaid)}</span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Terms & Signatures */}
      <div className="mt-5 pt-3 border-t border-slate-200 text-[10px] text-slate-500 leading-normal">
        <p className="font-medium text-slate-700 mb-0.5">Terms & Conditions:</p>
        <p>1. Goods once sold are not returnable or refundable under any circumstance.</p>
        <p>2. Physical damages, liquid damages, display cracks, and software modifications are not covered under company warranty.</p>
        <p>3. Original invoice must be produced for all warranty claims and repair services.</p>
      </div>

      <div className="grid grid-cols-2 gap-12 mt-8 pt-2 text-center text-xs">
        <div>
          <div className="border-t border-slate-400 w-44 mx-auto pt-1 font-semibold text-slate-800">
            Cashier Signature
          </div>
          <p className="text-[10px] text-slate-500">{sale.cashierName}</p>
        </div>
        <div>
          <div className="border-t border-slate-400 w-44 mx-auto pt-1 font-semibold text-slate-800">
            Customer Signature
          </div>
          <p className="text-[10px] text-slate-500">I accept the terms & warranty conditions</p>
        </div>
      </div>
    </div>
  );
};
