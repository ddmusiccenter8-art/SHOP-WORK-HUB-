import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Barcode,
  Search,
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
  Building2,
} from 'lucide-react';
import {
  db,
  collection,
  query,
  where,
  getDocs,
  addDoc,
  updateDoc,
  doc,
  onSnapshot,
  limit,
} from '../../services/firebase';
import type { InventoryItem, MainShopSale, StaffProfile } from '../../types';
import { formatLKR, playSound, normalizeInventory, normalizeMainShopSale, cleanForFirestore } from '../../utils';
import { CameraScannerModal } from '../common/CameraScannerModal';
import { PrintableInvoice } from './PrintableInvoice';

interface CashierPosProps {
  branchName?: string;
  cashierName?: string;
}

export const SALE_MODE_OPTIONS = [
  'Cash Sale',
  'Dialog Lesi Pay',
  'Dialog Finance',
  'Fintrex Loan',
  'Dialog eZ Cash',
  'Helios',
  'Coco Payment',
  'PayEasy',
  'Credit Card',
  'Online Payment',
] as const;

export type SaleModeOption = (typeof SALE_MODE_OPTIONS)[number];

const DEFAULT_TENURE_MODES = new Set<SaleModeOption>([
  'Dialog Lesi Pay',
  'Dialog Finance',
  'Fintrex Loan',
  'Helios',
  'Coco Payment',
  'PayEasy',
]);

