import React, { useState, useEffect, useMemo, useCallback } from 'react';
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
  Building2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  db,
  collection,
  query,
  where,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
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

export interface CustomFinanceCompany {
  id: string;
  name: string;
  useTenure: boolean;
  defaultDocFee: number;
  isCustom?: boolean;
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
  companySupplied: boolean;
  isNonInventory: boolean;
}

const BUILTIN_SALE_MODES: CustomFinanceCompany[] = [
  { id: 'cash', name: 'Cash Sale', useTenure: false, defaultDocFee: 0 },
  { id: 'lesi_pay', name: 'Dialog Lesi Pay', useTenure: true, defaultDocFee: 0 },
  { id: 'dialog_fin', name: 'Dialog Finance', useTenure: true, defaultDocFee: 0 },
  { id: 'fintrex', name: 'Fintrex Loan', useTenure: true, defaultDocFee: 2600 },
  { id: 'ez_cash', name: 'Dialog eZ Cash', useTenure: false, defaultDocFee: 0 },
  { id: 'helios', name: 'Helios', useTenure: true, defaultDocFee: 0 },
  { id: 'koko', name: 'KO KO', useTenure: true, defaultDocFee: 0 },
  { id: 'payeasy', name: 'PayEasy', useTenure: true, defaultDocFee: 0 },
  { id: 'credit_card', name: 'Credit Card', useTenure: false, defaultDocFee: 0 },
  { id: 'online', name: 'Online Payment', useTenure: false, defaultDocFee: 0 },
];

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

const LOCAL_COMPANIES_KEY = 'methmi_custom_finance_companies_v1';

