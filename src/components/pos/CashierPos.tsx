import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useT } from '../../i18n';
import {
  Barcode,
  Printer,
  Smartphone,
  DollarSign,
  CreditCard,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Clock,
  ShoppingBag,
  PackageSearch,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { db, collection, addDoc, updateDoc, deleteDoc, doc, runTransaction } from '../../services/firebase';
import { useInventory, useMainSales, useStaffProfiles } from '../../services/liveData';
import { companyCommissionPercent, companyOwnStockFeePercent, companyPaybackDays, useFinanceCompanies, type FinanceCompany } from '../../services/financeCompanies';
import type { InventoryItem, MainShopSale } from '../../types';
import { formatLKR, playSound, normalizeMainShopSale, cleanForFirestore, isSoldStatus, roundCurrency } from '../../utils';
import { localDateStr, shiftDay, useToday } from '../../utils/dates';
import { LESI_PAY, isCompanyStock, isLesiPay } from '../../utils/profit';
import { CameraScannerModal } from '../common/CameraScannerModal';
import { StatCard } from '../common/StatCard';
import { BranchInvoiceModal } from '../branch/BranchInvoice';
import { mainSaleInvoiceModel } from './posInvoiceModel';

interface CashierPosProps {
  branchName?: string;
  cashierName?: string;
}

interface BillLineItem {
  tempId: string;
  imei: string;
  imei2?: string;
  model: string;
  storage?: string;
  color?: string;
  mrp: number;
  buyPrice: number;
  warranty: string;
  inventoryDocId?: string;
  /** The finance company supplied this phone, so we earn its commission instead of price - cost */
  companySupplied: boolean;
  /** Commission % typed for this phone; null follows the company's normal rate */
  commissionPercent: number | null;
  isNonInventory: boolean;
}

const TENURE_MONTH_CHOICES = [3, 6, 9, 12, 15, 18, 24] as const;

/** The bill's warranty choice for the warranty set on the stock item (12 months when not set). */
const warrantyLabelFor = (months?: number): string => {
  if (months === undefined) return '1 Year Company';
  if (months === 0) return 'No Warranty';
  if (months === 24) return '2 Years Company';
  if (months === 12) return '1 Year Company';
  if (months === 6) return '6 Months Company';
  if (months === 3) return '3 Months Warranty';
  if (months === 1) return '1 Month Checking';
  return months % 12 === 0 ? `${months / 12} Years Company` : `${months} Months Company`;
};

const WARRANTY_OPTIONS = [
  '1 Year Company',
  '6 Months Company',
  '3 Months Warranty',
  '2 Years Company',
  '1 Year Shop Warranty',
  '1 Month Checking',
  '7 Days Checking',
  'No Warranty',
] as const;

export const CashierPos: React.FC<CashierPosProps> = ({
  branchName = 'PERIYAPALAM, SERUNUWARA',
  cashierName = 'Head Office Cashier',
}) => {
  const t = useT();
  // Inventory, Sales, Staff & Finance Companies State
  const inventoryList = useInventory();
  const mainSales = useMainSales();
  const staffProfiles = useStaffProfiles();
  const staffList = useMemo(() => staffProfiles.filter((p) => p.active !== false), [staffProfiles]);
  const allSaleModes = useFinanceCompanies();
  const today = useToday();
  const todaySales = useMemo(() => mainSales.filter((sale) => sale.date === today), [mainSales, today]);

  // Top IMEI Entry Bar + Searchable Stock
  const [imeiInput, setImeiInput] = useState('');
  const [stockSearchQuery, setStockSearchQuery] = useState('');
  const [isStockDropdownOpen, setIsStockDropdownOpen] = useState(false);
  const [imeiNotice, setImeiNotice] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  // Added Phone(s) on the Current Bill (dropped down below after Enter / Add / Scan!)
  const [billItems, setBillItems] = useState<BillLineItem[]>([]);

  // Form State (Exact Order: SP Number -> NIC -> Name -> Mobile -> Sale Mode -> Pricing)
  const [invoiceNo, setInvoiceNo] = useState('');
  const [spNumber, setSpNumber] = useState('');
  const [customerNic, setCustomerNic] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');

  const [saleType, setSaleType] = useState<string>('Cash Sale');
  const [hasTenure, setHasTenure] = useState(false);
  const [tenureMonths, setTenureMonths] = useState<number>(12);
  const [monthlyRental, setMonthlyRental] = useState<number>(0);

  const [staffName, setStaffName] = useState(() => {
    try {
      return localStorage.getItem('methmi_last_pos_staff') || '';
    } catch {
      return '';
    }
  });
  // Staff are picked from the Staff list only (for the monthly targets)
  const staffSuggestions = useMemo(() => {
    const names = Array.from(new Set(staffList.map((p) => p.name.trim()).filter(Boolean))).sort();
    return names.length ? names : [cashierName].filter(Boolean);
  }, [staffList, cashierName]);
  useEffect(() => {
    if (staffSuggestions.length && !staffSuggestions.includes(staffName)) setStaffName('');
  }, [staffSuggestions, staffName]);
  const [paymentMethod, setPaymentMethod] = useState<string>('Cash');
  const [downPayment, setDownPayment] = useState<number>(0);
  // Discount on a cash / online / QR sale: an amount or a % of the MRP
  const [discountMode, setDiscountMode] = useState<'amount' | 'percent'>('amount');
  const [discountValue, setDiscountValue] = useState<number>(0);
  const [docFee, setDocFee] = useState<number>(0);
  const [cashReceived, setCashReceived] = useState<number>(0);
  const [isCashReceivedManual, setIsCashReceivedManual] = useState(false);
  const [remarks, setRemarks] = useState('');

  // Add Finance Company Modal State
  const [isAddCompanyOpen, setIsAddCompanyOpen] = useState(false);
  const [newCompanyName, setNewCompanyName] = useState('');
  const [newCompanyTenure, setNewCompanyTenure] = useState(true);
  const [newCompanyDocFee, setNewCompanyDocFee] = useState<number>(0);
  const [newCompanyCommission, setNewCompanyCommission] = useState<number>(0);
  const [newCompanyPayback, setNewCompanyPayback] = useState<number>(0);
  const [newCompanyOwnFee, setNewCompanyOwnFee] = useState<number>(0);
  const [editingCompany, setEditingCompany] = useState<FinanceCompany | null>(null);
  const [isSavingCompany, setIsSavingCompany] = useState(false);

  // Modals
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [selectedSaleForPrint, setSelectedSaleForPrint] = useState<MainShopSale | null>(null);
  // The bill window (same design as the branch bills: preview, Share / Download PDF, Print)
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const invoiceModelForPrint = useMemo(() => (selectedSaleForPrint ? mainSaleInvoiceModel(selectedSaleForPrint) : null), [selectedSaleForPrint]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const generateInvoiceNo = () => {
    for (;;) {
      const candidate = `INV-${Math.floor(100000 + Math.random() * 900000)}`;
      if (!mainSales.some((s) => s.invoiceNumber === candidate)) return candidate;
    }
  };

  useEffect(() => {
    setInvoiceNo(generateInvoiceNo());
  }, []);

  const modeRate = companyCommissionPercent(allSaleModes, saleType);
  const lineRate = (item: BillLineItem) => item.commissionPercent ?? modeRate;

  // Searchable Available Stock
  const availableStock = useMemo(
    () => inventoryList.filter((i) => i.status === 'Available' || i.status === 'Allocated'),
    [inventoryList]
  );

  const filteredStock = useMemo(() => {
    const q = stockSearchQuery.trim().toLowerCase();
    if (!q) return availableStock.slice(0, 40);
    return availableStock
      .filter(
        (i) =>
          i.model.toLowerCase().includes(q) ||
          i.brand.toLowerCase().includes(q) ||
          i.storage.toLowerCase().includes(q) ||
          i.imei.toLowerCase().includes(q) ||
          (i.imei2 && i.imei2.toLowerCase().includes(q)) ||
          i.currentLocation.toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [availableStock, stockSearchQuery]);

  // Add an inventory item or manual/company IMEI directly onto the bill below & clear top box!
  const addItemToBill = useCallback(
    (item: InventoryItem | null, fallbackImei: string) => {
      const targetImei = item ? item.imei : fallbackImei.trim();
      if (!targetImei) return;

      if (billItems.some((b) => b.imei === targetImei)) {
        playSound('error');
        setImeiNotice({ type: 'error', text: t('IMEI {0} is already added to this bill.', targetImei) });
        setImeiInput('');
        return;
      }

      const displayLabel = item
        ? [item.brand, item.model, item.storage].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
        : '';

      const lesiStock = isCompanyStock(item);
      // A Lesi Pay phone from our stock list: the sale becomes a Lesi Pay sale and the price is typed now
      if (lesiStock && !isLesiPay(saleType)) handleSaleModeChange(LESI_PAY);

      const newLine: BillLineItem = {
        tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        imei: targetImei,
        imei2: item?.imei2 || '',
        model: displayLabel,
        storage: item?.storage || '',
        color: item?.color || '',
        mrp: item?.mrp || 0,
        buyPrice: item?.buyPrice || 0,
        warranty: warrantyLabelFor(item?.warrantyMonths),
        inventoryDocId: item?.id,
        // Phones the company supplied have no buying cost of ours
        companySupplied: item ? lesiStock : modeRate > 0,
        commissionPercent: null,
        isNonInventory: !item,
      };

      setBillItems((prev) => [...prev, newLine]);
      setImeiInput('');
      setStockSearchQuery('');
      setIsStockDropdownOpen(false);

      if (!item) {
        setImeiNotice({
          type: 'info',
          text: t('IMEI {0} is not in our stock. Enter its model and price below.', targetImei),
        });
      } else if (lesiStock) {
        setImeiNotice({ type: 'info', text: t('Lesi Pay phone. Enter the price and the down payment from the activation.') });
      } else {
        setImeiNotice(null);
      }

      playSound('beep');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [billItems, modeRate, saleType]
  );

  // Phone supplied by Dialog: not in our stock, so only the model and MRP are needed
  const handleAddLesiPayPhone = () => {
    handleSaleModeChange(LESI_PAY);
    setBillItems((prev) => [
      ...prev,
      {
        tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        imei: '',
        model: '',
        mrp: 0,
        buyPrice: 0,
        warranty: '1 Year Company',
        companySupplied: true,
        commissionPercent: null,
        isNonInventory: true,
      },
    ]);
    setImeiNotice(null);
    playSound('beep');
  };

  // Explicit Add / Enter / Camera Scan lookup handler
  const handleAddOrLookupImei = useCallback(
    (rawCode?: string) => {
      const cleanImei = (rawCode ?? imeiInput).trim();
      if (!cleanImei) return;
      setImeiNotice(null);

      // Search local inventory first (matches IMEI 1 or IMEI 2)
      const item = inventoryList.find((i) => i.imei === cleanImei || i.imei2 === cleanImei) || null;

      if (item && isSoldStatus(item.status)) {
        playSound('error');
        setImeiNotice({
          type: 'error',
          text: t('IMEI {0} ({1}) is already sold.', cleanImei, item.model),
        });
        return;
      }

      addItemToBill(item, cleanImei);
    },
    [imeiInput, inventoryList, addItemToBill]
  );

  const handleSaleModeChange = (modeName: string) => {
    setSaleType(modeName);
    const cfg = allSaleModes.find((m) => m.name === modeName);
    const autoTenure = cfg ? cfg.useTenure : false;
    setHasTenure(autoTenure);
    if (cfg && cfg.defaultDocFee > 0) {
      setDocFee(cfg.defaultDocFee);
    } else if (!autoTenure) {
      setDocFee(0);
    }

    if (modeName === 'Cash Sale') setPaymentMethod('Cash');
    else if (modeName === 'Credit Card') setPaymentMethod('Card');
    else if (modeName === 'Online Payment') setPaymentMethod('Bank Transfer');
    else setPaymentMethod(modeName);

    // Phones that are not ours follow the new company's commission, if it pays one
    const rate = companyCommissionPercent(allSaleModes, modeName);
    setBillItems((prev) =>
      prev.map((it) => (it.isNonInventory ? { ...it, companySupplied: rate > 0, commissionPercent: null } : it))
    );
  };

  const handleStaffChange = (name: string) => {
    setStaffName(name);
  };

  // Saves a new company, or new fee / commission settings for an existing one
  const handleSaveCustomCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = (editingCompany?.name ?? newCompanyName).trim();
    if (!clean) return;
    if (!editingCompany && allSaleModes.some((m) => m.name.toLowerCase() === clean.toLowerCase())) {
      alert(t('This company already exists.'));
      return;
    }

    setIsSavingCompany(true);
    try {
      const settings = {
        name: clean,
        useTenure: newCompanyTenure,
        defaultDocFee: Number(newCompanyDocFee) || 0,
        commissionPercent: Number(newCompanyCommission) || 0,
        paybackDays: Number(newCompanyPayback) || 0,
        ownStockFeePercent: Number(newCompanyOwnFee) || 0,
      };
      if (editingCompany?.docId) {
        await updateDoc(doc(db, 'pos_finance_companies', editingCompany.docId), settings);
      } else {
        await addDoc(collection(db, 'pos_finance_companies'), { ...settings, createdAt: Date.now() });
      }
      playSound('success');
      if (!editingCompany) {
        setSaleType(clean);
        setPaymentMethod(clean);
        setHasTenure(newCompanyTenure);
        setDocFee(settings.defaultDocFee);
        setBillItems((prev) =>
          prev.map((it) => (it.isNonInventory ? { ...it, companySupplied: settings.commissionPercent > 0, commissionPercent: null } : it))
        );
        setIsAddCompanyOpen(false);
      }
      openCompanyForm(null);
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    } finally {
      setIsSavingCompany(false);
    }
  };

  const openCompanyForm = (company: FinanceCompany | null) => {
    setEditingCompany(company);
    setNewCompanyName(company?.name ?? '');
    setNewCompanyTenure(company?.useTenure ?? true);
    setNewCompanyDocFee(company?.defaultDocFee ?? 0);
    setNewCompanyCommission(company?.commissionPercent ?? 0);
    setNewCompanyPayback(company?.paybackDays ?? 0);
    setNewCompanyOwnFee(company?.ownStockFeePercent ?? 0);
  };

  const handleDeleteCustomCompany = async (company: FinanceCompany) => {
    if (!company.docId || !window.confirm(t('Remove "{0}" from finance companies?', company.name))) return;
    try {
      await deleteDoc(doc(db, 'pos_finance_companies', company.docId));
      if (saleType === company.name) handleSaleModeChange('Cash Sale');
    } catch (err) {
      alert(t('Delete failed: {0}', String(err)));
    }
  };

  // Calculations aggregated from Bill Items
  const mrpTotal = useMemo(() => billItems.reduce((sum, item) => sum + (Number(item.mrp) || 0), 0), [billItems]);
  const buyTotal = useMemo(
    () => billItems.reduce((sum, item) => sum + (item.companySupplied ? 0 : Number(item.buyPrice) || 0), 0),
    [billItems]
  );

  const isFinanceOrInstallment = saleType !== 'Cash Sale' || hasTenure || downPayment > 0 || docFee > 0;
  // Installment scheme = a finance company that works with months (Lesi Pay, Fintrex, KOKO, PayEasy...)
  const installmentCompanies = allSaleModes.filter((m) => m.useTenure);
  const isInstallment = !!allSaleModes.find((m) => m.name === saleType)?.useTenure;
  const cashKind = saleType === 'Online Payment' ? 'online' : saleType === 'Cash Sale' ? (paymentMethod === 'QR' ? 'qr' : 'cash') : '';
  const pickCash = (kind: 'cash' | 'online' | 'qr') => {
    handleSaleModeChange(kind === 'online' ? 'Online Payment' : 'Cash Sale');
    if (kind === 'qr') setPaymentMethod('QR');
    setDownPayment(0);
    setDocFee(0);
    setSpNumber('');
  };
  const pickCompany = (name: string) => {
    handleSaleModeChange(name);
    setHasTenure(true);
  };
  const discountAmount = isInstallment
    ? 0
    : roundCurrency(
        Math.min(mrpTotal, Math.max(0, discountMode === 'percent' ? mrpTotal * (Math.min(100, discountValue) / 100) : discountValue))
      );
  const netTotal = roundCurrency(mrpTotal - discountAmount);
  const autoAmountReceived = isFinanceOrInstallment ? downPayment + docFee : netTotal;
  const effectiveAmountReceived = isCashReceivedManual ? cashReceived : autoAmountReceived;
  const financedBalance = Math.max(0, mrpTotal - downPayment);
  // Our own phones on a finance plan: the company keeps a % of MRP and pays the rest after N days
  const ownStockValue = billItems.reduce((sum, b) => sum + (b.companySupplied ? 0 : Number(b.mrp) || 0), 0);
  const paybackDays = companyPaybackDays(allSaleModes, saleType);
  const ownStockFee = roundCurrency(ownStockValue * (companyOwnStockFeePercent(allSaleModes, saleType) / 100));
  const companyDue = paybackDays > 0 ? roundCurrency(Math.max(0, ownStockValue - (downPayment || 0) - ownStockFee)) : 0;
  const changeDue = isFinanceOrInstallment ? 0 : Math.max(0, roundCurrency(effectiveAmountReceived - netTotal));
  // Share the discount over the phones by price, so each line's selling price is right
  const lineDiscount = (mrp: number, index: number) => {
    if (discountAmount <= 0 || mrpTotal <= 0) return 0;
    if (index === billItems.length - 1) {
      const before = billItems.slice(0, -1).reduce((s, b) => s + roundCurrency(discountAmount * ((Number(b.mrp) || 0) / mrpTotal)), 0);
      return roundCurrency(discountAmount - before);
    }
    return roundCurrency(discountAmount * ((Number(mrp) || 0) / mrpTotal));
  };

  // Update individual bill item field cleanly
  const updateBillItem = (tempId: string, patch: Partial<BillLineItem>) => {
    setBillItems((prev) => prev.map((it) => (it.tempId === tempId ? { ...it, ...patch } : it)));
  };

  const removeBillItem = (tempId: string) => {
    setBillItems((prev) => prev.filter((it) => it.tempId !== tempId));
    playSound('beep');
  };

  // Submit Sale & Print Bill
  const handleCompleteSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (billItems.length === 0) {
      setImeiNotice({
        type: 'error',
        text: t('Add a phone to the bill first.'),
      });
      playSound('error');
      return;
    }

    if (billItems.some((it) => !it.model.trim() || !(it.mrp > 0))) {
      alert(t('Please enter the model and price of every phone on the bill.'));
      return;
    }
    if (billItems.some((it) => !it.imei.trim() && !it.companySupplied)) {
      alert(t('Please enter the IMEI of every phone on the bill.'));
      return;
    }
    const typedImeis = billItems.map((it) => it.imei.trim()).filter(Boolean);
    if (new Set(typedImeis).size !== typedImeis.length) {
      alert(t('The same IMEI is on this bill twice.'));
      return;
    }
    const inStock = billItems.find((it) => !it.inventoryDocId && it.imei.trim() && inventoryList.some((i) => i.imei === it.imei.trim()));
    if (inStock) {
      alert(t('IMEI {0} is in our stock. Remove this line and add the phone from stock instead.', inStock.imei));
      return;
    }
    const soldBefore = billItems.find((it) => it.imei.trim() && mainSales.some((s) => s.items.some((i) => i.imei === it.imei.trim())));
    if (soldBefore && !window.confirm(t('IMEI {0} is already on an earlier bill. Sell it again?', soldBefore.imei))) return;
    if ((isInstallment && !customerName.trim()) || !customerPhone.trim()) {
      alert(t('Please enter the customer name and phone number.'));
      return;
    }

    setIsSubmitting(true);
    try {
      const now = new Date();
      const dateStr = localDateStr(now);
      const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const nowMs = Date.now();
      const cleanSp = spNumber.trim();
      const primary = billItems[0];

      const newSalePayload = cleanForFirestore({
        invoiceNumber: invoiceNo,
        invoiceNo: invoiceNo,
        spNumber: cleanSp || invoiceNo,
        saleType: saleType,
        source: 'Cashier POS',
        customerName: customerName.trim() || 'Cash Customer',
        custName: customerName.trim() || 'Cash Customer',
        customerNic: customerNic.trim(),
        custNic: customerNic.trim() || '-',
        customerPhone: customerPhone.trim(),
        custPhone: customerPhone.trim(),
        imei: primary.imei,
        model: billItems.length > 1 ? `${primary.model} (+${billItems.length - 1})` : primary.model,
        storage: primary.storage || '',
        warranty: primary.warranty,
        companySupplied: billItems.some((b) => b.companySupplied),
        isNonInventory: billItems.every((b) => b.isNonInventory),
        mrp: mrpTotal,
        sellingPrice: netTotal,
        buyPrice: buyTotal,
        discount: discountAmount,
        ...(discountAmount > 0 && discountMode === 'percent' ? { discountPercent: discountValue } : {}),
        items: billItems.map((b, i) => ({
          imei: b.imei.trim(),
          imei2: b.imei2 || '',
          model: b.model.trim(),
          storage: b.storage || '',
          color: b.color || '',
          warranty: b.warranty,
          mrp: b.mrp,
          buyPrice: b.companySupplied ? 0 : b.buyPrice,
          companySupplied: b.companySupplied,
          commissionPercent: b.companySupplied ? lineRate(b) : undefined,
          discount: lineDiscount(b.mrp, i),
          finalPrice: roundCurrency((Number(b.mrp) || 0) - lineDiscount(b.mrp, i)),
          inventoryDocId: b.inventoryDocId || '',
        })),
        paymentMethod: paymentMethod,
        totalMrp: mrpTotal,
        totalDiscount: discountAmount,
        netTotal: netTotal,
        downPayment: downPayment || 0,
        docFee: docFee || 0,
        tenureMonths: hasTenure ? tenureMonths : null,
        monthlyRental: hasTenure && monthlyRental > 0 ? monthlyRental : null,
        cashPaid: effectiveAmountReceived,
        amountReceived: effectiveAmountReceived,
        changeAmount: changeDue,
        changeGiven: changeDue,
        cashierName: staffName.trim() || cashierName,
        staffName: staffName.trim() || cashierName,
        // No per-sale staff fee any more: staff work to a monthly target
        staffFee: 0,
        staffFeeSet: true,
        ...(companyDue > 0
          ? { companyDue, companyDueDate: shiftDay(dateStr, paybackDays), companyDueReceived: false }
          : {}),
        ...(ownStockFee > 0 ? { companyFee: ownStockFee } : {}),
        branch: branchName,
        time: timeStr,
        timestamp: nowMs,
        createdAt: nowMs,
        date: dateStr,
        notes: remarks.trim(),
      });

      // Save the bill and mark its phones as sold together. If another till sold one of them
      // a moment ago, nothing is saved.
      const saleRef = doc(collection(db, 'main_shop_sales'));
      await runTransaction(db, async (tx) => {
        const stockLines = billItems.filter((b) => b.inventoryDocId);
        const refs = stockLines.map((b) => doc(db, 'inventory', b.inventoryDocId!));
        const snaps = await Promise.all(refs.map((ref) => tx.get(ref)));
        snaps.forEach((snap, i) => {
          if (!snap.exists() || isSoldStatus(String(snap.data()?.status || ''))) {
            throw new Error(t('IMEI {0} is already sold.', stockLines[i].imei));
          }
        });
        tx.set(saleRef, newSalePayload);
        refs.forEach((ref, i) =>
          tx.update(ref, {
            status: 'Sold',
            soldAt: nowMs,
            soldDate: dateStr,
            soldPrice: stockLines[i].mrp,
            soldType: saleType,
            saleDocId: saleRef.id,
          })
        );
      });
      const fullSaleRecord: MainShopSale = normalizeMainShopSale(saleRef.id, newSalePayload);
      try {
        localStorage.setItem('methmi_last_pos_staff', staffName.trim());
      } catch {
        // Not saved on this device; the list still has the name
      }

      playSound('success');
      setSuccessBanner(t('Sale saved. Bill {0}', invoiceNo));
      setSelectedSaleForPrint(fullSaleRecord);
      setInvoiceOpen(true);

      // Reset form
      setBillItems([]);
      setImeiInput('');
      setSpNumber('');
      setImeiNotice(null);
      setCustomerName('');
      setCustomerPhone('');
      setCustomerNic('');
      setDownPayment(0);
      setDiscountValue(0);
      const currentMode = allSaleModes.find((m) => m.name === saleType);
      setDocFee(currentMode?.defaultDocFee || 0);
      setMonthlyRental(0);
      setCashReceived(0);
      setIsCashReceivedManual(false);
      setRemarks('');
      setInvoiceNo(generateInvoiceNo());
      setTimeout(() => setSuccessBanner(null), 5000);
    } catch (err: unknown) {
      console.error('Sale transaction error:', err);
      alert(t('The sale was not saved: {0}', err instanceof Error ? err.message : String(err)));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Summary Metrics for Today
  const phonesSoldToday = todaySales.reduce((acc, s) => acc + Math.max(1, s.items.length), 0);
  const salesValueToday = todaySales.reduce((acc, s) => acc + (s.netTotal || 0), 0);
  // Cash actually taken at the counter: the full price on cash sales, only down payment + doc fee on finance sales
  const isCashOrCard = (s: MainShopSale) => ['Cash', 'Card', 'Credit Card', 'Bank Transfer', 'Online Payment', 'QR'].includes(s.paymentMethod);
  const isFinanced = (s: MainShopSale) => !isCashOrCard(s) || Boolean(s.downPayment || s.tenureMonths);
  const cashToday = todaySales.reduce((acc, s) => {
    if (isFinanced(s)) return acc + (s.downPayment || 0) + (s.docFee || 0);
    return s.paymentMethod === 'Cash' ? acc + Math.min(s.cashPaid || 0, (s.netTotal || 0) + (s.docFee || 0)) : acc;
  }, 0);
  const cardBankToday = todaySales.reduce((acc, s) => acc + (!isFinanced(s) && s.paymentMethod !== 'Cash' ? s.netTotal || 0 : 0), 0);
  const financedToday = todaySales.reduce((acc, s) => acc + (isFinanced(s) ? Math.max(0, (s.netTotal || 0) - (s.downPayment || 0)) : 0), 0);

  return (
    <div className="space-y-6">
      <div className="space-y-6 print:hidden">
        {/* Shift Sales Counters / KPI */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatCard icon={Smartphone} label={t('Phones sold today')} value={phonesSoldToday} note={t('Value {0}', formatLKR(salesValueToday))} tone="info" />
          <StatCard icon={DollarSign} label={t('Cash in hand today')} value={formatLKR(cashToday)} note={t('Cash sales + down payments + doc fees')} tone="good" />
          <StatCard icon={CreditCard} label={t('Card and bank today')} value={formatLKR(cardBankToday)} />
          <StatCard icon={ShoppingBag} label={t('Financed today')} value={formatLKR(financedToday)} note={t('To be paid by finance companies')} />
        </div>

        {successBanner && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl flex items-center justify-between text-sm animate-fade-in">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              <span className="font-semibold">{successBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setInvoiceOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1 bg-emerald-600 text-white rounded-lg text-xs font-bold hover:bg-emerald-700 transition"
            >
              <Printer className="w-4 h-4" />
              <span>{t('Print bill')}</span>
            </button>
          </div>
        )}

        {/* Main POS Interface Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Side: Scan & Customer Form (8 cols) */}
          <div className="lg:col-span-8 glass-panel p-6 rounded-3xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Barcode className="w-5 h-5 text-red-600" />
                  <span>{t('New sale')}</span>
                </h2>
                <p className="text-xs text-slate-500">{t('Add the phone, fill in the customer, then save and print the bill')}</p>
              </div>
              <div className="text-right">
                <span className="whitespace-nowrap text-xs font-mono font-bold text-red-600 bg-red-50 border border-red-200 px-2.5 py-1 rounded-lg">
                  {invoiceNo}
                </span>
              </div>
            </div>

            {/* Step 1: IMEI 1 Entry Bar + Explicit Add + Search Stock */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wide">{t('1. Add a phone')}</label>

                <button
                  type="button"
                  onClick={handleAddLesiPayPhone}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-3 py-1.5 rounded-xl transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t('Dialog Lesi Pay phone (not in our stock)')}</span>
                </button>
              </div>

              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                <input
                  type="text"
                  value={imeiInput}
                  onChange={(e) => setImeiInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddOrLookupImei(imeiInput);
                    }
                  }}
                  placeholder={t('Scan or type the IMEI, then press Enter')}
                  className="basis-full sm:basis-auto flex-1 px-3 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-mono font-medium focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                />

                <button
                  type="button"
                  onClick={() => handleAddOrLookupImei(imeiInput)}
                  disabled={!imeiInput.trim()}
                  className="flex items-center gap-1 px-4 py-2.5 bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition shadow-sm"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t('Add')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsScannerOpen(true)}
                  className="flex items-center gap-1.5 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition shadow-sm"
                >
                  <Barcode className="w-4 h-4 text-red-400" />
                  <span>{t('Scan with camera')}</span>
                </button>
              </div>

              {/* Searchable Available Stock Selector */}
              <div className="relative">
                <div className="relative">
                  <PackageSearch className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={stockSearchQuery}
                    onFocus={() => setIsStockDropdownOpen(true)}
                    onBlur={() => setTimeout(() => setIsStockDropdownOpen(false), 180)}
                    onChange={(e) => {
                      setStockSearchQuery(e.target.value);
                      setIsStockDropdownOpen(true);
                    }}
                    placeholder={t('Or pick from stock ({0} phones available)', availableStock.length)}
                    className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:outline-none focus:bg-white focus:ring-2 focus:ring-red-500/30"
                  />
                </div>

                {isStockDropdownOpen && (
                  <div className="absolute z-30 left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-white border border-slate-200 rounded-2xl shadow-xl divide-y divide-slate-100">
                    {filteredStock.length === 0 ? (
                      <div className="p-3 text-xs text-slate-400 text-center">{t('No matching phones in stock.')}</div>
                    ) : (
                      filteredStock.map((i) => (
                        <button
                          key={i.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            addItemToBill(i, i.imei);
                          }}
                          className="w-full text-left px-3 py-2 hover:bg-red-50/70 transition flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">
                              {i.brand} {i.model} {i.storage ? `(${i.storage})` : ''}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500">{t('IMEI: {0} {1}', i.imei, i.currentLocation ? `• ${i.currentLocation}` : '')}
                            </div>
                          </div>
                          <span className="font-bold text-red-600 shrink-0">{formatLKR(i.mrp)}</span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {imeiNotice && (
                <div
                  className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
                    imeiNotice.type === 'error'
                      ? 'bg-red-50 border-red-200 text-red-700'
                      : 'bg-blue-50 border-blue-200 text-blue-800'
                  }`}
                >
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 ${imeiNotice.type === 'error' ? 'text-red-600' : 'text-blue-600'}`}
                  />
                  <span>{imeiNotice.text}</span>
                </div>
              )}
            </div>

            {/* Main Checkout Form */}
            <form onSubmit={handleCompleteSale} className="space-y-4 pt-1">
              {/* Added Phones on Current Bill */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 uppercase tracking-wide">{t('2. Phones on this bill ({0})', billItems.length)}</span>
                  {billItems.length > 0 && (
                    <span className="text-xs font-bold text-emerald-700">{t('Total MRP: {0}', formatLKR(mrpTotal))}
                    </span>
                  )}
                </div>

                {billItems.length === 0 ? (
                  <div className="p-4 border-2 border-dashed border-slate-200 rounded-2xl text-center text-xs text-slate-400">{t('No phone added yet.')}</div>
                ) : (
                  <div className="space-y-2.5">
                    {billItems.map((item, idx) => (
                      <div
                        key={item.tempId}
                        className="p-3.5 bg-emerald-50/50 border border-emerald-200 rounded-2xl space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="w-5 h-5 rounded-full bg-slate-900 text-white font-bold flex items-center justify-center text-[11px]">
                              {idx + 1}
                            </span>
                            {item.isNonInventory ? (
                              <input
                                type="text"
                                value={item.imei}
                                onChange={(e) => updateBillItem(item.tempId, { imei: e.target.value.trim() })}
                                placeholder={item.companySupplied ? t('IMEI (optional)') : t('IMEI *')}
                                aria-label={t('IMEI')}
                                className="w-44 px-2 py-1 bg-white border border-slate-300 rounded-lg font-mono font-bold text-slate-900"
                              />
                            ) : (
                              <span className="font-mono font-bold text-slate-900">{t('IMEI: {0}', item.imei)}</span>
                            )}
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                item.isNonInventory
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {item.companySupplied ? t('Supplied by the company') : item.isNonInventory ? t('Not in our stock') : t('Our stock')}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeBillItem(item.tempId)}
                            className="p-1 text-slate-400 hover:text-rose-600 rounded-lg transition"
                            title={t('Remove this phone')}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                          <div className="md:col-span-6">
                            <label className="text-[11px] font-semibold text-slate-600 block mb-0.5">{t('Model and storage *')}</label>
                            <input
                              type="text"
                              required
                              value={item.model}
                              onChange={(e) => updateBillItem(item.tempId, { model: e.target.value })}
                              placeholder="e.g. Vivo Y05 128"
                              className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-red-500"
                            />
                          </div>

                          <div className="md:col-span-3">
                            <label className="text-[11px] font-semibold text-slate-600 block mb-0.5">{t('Warranty')}</label>
                            <select
                              value={item.warranty}
                              onChange={(e) => updateBillItem(item.tempId, { warranty: e.target.value })}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-red-500"
                            >
                              {Array.from(new Set<string>([item.warranty, ...WARRANTY_OPTIONS])).map((w) => (
                                <option key={w} value={w}>
                                  {w}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="md:col-span-3">
                            <label className="text-[11px] font-semibold text-slate-600 block mb-0.5">{t('Price (MRP) *')}</label>
                            <input
                              type="number"
                              required
                              value={item.mrp || ''}
                              onChange={(e) => updateBillItem(item.tempId, { mrp: parseFloat(e.target.value) || 0 })}
                              placeholder="0.00"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-sm font-bold text-red-700 focus:outline-none focus:ring-2 focus:ring-red-500"
                            />
                          </div>
                        </div>

                        {(item.isNonInventory || item.companySupplied) && (
                          <div className="flex flex-wrap items-end gap-2.5 pt-2 border-t border-emerald-200/70 text-[11px]">
                            <label>
                              <span className="font-semibold text-slate-600 block mb-0.5">{t('We earn from')}</span>
                              <select
                                value={item.companySupplied ? 'commission' : 'cost'}
                                onChange={(e) => updateBillItem(item.tempId, { companySupplied: e.target.value === 'commission' })}
                                className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-medium"
                              >
                                <option value="commission">{t('Company commission')}</option>
                                <option value="cost">{t('Price - cost')}</option>
                              </select>
                            </label>
                            {item.companySupplied ? (
                              <label>
                                <span className="font-semibold text-slate-600 block mb-0.5">{t('Commission %')}</span>
                                <input
                                  type="number"
                                  step="0.1"
                                  min="0"
                                  value={lineRate(item) || ''}
                                  onChange={(e) => updateBillItem(item.tempId, { commissionPercent: parseFloat(e.target.value) || 0 })}
                                  className="w-24 px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-bold"
                                />
                              </label>
                            ) : (
                              <label>
                                <span className="font-semibold text-slate-600 block mb-0.5">{t('Cost price')}</span>
                                <input
                                  type="number"
                                  min="0"
                                  value={item.buyPrice || ''}
                                  onChange={(e) => updateBillItem(item.tempId, { buyPrice: parseFloat(e.target.value) || 0 })}
                                  className="w-32 px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-bold"
                                />
                              </label>
                            )}
                            <div className="py-1.5 text-xs font-bold text-emerald-800">
                              {item.companySupplied ? t('We earn {0}', formatLKR(roundCurrency(item.mrp * (lineRate(item) / 100)))) : item.buyPrice > 0 ? t('We earn {0}', formatLKR(item.mrp - item.buyPrice)) : t('Enter the cost to count the profit')}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 3. How is it sold: cash (cash / online / QR) or an installment scheme */}
              <div className="text-xs font-bold text-slate-700 uppercase tracking-wide pt-1">{t('3. How is it sold?')}</div>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-500 w-24">{t('Cash sale')}</span>
                  {([
                    ['cash', t('Cash')],
                    ['online', t('Online transfer')],
                    ['qr', t('QR')],
                  ] as const).map(([kind, label]) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => pickCash(kind)}
                      aria-pressed={cashKind === kind}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition ${
                        cashKind === kind ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >{label}</button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-500 w-24">{t('Installment')}</span>
                  {installmentCompanies.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => pickCompany(m.name)}
                      aria-pressed={saleType === m.name}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition ${
                        saleType === m.name ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >{m.name}</button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      openCompanyForm(null);
                      setIsAddCompanyOpen(true);
                    }}
                    className="px-3 py-2 rounded-xl text-xs font-bold border border-dashed border-slate-300 text-slate-500 hover:bg-slate-50"
                  >{t('+ Add company / change commission...')}</button>
                </div>
              </div>

              {/* 4. Customer: an installment needs the SP number; a cash sale only the NIC and phone */}
              <div className="text-xs font-bold text-slate-700 uppercase tracking-wide pt-1">{t('4. Customer')}</div>
              <div className={`grid grid-cols-1 sm:grid-cols-2 ${isInstallment ? 'md:grid-cols-4' : 'md:grid-cols-3'} gap-3`}>
                {isInstallment && (
                  <div>
                    <label className="text-xs font-semibold text-slate-600 block mb-1">{t('SP number')}</label>
                    <input
                      type="text"
                      value={spNumber}
                      onChange={(e) => setSpNumber(e.target.value)}
                      placeholder="e.g. SP202611-113516"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono focus:outline-none focus:ring-2 focus:ring-red-500"
                    />
                  </div>
                )}

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Customer NIC')}</label>
                  <input
                    type="text"
                    value={customerNic}
                    onChange={(e) => setCustomerNic(e.target.value)}
                    placeholder="e.g. 199512345678"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Customer phone *')}</label>
                  <input
                    type="tel"
                    required
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="e.g. 0771234567"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">
                    {isInstallment ? t('Customer name *') : t('Customer name (optional)')}
                  </label>
                  <input
                    type="text"
                    required={isInstallment}
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="e.g. K. G. Nimal Perera"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>
              </div>

              {isInstallment && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-blue-50/60 border border-blue-200 rounded-2xl">
                  <div>
                    <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Months *')}</label>
                    <select
                      value={tenureMonths}
                      onChange={(e) => setTenureMonths(Number(e.target.value))}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-bold text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {TENURE_MONTH_CHOICES.map((m) => (
                        <option key={m} value={m}>
                          {t('{0} months', m)}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Monthly payment')}</label>
                    <input
                      type="number"
                      step="0.01"
                      value={monthlyRental || ''}
                      onChange={(e) => setMonthlyRental(parseFloat(e.target.value) || 0)}
                      placeholder={t('Optional')}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div className="sm:col-span-2 text-[11px] font-semibold text-blue-800">
                    {t('{0} • {1} months • Financed: {2}', saleType, tenureMonths, formatLKR(financedBalance))}
                  </div>
                </div>
              )}

              {/* Who sold it */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Staff member')}</label>
                  <select
                    required
                    value={staffName}
                    onChange={(e) => handleStaffChange(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                  >
                    <option value="">{t('Choose staff member')}</option>
                    {staffSuggestions.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Pricing Details: Selling Price (Total MRP) | Down Payment | Document Fees | Amount Received (DP + Doc Fee) */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-1">
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Price (MRP)')}</label>
                  <div className="px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-sm font-bold text-slate-900">
                    {formatLKR(mrpTotal)}
                  </div>
                </div>

                {!isInstallment && (
                  <div>
                    <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Discount')}</label>
                    <div className="flex">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={discountValue || ''}
                        onChange={(e) => setDiscountValue(parseFloat(e.target.value) || 0)}
                        placeholder="0"
                        aria-label={t('Discount')}
                        className="w-full min-w-0 px-3 py-2 bg-white border border-slate-300 rounded-l-xl text-sm font-semibold text-rose-700 focus:outline-none focus:ring-2 focus:ring-red-500"
                      />
                      {(['amount', 'percent'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setDiscountMode(m)}
                          aria-pressed={discountMode === m}
                          className={`px-2.5 text-xs font-bold border border-l-0 border-slate-300 last:rounded-r-xl ${
                            discountMode === m ? 'bg-slate-900 text-white' : 'bg-white text-slate-600'
                          }`}
                        >{m === 'amount' ? 'Rs.' : '%'}</button>
                      ))}
                    </div>
                    {discountAmount > 0 && (
                      <div className="text-[10px] text-rose-700 font-semibold mt-0.5">{t('Discount {0} • Net total {1}', formatLKR(discountAmount), formatLKR(netTotal))}</div>
                    )}
                  </div>
                )}

                {isInstallment && (<>
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Down payment')}</label>
                  <input
                    type="number"
                    value={downPayment || ''}
                    onChange={(e) => setDownPayment(parseFloat(e.target.value) || 0)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Document fee')}</label>
                  <input
                    type="number"
                    value={docFee || ''}
                    onChange={(e) => setDocFee(parseFloat(e.target.value) || 0)}
                    placeholder="e.g. 2600"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold text-amber-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                </>)}

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-600">{t('Amount received *')}</label>
                    {isCashReceivedManual && (
                      <button
                        type="button"
                        onClick={() => setIsCashReceivedManual(false)}
                        className="text-[10px] font-bold text-blue-600 hover:underline"
                      >{t('Automatic')}</button>
                    )}
                  </div>
                  <input
                    type="number"
                    value={effectiveAmountReceived || ''}
                    onChange={(e) => {
                      setIsCashReceivedManual(true);
                      setCashReceived(parseFloat(e.target.value) || 0);
                    }}
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-emerald-50/70 border border-emerald-300 rounded-xl text-sm font-bold text-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {isFinanceOrInstallment ? t('Down payment + doc fee: {0}', formatLKR(downPayment + docFee)) : changeDue > 0 ? t('Change to give: {0}', formatLKR(changeDue)) : t('Total = {0}', formatLKR(netTotal))}
                  </div>
                </div>
              </div>

              {companyDue > 0 && (
                <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-900 grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <div className="text-blue-700">{t('{0} keeps', saleType)}</div>
                    <div className="font-bold">{formatLKR(ownStockFee)}</div>
                  </div>
                  <div>
                    <div className="text-blue-700">{t('{0} pays us in {1} days', saleType, paybackDays)}</div>
                    <div className="font-bold">{formatLKR(companyDue)}</div>
                  </div>
                  <div>
                    <div className="text-blue-700">{t('Our profit on this bill')}</div>
                    <div className="font-bold">
                      {billItems.some((b) => !b.companySupplied && !(b.buyPrice > 0))
                        ? t('Enter the cost to count the profit')
                        : formatLKR(ownStockValue - ownStockFee - buyTotal)}
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Notes')}</label>
                <input
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder={t('Optional')}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>

              {/* Submit Button */}
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isSubmitting || billItems.length === 0}
                  className="w-full py-3.5 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-700 hover:to-red-800 disabled:opacity-50 text-white rounded-2xl font-bold text-base shadow-lg shadow-red-600/30 transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                >
                  {isSubmitting ? (
                    <>
                      <RefreshCw className="w-5 h-5 animate-spin" />
                      <span>{t('Saving...')}</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-5 h-5" />
                      <span>{t('Save sale and print bill ({0})', formatLKR(isInstallment ? mrpTotal : netTotal))}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>

          {/* Right Side: Shift Sales & Recent Receipts (4 cols) */}
          <div className="lg:col-span-4 glass-panel p-5 rounded-3xl space-y-4 flex flex-col h-full">
            <div className="flex items-center justify-between border-b border-slate-200/80 pb-2">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-red-600" />
                <span>{t("Today's bills ({0})", todaySales.length)}</span>
              </h3>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2.5 max-h-[560px] pr-1">
              {todaySales.length === 0 ? (
                <div className="text-center py-12 text-slate-400 text-xs">{t('No bills yet today.')}</div>
              ) : (
                todaySales.map((sale) => (
                  <div
                    key={sale.id}
                    className="p-3 bg-white/80 border border-slate-200/80 rounded-xl hover:border-red-300 transition shadow-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-bold text-red-600">{sale.invoiceNumber}</span>
                      <span className="text-[11px] text-slate-400">{sale.timestamp}</span>
                    </div>

                    <div className="text-xs font-semibold text-slate-800 truncate">{sale.customerName}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {sale.saleType || sale.paymentMethod}
                      {sale.tenureMonths ? ` • ${sale.tenureMonths}M` : ''}
                    </div>

                    <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-100">
                      <span className="font-bold text-slate-900">{formatLKR(sale.netTotal)}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSaleForPrint(sale);
                          setInvoiceOpen(true);
                        }}
                        className="flex items-center gap-1 px-2 py-1 bg-slate-100 hover:bg-red-50 hover:text-red-600 text-slate-700 rounded-md text-[11px] font-semibold transition"
                        title={t('Print bill')}
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>{t('Print')}</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Add / Manage Custom Finance Companies Modal */}
      {isAddCompanyOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm print:hidden"
          onClick={() => setIsAddCompanyOpen(false)}
        >
          <div
            className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">{editingCompany ? editingCompany.name : t('Add a finance company')}</h3>
              <button
                type="button"
                onClick={() => setIsAddCompanyOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCustomCompany} className="space-y-3 text-xs">
              <div className={editingCompany ? 'hidden' : undefined}>
                <label className="text-slate-700 font-semibold block mb-1">{t('Company name *')}</label>
                <input
                  type="text"
                  required
                  value={newCompanyName}
                  onChange={(e) => setNewCompanyName(e.target.value)}
                  placeholder="e.g. LOLC Finance / MintPay / HNB Solo"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>

              <div>
                <label className="text-slate-700 font-semibold block mb-1">{t('Commission they pay us (% of MRP)')}</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={newCompanyCommission || ''}
                  onChange={(e) => setNewCompanyCommission(parseFloat(e.target.value) || 0)}
                  placeholder="0"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold"
                />
                <p className="text-[11px] text-slate-500 mt-1">{t('Used for phones the company supplies. Bills already saved keep their old rate.')}</p>
              </div>

              <div>
                <label className="text-slate-700 font-semibold block mb-1">{t('Days until they pay us for our own phones')}</label>
                <input
                  type="number"
                  min="0"
                  value={newCompanyPayback || ''}
                  onChange={(e) => setNewCompanyPayback(parseInt(e.target.value) || 0)}
                  placeholder="0"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold"
                />
                <p className="text-[11px] text-slate-500 mt-1">{t('0 = not tracked. Dialog Lesi Pay is 14 days.')}</p>
              </div>

              <div>
                <label className="text-slate-700 font-semibold block mb-1">{t('They keep on our own phones (% of MRP)')}</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={newCompanyOwnFee || ''}
                  onChange={(e) => setNewCompanyOwnFee(parseFloat(e.target.value) || 0)}
                  placeholder="0"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold"
                />
                <p className="text-[11px] text-slate-500 mt-1">{t('Dialog Lesi Pay keeps 4%. Bills already saved keep their old amount.')}</p>
              </div>

              <div className="grid grid-cols-2 gap-3 items-center">
                <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer pt-3">
                  <input
                    type="checkbox"
                    checked={newCompanyTenure}
                    onChange={(e) => setNewCompanyTenure(e.target.checked)}
                    className="rounded border-slate-400 text-red-600 focus:ring-red-500"
                  />
                  <span>{t('Monthly installments')}</span>
                </label>

                <div>
                  <label className="text-slate-700 font-semibold block mb-1">{t('Document fee')}</label>
                  <input
                    type="number"
                    value={newCompanyDocFee || ''}
                    onChange={(e) => setNewCompanyDocFee(parseFloat(e.target.value) || 0)}
                    placeholder="0"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isSavingCompany || (!editingCompany && !newCompanyName.trim())}
                className="w-full py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold shadow-sm transition disabled:opacity-50"
              >
                {isSavingCompany ? t('Saving...') : editingCompany ? t('Save changes') : t('Add company')}
              </button>
            </form>

            <div className="pt-3 border-t border-slate-100 space-y-1.5 text-xs">
              <div className="flex items-center justify-between font-bold text-slate-700">
                <span>{t('All companies')}</span>
                {editingCompany && (
                  <button type="button" onClick={() => openCompanyForm(null)} className="text-blue-700 hover:underline">{t('+ Add a finance company')}</button>
                )}
              </div>
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {allSaleModes
                  .filter((c) => c.id !== 'cash')
                  .map((c) => (
                    <div key={c.id} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-900">{c.name}</span>
                        <div className="text-[11px] text-slate-500">{t('Commission {0}% · Doc fee {1}', c.commissionPercent, formatLKR(c.defaultDocFee))}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button type="button" onClick={() => openCompanyForm(c)} className="px-2 py-1 font-bold text-blue-700 hover:underline">{t('Change')}</button>
                        {c.isCustom && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCustomCompany(c)}
                            className="p-1 text-slate-400 hover:text-rose-600"
                            title={t('Remove company')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Barcode Camera Scanner Modal (Strict IMEI 1 Slit Scanner -> auto adds to bill!) */}
      <CameraScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={(code) => handleAddOrLookupImei(code)}
        title={t('Scan IMEI')}
        mode="imei1"
      />

      {invoiceOpen && invoiceModelForPrint && <BranchInvoiceModal model={invoiceModelForPrint} onClose={() => setInvoiceOpen(false)} />}
    </div>
  );
};