const TENURE_MONTH_CHOICES = [3, 6, 9, 12, 15, 18, 24] as const;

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
  // Inventory & Sales State
  const [inventoryList, setInventoryList] = useState<InventoryItem[]>([]);
  const [todaySales, setTodaySales] = useState<MainShopSale[]>([]);
  const [staffList, setStaffList] = useState<StaffProfile[]>([]);

  // Active verified inventory item + Stock search + Manual/Company override
  const [activeItem, setActiveItem] = useState<InventoryItem | null>(null);
  const [imeiInput, setImeiInput] = useState('');
  const [phoneModelInput, setPhoneModelInput] = useState('');
  const [companySupplied, setCompanySupplied] = useState(false);
  const [warranty, setWarranty] = useState<string>('1 Year Company');
  const [stockSearchQuery, setStockSearchQuery] = useState('');
  const [isStockDropdownOpen, setIsStockDropdownOpen] = useState(false);
  const [imeiNotice, setImeiNotice] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  // Form State
  const [invoiceNo, setInvoiceNo] = useState('');
  const [spNumber, setSpNumber] = useState('');
  const [saleType, setSaleType] = useState<SaleModeOption>('Cash Sale');
  const [hasTenure, setHasTenure] = useState(false);
  const [tenureMonths, setTenureMonths] = useState<number>(12);
  const [monthlyRental, setMonthlyRental] = useState<number>(0);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerNic, setCustomerNic] = useState('');
  const [staffName, setStaffName] = useState(cashierName);
  const [mrp, setMrp] = useState<number>(0);
  const [downPayment, setDownPayment] = useState<number>(0);
  const [docFee, setDocFee] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<string>('Cash');
  const [cashReceived, setCashReceived] = useState<number>(0);
  const [isCashReceivedManual, setIsCashReceivedManual] = useState(false);
  const [remarks, setRemarks] = useState('');

  // Modals
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [selectedSaleForPrint, setSelectedSaleForPrint] = useState<MainShopSale | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const generateInvoiceNo = () => {
    const rand = Math.floor(100000 + Math.random() * 900000);
    return `INV-${rand}`;
  };

  useEffect(() => {
    setInvoiceNo(generateInvoiceNo());
  }, []);

  // Listen to Inventory
  useEffect(() => {
    const q = query(collection(db, 'inventory'));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const items: InventoryItem[] = [];
        snapshot.forEach((docSnap) => {
          items.push(normalizeInventory(docSnap.id, docSnap.data() as Record<string, unknown>));
        });
        items.sort((a, b) => b.timestampMs - a.timestampMs);
        setInventoryList(items);
      },
      (err) => {
        console.warn('POS inventory listener warning:', err.message);
      }
    );
    return () => unsubscribe();
  }, []);

  // Listen to Today's Sales
  useEffect(() => {
    const today = new Date().toISOString().split('T')[0];
    const q = query(collection(db, 'main_shop_sales'), where('date', '==', today));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const sales: MainShopSale[] = [];
        snapshot.forEach((docSnap) => {
          sales.push(normalizeMainShopSale(docSnap.id, docSnap.data() as Record<string, unknown>));
        });
        sales.sort((a, b) => b.timestampMs - a.timestampMs);
        setTodaySales(sales);
      },
      (err) => {
        console.warn('Shift sales listener error:', err);
      }
    );
    return () => unsubscribe();
  }, []);

  // Listen to Staff Profiles
  useEffect(() => {
    const q = query(collection(db, 'staff_profiles'), where('active', '==', true));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const staff: StaffProfile[] = [];
        snapshot.forEach((d) => staff.push({ id: d.id, ...d.data() } as StaffProfile));
        setStaffList(staff);
      },
      () => {}
    );
    return () => unsubscribe();
  }, []);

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

  // Apply selected stock item cleanly to form fields
  const selectStockItem = useCallback(
    (item: InventoryItem) => {
      const displayLabel = [item.brand, item.model, item.storage].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
      setActiveItem(item);
      setImeiInput(item.imei);
      setPhoneModelInput(displayLabel);
      setMrp(item.mrp || 0);
      setCompanySupplied(false);
      setImeiNotice(null);
      setIsStockDropdownOpen(false);
      setStockSearchQuery('');
      if (saleType === 'Fintrex Loan') {
        setDocFee(2600);
      }
      playSound('beep');
    },
    [saleType]
  );

  // Handle Barcode / IMEI Lookup
  const handleImeiLookup = useCallback(
    async (lookupImei: string) => {
      const cleanImei = lookupImei.trim();
      if (!cleanImei) return;
      setImeiInput(cleanImei);
      setImeiNotice(null);

      // Search local list first (matches IMEI 1 or maps IMEI 2 back to its item)
      let item = inventoryList.find((i) => i.imei === cleanImei || i.imei2 === cleanImei);

      // Fallback Firestore query
      if (!item) {
        try {
          const q1 = query(collection(db, 'inventory'), where('imei', '==', cleanImei), limit(1));
          const snap1 = await getDocs(q1);
          if (!snap1.empty) {
            item = normalizeInventory(snap1.docs[0].id, snap1.docs[0].data() as Record<string, unknown>);
          } else {
            const q2 = query(collection(db, 'inventory'), where('imei2', '==', cleanImei), limit(1));
            const snap2 = await getDocs(q2);
            if (!snap2.empty) {
              item = normalizeInventory(snap2.docs[0].id, snap2.docs[0].data() as Record<string, unknown>);
            }
          }
        } catch (err) {
          console.error('IMEI lookup error:', err);
        }
      }

      if (!item) {
        setActiveItem(null);
        setImeiNotice({
          type: 'info',
          text: `IMEI ${cleanImei} is not in shop warehouse stock — you can type Phone Model (e.g. Vivo Y05 128) & MRP below to bill as Company / External Stock.`,
        });
        return;
      }

      // Check if already sold
      if (item.status === 'Sold' || item.status === 'Loan Sold' || item.status === 'Cash Sold') {
        playSound('error');
        setImeiNotice({
          type: 'error',
          text: `Warning: IMEI ${cleanImei} (${item.model}) is already marked as ${item.status}!`,
        });
        setActiveItem(null);
        return;
      }

      selectStockItem(item);
    },
    [inventoryList, selectStockItem]
  );

  const handleSaleModeChange = (mode: SaleModeOption) => {
    setSaleType(mode);
    const autoTenure = DEFAULT_TENURE_MODES.has(mode);
    setHasTenure(autoTenure);
    if (mode === 'Fintrex Loan') {
      setDocFee(2600);
    } else if (!autoTenure) {
      setDocFee(0);
    }

    if (mode === 'Cash Sale') setPaymentMethod('Cash');
    else if (mode === 'Credit Card') setPaymentMethod('Card');
    else if (mode === 'Online Payment') setPaymentMethod('Bank Transfer');
    else setPaymentMethod(mode);
  };

  // Calculations:
  // For finance/installment modes (or when DP/Doc Fee entered), customer pays Down Payment + Document Fees.
  // For direct Cash Sale with 0 DP and 0 Doc Fee, customer pays Selling Price (MRP).
  const isFinanceOrInstallment = saleType !== 'Cash Sale' || hasTenure || downPayment > 0 || docFee > 0;
  const autoAmountReceived = isFinanceOrInstallment ? (downPayment + docFee) : mrp;
  const effectiveAmountReceived = isCashReceivedManual ? cashReceived : autoAmountReceived;
  const financedBalance = Math.max(0, mrp - downPayment);
  const netPayable = mrp;

  // Submit Sale & Print Bill
  const handleCompleteSale = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanImei = imeiInput.trim();
    const cleanModel = phoneModelInput.trim();

    if (!cleanImei) {
      setImeiNotice({ type: 'error', text: 'Please scan or enter Phone IMEI 1 first.' });
      playSound('error');
      return;
    }
    if (!cleanModel) {
      alert('Please enter the Phone Model (e.g. Vivo Y05 128).');
      return;
    }
    if (!customerName.trim() || !customerPhone.trim()) {
      alert('Please enter Customer Name and Mobile Number.');
      return;
    }

    const isExternalOrCompany = companySupplied || !activeItem;

    setIsSubmitting(true);
    try {
      const now = new Date();
      const dateStr = now.toISOString().split('T')[0];
      const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const nowMs = Date.now();

      const canonicalImei = activeItem ? activeItem.imei : cleanImei;
      const itemBuyPrice = activeItem?.buyPrice || 0;
      const cleanSp = spNumber.trim();

      const newSalePayload = cleanForFirestore({
        invoiceNumber: invoiceNo,
        invoiceNo: invoiceNo,
        spNumber: cleanSp || invoiceNo,
        saleType: saleType,
        source: 'Cashier POS',
        customerName: customerName.trim(),
        custName: customerName.trim(),
        customerNic: customerNic.trim(),
        custNic: customerNic.trim() || '-',
        customerPhone: customerPhone.trim(),
        custPhone: customerPhone.trim(),
        imei: canonicalImei,
        model: cleanModel,
        storage: activeItem?.storage || '',
        warranty,
        companySupplied: isExternalOrCompany,
        isNonInventory: !activeItem,
        mrp: mrp,
        sellingPrice: mrp,
        buyPrice: itemBuyPrice,
        discount: 0,
        items: [
          {
            imei: canonicalImei,
            imei2: activeItem?.imei2 || '',
            model: cleanModel,
            storage: activeItem?.storage || '',
            color: activeItem?.color || '',
            warranty,
            mrp: mrp,
            buyPrice: itemBuyPrice,
            discount: 0,
            finalPrice: mrp,
            inventoryDocId: activeItem?.id || '',
          },
        ],
        paymentMethod: paymentMethod,
        totalMrp: mrp,
        totalDiscount: 0,
        netTotal: mrp,
        netProfit: activeItem ? mrp - itemBuyPrice : 0,
        downPayment: downPayment || 0,
        docFee: docFee || 0,
        tenureMonths: hasTenure ? tenureMonths : null,
        monthlyRental: hasTenure && monthlyRental > 0 ? monthlyRental : null,
        cashPaid: effectiveAmountReceived,
        amountReceived: effectiveAmountReceived,
        changeAmount: 0,
        changeGiven: 0,
        cashierName: staffName,
        staffName: staffName,
        branch: branchName,
        time: timeStr,
        timestamp: nowMs,
        createdAt: nowMs,
        date: dateStr,
        notes: remarks.trim(),
      });

      // 1. Save Sale to Firestore
      const saleRef = await addDoc(collection(db, 'main_shop_sales'), newSalePayload);
      const fullSaleRecord: MainShopSale = normalizeMainShopSale(saleRef.id, newSalePayload);

      // 2. Mark inventory item as Sold if linked to warehouse inventory
      if (activeItem?.id) {
        await updateDoc(doc(db, 'inventory', activeItem.id), {
          status: 'Sold',
          soldAt: nowMs,
          soldDate: dateStr,
          soldPrice: mrp,
          soldType: saleType,
          saleDocId: saleRef.id,
        });
      }

      playSound('success');
      setSuccessBanner(`Sale completed! Invoice ${invoiceNo} issued.`);
      setSelectedSaleForPrint(fullSaleRecord);

      // Reset form
      setActiveItem(null);
      setImeiInput('');
      setPhoneModelInput('');
      setSpNumber('');
      setCompanySupplied(false);
      setImeiNotice(null);
      setCustomerName('');
      setCustomerPhone('');
      setCustomerNic('');
      setMrp(0);
      setDownPayment(0);
      setDocFee(saleType === 'Fintrex Loan' ? 2600 : 0);
      setMonthlyRental(0);
      setCashReceived(0);
      setIsCashReceivedManual(false);
      setRemarks('');
      setInvoiceNo(generateInvoiceNo());
      setTimeout(() => setSuccessBanner(null), 5000);
    } catch (err: unknown) {
      console.error('Sale transaction error:', err);
      alert('Failed to complete sale: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Summary Metrics for Today
  const totalPhonesSoldToday = todaySales.length;
  const totalRevenueToday = todaySales.reduce((acc, s) => acc + (s.netTotal || 0), 0);
  const totalCashToday = todaySales.filter((s) => s.paymentMethod === 'Cash').reduce((acc, s) => acc + (s.netTotal || 0), 0);
  const totalCardBankToday = totalRevenueToday - totalCashToday;

  return (
    <div className="space-y-6">
      <div className="space-y-6 print:hidden">
        {/* Shift Sales Counters / KPI */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="glass-panel p-4 rounded-2xl flex items-center gap-3">
            <div className="w-12 h-12 bg-red-100 text-red-600 rounded-xl flex items-center justify-center font-bold">
              <Smartphone className="w-6 h-6" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Phones Sold Today</div>
              <div className="text-2xl font-bold text-slate-900">
                {totalPhonesSoldToday} <span className="text-xs font-normal text-slate-500">Units</span>
              </div>
            </div>
          </div>

          <div className="glass-panel p-4 rounded-2xl flex items-center gap-3">
            <div className="w-12 h-12 bg-emerald-100 text-emerald-600 rounded-xl flex items-center justify-center font-bold">
              <DollarSign className="w-6 h-6" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Total Revenue</div>
              <div className="text-xl font-bold text-emerald-700">{formatLKR(totalRevenueToday)}</div>
            </div>
          </div>

          <div className="glass-panel p-4 rounded-2xl flex items-center gap-3">
            <div className="w-12 h-12 bg-blue-100 text-blue-600 rounded-xl flex items-center justify-center font-bold">
              <ShoppingBag className="w-6 h-6" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Cash Collected</div>
              <div className="text-xl font-bold text-slate-900">{formatLKR(totalCashToday)}</div>
            </div>
          </div>

          <div className="glass-panel p-4 rounded-2xl flex items-center gap-3">
            <div className="w-12 h-12 bg-purple-100 text-purple-600 rounded-xl flex items-center justify-center font-bold">
              <CreditCard className="w-6 h-6" />
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Card & Finance / Online</div>
              <div className="text-xl font-bold text-purple-700">{formatLKR(totalCardBankToday)}</div>
            </div>
          </div>
        </div>

        {successBanner && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl flex items-center justify-between text-sm animate-fade-in">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              <span className="font-semibold">{successBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3 py-1 bg-emerald-600 text-white rounded-lg text-xs font-bold hover:bg-emerald-700 transition"
            >
              <Printer className="w-4 h-4" />
              <span>Print Receipt</span>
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
                  <span>New Sale & Tax Invoice</span>
                </h2>
                <p className="text-xs text-slate-500">Scan IMEI 1, search warehouse stock, or bill a company-supplied phone</p>
              </div>
              <div className="text-right">
                <span className="text-xs font-mono font-bold text-red-600 bg-red-50 border border-red-200 px-2.5 py-1 rounded-lg">
                  {invoiceNo}
                </span>
              </div>
            </div>

            {/* Step 1: IMEI 1 Scan & Searchable Stock Picker */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                  1. Scan or Enter Phone IMEI 1 *
                </label>

                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none bg-slate-100 hover:bg-slate-200/70 px-3 py-1 rounded-full transition">
                  <input
                    type="checkbox"
                    checked={companySupplied}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setCompanySupplied(checked);
                      if (checked) {
                        setActiveItem(null);
                      }
                    }}
                    className="rounded border-slate-400 text-red-600 focus:ring-red-500"
                  />
                  <Building2 className="w-3.5 h-3.5 text-red-600" />
                  <span>Company-Supplied / External Stock</span>
                </label>
              </div>

              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    type="text"
                    value={imeiInput}
                    onChange={(e) => setImeiInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleImeiLookup(imeiInput);
                      }
                    }}
                    placeholder="Scan IMEI 1 or type 15-digit IMEI (Press Enter)"
                    className="w-full pl-3 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-mono font-medium focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                  />
                  <button
                    type="button"
                    onClick={() => handleImeiLookup(imeiInput)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-red-600 transition"
                    title="Verify IMEI"
                  >
                    <Search className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setIsScannerOpen(true)}
                  className="flex items-center gap-1.5 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition shadow-sm"
                >
                  <Barcode className="w-4 h-4 text-red-400" />
                  <span>Scan IMEI 1</span>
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
                    placeholder={`Search Available Stock (${availableStock.length} units ready — type model, storage, or IMEI)...`}
                    className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:outline-none focus:bg-white focus:ring-2 focus:ring-red-500/30"
                  />
                </div>

                {isStockDropdownOpen && (
                  <div className="absolute z-30 left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-white border border-slate-200 rounded-2xl shadow-xl divide-y divide-slate-100">
                    {filteredStock.length === 0 ? (
                      <div className="p-3 text-xs text-slate-400 text-center">
                        No matching phones found in warehouse stock.
                      </div>
                    ) : (
                      filteredStock.map((i) => (
                        <button
                          key={i.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            selectStockItem(i);
                          }}
                          className="w-full text-left px-3 py-2 hover:bg-red-50/70 transition flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">
                              {i.brand} {i.model} {i.storage ? `(${i.storage})` : ''}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500">
                              IMEI: {i.imei} {i.currentLocation ? `• ${i.currentLocation}` : ''}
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

            {/* Verified Stock Item Banner */}
            {activeItem && !companySupplied && (
              <div className="p-3.5 bg-emerald-50/80 border border-emerald-200 rounded-2xl flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 bg-emerald-600 text-white rounded-xl flex items-center justify-center font-bold">
                    ✓
                  </div>
                  <div>
                    <div className="font-bold text-slate-900 text-sm">
                      Warehouse Stock Verified: {activeItem.brand} {activeItem.model} {activeItem.storage}
                    </div>
                    <div className="text-xs text-slate-600 font-mono">
                      IMEI 1: {activeItem.imei} {activeItem.color ? `• ${activeItem.color}` : ''}
                    </div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-slate-500">Stock MRP</div>
                  <div className="text-sm font-bold text-emerald-800">{formatLKR(activeItem.mrp)}</div>
                </div>
              </div>
            )}

            {/* Main Checkout Form */}
            <form onSubmit={handleCompleteSale} className="space-y-4 pt-1">
              {/* Row 1: Phone Model (Editable) & Warranty */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-2">
                  <label className="text-xs font-semibold text-slate-600 block mb-1">
                    2. Phone Model & Storage * <span className="text-slate-400 font-normal">(Auto-filled or type manually)</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={phoneModelInput}
                    onChange={(e) => setPhoneModelInput(e.target.value)}
                    placeholder="e.g. Vivo Y05 128"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">Warranty</label>
                  <select
                    value={warranty}
                    onChange={(e) => setWarranty(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                  >
                    {WARRANTY_OPTIONS.map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Row 2: SP Number -> Customer NIC -> Customer Name -> Customer Mobile Number */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">SP Number</label>
                  <input
                    type="text"
                    value={spNumber}
                    onChange={(e) => setSpNumber(e.target.value)}
                    placeholder="e.g. SP202611-113516"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">Customer NIC</label>
                  <input
                    type="text"
                    value={customerNic}
                    onChange={(e) => setCustomerNic(e.target.value)}
                    placeholder="e.g. 199512345678"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">Customer Full Name *</label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="e.g. K. G. Nimal Perera"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">Customer Mobile Number *</label>
                  <input
                    type="tel"
                    required
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="e.g. 0771234567"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>
              </div>

              {/* Row 3: Sale Mode / Company Dropdown, Staff & Payment Method */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">
                    Sale Mode / Finance Company *
                  </label>
                  <select
                    value={saleType}
                    onChange={(e) => handleSaleModeChange(e.target.value as SaleModeOption)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-red-500"
                  >
                    {SALE_MODE_OPTIONS.map((mode) => (
                      <option key={mode} value={mode}>
                        {mode === 'Cash Sale' ? 'Cash Sale (Direct Retail)' : mode}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">Staff / Activator</label>
                  <select
                    value={staffName}
                    onChange={(e) => setStaffName(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                  >
                    <option value={cashierName}>{cashierName}</option>
                    {staffList.map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.name} ({s.initials})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">Payment Method</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                  >
                    <option value="Cash">Cash</option>
                    <option value="Card">Credit / Debit Card</option>
                    <option value="Bank Transfer">Online / Bank Transfer</option>
                    <option value="Dialog Lesi Pay">Dialog Lesi Pay</option>
                    <option value="Dialog Finance">Dialog Finance</option>
                    <option value="Dialog eZ Cash">Dialog eZ Cash</option>
                    <option value="Fintrex Loan">Fintrex Loan</option>
                    <option value="Helios">Helios</option>
                    <option value="Coco Payment">Coco Payment</option>
                    <option value="PayEasy">PayEasy</option>
                  </select>
                </div>
              </div>

              {/* Installment / Tenure Option Panel */}
              <div className="p-3.5 bg-slate-50/90 border border-slate-200 rounded-2xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={hasTenure}
                      onChange={(e) => setHasTenure(e.target.checked)}
                      className="rounded border-slate-400 text-red-600 focus:ring-red-500"
                    />
                    <span>Enable Installment Tenure (3–24 Months)</span>
                  </label>
                  <span className="text-[11px] font-semibold text-slate-500">
                    {saleType} {hasTenure ? `• ${tenureMonths} Months • Financed: ${formatLKR(financedBalance)}` : ''}
                  </span>
                </div>

                {hasTenure && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="text-xs font-semibold text-slate-600 block mb-1">Tenure (Months) *</label>
                      <select
                        value={tenureMonths}
                        onChange={(e) => setTenureMonths(Number(e.target.value))}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-bold text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        {TENURE_MONTH_CHOICES.map((m) => (
                          <option key={m} value={m}>
                            {m} Months
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-xs font-semibold text-slate-600 block mb-1">Monthly Rental (LKR)</label>
                      <input
                        type="number"
                        step="0.01"
                        value={monthlyRental || ''}
                        onChange={(e) => setMonthlyRental(parseFloat(e.target.value) || 0)}
                        placeholder="Optional monthly installment"
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Pricing Details: Selling Price (MRP) | Down Payment | Document Fees | Amount Received (DP + Doc Fee) */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-1">
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">Selling Price (MRP) *</label>
                  <input
                    type="number"
                    required
                    value={mrp || ''}
                    onChange={(e) => setMrp(parseFloat(e.target.value) || 0)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">Down Payment (LKR)</label>
                  <input
                    type="number"
                    value={downPayment || ''}
                    onChange={(e) => setDownPayment(parseFloat(e.target.value) || 0)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">Document Fees (LKR)</label>
                  <input
                    type="number"
                    value={docFee || ''}
                    onChange={(e) => setDocFee(parseFloat(e.target.value) || 0)}
                    placeholder="e.g. 2600"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold text-amber-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-600">Amount Received *</label>
                    {isCashReceivedManual && (
                      <button
                        type="button"
                        onClick={() => setIsCashReceivedManual(false)}
                        className="text-[10px] font-bold text-blue-600 hover:underline"
                      >
                        Auto
                      </button>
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
                    {isFinanceOrInstallment
                      ? `DP + Doc Fee = ${formatLKR(downPayment + docFee)}`
                      : `Cash MRP = ${formatLKR(mrp)}`}
                  </div>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-600 block mb-1">Notes / Invoice Remarks</label>
                <input
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Optional reference number or notes for invoice..."
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>

              {/* Submit Button */}
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isSubmitting || !imeiInput.trim() || !phoneModelInput.trim()}
                  className="w-full py-3.5 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-700 hover:to-red-800 disabled:opacity-50 text-white rounded-2xl font-bold text-base shadow-lg shadow-red-600/30 transition flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                >
                  {isSubmitting ? (
                    <>
                      <RefreshCw className="w-5 h-5 animate-spin" />
                      <span>Processing Sale...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-5 h-5" />
                      <span>
                        Complete Sale & Print Tax Invoice (Received: {formatLKR(effectiveAmountReceived)} • MRP: {formatLKR(netPayable)})
                      </span>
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
                <span>Today&apos;s Issued Invoices ({todaySales.length})</span>
              </h3>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2.5 max-h-[560px] pr-1">
              {todaySales.length === 0 ? (
                <div className="text-center py-12 text-slate-400 text-xs">No invoices issued yet today.</div>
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
                          setTimeout(() => window.print(), 250);
                        }}
                        className="flex items-center gap-1 px-2 py-1 bg-slate-100 hover:bg-red-50 hover:text-red-600 text-slate-700 rounded-md text-[11px] font-semibold transition"
                        title="Reprint Bill"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Print</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Barcode Camera Scanner Modal (Strict IMEI 1 Slit Scanner) */}
      <CameraScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={(code) => handleImeiLookup(code)}
        title="POS Ultra-HD IMEI 1 Scanner"
        mode="imei1"
      />

      {/* Hidden/Printable Tax Invoice Area */}
      {selectedSaleForPrint && (
        <div className="hidden print:block">
          <PrintableInvoice sale={selectedSaleForPrint} branchName={branchName} />
        </div>
      )}
    </div>
  );
};