export const CashierPos: React.FC<CashierPosProps> = ({
  branchName = 'PERIYAPALAM, SERUNUWARA',
  cashierName = 'Head Office Cashier',
}) => {
  // Inventory, Sales, Staff & Finance Companies State
  const [inventoryList, setInventoryList] = useState<InventoryItem[]>([]);
  const [todaySales, setTodaySales] = useState<MainShopSale[]>([]);
  const [staffList, setStaffList] = useState<StaffProfile[]>([]);
  const [customCompanies, setCustomCompanies] = useState<CustomFinanceCompany[]>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_COMPANIES_KEY);
      return saved ? (JSON.parse(saved) as CustomFinanceCompany[]) : [];
    } catch {
      return [];
    }
  });

  // Top IMEI Entry Bar + Searchable Stock
  const [imeiInput, setImeiInput] = useState('');
  const [companySupplied, setCompanySupplied] = useState(false);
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

  const [staffName, setStaffName] = useState(cashierName);
  const [paymentMethod, setPaymentMethod] = useState<string>('Cash');
  const [downPayment, setDownPayment] = useState<number>(0);
  const [docFee, setDocFee] = useState<number>(0);
  const [cashReceived, setCashReceived] = useState<number>(0);
  const [isCashReceivedManual, setIsCashReceivedManual] = useState(false);
  const [remarks, setRemarks] = useState('');

  // Add Finance Company Modal State
  const [isAddCompanyOpen, setIsAddCompanyOpen] = useState(false);
  const [newCompanyName, setNewCompanyName] = useState('');
  const [newCompanyTenure, setNewCompanyTenure] = useState(true);
  const [newCompanyDocFee, setNewCompanyDocFee] = useState<number>(0);
  const [isSavingCompany, setIsSavingCompany] = useState(false);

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

  // Merged list of built-in + custom finance companies
  const allSaleModes = useMemo(() => {
    const map = new Map<string, CustomFinanceCompany>();
    BUILTIN_SALE_MODES.forEach((m) => map.set(m.name.toLowerCase(), m));
    customCompanies.forEach((c) => {
      if (c.name && !map.has(c.name.toLowerCase())) {
        map.set(c.name.toLowerCase(), { ...c, isCustom: true });
      }
    });
    return Array.from(map.values());
  }, [customCompanies]);

  // Listen to custom finance companies in Firestore (with localStorage mirror)
  useEffect(() => {
    const q = query(collection(db, 'pos_finance_companies'));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list: CustomFinanceCompany[] = [];
        snapshot.forEach((d) => {
          const data = d.data() as Record<string, unknown>;
          if (data.name) {
            list.push({
              id: d.id,
              name: String(data.name),
              useTenure: Boolean(data.useTenure),
              defaultDocFee: Number(data.defaultDocFee) || 0,
              isCustom: true,
            });
          }
        });
        setCustomCompanies(list);
        try {
          localStorage.setItem(LOCAL_COMPANIES_KEY, JSON.stringify(list));
        } catch {
          // Ignore storage quota issues
        }
      },
      () => {
        // Keep localStorage cache if Firestore rules restrict collection
      }
    );
    return () => unsubscribe();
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

  // Add an inventory item or manual/company IMEI directly onto the bill below & clear top box!
  const addItemToBill = useCallback(
    (item: InventoryItem | null, fallbackImei: string) => {
      const targetImei = item ? item.imei : fallbackImei.trim();
      if (!targetImei) return;

      if (billItems.some((b) => b.imei === targetImei)) {
        playSound('error');
        setImeiNotice({ type: 'error', text: `IMEI ${targetImei} is already added to this bill.` });
        setImeiInput('');
        return;
      }

      const displayLabel = item
        ? [item.brand, item.model, item.storage].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
        : '';

      const newLine: BillLineItem = {
        tempId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        imei: targetImei,
        imei2: item?.imei2 || '',
        model: displayLabel,
        storage: item?.storage || '',
        color: item?.color || '',
        mrp: item?.mrp || 0,
        buyPrice: item?.buyPrice || 0,
        warranty: '1 Year Company',
        inventoryDocId: item?.id,
        companySupplied: companySupplied || !item,
        isNonInventory: !item,
      };

      setBillItems((prev) => [...prev, newLine]);
      setImeiInput('');
      setStockSearchQuery('');
      setIsStockDropdownOpen(false);
      setCompanySupplied(false);

      if (!item) {
        setImeiNotice({
          type: 'info',
          text: `IMEI ${targetImei} added below as Company / External Stock — enter Phone Model (e.g. Vivo Y05 128) & Selling Price.`,
        });
      } else {
        setImeiNotice(null);
      }

      playSound('beep');
    },
    [billItems, companySupplied]
  );

  // Explicit Add / Enter / Camera Scan lookup handler
  const handleAddOrLookupImei = useCallback(
    async (rawCode?: string) => {
      const cleanImei = (rawCode ?? imeiInput).trim();
      if (!cleanImei) return;
      setImeiNotice(null);

      // Search local inventory first (matches IMEI 1 or IMEI 2)
      let item = inventoryList.find((i) => i.imei === cleanImei || i.imei2 === cleanImei) || null;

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

      if (item && (item.status === 'Sold' || item.status === 'Loan Sold' || item.status === 'Cash Sold')) {
        playSound('error');
        setImeiNotice({
          type: 'error',
          text: `Warning: IMEI ${cleanImei} (${item.model}) is already marked as ${item.status}!`,
        });
        return;
      }

      addItemToBill(companySupplied ? null : item, cleanImei);
    },
    [imeiInput, inventoryList, companySupplied, addItemToBill]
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
  };

  // Save new custom Finance Company
  const handleSaveCustomCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCompanyName.trim();
    if (!clean) return;
    if (allSaleModes.some((m) => m.name.toLowerCase() === clean.toLowerCase())) {
      alert('This finance / payment company already exists.');
      return;
    }

    setIsSavingCompany(true);
    const localId = `custom_${Date.now()}`;
    const newEntry: CustomFinanceCompany = {
      id: localId,
      name: clean,
      useTenure: newCompanyTenure,
      defaultDocFee: Number(newCompanyDocFee) || 0,
      isCustom: true,
    };

    try {
      const ref = await addDoc(collection(db, 'pos_finance_companies'), {
        name: clean,
        useTenure: newCompanyTenure,
        defaultDocFee: Number(newCompanyDocFee) || 0,
        createdAt: Date.now(),
      });
      newEntry.id = ref.id;
    } catch {
      // Fallback: keep in localStorage cleanly
      const updated = [...customCompanies, newEntry];
      setCustomCompanies(updated);
      try {
        localStorage.setItem(LOCAL_COMPANIES_KEY, JSON.stringify(updated));
      } catch {
        // Ignore
      }
    } finally {
      setIsSavingCompany(false);
    }

    playSound('success');
    setSaleType(clean);
    setHasTenure(newCompanyTenure);
    setDocFee(Number(newCompanyDocFee) || 0);
    setPaymentMethod(clean);
    setNewCompanyName('');
    setNewCompanyDocFee(0);
    setIsAddCompanyOpen(false);
  };

  const handleDeleteCustomCompany = async (company: CustomFinanceCompany) => {
    if (!window.confirm(`Remove "${company.name}" from Finance Companies?`)) return;
    try {
      if (!company.id.startsWith('custom_')) {
        await deleteDoc(doc(db, 'pos_finance_companies', company.id));
      }
    } catch {
      // Fall back to local removal
    }
    const updated = customCompanies.filter((c) => c.id !== company.id);
    setCustomCompanies(updated);
    try {
      localStorage.setItem(LOCAL_COMPANIES_KEY, JSON.stringify(updated));
    } catch {
      // Ignore
    }
    if (saleType === company.name) {
      handleSaleModeChange('Cash Sale');
    }
  };

  // Calculations aggregated from Bill Items
  const mrpTotal = useMemo(() => billItems.reduce((sum, item) => sum + (Number(item.mrp) || 0), 0), [billItems]);
  const buyTotal = useMemo(() => billItems.reduce((sum, item) => sum + (Number(item.buyPrice) || 0), 0), [billItems]);

  const isFinanceOrInstallment = saleType !== 'Cash Sale' || hasTenure || downPayment > 0 || docFee > 0;
  const autoAmountReceived = isFinanceOrInstallment ? downPayment + docFee : mrpTotal;
  const effectiveAmountReceived = isCashReceivedManual ? cashReceived : autoAmountReceived;
  const financedBalance = Math.max(0, mrpTotal - downPayment);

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
        text: 'Please type/scan IMEI 1 and press Enter or click Add to add the phone to the bill below.',
      });
      playSound('error');
      return;
    }

    if (billItems.some((it) => !it.model.trim() || !it.imei.trim())) {
      alert('Please enter Phone Model (e.g. Vivo Y05 128) for every added IMEI on the bill.');
      return;
    }
    if (!customerName.trim() || !customerPhone.trim()) {
      alert('Please enter Customer Full Name and Mobile Number.');
      return;
    }

    setIsSubmitting(true);
    try {
      const now = new Date();
      const dateStr = now.toISOString().split('T')[0];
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
        customerName: customerName.trim(),
        custName: customerName.trim(),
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
        sellingPrice: mrpTotal,
        buyPrice: buyTotal,
        discount: 0,
        items: billItems.map((b) => ({
          imei: b.imei,
          imei2: b.imei2 || '',
          model: b.model.trim(),
          storage: b.storage || '',
          color: b.color || '',
          warranty: b.warranty,
          mrp: b.mrp,
          buyPrice: b.buyPrice,
          discount: 0,
          finalPrice: b.mrp,
          inventoryDocId: b.inventoryDocId || '',
        })),
        paymentMethod: paymentMethod,
        totalMrp: mrpTotal,
        totalDiscount: 0,
        netTotal: mrpTotal,
        netProfit: billItems.some((b) => !b.isNonInventory) ? mrpTotal - buyTotal : 0,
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

      // 2. Mark all inventory-linked items on the bill as Sold
      for (const b of billItems) {
        if (b.inventoryDocId) {
          await updateDoc(doc(db, 'inventory', b.inventoryDocId), {
            status: 'Sold',
            soldAt: nowMs,
            soldDate: dateStr,
            soldPrice: b.mrp,
            soldType: saleType,
            saleDocId: saleRef.id,
          });
        }
      }

      playSound('success');
      setSuccessBanner(`Sale completed! Invoice ${invoiceNo} issued.`);
      setSelectedSaleForPrint(fullSaleRecord);

      // Reset form
      setBillItems([]);
      setImeiInput('');
      setSpNumber('');
      setCompanySupplied(false);
      setImeiNotice(null);
      setCustomerName('');
      setCustomerPhone('');
      setCustomerNic('');
      setDownPayment(0);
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
                <p className="text-xs text-slate-500">
                  Scan or type IMEI 1 and press Enter / Add to place the phone on the bill below
                </p>
              </div>
              <div className="text-right">
                <span className="text-xs font-mono font-bold text-red-600 bg-red-50 border border-red-200 px-2.5 py-1 rounded-lg">
                  {invoiceNo}
                </span>
              </div>
            </div>

            {/* Step 1: IMEI 1 Entry Bar + Explicit Add + Search Stock */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                  1. Scan or Enter Phone IMEI 1 (Press Enter or Click Add) *
                </label>

                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none bg-slate-100 hover:bg-slate-200/70 px-3 py-1 rounded-full transition">
                  <input
                    type="checkbox"
                    checked={companySupplied}
                    onChange={(e) => setCompanySupplied(e.target.checked)}
                    className="rounded border-slate-400 text-red-600 focus:ring-red-500"
                  />
                  <Building2 className="w-3.5 h-3.5 text-red-600" />
                  <span>Company-Supplied / External Stock</span>
                </label>
              </div>

              <div className="flex gap-2">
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
                  placeholder="Type or scan 15-digit IMEI 1, then press Enter or Add..."
                  className="flex-1 px-3 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-mono font-medium focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                />

                <button
                  type="button"
                  onClick={() => handleAddOrLookupImei(imeiInput)}
                  disabled={!imeiInput.trim()}
                  className="flex items-center gap-1 px-4 py-2.5 bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white rounded-xl text-xs font-bold transition shadow-sm"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add</span>
                </button>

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
                    placeholder={`Search Available Stock (${availableStock.length} units ready — click any unit to add to bill)...`}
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
                            addItemToBill(i, i.imei);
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

            {/* Main Checkout Form */}
            <form onSubmit={handleCompleteSale} className="space-y-4 pt-1">
              {/* Added Phones on Current Bill */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                    2. Phone(s) Added to Bill ({billItems.length})
                  </span>
                  {billItems.length > 0 && (
                    <span className="text-xs font-bold text-emerald-700">
                      Total MRP: {formatLKR(mrpTotal)}
                    </span>
                  )}
                </div>

                {billItems.length === 0 ? (
                  <div className="p-4 border-2 border-dashed border-slate-200 rounded-2xl text-center text-xs text-slate-400">
                    No phone added yet. Type/Scan an IMEI above and press <strong>Enter</strong> or click <strong>Add</strong> so it appears here on the bill.
                  </div>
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
                            <span className="font-mono font-bold text-slate-900">IMEI: {item.imei}</span>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                item.isNonInventory
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {item.isNonInventory ? 'Company / External Stock' : 'Warehouse Stock'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeBillItem(item.tempId)}
                            className="p-1 text-slate-400 hover:text-rose-600 rounded-lg transition"
                            title="Remove phone from bill"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                          <div className="md:col-span-6">
                            <label className="text-[11px] font-semibold text-slate-600 block mb-0.5">
                              Phone Model & Storage *
                            </label>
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
                            <label className="text-[11px] font-semibold text-slate-600 block mb-0.5">Warranty</label>
                            <select
                              value={item.warranty}
                              onChange={(e) => updateBillItem(item.tempId, { warranty: e.target.value })}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-red-500"
                            >
                              {WARRANTY_OPTIONS.map((w) => (
                                <option key={w} value={w}>
                                  {w}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="md:col-span-3">
                            <label className="text-[11px] font-semibold text-slate-600 block mb-0.5">
                              Selling MRP (LKR) *
                            </label>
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
                      </div>
                    ))}
                  </div>
                )}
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

              {/* Row 3: Sale Mode / Finance Company (with + Add Company inside dropdown), Staff & Payment Method */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">
                    Sale Mode / Finance Company *
                  </label>
                  <select
                    value={saleType}
                    onChange={(e) => {
                      if (e.target.value === '__ADD_COMPANY__') {
                        setIsAddCompanyOpen(true);
                        return;
                      }
                      handleSaleModeChange(e.target.value);
                    }}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-red-500"
                  >
                    {allSaleModes.map((mode) => (
                      <option key={mode.id} value={mode.name}>
                        {mode.name === 'Cash Sale' ? 'Cash Sale (Direct Retail)' : mode.name}
                      </option>
                    ))}
                    <option value="__ADD_COMPANY__">+ Add New Finance Company...</option>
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
                    onChange={(e) => {
                      if (e.target.value === '__ADD_COMPANY__') {
                        setIsAddCompanyOpen(true);
                        return;
                      }
                      setPaymentMethod(e.target.value);
                    }}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                  >
                    <option value="Cash">Cash</option>
                    <option value="Card">Credit / Debit Card</option>
                    <option value="Bank Transfer">Online / Bank Transfer</option>
                    {allSaleModes
                      .filter((m) => m.name !== 'Cash Sale' && m.name !== 'Credit Card' && m.name !== 'Online Payment')
                      .map((m) => (
                        <option key={m.id} value={m.name}>
                          {m.name}
                        </option>
                      ))}
                    <option value="__ADD_COMPANY__">+ Add New Company...</option>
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

              {/* Pricing Details: Selling Price (Total MRP) | Down Payment | Document Fees | Amount Received (DP + Doc Fee) */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-1">
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">Selling Price (MRP)</label>
                  <div className="px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-sm font-bold text-slate-900">
                    {formatLKR(mrpTotal)}
                  </div>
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
                      : `Cash MRP = ${formatLKR(mrpTotal)}`}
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
                  disabled={isSubmitting || billItems.length === 0}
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
                        Complete Sale & Print Tax Invoice (Received: {formatLKR(effectiveAmountReceived)} • MRP: {formatLKR(mrpTotal)})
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

      {/* Add / Manage Custom Finance Companies Modal */}
      {isAddCompanyOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm print:hidden"
          onClick={() => setIsAddCompanyOpen(false)}
        >
          <div
            className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">Add / Manage Finance Companies</h3>
              <button
                type="button"
                onClick={() => setIsAddCompanyOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCustomCompany} className="space-y-3 text-xs">
              <div>
                <label className="text-slate-700 font-semibold block mb-1">Company / Payment Name *</label>
                <input
                  type="text"
                  required
                  value={newCompanyName}
                  onChange={(e) => setNewCompanyName(e.target.value)}
                  placeholder="e.g. LOLC Finance / MintPay / HNB Solo"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 items-center">
                <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer pt-3">
                  <input
                    type="checkbox"
                    checked={newCompanyTenure}
                    onChange={(e) => setNewCompanyTenure(e.target.checked)}
                    className="rounded border-slate-400 text-red-600 focus:ring-red-500"
                  />
                  <span>Installment Tenure</span>
                </label>

                <div>
                  <label className="text-slate-700 font-semibold block mb-1">Default Doc Fee (LKR)</label>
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
                disabled={isSavingCompany || !newCompanyName.trim()}
                className="w-full py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold shadow-sm transition disabled:opacity-50"
              >
                {isSavingCompany ? 'Saving...' : '+ Add & Select Company'}
              </button>
            </form>

            {customCompanies.length > 0 && (
              <div className="pt-3 border-t border-slate-100 space-y-1.5 text-xs">
                <div className="font-bold text-slate-600 uppercase text-[10px]">Custom Companies Added</div>
                <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {customCompanies.map((c) => (
                    <div key={c.id} className="px-3 py-2 flex items-center justify-between">
                      <div>
                        <span className="font-semibold text-slate-900">{c.name}</span>
                        <span className="text-[10px] text-slate-400 ml-2">
                          {c.useTenure ? 'Tenure ON' : 'Direct'} {c.defaultDocFee > 0 ? `• Doc ${formatLKR(c.defaultDocFee)}` : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomCompany(c)}
                        className="p-1 text-slate-400 hover:text-rose-600"
                        title="Remove custom company"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Barcode Camera Scanner Modal (Strict IMEI 1 Slit Scanner -> auto adds to bill!) */}
      <CameraScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={(code) => handleAddOrLookupImei(code)}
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
