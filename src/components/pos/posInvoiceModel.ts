import type { MainShopSale } from '../../types';
import type { InvoiceModel, Line } from '../branch/BranchInvoice';
import { MAIN_BRANCH, modelWithStorage } from '../branch/BranchInvoice';
import { formatLKR } from '../../utils';

const money = (n: number) => formatLKR(n).replace(/^Rs\.\s?/, '');

/** How a cash bill was paid, for the bill */
const paidWith = (s: MainShopSale) =>
  s.saleType === 'Online Payment' || s.paymentMethod === 'Bank Transfer'
    ? 'Online transfer'
    : s.paymentMethod === 'QR'
      ? 'QR'
      : s.paymentMethod === 'Card' || s.paymentMethod === 'Credit Card'
        ? 'Card'
        : 'Cash';

/**
 * The main shop (POS) bill in the same design as the branch / partner bills,
 * with our company at the top as Head Office.
 */
export function mainSaleInvoiceModel(s: MainShopSale): InvoiceModel {
  const isInstallment = (s.tenureMonths || 0) > 0 || (s.downPayment || 0) > 0 || (s.docFee || 0) > 0;
  const plan = String(s.saleType || '').trim();
  const docFee = Number(s.docFee) || 0;
  const downPayment = Number(s.downPayment) || 0;
  const months = Number(s.tenureMonths) || 0;
  const rental = Number(s.monthlyRental) || 0;

  const lines: Line[] = (s.items || []).map((it) => ({
    description: modelWithStorage(it.model, it.storage) + (it.warranty ? ` (${it.warranty})` : ''),
    serial: [it.imei, it.imei2].filter(Boolean).join(' / '),
    price: Number(it.mrp) || 0,
  }));
  const phonesTotal = lines.reduce((sum, l) => sum + l.price, 0);
  if (docFee > 0) lines.push({ description: `Document charge for ${plan || 'finance'}`, serial: '', price: docFee });
  const subTotal = lines.reduce((sum, l) => sum + l.price, 0);
  const discount = isInstallment ? 0 : Number(s.totalDiscount) || 0;
  const grandTotal = subTotal - discount;
  const financed = isInstallment ? Math.max(0, phonesTotal - downPayment) : 0;

  const notes = [
    financed > 0 ? `Installment amount: ${money(financed)} (phone ${money(phonesTotal)} - down payment ${money(downPayment)})` : '',
    rental > 0 ? `Monthly Rental: ${money(rental)}${months ? ` x ${months} months` : ''}` : '',
    docFee > 0 ? `Document: ${money(docFee)}` : '',
    isInstallment ? (s.spNumber && s.spNumber !== s.invoiceNumber ? `SP No: ${s.spNumber}` : 'SP No: ____________') : '',
    s.notes || '',
  ].filter(Boolean);

  const payments: InvoiceModel['payments'] = isInstallment
    ? [
        ...(docFee > 0 ? [{ label: 'Paid via Cash (document):', amount: docFee }] : []),
        ...(downPayment > 0 ? [{ label: 'Paid via Cash (down payment):', amount: downPayment }] : []),
        { label: `Paid via ${months ? `${months} Months Installment` : 'Installment'}${plan ? ` (${plan})` : ''}:`, amount: financed },
        { label: 'Balance / Due (Credit):', amount: financed, due: true },
      ]
    : [
        { label: `Paid via ${paidWith(s)}:`, amount: grandTotal },
        ...((s.changeAmount || 0) > 0 ? [{ label: 'Change given:', amount: Number(s.changeAmount) || 0 }] : []),
      ];

  const when = s.timestampMs ? new Date(s.timestampMs) : null;
  return {
    isCash: !isInstallment,
    plan,
    price: phonesTotal,
    docFee,
    downPayment,
    financed,
    lines,
    subTotal,
    shopName: MAIN_BRANCH.name,
    shopAddress: MAIN_BRANCH.address,
    shopPhone: MAIN_BRANCH.tel,
    date: s.date || '',
    time: when ? when.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : '',
    months,
    rental,
    notes,
    invoiceNo: s.invoiceNumber || '',
    mode: isInstallment ? `${plan} / Cash` : paidWith(s),
    customerName: s.customerName || 'Cash Customer',
    customerPhone: s.customerPhone || '',
    customerNic: s.customerNic && s.customerNic !== '-' ? s.customerNic : '',
    soldBy: s.staffName || s.cashierName || '',
    payments,
    discount,
    discountLabel: s.discountPercent ? `Discount (${s.discountPercent}%):` : 'Discount:',
    grandTotal,
    headOffice: true,
  };
}
