import React, { useState, useEffect, useMemo } from 'react';
import { 
  CheckCircle2, 
  Clock, 
  RotateCcw, 
  Trash2, 
  Search, 
  Building2, 
  Filter, 
  MessageSquare,
  AlertTriangle
} from 'lucide-react';
import { 
  db, 
  collection, 
  query, 
  onSnapshot, 
  updateDoc, 
  deleteDoc, 
  doc,
  writeBatch
} from '../../services/firebase';
import type { SaleSubmission, RegisteredShop, InventoryItem } from '../../types';
import {
  formatLKR,
  formatDateTime,
  playSound,
  normalizeShop,
  normalizeSaleSubmission,
  normalizeInventory,
  cleanForFirestore,
  DEFAULT_HO_PROFIT_PERCENT,
  DEFAULT_SHOP_OWN_HO_CUT_PERCENT,
  calculateBranchLoanFinancials,
  getSaleEffectiveSettlement,
  isHeadOfficeStockSale,
  isCashSaleSubmission,
  isWithinCurrentMonthOrRecent
} from '../../utils';
import {
  cleanupExpiredCompletedSales,
  resetSettlementAndReceipt,
} from '../../services/settlementReceipts';
import { SettlementProofModal } from '../common/SettlementProofModal';

export const AdminSubmissionsManager: React.FC = () => {
  const [rawSalesDocs, setRawSalesDocs] = useState<Array<{ id: string; raw: Record<string, unknown> }>>([]);
  const [shops, setShops] = useState<RegisteredShop[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);

  // Filters
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'payment_sent' | 'paid' | 'correction_requested'>('all');
  const [selectedShop, setSelectedShop] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | 'week' | 'month'>('all');

  // Send back for correction modal
  const [correctionTarget, setCorrectionTarget] = useState<SaleSubmission | null>(null);
  const [correctionReason, setCorrectionReason] = useState('');
  const [isUpdating, setIsUpdating] = useState(false);

  // Settle & Dispatch Proof Modal
  const [activeSettlementTarget, setActiveSettlementTarget] = useState<{
    sale: SaleSubmission;
    expectedSettlement: number;
  } | null>(null);

  // Pre-Month Archive Cleanup Modal (protects current month & recent 3 days)
  const [isArchiveCleanupOpen, setIsArchiveCleanupOpen] = useState(false);
  const [isCleaningArchive, setIsCleaningArchive] = useState(false);

  // Listen to ALL Sales without orderBy('systemDate') so legacy docs with numeric timestamp appear
  useEffect(() => {
    const q = query(collection(db, 'sales'));
    const unsub = onSnapshot(q, (snapshot) => {
      const list: Array<{ id: string; raw: Record<string, unknown> }> = [];
      snapshot.forEach(d => list.push({ id: d.id, raw: d.data() as Record<string, unknown> }));
      setRawSalesDocs(list);
    }, (err) => {
      console.warn("Admin sales listener warning:", err.message);
    });
    return () => unsub();
  }, []);

  // Listen to Registered Shops
  useEffect(() => {
    const q = query(collection(db, 'registered_shops'));
    const unsub = onSnapshot(q, (snapshot) => {
      const list: RegisteredShop[] = [];
      snapshot.forEach(d => list.push(normalizeShop(d.id, d.data() as Record<string, unknown>)));
      setShops(list);
    }, (err) => {
      console.warn("Admin shops listener warning:", err.message);
    });
    return () => unsub();
  }, []);

  // Listen to Inventory (for auto-restoring IMEIs)
  useEffect(() => {
    const q = query(collection(db, 'inventory'));
    const unsub = onSnapshot(q, (snapshot) => {
      const list: InventoryItem[] = [];
      snapshot.forEach(d => list.push(normalizeInventory(d.id, d.data() as Record<string, unknown>)));
      setInventory(list);
    }, (err) => {
      console.warn("Admin inventory listener warning:", err.message);
    });
    return () => unsub();
  }, []);

  // Normalized submissions sorted newest first (preserving 100% of legacy workhub transactions)
  const submissions = useMemo(() => {
    const list = rawSalesDocs.map(d => normalizeSaleSubmission(d.id, d.raw, shops));
    list.sort((a, b) => b.timestampMs - a.timestampMs);
    return list;
  }, [rawSalesDocs, shops]);

  // Auto-delete completed files (and receipt images) once 1 full year has passed
  useEffect(() => {
    if (submissions.length === 0) return;
    cleanupExpiredCompletedSales(submissions);
  }, [submissions]);

  // Filter submissions
  const filteredSubmissions = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];

    return submissions.filter(s => {
      if (statusFilter === 'payment_sent') {
        if (s.workflowStage !== 'payment_sent') return false;
      } else if (statusFilter !== 'all' && s.status !== statusFilter) {
        return false;
      }
      if (selectedShop !== 'all' && s.shopName?.toLowerCase() !== selectedShop.toLowerCase()) return false;

      // Date filtering
      if (dateFilter === 'today') {
        const itemDate = s.originalDate || s.systemDate?.split('T')[0];
        if (itemDate !== todayStr) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          s.customerName?.toLowerCase().includes(q) ||
          s.customerNic?.toLowerCase().includes(q) ||
          s.imei?.includes(q) ||
          s.shopName?.toLowerCase().includes(q) ||
          s.spNumber?.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [submissions, statusFilter, selectedShop, dateFilter, searchQuery]);

  // Recalculate a pending sale under the uniform 4% rule
  const handleAdminRecalc4Pct = async (sale: SaleSubmission) => {
    const matchedShop = shops.find(
      s => s.shopName.toLowerCase() === sale.shopName.toLowerCase() || (s.email && s.email.toLowerCase() === sale.shopId.toLowerCase())
    );
    const hoRate = matchedShop?.hoPercent ?? DEFAULT_HO_PROFIT_PERCENT;
    const ownRate = matchedShop?.shopOwnPercent ?? matchedShop?.profitPercentage ?? DEFAULT_SHOP_OWN_HO_CUT_PERCENT;
    const invMatch = inventory.find(i => i.imei === sale.imei || i.imei2 === sale.imei);
    const detectedSource: 'HO' | 'Shop' = invMatch ? 'HO' : (isHeadOfficeStockSale(sale) ? 'HO' : 'Shop');

    const fin = calculateBranchLoanFinancials({
      mrp: Number(sale.mrp) || 0,
      downPayment: Number(sale.downPayment) || 0,
      docFee: Number(sale.docFee ?? sale.document) || 0,
      stockSource: detectedSource,
      hoPercent: hoRate,
      shopOwnPercent: ownRate,
    });

    const msg =
      `Apply uniform 4% rule to ${sale.customerName} (${sale.shopName})?\n\n` +
      `Detected Stock Source: ${detectedSource === 'HO' ? 'HO Inventory Stock (4% Shop Profit)' : 'Shop Own Stock (4% HQ Cut on Full MRP)'}\n` +
      `Old Settlement: ${formatLKR(sale.settlement ?? 0)}\n` +
      `New Settlement: ${formatLKR(fin.settlement)}`;
    if (!window.confirm(msg)) return;

    try {
      await updateDoc(doc(db, 'sales', sale.id), cleanForFirestore({
        stockSource: detectedSource,
        loanAmount: fin.loanAmount,
        settlement: fin.settlement,
        hoCut: fin.hoCut,
        hoPercent: hoRate,
        shopOwnPercent: ownRate,
        calculationVersion: 'v2_4pct',
      }));
      playSound('success');
    } catch (err) {
      alert('Error recalculating: ' + String(err));
    }
  };

  // Reset Paid/Sent submission back to Pending
  const handleResetToPending = async (sale: SaleSubmission) => {
    if (!window.confirm('Reset this submission back to Pending Settlement? (Attached receipt/reference will also be cleared)')) return;
    try {
      await resetSettlementAndReceipt(sale.id);
      playSound('beep');
    } catch (err) {
      alert('Error resetting status: ' + String(err));
    }
  };

  // Send Back For Correction
  const handleSendBackForCorrection = async () => {
    if (!correctionTarget || !correctionReason.trim()) {
      alert('Please enter a feedback reason for the branch.');
      return;
    }

    setIsUpdating(true);
    try {
      await updateDoc(doc(db, 'sales', correctionTarget.id), {
        status: 'Correction Required',
        correctionReason: correctionReason.trim(),
      });
      playSound('beep');
      setCorrectionTarget(null);
      setCorrectionReason('');
      alert('File returned to branch for correction.');
    } catch (err) {
      alert('Error: ' + String(err));
    } finally {
      setIsUpdating(false);
    }
  };

  // Cancel Submission & Auto-Restore IMEI
  const handleCancelAndRestoreStock = async (sale: SaleSubmission) => {
    if (!window.confirm(`Delete submission and RESTORE IMEI ${sale.imei} to Available stock in ${sale.shopName}?`)) return;

    try {
      // 1. Delete sale record
      await deleteDoc(doc(db, 'sales', sale.id));

      // 2. Find matching inventory item and restore
      const invItem = inventory.find(i => i.imei === sale.imei || i.id === sale.inventoryDocId);
      if (invItem) {
        await updateDoc(doc(db, 'inventory', invItem.id), {
          status: 'Available',
          soldDate: null,
          saleDocId: null,
        });
      }

      playSound('success');
      alert(`Submission cancelled and IMEI ${sale.imei} restored to available stock!`);
    } catch (err) {
      alert('Error cancelling submission: ' + String(err));
    }
  };

  // Overview KPIs
  const pendingCount = submissions.filter(s => s.status === 'pending').length;
  const paidCount = submissions.filter(s => s.status === 'paid').length;
  const correctionCount = submissions.filter(s => s.status === 'correction_requested').length;
  const totalMrpSubmitted = submissions.reduce((acc, s) => acc + (Number(s.mrp) || 0), 0);

  const preMonthSubmissions = useMemo(
    () =>
      submissions.filter(
        s => !isWithinCurrentMonthOrRecent(s.originalDate, s.timestampMs, s.systemDate, 3)
      ),
    [submissions]
  );

  const protectedMonthCount = submissions.length - preMonthSubmissions.length;

  const handleCleanPreMonthSubmissions = async () => {
    if (preMonthSubmissions.length === 0) {
      setIsArchiveCleanupOpen(false);
      return;
    }
    setIsCleaningArchive(true);
    try {
      const chunkSize = 200;
      for (let i = 0; i < preMonthSubmissions.length; i += chunkSize) {
        const chunk = preMonthSubmissions.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        chunk.forEach(s => {
          batch.delete(doc(db, 'sales', s.id));
          batch.delete(doc(db, 'settlement_receipts', s.id));
        });
        await batch.commit();
      }
      playSound('success');
      setIsArchiveCleanupOpen(false);
    } catch (err) {
      alert('Failed to clear pre-month files: ' + String(err));
    } finally {
      setIsCleaningArchive(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="glass-panel p-4 rounded-2xl flex items-center gap-3">
          <div className="w-12 h-12 bg-amber-100 text-amber-700 rounded-xl flex items-center justify-center font-bold">
            <Clock className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-500 uppercase">Pending Approvals</div>
            <div className="text-2xl font-bold text-amber-800">{pendingCount} <span className="text-xs font-normal text-slate-500">Files</span></div>
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl flex items-center gap-3">
          <div className="w-12 h-12 bg-emerald-100 text-emerald-700 rounded-xl flex items-center justify-center font-bold">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-500 uppercase">Settled / Paid</div>
            <div className="text-2xl font-bold text-emerald-800">{paidCount} <span className="text-xs font-normal text-slate-500">Files</span></div>
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl flex items-center gap-3">
          <div className="w-12 h-12 bg-rose-100 text-rose-700 rounded-xl flex items-center justify-center font-bold">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-500 uppercase">Need Correction</div>
            <div className="text-2xl font-bold text-rose-800">{correctionCount} <span className="text-xs font-normal text-slate-500">Files</span></div>
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl flex items-center gap-3">
          <div className="w-12 h-12 bg-red-100 text-red-700 rounded-xl flex items-center justify-center font-bold">
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-500 uppercase">Total Submissions Value</div>
            <div className="text-xl font-bold text-slate-900">{formatLKR(totalMrpSubmitted)}</div>
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="glass-panel p-5 rounded-3xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Status Buttons */}
          <div className="flex flex-wrap gap-1.5">
            {(['pending', 'payment_sent', 'paid', 'correction_requested', 'all'] as const).map(st => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize transition cursor-pointer ${
                  statusFilter === st
                    ? 'bg-red-600 text-white shadow-md shadow-red-600/30'
                    : 'bg-white/80 text-slate-600 hover:bg-white border border-slate-200'
                }`}
              >
                {st === 'pending'
                  ? 'Pending'
                  : st === 'payment_sent'
                  ? 'Sent (Awaiting Branch)'
                  : st === 'paid'
                  ? 'Paid / Completed'
                  : st === 'correction_requested'
                  ? 'Correction'
                  : 'All Files'}
              </button>
            ))}
          </div>

          {/* Shop Selector + Clean Old History Button */}
          <div className="flex flex-wrap items-center gap-2">
            {preMonthSubmissions.length > 0 && (
              <button
                type="button"
                onClick={() => setIsArchiveCleanupOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition"
                title="Delete pre-month legacy submissions while keeping current month & recent files intact"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Pre-Month ({preMonthSubmissions.length})</span>
              </button>
            )}
            <Building2 className="w-4 h-4 text-slate-400" />
            <select
              value={selectedShop}
              onChange={(e) => setSelectedShop(e.target.value)}
              className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-medium focus:outline-none"
            >
              <option value="all">All Sub-Shops & Partners</option>
              {shops.map(s => (
                <option key={s.id} value={s.shopName}>{s.shopName}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Search & Date Filter */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100">
          <div className="relative flex-1 min-w-[260px]">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by customer name, NIC, IMEI, SP number, or shop..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-slate-400 font-semibold flex items-center gap-1">
              <Filter className="w-3.5 h-3.5" /> Date:
            </span>
            {(['all', 'today', 'week', 'month'] as const).map(df => (
              <button
                key={df}
                type="button"
                onClick={() => setDateFilter(df)}
                className={`px-2.5 py-1 rounded-lg capitalize transition ${
                  dateFilter === df ? 'bg-slate-900 text-white font-bold' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {df}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Submissions Master Table */}
      <div className="glass-panel p-5 rounded-3xl space-y-3">
        <div className="flex items-center justify-between text-xs text-slate-500 font-medium pb-2 border-b border-slate-200">
          <span>Showing {filteredSubmissions.length} submissions</span>
          <span>Dual Date System: Physical File Date &bull; System Entry Date</span>
        </div>

        <div className="border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100 text-xs bg-white/70">
          <div className="hidden md:flex bg-slate-50 p-3 items-center justify-between font-bold text-slate-700">
            <span className="w-36">Shop &amp; Dates</span>
            <span className="flex-1 px-4">Customer &amp; Phone Details</span>
            <span className="w-52">Device &amp; Settlement</span>
            <span className="w-32 text-center">Status</span>
            <span className="w-40 text-right">Head Office Actions</span>
          </div>

          {filteredSubmissions.length === 0 ? (
            <div className="p-12 text-center text-slate-400">
              No submissions found matching criteria.
            </div>
          ) : (
            filteredSubmissions.map(sale => {
              const matchedShop = shops.find(
                s => s.shopName.toLowerCase() === sale.shopName.toLowerCase() || (s.email && s.email.toLowerCase() === sale.shopId.toLowerCase())
              );
              const hoRate = matchedShop?.hoPercent ?? DEFAULT_HO_PROFIT_PERCENT;
              const ownRate = matchedShop?.shopOwnPercent ?? matchedShop?.profitPercentage ?? DEFAULT_SHOP_OWN_HO_CUT_PERCENT;
              const isCash = isCashSaleSubmission(sale);
              const isHO = isHeadOfficeStockSale(sale);
              const docCharge = Number(sale.docFee ?? sale.document) || 0;
              const effectiveSettlement = getSaleEffectiveSettlement(sale, hoRate, ownRate);
              const expectedFin = calculateBranchLoanFinancials({
                mrp: Number(sale.mrp) || 0,
                downPayment: Number(sale.downPayment) || 0,
                docFee: docCharge,
                stockSource: isHO ? 'HO' : 'Shop',
                hoPercent: hoRate,
                shopOwnPercent: ownRate,
              });
              const hasMismatch = !isCash && sale.status === 'pending' && Math.abs(effectiveSettlement - expectedFin.settlement) > 1;

              return (
              <div
                key={sale.id}
                onClick={() => setActiveSettlementTarget({ sale, expectedSettlement: effectiveSettlement })}
                className="p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 hover:bg-slate-50 transition cursor-pointer"
                title="Click to open settlement slip / details"
              >
                <div className="w-full md:w-36 space-y-0.5 min-w-0">
                  <div className="font-bold text-slate-900 truncate" title={sale.shopName}>
                    {sale.shopName}
                  </div>
                  <div className="text-[11px] text-slate-500 font-medium">Doc: {sale.originalDate || '-'}</div>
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
                        HO Stock ({hoRate}%)
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">
                        Shop Own ({ownRate}% HQ)
                      </span>
                    )}
                    {sale.hasReceiptPhoto && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800">
                        Slip {sale.receiptSizeKb ? `${sale.receiptSizeKb}KB` : 'Attached'}
                      </span>
                    )}
                  </div>
                  <div className="text-slate-500 font-mono text-[11px] break-all">
                    NIC: {sale.customerNic || '-'} &bull; Tel: {sale.customerPhone || '-'}
                  </div>
                  {sale.settlementReference && (
                    <div className="text-[10px] text-blue-700 font-medium truncate">
                      Ref: {sale.settlementReference}
                    </div>
                  )}
                  {sale.correctionReason && (
                    <div className="p-1.5 bg-rose-50 border border-rose-200 rounded-md text-rose-700 font-semibold text-[11px] mt-1">
                      HQ Note: {sale.correctionReason}
                    </div>
                  )}
                </div>

                <div className="w-full md:w-52 space-y-0.5 min-w-0">
                  <div className="font-bold text-slate-900 truncate" title={sale.model}>{sale.model}</div>
                  <div className="text-slate-500 font-mono text-[11px] truncate">IMEI: {sale.imei}</div>
                  <div className="text-[11px]">
                    <span className="font-semibold text-slate-800">MRP: {formatLKR(sale.mrp)}</span>{' '}
                    <span className="text-[10px] text-slate-400">({sale.loanType})</span>
                  </div>
                  {isCash ? (
                    <div className="text-[11px] font-semibold text-rose-700">
                      HQ Due: {formatLKR(sale.headOfficeDue ?? Math.max(0, (sale.cashSalePrice || sale.mrp) - (sale.shopCommission || 0)))}
                    </div>
                  ) : (
                    <div className="text-[11px] font-semibold text-emerald-700">
                      {isHO ? `Profit (${hoRate}%): ` : 'Settlement: '}
                      {formatLKR(sale.settledAmount ?? effectiveSettlement)}
                      {(sale.downPayment > 0 || docCharge > 0) && (
                        <span className="text-[10px] text-slate-500 font-normal">
                          {' '}&bull; DP+Doc: {formatLKR((sale.downPayment || 0) + docCharge)}
                        </span>
                      )}
                    </div>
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
                      ? 'SENT • WAIT BRANCH'
                      : sale.status === 'paid'
                      ? 'COMPLETED'
                      : sale.status === 'correction_requested'
                      ? 'CORRECTION REQ'
                      : 'PENDING'}
                  </span>
                  {sale.autoDeleteAt && (
                    <div className="text-[9px] text-slate-400">
                      Exp: {new Date(sale.autoDeleteAt).toLocaleDateString('en-GB')}
                    </div>
                  )}
                </div>

                <div className="w-full md:w-40 flex flex-wrap items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                  {sale.status === 'pending' && (
                    <>
                      {hasMismatch && (
                        <button
                          type="button"
                          onClick={() => handleAdminRecalc4Pct(sale)}
                          className="px-2 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-md text-[10px] font-bold transition shadow-xs"
                          title={`Recalculate to 4% rule (${formatLKR(expectedFin.settlement)})`}
                        >
                          Fix 4%
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setActiveSettlementTarget({ sale, expectedSettlement: effectiveSettlement })}
                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-bold transition shadow-xs"
                        title="Open settlement slip & dispatch to branch"
                      >
                        Settle
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setCorrectionTarget(sale);
                          setCorrectionReason('');
                        }}
                        className="p-1 text-slate-400 hover:text-amber-600 transition"
                        title="Send back for correction"
                      >
                        <MessageSquare className="w-4 h-4" />
                      </button>
                    </>
                  )}

                  {sale.status === 'paid' && (
                    <>
                      <button
                        type="button"
                        onClick={() => setActiveSettlementTarget({ sale, expectedSettlement: effectiveSettlement })}
                        className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-md text-[10px] font-bold transition"
                        title="View / edit uploaded bank slip & reference"
                      >
                        {sale.hasReceiptPhoto || sale.settlementReference ? 'Slip' : 'Add Slip'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResetToPending(sale)}
                        className="flex items-center gap-1 px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-md text-[10px] font-semibold transition"
                        title="Reset back to Pending"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reset</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => handleCancelAndRestoreStock(sale)}
                    className="p-1 text-slate-400 hover:text-red-600 transition"
                    title="Cancel submission and auto-restore IMEI to stock"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
              );
            })
          )}
        </div>
      </div>

      {/* Send Back for Correction Modal */}
      {correctionTarget && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <MessageSquare className="w-5 h-5 text-amber-600" />
              <h3 className="text-base font-bold text-slate-900">Return to Branch for Correction</h3>
            </div>

            <p className="text-xs text-slate-500">
              Returning submission for <strong className="text-slate-800">{correctionTarget.customerName}</strong> ({correctionTarget.shopName}).
            </p>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Correction Reason / Instructions for Branch *
              </label>
              <textarea
                rows={3}
                required
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
                placeholder="e.g. Signature mismatch on form page 2 / Document copy is unreadable / Please verify customer phone"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 text-xs">
              <button
                type="button"
                onClick={() => setCorrectionTarget(null)}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSendBackForCorrection}
                disabled={isUpdating}
                className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold shadow-md transition disabled:opacity-50"
              >
                {isUpdating ? 'Sending...' : 'Return File to Branch'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Settlement Slip & Dispatch Modal */}
      <SettlementProofModal
        sale={activeSettlementTarget?.sale || null}
        mode="admin"
        expectedSettlement={activeSettlementTarget?.expectedSettlement || 0}
        onClose={() => setActiveSettlementTarget(null)}
      />

      {/* Pre-Month Archive Cleanup Modal */}
      {isArchiveCleanupOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          onClick={() => setIsArchiveCleanupOpen(false)}
        >
          <div
            className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3 text-rose-700 font-bold text-base">
              <AlertTriangle className="w-5 h-5" />
              <span>Clear Pre-Month Legacy Files</span>
            </div>

            <div className="space-y-2 text-xs">
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900">
                <div className="font-bold">Protected (Current Month &amp; Last 3 Days): {protectedMonthCount} files</div>
                <div>These recent documents will NOT be deleted.</div>
              </div>
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-900">
                <div className="font-bold">Older Pre-Month Files to Remove: {preMonthSubmissions.length} files</div>
                <div>Clears old prior-month records so Total Submissions Value resets cleanly to this month&apos;s figures.</div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 text-xs">
              <button
                type="button"
                onClick={() => setIsArchiveCleanupOpen(false)}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isCleaningArchive}
                onClick={handleCleanPreMonthSubmissions}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold disabled:opacity-50"
              >
                {isCleaningArchive ? 'Clearing...' : `Delete ${preMonthSubmissions.length} Old Files`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
