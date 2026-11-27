import React, { useState, useEffect } from 'react';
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
  ShoppingBag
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
  limit
} from '../../services/firebase';
import type { InventoryItem, MainShopSale, StaffProfile } from '../../types';
import { formatLKR, playSound, normalizeInventory, normalizeMainShopSale, cleanForFirestore } from '../../utils';
import { CameraScannerModal } from '../common/CameraScannerModal';
import { PrintableInvoice } from './PrintableInvoice';

interface CashierPosProps {
  branchName?: string;
  cashierName?: string;
}

export const CashierPos: React.FC<CashierPosProps> = ({
  branchName = 'PERIYAPALAM, SERUNUWARA',
  cashierName = 'Head Office Cashier'
}) => {
  // Inventory & Sales State
  const [inventoryList, setInventoryList] = useState<InventoryItem[]>([]);
  const [todaySales, setTodaySales] = useState<MainShopSale[]>([]);
  const [staffList, setStaffList] = useState<StaffProfile[]>([]);

  // Active verified inventory item
  const [activeItem, setActiveItem] = useState<InventoryItem | null>(null);
  const [imeiInput, setImeiInput] = useState('');
  const [imeiError, setImeiError] = useState<string | null>(null);

  // Form State
  const [invoiceNo, setInvoiceNo] = useState('');
  const [saleType, setSaleType] = useState<'Cash Sale' | 'Dialog Lesi Pay' | 'Fintrex Loan'>('Cash Sale');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerNic, setCustomerNic] = useState('');
  const [staffName, setStaffName] = useState(cashierName);
  const [mrp, setMrp] = useState<number>(0);
  const [discount, setDiscount] = useState<number>(0);
  const [downPayment, setDownPayment] = useState<number>(0);
  const [docFee, setDocFee] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'Card' | 'Bank Transfer' | 'Dialog Lesi Pay'>('Cash');
  const [cashReceived, setCashReceived] = useState<number>(0);
  const [remarks, setRemarks] = useState('');

  // Modals
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [selectedSaleForPrint, setSelectedSaleForPrint] = useState<MainShopSale | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  // Generate unique invoice number
  const generateInvoiceNo = () => {
    const rand = Math.floor(100000 + Math.random() * 900000);
    return `INV-${rand}`;
  };

  useEffect(() => {
    setInvoiceNo(generateInvoiceNo());
  }, []);

  // Listen to Inventory (all stock normalized so legacy + new stock appear)
  useEffect(() => {
    const q = query(collection(db, 'inventory'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const items: InventoryItem[] = [];
      snapshot.forEach(docSnap => {
        items.push(normalizeInventory(docSnap.id, docSnap.data() as Record<string, unknown>));
      });
      items.sort((a, b) => b.timestampMs - a.timestampMs);
      setInventoryList(items);
    }, (err) => {
      console.warn("POS inventory listener warning:", err.message);
    });
    return () => unsubscribe();
  }, []);

  // Listen to Today's Sales (no composite index required)
  useEffect(() => {
    const today = new Date().toISOString().split('T')[0];
    const q = query(
      collection(db, 'main_shop_sales'),
      where('date', '==', today)
    );
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const sales: MainShopSale[] = [];
      snapshot.forEach(docSnap => {
        sales.push(normalizeMainShopSale(docSnap.id, docSnap.data() as Record<string, unknown>));
      });
      sales.sort((a, b) => b.timestampMs - a.timestampMs);
      setTodaySales(sales);
    }, (err) => {
      console.warn("Shift sales listener error:", err);
    });
    return () => unsubscribe();
  }, []);

  // Listen to Staff Profiles
  useEffect(() => {
    const q = query(collection(db, 'staff_profiles'), where('active', '==', true));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const staff: StaffProfile[] = [];
      snapshot.forEach(d => staff.push({ id: d.id, ...d.data() } as StaffProfile));
      setStaffList(staff);
    }, () => {});
    return () => unsubscribe();
  }, []);

  // Handle Barcode / IMEI Lookup
  const handleImeiLookup = async (lookupImei: string) => {
    const cleanImei = lookupImei.trim();
    if (!cleanImei) return;
    setImeiInput(cleanImei);
    setImeiError(null);

    // Search local list first
    let item = inventoryList.find(i => i.imei === cleanImei || i.imei2 === cleanImei);

    // If not in local snapshot, query Firestore
    if (!item) {
      try {
        const q1 = query(collection(db, 'inventory'), where('imei', '==', cleanImei), limit(1));
        const snap1 = await getDocs(q1);
        if (!snap1.empty) {
          item = { id: snap1.docs[0].id, ...snap1.docs[0].data() } as InventoryItem;
        } else {
          const q2 = query(collection(db, 'inventory'), where('imei2', '==', cleanImei), limit(1));
          const snap2 = await getDocs(q2);
          if (!snap2.empty) {
            item = { id: snap2.docs[0].id, ...snap2.docs[0].data() } as InventoryItem;
          }
        }
      } catch (err) {
        console.error("IMEI lookup error:", err);
      }
    }

    if (!item) {
      playSound('error');
      setImeiError(`IMEI ${cleanImei} is not found in inventory.`);
      setActiveItem(null);
      return;
    }

    // Check if already sold
    if (item.status === 'Sold' || item.status === 'Loan Sold' || item.status === 'Cash Sold') {
      playSound('error');
      setImeiError(`⚠️ ALREADY SOLD! IMEI ${cleanImei} (${item.model}) is marked as ${item.status}.`);
      setActiveItem(null);
      return;
    }

    // Item is available!
    playSound('beep');
    setActiveItem(item);
    setMrp(item.mrp || 0);
    setDiscount(0);
    if (saleType === 'Fintrex Loan') {
      setDocFee(2600);
    }
  };

  // Calculations
  const netPayable = Math.max(mrp - discount, 0);
  const balanceToReturn = Math.max(cashReceived - netPayable, 0);

  // Submit Sale & Print Bill
  const handleCompleteSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeItem) {
      setImeiError('Please scan or select a verified phone in stock first.');
      playSound('error');
      return;
    }

    if (!customerName.trim() || !customerPhone.trim()) {
      alert('Please enter Customer Name and Contact Number.');
      return;
    }

    setIsSubmitting(true);
    try {
      const now = new Date();
      const dateStr = now.toISOString().split('T')[0];
      const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      const nowMs = Date.now();
      const newSalePayload = cleanForFirestore({
        invoiceNumber: invoiceNo,
        invoiceNo: invoiceNo,
        spNumber: invoiceNo,
        saleType: saleType,
        source: 'Cashier POS',
        customerName: customerName.trim(),
        custName: customerName.trim(),
        customerNic: customerNic.trim(),
        custNic: customerNic.trim() || '-',
        customerPhone: customerPhone.trim(),
        custPhone: customerPhone.trim(),
        imei: activeItem.imei,
        model: activeItem.model,
        storage: activeItem.storage,
        mrp: mrp,
        sellingPrice: netPayable,
        buyPrice: activeItem.buyPrice || 0,
        discount: discount,
        items: [
          {
            imei: activeItem.imei,
            imei2: activeItem.imei2 || '',
            model: activeItem.model,
            storage: activeItem.storage || '',
            color: activeItem.color || '',
            mrp: mrp,
            buyPrice: activeItem.buyPrice || 0,
            discount: discount,
            finalPrice: netPayable,
            inventoryDocId: activeItem.id,
          }
        ],
        paymentMethod: paymentMethod,
        totalMrp: mrp,
        totalDiscount: discount,
        netTotal: netPayable,
        netProfit: netPayable - (activeItem.buyPrice || 0),
        downPayment: downPayment || 0,
        docFee: docFee || 0,
        cashPaid: cashReceived || netPayable,
        amountReceived: cashReceived || netPayable,
        changeAmount: balanceToReturn,
        changeGiven: balanceToReturn,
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

      // 2. Mark inventory item as Sold
      await updateDoc(doc(db, 'inventory', activeItem.id), {
        status: 'Sold',
        soldAt: nowMs,
        soldDate: dateStr,
        soldPrice: mrp,
        soldType: saleType,
        saleDocId: saleRef.id,
      });

      playSound('success');
      setSuccessBanner(`Sale completed! Invoice ${invoiceNo} issued.`);
      setSelectedSaleForPrint(fullSaleRecord);

      // Reset form
      setActiveItem(null);
      setImeiInput('');
      setCustomerName('');
      setCustomerPhone('');
      setCustomerNic('');
      setMrp(0);
      setDiscount(0);
      setCashReceived(0);
      setRemarks('');
      setInvoiceNo(generateInvoiceNo());
      setTimeout(() => setSuccessBanner(null), 5000);
    } catch (err: unknown) {
      console.error("Sale transaction error:", err);
      alert('Failed to complete sale: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Summary Metrics for Today
  const totalPhonesSoldToday = todaySales.length;
  const totalRevenueToday = todaySales.reduce((acc, s) => acc + (s.netTotal || 0), 0);
  const totalCashToday = todaySales.filter(s => s.paymentMethod === 'Cash').reduce((acc, s) => acc + (s.netTotal || 0), 0);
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
            <div className="text-2xl font-bold text-slate-900">{totalPhonesSoldToday} <span className="text-xs font-normal text-slate-500">Units</span></div>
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
            <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Card & Bank / Lesi Pay</div>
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
              <p className="text-xs text-slate-500">Scan or type IMEI to immediately verify stock and issue receipt</p>
            </div>
            <div className="text-right">
              <span className="text-xs font-mono font-bold text-red-600 bg-red-50 border border-red-200 px-2.5 py-1 rounded-lg">
                {invoiceNo}
              </span>
            </div>
          </div>

          {/* Barcode / IMEI Lookup Box */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-700 uppercase tracking-wide">
              Scan or Enter Phone IMEI *
            </label>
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
                  placeholder="e.g. 867555082089520 (Press Enter)"
                  className="w-full pl-3 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-mono font-medium focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                />
                <button
                  type="button"
                  onClick={() => handleImeiLookup(imeiInput)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-red-600 transition"
                  title="Search IMEI"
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
                <span>Camera Scan</span>
              </button>
            </div>

            {/* Quick Stock Picker Dropdown */}
            <div className="pt-1">
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value) handleImeiLookup(e.target.value);
                }}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-red-500"
              >
                <option value="">
                  📦 Quick Pick Available Stock ({inventoryList.filter(i => i.status === 'Available' || i.status === 'Allocated').length} units ready)...
                </option>
                {inventoryList
                  .filter(i => i.status === 'Available' || i.status === 'Allocated')
                  .slice(0, 60)
                  .map(i => (
                    <option key={i.id} value={i.imei}>
                      {i.brand} {i.model} ({i.storage}) — IMEI: {i.imei} [{formatLKR(i.mrp)}]
                    </option>
                  ))}
              </select>
            </div>

            {imeiError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                <span>{imeiError}</span>
              </div>
            )}
          </div>

          {/* Verified Item Card */}
          {activeItem && (
            <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-2xl flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-emerald-600 text-white rounded-xl flex items-center justify-center font-bold text-lg">
                  ✓
                </div>
                <div>
                  <div className="font-bold text-slate-900 text-sm">
                    {activeItem.brand} {activeItem.model} {activeItem.storage}
                  </div>
                  <div className="text-xs text-slate-600 font-mono">
                    IMEI: {activeItem.imei} {activeItem.color ? `• Color: ${activeItem.color}` : ''}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">Retail MRP</div>
                <div className="text-base font-bold text-emerald-800">{formatLKR(activeItem.mrp)}</div>
              </div>
            </div>
          )}

          {/* Customer & Sale Details Form */}
          <form onSubmit={handleCompleteSale} className="space-y-4 pt-2">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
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
                <label className="text-xs font-semibold text-slate-600 block mb-1">Customer Phone *</label>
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
                <label className="text-xs font-semibold text-slate-600 block mb-1">Customer NIC</label>
                <input
                  type="text"
                  value={customerNic}
                  onChange={(e) => setCustomerNic(e.target.value)}
                  placeholder="e.g. 199512345678"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-600 block mb-1">Sale Mode</label>
                <select
                  value={saleType}
                  onChange={(e) => {
                    const st = e.target.value as 'Cash Sale' | 'Dialog Lesi Pay' | 'Fintrex Loan';
                    setSaleType(st);
                    if (st === 'Fintrex Loan') setDocFee(2600);
                    else setDocFee(0);
                  }}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                >
                  <option value="Cash Sale">Cash Sale (Direct Retail)</option>
                  <option value="Dialog Lesi Pay">Dialog Lesi Pay</option>
                  <option value="Fintrex Loan">Fintrex Pure Loan</option>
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
                  {staffList.map(s => (
                    <option key={s.id} value={s.name}>{s.name} ({s.initials})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-600 block mb-1">Payment Method</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as 'Cash' | 'Card' | 'Bank Transfer' | 'Dialog Lesi Pay')}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
                >
                  <option value="Cash">Cash</option>
                  <option value="Card">Credit / Debit Card</option>
                  <option value="Bank Transfer">Bank Transfer / Online</option>
                  <option value="Dialog Lesi Pay">Dialog Lesi Pay</option>
                </select>
              </div>
            </div>

            {/* Pricing Details */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2">
              <div>
                <label className="text-xs font-semibold text-slate-600 block mb-1">Selling Price (MRP)</label>
                <input
                  type="number"
                  value={mrp || ''}
                  onChange={(e) => setMrp(parseFloat(e.target.value) || 0)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-bold focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-600 block mb-1">Discount (LKR)</label>
                <input
                  type="number"
                  value={discount || ''}
                  onChange={(e) => setDiscount(parseFloat(e.target.value) || 0)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-green-700 font-semibold focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>

              {saleType === 'Fintrex Loan' && (
                <>
                  <div>
                    <label className="text-xs font-semibold text-slate-600 block mb-1">Down Payment (LKR)</label>
                    <input
                      type="number"
                      value={downPayment || ''}
                      onChange={(e) => setDownPayment(parseFloat(e.target.value) || 0)}
                      placeholder="0.00"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-red-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-600 block mb-1">Doc Fee (Fintrex)</label>
                    <input
                      type="number"
                      value={docFee || ''}
                      onChange={(e) => setDocFee(parseFloat(e.target.value) || 0)}
                      placeholder="2600.00"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-red-500"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="text-xs font-semibold text-slate-600 block mb-1">Amount Received</label>
                <input
                  type="number"
                  value={cashReceived || ''}
                  onChange={(e) => setCashReceived(parseFloat(e.target.value) || 0)}
                  placeholder={netPayable ? String(netPayable) : '0.00'}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-600 block mb-1">Balance to Return</label>
                <div className="px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-sm font-bold text-slate-800">
                  {formatLKR(balanceToReturn)}
                </div>
              </div>
            </div>

            {/* Submit Button */}
            <div className="pt-3">
              <button
                type="submit"
                disabled={isSubmitting || !activeItem}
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
                    <span>Complete Sale & Print Tax Invoice ({formatLKR(netPayable)})</span>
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
              <span>Today's Issued Invoices ({todaySales.length})</span>
            </h3>
          </div>

          <div className="flex-1 overflow-y-auto space-y-2.5 max-h-[500px] pr-1">
            {todaySales.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-xs">
                No invoices issued yet today.
              </div>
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

                  <div className="text-xs font-semibold text-slate-800 truncate">
                    {sale.customerName}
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

      {/* Barcode Camera Scanner Modal */}
      <CameraScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={(code) => handleImeiLookup(code)}
        title="POS Ultra-HD Barcode / IMEI Scanner"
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
