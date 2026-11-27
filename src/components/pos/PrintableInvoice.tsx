import React from 'react';
import type { MainShopSale } from '../../types';
import { formatLKR } from '../../utils';

interface PrintableInvoiceProps {
  sale: MainShopSale | null;
  branchName?: string;
}

export const PrintableInvoice: React.FC<PrintableInvoiceProps> = ({ sale, branchName = 'PERIYAPALAM, SERUNUWARA' }) => {
  if (!sale) return null;

  return (
    <div id="printable-receipt" className="p-6 max-w-[800px] mx-auto bg-white text-slate-900 text-sm leading-relaxed border border-slate-200 shadow-sm print:border-none print:shadow-none print:p-0">
      {/* Top Header */}
      <div className="flex justify-between items-start pb-4 border-b-2 border-red-600 gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 bg-red-600 rounded-xl flex items-center justify-center text-white font-bold text-2xl shadow-md print:shadow-none">
            M
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              METHMI MOBILE <span className="text-xs font-semibold px-1.5 py-0.5 bg-red-100 text-red-700 rounded ml-1">(PVT) LTD</span>
            </h1>
            <p className="text-xs font-semibold tracking-wider text-slate-500 uppercase">Your Trusted Mobile Partner</p>
          </div>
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
      <div className="grid grid-cols-2 gap-6 my-4 py-3 bg-slate-50 rounded-lg p-4 print:bg-transparent print:p-0 border border-slate-100 print:border-none">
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
          <div className="text-xs font-mono font-bold text-red-600 text-base">{sale.invoiceNumber}</div>
          <div className="text-xs text-slate-600">Date: {sale.date} {sale.timestamp ? `(${sale.timestamp})` : ''}</div>
          <div className="text-xs text-slate-600">Payment: <span className="font-semibold text-slate-900">{sale.paymentMethod}</span></div>
          <div className="text-xs text-slate-600">Cashier: <span className="font-medium">{sale.cashierName}</span></div>
        </div>
      </div>

      {/* Items Table */}
      <table className="w-full text-xs border-collapse my-4">
        <thead>
          <tr className="border-b-2 border-slate-300 bg-slate-100/70 print:bg-slate-100 text-slate-700 font-bold uppercase tracking-wider">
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
            <tr key={idx} className="hover:bg-slate-50/50">
              <td className="py-2.5 px-2 text-center text-slate-500">{idx + 1}</td>
              <td className="py-2.5 px-3">
                <div className="font-bold text-slate-900">{item.model}</div>
                <div className="text-[11px] text-slate-500">
                  {[item.storage, item.color].filter(Boolean).join(' • ')}
                </div>
              </td>
              <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                <div>{item.imei}</div>
                {item.imei2 && <div className="text-slate-400">{item.imei2}</div>}
              </td>
              <td className="py-2.5 px-2 text-center text-slate-600">1 Year Company</td>
              <td className="py-2.5 px-2 text-center font-bold">1</td>
              <td className="py-2.5 px-3 text-right font-medium">{formatLKR(item.mrp)}</td>
              <td className="py-2.5 px-3 text-right font-bold text-slate-900">{formatLKR(item.finalPrice)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Totals Section */}
      <div className="flex justify-end my-4">
        <div className="w-64 space-y-1.5 text-xs">
          <div className="flex justify-between py-1 border-b border-slate-100 text-slate-600">
            <span>Subtotal (MRP):</span>
            <span className="font-semibold text-slate-900">{formatLKR(sale.totalMrp)}</span>
          </div>
          {sale.docFee && sale.docFee > 0 ? (
            <div className="flex justify-between py-1 border-b border-slate-100 text-slate-700">
              <span>Document Fee ({sale.saleType || 'Loan'}):</span>
              <span className="font-semibold">{formatLKR(sale.docFee)}</span>
            </div>
          ) : null}
          {sale.downPayment && sale.downPayment > 0 ? (
            <div className="flex justify-between py-1 border-b border-slate-100 text-blue-700 font-medium">
              <span>Down Payment:</span>
              <span>{formatLKR(sale.downPayment)}</span>
            </div>
          ) : null}
          {sale.totalDiscount > 0 && (
            <div className="flex justify-between py-1 border-b border-slate-100 text-green-700 font-medium">
              <span>Discount:</span>
              <span>- {formatLKR(sale.totalDiscount)}</span>
            </div>
          )}
          <div className="flex justify-between py-2 border-b-2 border-slate-900 text-base font-bold text-slate-900">
            <span>Net Total:</span>
            <span className="text-red-600">{formatLKR(sale.netTotal)}</span>
          </div>
          <div className="flex justify-between py-1 text-slate-700">
            <span>Amount Received:</span>
            <span className="font-semibold">{formatLKR(sale.cashPaid)}</span>
          </div>
          {sale.changeAmount > 0 && (
            <div className="flex justify-between py-1 text-slate-600">
              <span>Balance Returned:</span>
              <span className="font-semibold">{formatLKR(sale.changeAmount)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Terms & Signatures */}
      <div className="mt-8 pt-4 border-t border-slate-200 text-[10px] text-slate-500 leading-normal">
        <p className="font-medium text-slate-700 mb-1">Terms & Conditions:</p>
        <p>1. Goods once sold are not returnable or refundable under any circumstance.</p>
        <p>2. Physical damages, liquid damages, display cracks, and software modifications are not covered under company warranty.</p>
        <p>3. Original invoice must be produced for all warranty claims and repair services.</p>
      </div>

      <div className="grid grid-cols-2 gap-12 mt-12 pt-4 text-center text-xs">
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
