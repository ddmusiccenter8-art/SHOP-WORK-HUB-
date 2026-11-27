import React, { useState, useEffect, useMemo } from 'react';
import { 
  Building2, 
  PlusCircle, 
  AlertCircle, 
  Barcode, 
  Search
} from 'lucide-react';
import { 
  db, 
  collection, 
  query, 
  onSnapshot, 
  addDoc, 
  updateDoc, 
  doc
} from '../../services/firebase';
import type { SaleSubmission, InventoryItem, RegisteredShop } from '../../types';
import {
  formatLKR,
  formatDateTime,
  playSound,
  normalizeShop,
  normalizeSaleSubmission,
  normalizeInventory,
  doesInventoryMatchShop,
  cleanForFirestore
} from '../../utils';
import { CameraScannerModal } from '../common/CameraScannerModal';

interface BranchDashboardProps {
  currentShopName?: string;
  currentUserEmail?: string;
  isHeadOfficeAdminView?: boolean;
}

export const BranchDashboard: React.FC<BranchDashboardProps> = ({
  currentShopName = 'Methmi Mobile - Serunuwara',
  currentUserEmail,
  isHeadOfficeAdminView = false,
}) => {
  const [activeShopName, setActiveShopName] = useState(currentShopName);
  const [shops, setShops] = useState<RegisteredShop[]>([]);
  const [rawSalesDocs, setRawSalesDocs] = useState<Array<{ id: string; raw: Record<string, unknown> }>>([]);
  const [allInventory, setAllInventory] = useState<InventoryItem[]>([]);

  // Submissions Filter
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'paid' | 'correction_requested'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // New Submission Form
  const [showNewEntry, setShowNewEntry] = useState(false);
  const [loanType, setLoanType] = useState<'Dialog Lesi Pay' | 'Fintrex' | 'Pure Loan' | 'Cash Sale'>('Dialog Lesi Pay');
  const [customerName, setCustomerName] = useState('');
  const [customerNic, setCustomerNic] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [imei, setImei] = useState('');
  const [imei2, setImei2] = useState('');
  const [model, setModel] = useState('');
  const [storage, setStorage] = useState('4+128GB');
  const [mrp, setMrp] = useState<number>(0);
  const [downPayment, setDownPayment] = useState<number>(0);
  const [docFee, setDocFee] = useState<number>(0);
  const [spNumber, setSpNumber] = useState('');
  const [originalDate, setOriginalDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);

  // Correction Modal State
  const [correctingSale, setCorrectingSale] = useState<SaleSubmission | null>(null);
  const [correctionCustomerName, setCorrectionCustomerName] = useState('');
  const [correctionNic, setCorrectionNic] = useState('');
  const [correctionPhone, setCorrectionPhone] = useState('');
  const [correctionImei, setCorrectionImei] = useState('');

  // Active Shop Details
  const activeShop = useMemo(() => {
    const emailLow = (currentUserEmail || '').toLowerCase();
    return shops.find(s =>
      (!isHeadOfficeAdminView && emailLow && s.email.toLowerCase() === emailLow) ||
      s.shopName.toLowerCase() === activeShopName.toLowerCase()
    );
  }, [shops, activeShopName, currentUserEmail, isHeadOfficeAdminView]);

  const profitPct = activeShop?.profitPercentage || 7;

  // Listen to Registered Shops
  useEffect(() => {
    const q = query(collection(db, 'registered_shops'));
    const unsub = onSnapshot(q, (snapshot) => {
      const items: RegisteredShop[] = [];
      snapshot.forEach(d => items.push(normalizeShop(d.id, d.data() as Record<string, unknown>)));
      setShops(items);
      if (isHeadOfficeAdminView && items.length > 0 && (!activeShopName || !items.some(i => i.shopName.toLowerCase() === activeShopName.toLowerCase()))) {
        const firstShop = items.find(i => !i.isCashier) || items[0];
        if (firstShop) setActiveShopName(firstShop.shopName);
      } else if (!isHeadOfficeAdminView && currentUserEmail) {
        const matched = items.find(i => i.email.toLowerCase() === currentUserEmail.toLowerCase());
        if (matched && matched.shopName !== activeShopName) {
          setActiveShopName(matched.shopName);
        }
      }
    }, (err) => {
      console.warn("Branch shops listener warning:", err.message);
    });
    return () => unsub();
  }, [activeShopName, isHeadOfficeAdminView, currentUserEmail]);

  // Listen to Sales (fetch all & match both legacy shopId email and modern shopName)
  useEffect(() => {
    const q = query(collection(db, 'sales'));
    const unsub = onSnapshot(q, (snapshot) => {
      const list: Array<{ id: string; raw: Record<string, unknown> }> = [];
      snapshot.forEach(d => list.push({ id: d.id, raw: d.data() as Record<string, unknown> }));
      setRawSalesDocs(list);
    }, (err) => {
      console.warn("Branch sales listener warning:", err.message);
    });
    return () => unsub();
  }, []);

  // Listen to Inventory (fetch all & match using legacy shop/location matching rules)
  useEffect(() => {
    const q = query(collection(db, 'inventory'));
    const unsub = onSnapshot(q, (snapshot) => {
      const items: InventoryItem[] = [];
      snapshot.forEach(d => items.push(normalizeInventory(d.id, d.data() as Record<string, unknown>)));
      setAllInventory(items);
    }, (err) => {
      console.warn("Branch inventory listener warning:", err.message);
    });
    return () => unsub();
  }, []);

  const submissions = useMemo(() => {
    const activeEmail = (activeShop?.email || (!isHeadOfficeAdminView ? currentUserEmail : '') || '').toLowerCase();
    const activeLow = activeShopName.toLowerCase();
    const list = rawSalesDocs
      .map(d => normalizeSaleSubmission(d.id, d.raw, shops))
      .filter(s => {
        if (activeEmail && s.shopId.toLowerCase() === activeEmail) return true;
        return s.shopName.toLowerCase() === activeLow;
      });
    list.sort((a, b) => b.timestampMs - a.timestampMs);
    return list;
  }, [rawSalesDocs, shops, activeShop, activeShopName, currentUserEmail, isHeadOfficeAdminView]);

  const branchStock = useMemo(() => {
    const targetShop: RegisteredShop = activeShop || {
      id: '',
      shopName: activeShopName,
      ownerName: '',
      email: (!isHeadOfficeAdminView ? currentUserEmail : '') || '',
      phone: '',
      profitPercentage: 7,
      loanCommission: 7,
      status: 'active',
      createdAt: '',
    };
    return allInventory.filter(item => doesInventoryMatchShop(item, targetShop));
  }, [allInventory, activeShop, activeShopName, currentUserEmail, isHeadOfficeAdminView]);

  // Handle IMEI lookup for submission
  const handleImeiScan = (scanned: string) => {
    setImei(scanned.trim());
    const stockItem = branchStock.find(i => i.imei === scanned.trim() || i.imei2 === scanned.trim());
    if (stockItem) {
      setModel(stockItem.model);
      setStorage(stockItem.storage);
      setMrp(stockItem.mrp || 0);
      playSound('beep');
    }
  };

  // Settlement Calculations (100% aligned with legacy admin.html & shop.html)
  const settlement = useMemo(() => {
    let totalLoans = 0;
    let totalEarnedProfit = 0;
    let paidSettlement = 0;
    let pendingSettlement = 0;
    let downPaymentCollected = 0;
    let docFeeCollected = 0;
    let pendingDirectCashDueToHO = 0;

    submissions.forEach(sale => {
      const saleMrp = Number(sale.mrp) || 0;
      const downPay = Number(sale.downPayment) || 0;
      const docCharge = Number(sale.docFee ?? sale.document) || 0;
      totalLoans += saleMrp;

      const isCash = sale.saleType === 'Cash Sale' || sale.loanType === 'Cash Sale' || sale.rawStatus === 'Cash Payment Pending';
      const isHO = sale.stockSource === 'HO' || sale.stockSource === 'Head Office';
      const earned = sale.settlement !== undefined
        ? Number(sale.settlement)
        : (saleMrp - downPay) * (profitPct / 100);

      if (!isCash) {
        totalEarnedProfit += earned;
      }

      if (sale.status === 'paid') {
        paidSettlement += earned;
      } else if (sale.status === 'pending') {
        if (isCash) {
          const cPrice = Number(sale.cashSalePrice || sale.mrp || 0);
          const cComm = Number(sale.shopCommission || 0);
          pendingDirectCashDueToHO += Number(sale.headOfficeDue ?? (cPrice - cComm));
        } else {
          pendingSettlement += earned;
          if (isHO || !sale.stockSource) {
            downPaymentCollected += downPay;
            docFeeCollected += docCharge;
          }
        }
      }
    });

    const totalCashHeldByAgent = pendingDirectCashDueToHO + downPaymentCollected + docFeeCollected;
    const netBalancePosition = pendingSettlement - totalCashHeldByAgent;

    return {
      totalLoans,
      totalEarnedProfit,
      paidSettlement,
      pendingSettlement,
      downPaymentCollected,
      docFeeCollected,
      totalCashHeldByAgent,
      netBalancePosition,
    };
  }, [submissions, profitPct]);

  // Submit New Sale (writing both legacy and modern fields)
  const handleSubmitEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!imei.trim() || !customerName.trim() || !mrp) {
      alert('Please fill in IMEI, Customer Name, and MRP.');
      return;
    }

    setIsSubmitting(true);
    try {
      const now = new Date();
      const nowMs = Date.now();
      const matchedStock = branchStock.find(i => i.imei === imei.trim());
      const calcLoan = Math.max(0, mrp - downPayment);
      const calcSettlement = calcLoan * (profitPct / 100);

      const newSubmissionPayload = cleanForFirestore({
        shopId: activeShop?.email || currentUserEmail || activeShop?.id || activeShopName,
        shopName: activeShopName,
        customerName: customerName.trim(),
        name: customerName.trim(),
        customerNic: customerNic.trim(),
        nic: customerNic.trim(),
        customerPhone: customerPhone.trim(),
        phone: customerPhone.trim(),
        model: model.trim(),
        storage: storage.trim(),
        imei: imei.trim(),
        imei2: imei2.trim(),
        loanType: loanType,
        saleType: loanType === 'Cash Sale' ? 'Cash Sale' : 'Loan',
        loanAmount: calcLoan,
        mrp: mrp,
        downPayment: downPayment,
        docFee: docFee,
        document: docFee,
        settlement: calcSettlement,
        stockSource: matchedStock ? 'HO' : 'Shop',
        inventoryDocId: matchedStock?.id || null,
        spNumber: spNumber.trim(),
        status: 'New',
        paymentStatus: 'Pending',
        timestamp: nowMs,
        systemDate: now.toISOString(),
        date: originalDate,
        originalDate: originalDate,
        entryDate: now.toISOString().split('T')[0],
      });

      const saleDocRef = await addDoc(collection(db, 'sales'), newSubmissionPayload);

      if (matchedStock) {
        await updateDoc(doc(db, 'inventory', matchedStock.id), {
          status: loanType === 'Cash Sale' ? 'Cash Sold (Pending HO Payment)' : 'Sold',
          soldAt: nowMs,
          soldDate: now.toISOString(),
          salesDocId: saleDocRef.id,
          saleDocId: saleDocRef.id,
        });
      }

      playSound('success');
      alert('Submission successfully entered and sent to Head Office for settlement!');

      setShowNewEntry(false);
      setCustomerName('');
      setCustomerNic('');
      setCustomerPhone('');
      setImei('');
      setImei2('');
      setModel('');
      setMrp(0);
      setDownPayment(0);
      setDocFee(0);
      setSpNumber('');
    } catch (err: unknown) {
      alert('Error saving submission: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Submit Correction
  const handleSaveCorrection = async () => {
    if (!correctingSale) return;
    try {
      await updateDoc(doc(db, 'sales', correctingSale.id), {
        customerName: correctionCustomerName.trim(),
        name: correctionCustomerName.trim(),
        customerNic: correctionNic.trim(),
        nic: correctionNic.trim(),
        customerPhone: correctionPhone.trim(),
        phone: correctionPhone.trim(),
        imei: correctionImei.trim(),
        status: 'New',
        paymentStatus: 'Pending',
        correctionReason: null,
      });
      playSound('success');
      alert('Correction submitted! This submission is now pending Head Office approval.');
      setCorrectingSale(null);
    } catch (err) {
      alert('Error updating submission: ' + String(err));
    }
  };

  // Filter submissions list
  const filteredSubmissions = useMemo(() => {
    return submissions.filter(s => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          s.customerName?.toLowerCase().includes(q) ||
          s.customerNic?.toLowerCase().includes(q) ||
          s.imei?.includes(q) ||
          s.spNumber?.toLowerCase().includes(q) ||
          s.model?.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [submissions, statusFilter, searchQuery]);

  return (
    <div className="space-y-6">
      {/* Branch Header & Selector */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-5 glass-panel rounded-3xl">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 bg-red-600 text-white rounded-2xl flex items-center justify-center font-bold shadow-md shadow-red-500/30">
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Branch Portal</div>
            <div className="flex items-center gap-2">
              {isHeadOfficeAdminView ? (
                <select
                  value={activeShopName}
                  onChange={(e) => setActiveShopName(e.target.value)}
                  className="min-w-[200px] text-lg font-bold text-slate-900 bg-transparent border-b border-red-500 pb-0.5 focus:outline-none cursor-pointer"
                >
                  {shops.length === 0 ? (
                    <option value={activeShopName}>{activeShopName}</option>
                  ) : (
                    shops.map(s => (
                      <option key={s.id} value={s.shopName}>{s.shopName}</option>
                    ))
                  )}
                </select>
              ) : (
                <h1 className="text-lg font-bold text-slate-900">{activeShopName}</h1>
              )}
              <span className="text-xs font-bold px-2.5 py-0.5 bg-red-100 text-red-700 rounded-full">
                {profitPct}% Commission
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowNewEntry(!showNewEntry)}
          className="flex items-center gap-2 px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition shadow-md shadow-red-600/30"
        >
          <PlusCircle className="w-4 h-4" />
          <span>{showNewEntry ? 'Close Entry Form' : 'New Sale / Loan Entry'}</span>
        </button>
      </div>

      {/* Head Office vs Shop Agent Settlement Position Card */}
      <div className="glass-panel p-6 rounded-3xl space-y-4 border border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Head Office Sales Settlement & Balance Position
            </h2>
            <p className="text-xs text-slate-500">Live breakdown of earned commissions, pending payments, and customer cash held in hand</p>
          </div>
          <div className="text-right">
            <span className="text-xs text-slate-400">Total Loans / MRP: </span>
            <span className="text-xs font-bold text-slate-800">{formatLKR(settlement.totalLoans)}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-2xl">
            <div className="text-xs text-emerald-800 font-semibold">Total Earned Profit</div>
            <div className="text-xl font-bold text-emerald-700 mt-1">{formatLKR(settlement.totalEarnedProfit)}</div>
            <div className="text-[10px] text-emerald-600 mt-0.5">Calculated at {profitPct}%</div>
          </div>

          <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-2xl">
            <div className="text-xs text-blue-800 font-semibold">Settlement (Paid / Completed)</div>
            <div className="text-xl font-bold text-blue-700 mt-1">{formatLKR(settlement.paidSettlement)}</div>
            <div className="text-[10px] text-blue-600 mt-0.5">Transferred by HQ</div>
          </div>

          <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-2xl">
            <div className="text-xs text-amber-800 font-semibold">Settlement (Pending)</div>
            <div className="text-xl font-bold text-amber-700 mt-1">{formatLKR(settlement.pendingSettlement)}</div>
            <div className="text-[10px] text-amber-600 mt-0.5">Awaiting HQ release</div>
          </div>

          <div className={`p-4 rounded-2xl border ${
            settlement.netBalancePosition >= 0
              ? 'bg-purple-50/70 border-purple-200 text-purple-900'
              : 'bg-rose-50/70 border-rose-200 text-rose-900'
          }`}>
            <div className="text-xs font-semibold">
              {settlement.netBalancePosition >= 0 ? 'HQ Owes You (Net)' : 'Due to Head Office (Net)'}
            </div>
            <div className="text-xl font-bold mt-1">
              {formatLKR(Math.abs(settlement.netBalancePosition))}
            </div>
            <div className="text-[10px] opacity-80 mt-0.5">
              Less Cash Held: {formatLKR(settlement.totalCashHeldByAgent)}
            </div>
          </div>
        </div>
      </div>

      {/* New Submission Form Modal / Collapsible */}
      {showNewEntry && (
        <form onSubmit={handleSubmitEntry} className="glass-panel p-6 rounded-3xl space-y-4 animate-fade-in border-2 border-red-500/20">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <PlusCircle className="w-4 h-4 text-red-600" />
              <span>Submit New Loan / Cash Entry to Head Office</span>
            </h3>
            <span className="text-xs text-slate-500 font-mono">Branch: {activeShopName}</span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Financing / Loan Mode *</label>
              <select
                value={loanType}
                onChange={(e) => {
                  const lt = e.target.value as 'Dialog Lesi Pay' | 'Fintrex' | 'Pure Loan' | 'Cash Sale';
                  setLoanType(lt);
                  if (lt === 'Fintrex') setDocFee(2600);
                  else setDocFee(0);
                }}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              >
                <option value="Dialog Lesi Pay">Dialog Lesi Pay</option>
                <option value="Fintrex">Fintrex (Pure Loan)</option>
                <option value="Pure Loan">Other Pure Loan</option>
                <option value="Cash Sale">Sub-Shop Cash Sale</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Physical File Date *</label>
              <input
                type="date"
                required
                value={originalDate}
                onChange={(e) => setOriginalDate(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Customer Full Name *</label>
              <input
                type="text"
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Nimal Perera"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Customer NIC *</label>
              <input
                type="text"
                required
                value={customerNic}
                onChange={(e) => setCustomerNic(e.target.value)}
                placeholder="199512345678"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Customer Phone *</label>
              <input
                type="tel"
                required
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="0771234567"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Phone Model *</label>
              <input
                type="text"
                required
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="HONOR X5C Plus"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Phone Storage</label>
              <input
                type="text"
                value={storage}
                onChange={(e) => setStorage(e.target.value)}
                placeholder="4+128GB"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">SP / Finance File No</label>
              <input
                type="text"
                value={spNumber}
                onChange={(e) => setSpNumber(e.target.value)}
                placeholder="SP-098234"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono"
              />
            </div>
          </div>

          {/* IMEI & Pricing */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">IMEI Number *</label>
              <div className="flex gap-1">
                <input
                  type="text"
                  required
                  value={imei}
                  onChange={(e) => handleImeiScan(e.target.value)}
                  placeholder="867555..."
                  className="flex-1 px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono"
                />
                <button
                  type="button"
                  onClick={() => setIsScannerOpen(true)}
                  className="p-2 bg-slate-900 text-white rounded-xl text-xs hover:bg-slate-800"
                >
                  <Barcode className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Retail Selling MRP (LKR) *</label>
              <input
                type="number"
                required
                value={mrp || ''}
                onChange={(e) => setMrp(parseFloat(e.target.value) || 0)}
                placeholder="0.00"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-bold text-red-600"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Down Payment Collected</label>
              <input
                type="number"
                value={downPayment || ''}
                onChange={(e) => setDownPayment(parseFloat(e.target.value) || 0)}
                placeholder="0.00"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Doc Fee (Rs. 2600)</label>
              <input
                type="number"
                value={docFee || ''}
                onChange={(e) => setDocFee(parseFloat(e.target.value) || 0)}
                placeholder="2600.00"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowNewEntry(false)}
              className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold shadow-md transition disabled:opacity-50"
            >
              {isSubmitting ? 'Submitting...' : 'Send to Head Office'}
            </button>
          </div>
        </form>
      )}

      {/* My Head Office Allocated Stock */}
      <div className="glass-panel p-6 rounded-3xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              My Head Office Allocated Stock ({branchStock.filter(i => i.status === 'Allocated' || i.status === 'Available').length} Available)
            </h3>
            <p className="text-xs text-slate-500">Phones assigned to {activeShopName} — click "Sell This" to pre-fill a submission</p>
          </div>
          <span className="text-xs font-bold px-3 py-1 bg-blue-50 text-blue-700 rounded-full">
            Total Allocated: {branchStock.length} Units
          </span>
        </div>

        {branchStock.length === 0 ? (
          <div className="text-center py-6 text-xs text-slate-400">
            No phones currently allocated from Head Office to this branch.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-72 overflow-y-auto pr-1">
            {branchStock.map(item => {
              const isReady = item.status === 'Allocated' || item.status === 'Available';
              return (
                <div key={item.id} className="p-3 bg-white/80 border border-slate-200 rounded-xl flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{item.brand} {item.model} ({item.storage})</div>
                    <div className="font-mono text-[11px] text-slate-500">IMEI: {item.imei}</div>
                    <div className="text-[11px] font-semibold text-red-600">{formatLKR(item.mrp)}</div>
                  </div>
                  {isReady ? (
                    <button
                      type="button"
                      onClick={() => {
                        handleImeiScan(item.imei);
                        setShowNewEntry(true);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="px-2.5 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-[11px] font-bold shrink-0 transition"
                    >
                      Sell This
                    </button>
                  ) : (
                    <span className="px-2 py-0.5 bg-slate-100 text-slate-500 rounded-full text-[10px] font-bold shrink-0">
                      {item.status}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Submissions List with Two-Way Correction */}
      <div className="glass-panel p-6 rounded-3xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              My Submissions & Approvals ({submissions.length})
            </h3>
            <p className="text-xs text-slate-500">Track approvals, paid settlements, and files returned for correction</p>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search submissions..."
                className="pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none"
              />
            </div>

            <div className="flex gap-1">
              {(['all', 'pending', 'paid', 'correction_requested'] as const).map(st => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg capitalize transition ${
                    statusFilter === st ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {st.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Submissions Table */}
        <div className="border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100 text-xs bg-white/70">
          <div className="bg-slate-50/80 p-3 flex items-center justify-between font-bold text-slate-700">
            <span className="w-32">Dates</span>
            <span className="flex-1 px-4">Customer & Phone</span>
            <span className="w-40">Financials</span>
            <span className="w-32 text-center">Status</span>
            <span className="w-24 text-right">Action</span>
          </div>

          {filteredSubmissions.length === 0 ? (
            <div className="p-8 text-center text-slate-400">
              No submissions match current filters.
            </div>
          ) : (
            filteredSubmissions.map(sale => (
              <div key={sale.id} className="p-3.5 flex items-center justify-between hover:bg-slate-50 transition">
                <div className="w-32 space-y-0.5">
                  <div className="font-semibold text-slate-900">{sale.originalDate || '-'}</div>
                  <div className="text-[10px] text-slate-400">Entry: {formatDateTime(sale.systemDate)}</div>
                </div>

                <div className="flex-1 px-4 space-y-0.5">
                  <div className="font-bold text-slate-900">{sale.customerName}</div>
                  <div className="text-slate-500 font-mono text-[11px]">
                    NIC: {sale.customerNic || '-'} &bull; Tel: {sale.customerPhone || '-'}
                  </div>
                  <div className="text-[11px] font-semibold text-slate-700">
                    {sale.model} &bull; <span className="font-mono text-slate-500">IMEI: {sale.imei}</span>
                  </div>
                  {sale.correctionReason && (
                    <div className="mt-1 p-1.5 bg-red-50 border border-red-200 rounded-md text-red-700 font-semibold text-[11px] flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>HQ Note: {sale.correctionReason}</span>
                    </div>
                  )}
                </div>

                <div className="w-40 space-y-0.5">
                  <div className="font-bold text-slate-900">MRP: {formatLKR(sale.mrp)}</div>
                  <div className="text-[11px] text-emerald-700 font-semibold">
                    Profit: {formatLKR((sale.mrp - (sale.downPayment || 0)) * (profitPct / 100))}
                  </div>
                  {sale.downPayment > 0 && (
                    <div className="text-[10px] text-slate-500">Down Pay: {formatLKR(sale.downPayment)}</div>
                  )}
                </div>

                <div className="w-32 text-center">
                  <span className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-bold ${
                    sale.status === 'paid'
                      ? 'bg-emerald-100 text-emerald-800'
                      : sale.status === 'correction_requested'
                      ? 'bg-rose-100 text-rose-800 border border-rose-300'
                      : 'bg-amber-100 text-amber-800'
                  }`}>
                    {sale.status === 'correction_requested' ? '⚠️ Need Correction' : sale.status.toUpperCase()}
                  </span>
                </div>

                <div className="w-24 text-right">
                  {sale.status === 'correction_requested' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setCorrectingSale(sale);
                        setCorrectionCustomerName(sale.customerName);
                        setCorrectionNic(sale.customerNic);
                        setCorrectionPhone(sale.customerPhone);
                        setCorrectionImei(sale.imei);
                      }}
                      className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white rounded-md text-[11px] font-bold transition shadow-xs"
                    >
                      Fix & Resubmit
                    </button>
                  ) : (
                    <span className="text-slate-400 text-[11px]">Recorded</span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Two-Way Correction Modal */}
      {correctingSale && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl p-6 max-w-lg w-full space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <AlertCircle className="w-5 h-5 text-red-600" />
              <h3 className="text-base font-bold text-slate-900">Correct & Resubmit to Head Office</h3>
            </div>

            {correctingSale.correctionReason && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 font-medium">
                <strong>Head Office Feedback:</strong> {correctingSale.correctionReason}
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-slate-600 block mb-1 font-semibold">Customer Full Name</label>
                <input
                  type="text"
                  value={correctionCustomerName}
                  onChange={(e) => setCorrectionCustomerName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-600 block mb-1 font-semibold">Customer NIC</label>
                  <input
                    type="text"
                    value={correctionNic}
                    onChange={(e) => setCorrectionNic(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-600 block mb-1 font-semibold">Customer Phone</label>
                  <input
                    type="text"
                    value={correctionPhone}
                    onChange={(e) => setCorrectionPhone(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="text-slate-600 block mb-1 font-semibold">IMEI Number</label>
                <input
                  type="text"
                  value={correctionImei}
                  onChange={(e) => setCorrectionImei(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setCorrectingSale(null)}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveCorrection}
                className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition shadow-md"
              >
                Send Corrected Data to HQ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Barcode Camera Scanner */}
      <CameraScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={(code) => handleImeiScan(code)}
        title="Scan IMEI for Sale Submission"
      />
    </div>
  );
};
