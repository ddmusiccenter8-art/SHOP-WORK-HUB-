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
  cleanForFirestore,
  DEFAULT_HO_PROFIT_PERCENT,
  DEFAULT_SHOP_OWN_HO_CUT_PERCENT,
  calculateBranchLoanFinancials,
  calculateShopLedgerSummary,
  getSaleEffectiveSettlement,
  isHeadOfficeStockSale,
  isCashSaleSubmission,
  roundCurrency
} from '../../utils';
import { CameraScannerModal } from '../common/CameraScannerModal';
import { SettlementProofModal } from '../common/SettlementProofModal';
import { cleanupExpiredCompletedSales } from '../../services/settlementReceipts';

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
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'payment_sent' | 'paid' | 'correction_requested'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [branchVerifyTarget, setBranchVerifyTarget] = useState<{
    sale: SaleSubmission;
    expectedSettlement: number;
  } | null>(null);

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
  const [cashCommission, setCashCommission] = useState<number>(0);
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

  const hoProfitPct = activeShop?.hoPercent ?? DEFAULT_HO_PROFIT_PERCENT;
  const shopOwnCutPct = activeShop?.shopOwnPercent ?? activeShop?.profitPercentage ?? DEFAULT_SHOP_OWN_HO_CUT_PERCENT;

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

  // Check IMEI across ALL Head Office inventory (not sold) so HO stock auto-detects reliably
  const matchedInventoryItem = useMemo(() => {
    const clean = imei.trim();
    if (!clean) return undefined;
    return allInventory.find(
      (i) =>
        (i.imei === clean || i.imei2 === clean) &&
        !String(i.status || '').toLowerCase().includes('sold')
    );
  }, [allInventory, imei]);

  const alreadySoldInventoryItem = useMemo(() => {
    const clean = imei.trim();
    if (!clean || matchedInventoryItem) return undefined;
    return allInventory.find(
      (i) =>
        (i.imei === clean || i.imei2 === clean) &&
        String(i.status || '').toLowerCase().includes('sold')
    );
  }, [allInventory, imei, matchedInventoryItem]);

  // Live financial preview for the submission form
  const liveLoanPreview = useMemo(() => {
    return calculateBranchLoanFinancials({
      mrp,
      downPayment,
      docFee,
      stockSource: matchedInventoryItem ? 'HO' : 'Shop',
      hoPercent: hoProfitPct,
      shopOwnPercent: shopOwnCutPct,
    });
  }, [mrp, downPayment, docFee, matchedInventoryItem, hoProfitPct, shopOwnCutPct]);

  // Handle IMEI lookup for submission (checks all unsold Head Office inventory)
  const handleImeiScan = (scanned: string) => {
    const clean = scanned.trim();
    setImei(clean);
    if (!clean) return;
    const stockItem =
      allInventory.find(
        (i) =>
          (i.imei === clean || i.imei2 === clean) &&
          !String(i.status || '').toLowerCase().includes('sold')
      ) ||
      branchStock.find(
        (i) =>
          (i.imei === clean || i.imei2 === clean) &&
          !String(i.status || '').toLowerCase().includes('sold')
      );
    if (stockItem) {
      setModel(stockItem.model);
      setStorage(stockItem.storage || '4+128GB');
      const stockMrp = stockItem.mrp || 0;
      setMrp(stockMrp);
      if (loanType === 'Cash Sale') {
        setCashCommission(roundCurrency(stockMrp * (hoProfitPct / 100)));
      }
      playSound('beep');
    }
  };

  // Settlement Calculations (100% aligned with uniform 4% HO / Shop-Own rules)
  const settlement = useMemo(() => {
    return calculateShopLedgerSummary(submissions, activeShop);
  }, [submissions, activeShop]);

  // Auto-delete completed files once 1 year (365 days) has elapsed
  useEffect(() => {
    if (submissions.length === 0) return;
    cleanupExpiredCompletedSales(submissions);
  }, [submissions]);

  const awaitingBranchConfirmCount = useMemo(
    () => submissions.filter(s => s.workflowStage === 'payment_sent').length,
    [submissions]
  );

  // Fix an existing pending submission whose saved settlement predates the 4% rule
  const handleRecalculatePendingSale = async (sale: SaleSubmission, sourceOverride?: 'HO' | 'Shop') => {
    const invMatch = allInventory.find(i => i.imei === sale.imei || i.imei2 === sale.imei);
    const detectedSource: 'HO' | 'Shop' = sourceOverride || (invMatch ? 'HO' : (isHeadOfficeStockSale(sale) ? 'HO' : 'Shop'));
    const fin = calculateBranchLoanFinancials({
      mrp: Number(sale.mrp) || 0,
      downPayment: Number(sale.downPayment) || 0,
      docFee: Number(sale.docFee ?? sale.document) || 0,
      stockSource: detectedSource,
      hoPercent: hoProfitPct,
      shopOwnPercent: shopOwnCutPct,
    });

    const sourceLabel = detectedSource === 'HO' ? 'Head Office Stock (4% Shop Profit)' : 'Shop Own Stock (4% HQ Cut on Full MRP)';
    const msg =
      `Recalculate pending submission for ${sale.customerName}?\n\n` +
      `Stock Source: ${sourceLabel}\n` +
      `Old Settlement: ${formatLKR(sale.settlement ?? 0)}\n` +
      `New Settlement (4% Rule): ${formatLKR(fin.settlement)}\n` +
      (detectedSource === 'HO'
        ? `DP + Doc Cash Held for HQ: ${formatLKR(fin.cashHeldForHO)}`
        : `HQ 4% Commission Deducted: ${formatLKR(fin.hoCut)}`);

    if (!window.confirm(msg)) return;

    try {
      await updateDoc(doc(db, 'sales', sale.id), cleanForFirestore({
        stockSource: detectedSource,
        loanAmount: fin.loanAmount,
        settlement: fin.settlement,
        hoCut: fin.hoCut,
        hoPercent: hoProfitPct,
        shopOwnPercent: shopOwnCutPct,
        calculationVersion: 'v2_4pct',
      }));
      playSound('success');
    } catch (err) {
      alert('Error updating calculation: ' + String(err));
    }
  };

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
      const matchedStock = matchedInventoryItem;
      const isCash = loanType === 'Cash Sale';
      const stockSource: 'HO' | 'Shop' = matchedStock ? 'HO' : 'Shop';

      const loanFinancials = calculateBranchLoanFinancials({
        mrp,
        downPayment: isCash ? 0 : downPayment,
        docFee: isCash ? 0 : docFee,
        stockSource,
        hoPercent: hoProfitPct,
        shopOwnPercent: shopOwnCutPct,
      });

      const resolvedCashComm = isCash ? roundCurrency(cashCommission) : 0;
      const resolvedHeadOfficeDue = isCash ? roundCurrency(Math.max(0, mrp - resolvedCashComm)) : 0;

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
        saleType: isCash ? 'Cash Sale' : 'Loan',
        loanAmount: isCash ? 0 : loanFinancials.loanAmount,
        mrp: mrp,
        downPayment: isCash ? 0 : downPayment,
        docFee: isCash ? 0 : docFee,
        document: isCash ? 0 : docFee,
        settlement: isCash ? 0 : loanFinancials.settlement,
        hoCut: isCash ? resolvedHeadOfficeDue : loanFinancials.hoCut,
        hoPercent: hoProfitPct,
        shopOwnPercent: shopOwnCutPct,
        calculationVersion: 'v2_4pct',
        ...(isCash
          ? {
              cashSalePrice: mrp,
              shopCommission: resolvedCashComm,
              headOfficeDue: resolvedHeadOfficeDue,
            }
          : {}),
        stockSource,
        inventoryDocId: matchedStock?.id || null,
        spNumber: spNumber.trim(),
        status: isCash ? 'Cash Payment Pending' : 'New',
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
          status: isCash ? 'Cash Sold (Pending HO Payment)' : 'Sold',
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
      setCashCommission(0);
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
      if (statusFilter === 'payment_sent') {
        if (s.workflowStage !== 'payment_sent') return false;
      } else if (statusFilter !== 'all' && s.status !== statusFilter) {
        return false;
      }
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
                HO: {hoProfitPct}% &bull; Own: {shopOwnCutPct}%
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
            <div className="text-xs text-emerald-800 font-semibold">Pending HQ Settlements</div>
            <div className="text-xl font-bold text-emerald-700 mt-1">{formatLKR(settlement.pendingSettlement)}</div>
            <div className="text-[10px] text-emerald-600 mt-0.5">HO Stock ({hoProfitPct}%) + Own Stock net</div>
          </div>

          <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-2xl">
            <div className="text-xs text-amber-800 font-semibold">Cash Held for HQ</div>
            <div className="text-xl font-bold text-amber-700 mt-1">{formatLKR(settlement.totalCashHeldByAgent)}</div>
            <div className="text-[10px] text-amber-700 mt-0.5">
              HO DP+Doc: {formatLKR(settlement.pendingHODpDocTotal)} &bull; Cash: {formatLKR(settlement.pendingDirectCashDueToHO)}
            </div>
          </div>

          <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-2xl">
            <div className="text-xs text-blue-800 font-semibold">Settlements Paid by HQ</div>
            <div className="text-xl font-bold text-blue-700 mt-1">{formatLKR(settlement.paidSettlement)}</div>
            <div className="text-[10px] text-blue-600 mt-0.5">Completed payouts</div>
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
              {settlement.netBalancePosition >= 0
                ? 'Pending Settlement - Cash Held'
                : 'Cash Held - Pending Settlement'}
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
                  if (lt === 'Fintrex') {
                    setDocFee(2600);
                  } else if (lt === 'Cash Sale') {
                    setDocFee(0);
                    setDownPayment(0);
                    setCashCommission(roundCurrency(mrp * (hoProfitPct / 100)));
                  } else {
                    setDocFee(0);
                  }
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
              <label className="text-xs font-semibold text-slate-600 block mb-1">
                {loanType === 'Cash Sale' ? 'Cash Selling Price (LKR) *' : 'Retail Selling MRP (LKR) *'}
              </label>
              <input
                type="number"
                required
                value={mrp || ''}
                onChange={(e) => {
                  const val = parseFloat(e.target.value) || 0;
                  setMrp(val);
                  if (loanType === 'Cash Sale') {
                    setCashCommission(roundCurrency(val * (hoProfitPct / 100)));
                  }
                }}
                placeholder="0.00"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-bold text-red-600"
              />
            </div>

            {loanType === 'Cash Sale' ? (
              <>
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">Shop Commission (LKR)</label>
                  <input
                    type="number"
                    value={cashCommission || ''}
                    onChange={(e) => setCashCommission(parseFloat(e.target.value) || 0)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold text-emerald-700"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">Due to Head Office</label>
                  <div className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-sm font-bold text-rose-700">
                    {formatLKR(Math.max(0, mrp - cashCommission))}
                  </div>
                </div>
              </>
            ) : (
              <>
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
              </>
            )}
          </div>

          {/* Live Stock Source Detection & 4% Rule Calculation Preview */}
          {imei.trim().length >= 4 && (
            <div className={`p-3.5 rounded-2xl border text-xs space-y-2 ${
              alreadySoldInventoryItem
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : matchedInventoryItem
                ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                : 'bg-blue-50 border-blue-200 text-blue-950'
            }`}>
              <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                {alreadySoldInventoryItem ? (
                  <span>
                    Warning: IMEI {imei} is already marked &ldquo;{alreadySoldInventoryItem.status}&rdquo; in HO Inventory!
                  </span>
                ) : matchedInventoryItem ? (
                  <span>
                    Head Office Stock Auto-Detected: {matchedInventoryItem.brand} {matchedInventoryItem.model} ({matchedInventoryItem.storage}) — Branch Profit Only ({hoProfitPct}% of MRP)
                  </span>
                ) : (
                  <span>
                    Shop Own Stock (New Supplier IMEI — Not in HO Inventory) — HQ Fee is {shopOwnCutPct}% of Full MRP
                  </span>
                )}
              </div>

              {loanType !== 'Cash Sale' && mrp > 0 && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 pt-1 border-t border-black/10">
                  <div>
                    <div className="text-[10px] opacity-75 uppercase font-semibold">Loan Amount</div>
                    <div className="font-bold">{formatLKR(liveLoanPreview.loanAmount)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] opacity-75 uppercase font-semibold">
                      {liveLoanPreview.stockSource === 'HO'
                        ? `Shop Profit (${hoProfitPct}% MRP)`
                        : `HQ Cut (${shopOwnCutPct}% Full MRP)`}
                    </div>
                    <div className="font-bold">
                      {liveLoanPreview.stockSource === 'HO'
                        ? formatLKR(liveLoanPreview.shopProfit)
                        : `- ${formatLKR(liveLoanPreview.hoCut)}`}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] opacity-75 uppercase font-semibold">
                      {liveLoanPreview.stockSource === 'HO'
                        ? 'DP + Doc Held for HQ'
                        : 'DP + Doc Taken in Cash'}
                    </div>
                    <div className="font-bold">{formatLKR(downPayment + docFee)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] opacity-75 uppercase font-semibold">HQ Settlement to Shop</div>
                    <div className="font-bold text-sm">
                      {formatLKR(liveLoanPreview.settlement)}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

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

            <div className="flex flex-wrap gap-1">
              {(['all', 'pending', 'payment_sent', 'paid', 'correction_requested'] as const).map(st => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg capitalize transition ${
                    statusFilter === st ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {st === 'payment_sent'
                    ? `Verify Slip (${awaitingBranchConfirmCount})`
                    : st === 'paid'
                    ? 'Paid / Done'
                    : st.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>
        </div>

        {awaitingBranchConfirmCount > 0 && statusFilter !== 'payment_sent' && (
          <div className="p-3 bg-blue-50 border border-blue-200 rounded-2xl flex flex-wrap items-center justify-between gap-2 text-xs text-blue-900">
            <span className="font-semibold">
              {awaitingBranchConfirmCount} settlement(s) sent by Head Office — please inspect the bank slip / reference & confirm receipt to complete.
            </span>
            <button
              type="button"
              onClick={() => setStatusFilter('payment_sent')}
              className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-bold transition"
            >
              Review & Confirm ({awaitingBranchConfirmCount})
            </button>
          </div>
        )}

        {/* Submissions Table */}
        <div className="border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100 text-xs bg-white/70">
          <div className="hidden md:flex bg-slate-50/80 p-3 items-center justify-between font-bold text-slate-700">
            <span className="w-32">Dates</span>
            <span className="flex-1 px-4">Customer &amp; Phone</span>
            <span className="w-48">Financials</span>
            <span className="w-32 text-center">Status</span>
            <span className="w-28 text-right">Action</span>
          </div>

          {filteredSubmissions.length === 0 ? (
            <div className="p-8 text-center text-slate-400">
              No submissions match current filters.
            </div>
          ) : (
            filteredSubmissions.map(sale => {
              const isCash = isCashSaleSubmission(sale);
              const isHO = isHeadOfficeStockSale(sale);
              const docCharge = Number(sale.docFee ?? sale.document) || 0;
              const effectiveSettlement = getSaleEffectiveSettlement(sale, hoProfitPct, shopOwnCutPct);
              const expected4PctFin = calculateBranchLoanFinancials({
                mrp: Number(sale.mrp) || 0,
                downPayment: Number(sale.downPayment) || 0,
                docFee: docCharge,
                stockSource: isHO ? 'HO' : 'Shop',
                hoPercent: hoProfitPct,
                shopOwnPercent: shopOwnCutPct,
              });
              const hasMathMismatch =
                !isCash &&
                sale.status === 'pending' &&
                Math.abs(effectiveSettlement - expected4PctFin.settlement) > 1;

              return (
              <div
                key={sale.id}
                onClick={() => {
                  if (sale.status === 'paid' || sale.hasReceiptPhoto || sale.settlementReference) {
                    setBranchVerifyTarget({ sale, expectedSettlement: effectiveSettlement });
                  }
                }}
                className={`p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 hover:bg-slate-50 transition ${
                  sale.status === 'paid' || sale.hasReceiptPhoto || sale.settlementReference ? 'cursor-pointer' : ''
                }`}
              >
                <div className="w-full md:w-32 space-y-0.5">
                  <div className="font-semibold text-slate-900">{sale.originalDate || '-'}</div>
                  <div className="text-[10px] text-slate-400">Entry: {formatDateTime(sale.systemDate)}</div>
                </div>

                <div className="flex-1 md:px-4 space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-slate-900">{sale.customerName}</span>
                    {isCash ? (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                        Cash Sale
                      </span>
                    ) : isHO ? (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                        HO Stock ({hoProfitPct}%)
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">
                        Shop Own ({shopOwnCutPct}% HQ)
                      </span>
                    )}
                    {sale.hasReceiptPhoto && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800">
                        Bank Slip
                      </span>
                    )}
                  </div>
                  <div className="text-slate-500 font-mono text-[11px] break-all">
                    NIC: {sale.customerNic || '-'} &bull; Tel: {sale.customerPhone || '-'}
                  </div>
                  <div className="text-[11px] font-semibold text-slate-700 break-words">
                    {sale.model} &bull; <span className="font-mono text-slate-500">IMEI: {sale.imei}</span>
                  </div>
                  {sale.settlementReference && (
                    <div className="text-[10px] text-blue-700 font-medium truncate">
                      HQ Ref: {sale.settlementReference}
                    </div>
                  )}
                  {sale.correctionReason && (
                    <div className="mt-1 p-1.5 bg-red-50 border border-red-200 rounded-md text-red-700 font-semibold text-[11px] flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>HQ Note: {sale.correctionReason}</span>
                    </div>
                  )}
                </div>

                <div className="w-full md:w-48 space-y-0.5">
                  <div className="font-bold text-slate-900">MRP: {formatLKR(sale.mrp)}</div>
                  {isCash ? (
                    <>
                      <div className="text-[11px] text-rose-700 font-semibold">
                        HQ Due: {formatLKR(sale.headOfficeDue ?? Math.max(0, (sale.cashSalePrice || sale.mrp) - (sale.shopCommission || 0)))}
                      </div>
                      <div className="text-[10px] text-emerald-700">
                        Comm: {formatLKR(sale.shopCommission || 0)}
                      </div>
                    </>
                  ) : isHO ? (
                    <>
                      <div className="text-[11px] text-emerald-700 font-semibold">
                        Profit ({hoProfitPct}%): {formatLKR(sale.settledAmount ?? effectiveSettlement)}
                      </div>
                      {(sale.downPayment > 0 || docCharge > 0) && (
                        <div className="text-[10px] text-amber-700 font-medium">
                          DP+Doc Held: {formatLKR((sale.downPayment || 0) + docCharge)}
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="text-[11px] text-emerald-700 font-semibold">
                        Settlement: {formatLKR(sale.settledAmount ?? effectiveSettlement)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        HQ {shopOwnCutPct}%: {formatLKR(sale.hoCut ?? expected4PctFin.hoCut)}
                        {(sale.downPayment > 0 || docCharge > 0) && ` • DP+Doc: ${formatLKR((sale.downPayment || 0) + docCharge)}`}
                      </div>
                    </>
                  )}
                </div>

                <div className="flex md:block items-center justify-between w-full md:w-32 md:text-center space-y-0.5 pt-1 md:pt-0 border-t md:border-t-0 border-slate-100">
                  <span className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-bold ${
                    sale.workflowStage === 'payment_sent'
                      ? 'bg-blue-100 text-blue-800 border border-blue-200'
                      : sale.status === 'paid'
                      ? 'bg-emerald-100 text-emerald-800'
                      : sale.status === 'correction_requested'
                      ? 'bg-rose-100 text-rose-800 border border-rose-300'
                      : 'bg-amber-100 text-amber-800'
                  }`}>
                    {sale.workflowStage === 'payment_sent'
                      ? 'PAYMENT SENT'
                      : sale.status === 'paid'
                      ? 'COMPLETED'
                      : sale.status === 'correction_requested'
                      ? 'Need Correction'
                      : 'PENDING'}
                  </span>
                  {sale.autoDeleteAt && (
                    <div className="text-[9px] text-slate-400">
                      Exp: {new Date(sale.autoDeleteAt).toLocaleDateString('en-GB')}
                    </div>
                  )}
                </div>

                <div className="w-full md:w-28 text-right space-y-1" onClick={(e) => e.stopPropagation()}>
                  {sale.workflowStage === 'payment_sent' ? (
                    <button
                      type="button"
                      onClick={() => setBranchVerifyTarget({ sale, expectedSettlement: effectiveSettlement })}
                      className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-bold transition shadow-xs"
                    >
                      Verify & Confirm
                    </button>
                  ) : sale.status === 'correction_requested' ? (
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
                  ) : hasMathMismatch ? (
                    <button
                      type="button"
                      onClick={() => handleRecalculatePendingSale(sale)}
                      className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-md text-[10px] font-bold transition shadow-xs"
                      title={`Update to 4% rule (${formatLKR(expected4PctFin.settlement)})`}
                    >
                      Fix 4% Math
                    </button>
                  ) : sale.status === 'paid' && (sale.hasReceiptPhoto || sale.settlementReference) ? (
                    <button
                      type="button"
                      onClick={() => setBranchVerifyTarget({ sale, expectedSettlement: effectiveSettlement })}
                      className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-md text-[11px] font-bold transition"
                    >
                      View Slip
                    </button>
                  ) : (
                    <span className="text-slate-400 text-[11px]">Recorded</span>
                  )}
                </div>
              </div>
              );
            })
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

      {/* Branch Settlement Slip & Confirmation Modal */}
      <SettlementProofModal
        sale={branchVerifyTarget?.sale || null}
        mode="branch"
        expectedSettlement={branchVerifyTarget?.expectedSettlement || 0}
        onClose={() => setBranchVerifyTarget(null)}
      />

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
