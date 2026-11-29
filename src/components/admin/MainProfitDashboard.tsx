import React, { useState, useEffect, useMemo } from 'react';
import {
  TrendingUp,
  DollarSign,
  ShoppingCart,
  Wallet,
  Calendar,
  Search,
  Edit3,
  Trash2,
  Printer,
  BarChart3,
  X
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
import type { MainShopSale, InventoryItem } from '../../types';
import { formatLKR, playSound, normalizeMainShopSale, normalizeInventory, isWithinCurrentMonthOrRecent } from '../../utils';

export const MainProfitDashboard: React.FC = () => {
  const [sales, setSales] = useState<MainShopSale[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [dateFilter, setDateFilter] = useState<'today' | 'yesterday' | 'week' | 'month' | 'all' | 'custom'>('month');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Edit Sale Modal
  const [editingSale, setEditingSale] = useState<MainShopSale | null>(null);
  const [editCustName, setEditCustName] = useState('');
  const [editNetTotal, setEditNetTotal] = useState<number>(0);
  const [editBuyPrice, setEditBuyPrice] = useState<number>(0);
  const [editStaffFee, setEditStaffFee] = useState<number>(0);

  // Fresh Tax-Safe Archive Cleanup Modal
  const [isCleanupOpen, setIsCleanupOpen] = useState(false);
  const [cleanupMode, setCleanupMode] = useState<'keep_current_month' | 'clear_all_old'>('keep_current_month');
  const [isCleaning, setIsCleaning] = useState(false);

  useEffect(() => {
    const q = query(collection(db, 'main_shop_sales'));
    const unsub = onSnapshot(q, (snapshot) => {
      const list: MainShopSale[] = [];
      snapshot.forEach(d => list.push(normalizeMainShopSale(d.id, d.data() as Record<string, unknown>)));
      list.sort((a, b) => b.timestampMs - a.timestampMs);
      setSales(list);
    }, (err) => {
      console.warn("Main profit sales listener warning:", err.message);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const q = query(collection(db, 'inventory'));
    const unsub = onSnapshot(q, (snapshot) => {
      const list: InventoryItem[] = [];
      snapshot.forEach(d => list.push(normalizeInventory(d.id, d.data() as Record<string, unknown>)));
      setInventory(list);
    }, (err) => {
      console.warn("Main profit inventory listener warning:", err.message);
    });
    return () => unsub();
  }, []);

  // Filtered Sales by date & search
  const filteredSales = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];
    const yest = new Date(now);
    yest.setDate(yest.getDate() - 1);
    const yesterdayStr = yest.toISOString().split('T')[0];

    const weekAgo = new Date(now);
    weekAgo.setDate(weekAgo.getDate() - 7);
    const monthPrefix = todayStr.slice(0, 7);

    return sales.filter(s => {
      const dStr = s.date || '';
      if (dateFilter === 'today' && dStr !== todayStr) return false;
      if (dateFilter === 'yesterday' && dStr !== yesterdayStr) return false;
      if (dateFilter === 'week' && new Date(dStr) < weekAgo) return false;
      if (dateFilter === 'month' && !dStr.startsWith(monthPrefix)) return false;
      if (dateFilter === 'custom') {
        if (customStart && dStr < customStart) return false;
        if (customEnd && dStr > customEnd) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchInvoice = s.invoiceNumber?.toLowerCase().includes(q);
        const matchCust = s.customerName?.toLowerCase().includes(q);
        const matchItem = s.items?.some(i => i.imei?.includes(q) || i.model?.toLowerCase().includes(q));
        return matchInvoice || matchCust || matchItem;
      }
      return true;
    });
  }, [sales, dateFilter, customStart, customEnd, searchQuery]);

  // Financial Metrics
  const metrics = useMemo(() => {
    let totalCount = filteredSales.length;
    let totalRevenue = 0;
    let totalCost = 0;
    let totalStaffFees = 0;
    let totalNetProfit = 0;

    filteredSales.forEach(s => {
      const rev = Number(s.netTotal) || 0;
      const itemBuy = s.items?.reduce((acc, it) => acc + (Number(it.buyPrice) || 0), 0) || 0;
      const staffFee = Number(s.staffFee) || 0;

      totalRevenue += rev;
      totalCost += itemBuy;
      totalStaffFees += staffFee;

      // Dialog Lesi Pay 7% profit calculation if no cost price or Lesi Pay mode
      if (s.paymentMethod === 'Dialog Lesi Pay' && itemBuy === 0) {
        totalNetProfit += rev * 0.07 - staffFee;
      } else {
        totalNetProfit += (rev - itemBuy - staffFee);
      }
    });

    return { totalCount, totalRevenue, totalCost, totalStaffFees, totalNetProfit };
  }, [filteredSales]);

  // Daily Bar Chart Data (Last 7 active days in filtered view)
  const chartDays = useMemo(() => {
    const dayMap = new Map<string, { date: string; revenue: number; profit: number }>();
    filteredSales.forEach(s => {
      const d = s.date || 'Unknown';
      const rev = Number(s.netTotal) || 0;
      const buy = s.items?.reduce((acc, it) => acc + (Number(it.buyPrice) || 0), 0) || 0;
      const staffFee = Number(s.staffFee) || 0;
      const profit = s.paymentMethod === 'Dialog Lesi Pay' && buy === 0 ? rev * 0.07 - staffFee : rev - buy - staffFee;

      const cur = dayMap.get(d) || { date: d, revenue: 0, profit: 0 };
      cur.revenue += rev;
      cur.profit += profit;
      dayMap.set(d, cur);
    });
    return Array.from(dayMap.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-10);
  }, [filteredSales]);

  const maxChartRev = Math.max(...chartDays.map(d => d.revenue), 1);

  const openEditModal = (sale: MainShopSale) => {
    setEditingSale(sale);
    setEditCustName(sale.customerName || '');
    setEditNetTotal(sale.netTotal || 0);
    setEditBuyPrice(sale.items?.[0]?.buyPrice || 0);
    setEditStaffFee(sale.staffFee || 0);
  };

  const handleSaveEdit = async () => {
    if (!editingSale) return;
    try {
      const updatedItems = editingSale.items.map((it, idx) =>
        idx === 0 ? { ...it, buyPrice: editBuyPrice, finalPrice: editNetTotal } : it
      );
      await updateDoc(doc(db, 'main_shop_sales', editingSale.id), {
        customerName: editCustName.trim(),
        netTotal: editNetTotal,
        staffFee: editStaffFee,
        items: updatedItems,
      });
      playSound('success');
      setEditingSale(null);
    } catch (err) {
      alert('Failed to update sale: ' + String(err));
    }
  };

  const handleDeleteSaleAndRestore = async (sale: MainShopSale) => {
    const firstImei = sale.items?.[0]?.imei || '';
    if (!window.confirm(`Delete invoice ${sale.invoiceNumber} and restore IMEI ${firstImei} back to Available stock?`)) return;
    try {
      await deleteDoc(doc(db, 'main_shop_sales', sale.id));
      for (const item of sale.items || []) {
        const match = inventory.find(i => i.id === item.inventoryDocId || i.imei === item.imei);
        if (match) {
          await updateDoc(doc(db, 'inventory', match.id), {
            status: 'Available',
            soldDate: null,
            saleDocId: null,
          });
        }
      }
      playSound('success');
    } catch (err) {
      alert('Failed to delete sale: ' + String(err));
    }
  };

  const preMonthSales = useMemo(
    () => sales.filter(s => !isWithinCurrentMonthOrRecent(s.date, s.timestampMs, undefined, 3)),
    [sales]
  );

  const currentMonthSalesCount = sales.length - preMonthSales.length;

  const handleConfirmProfitCleanup = async () => {
    const targets = cleanupMode === 'keep_current_month' ? preMonthSales : sales;
    if (targets.length === 0) {
      setIsCleanupOpen(false);
      return;
    }
    setIsCleaning(true);
    try {
      const chunkSize = 400;
      for (let i = 0; i < targets.length; i += chunkSize) {
        const batch = writeBatch(db);
        targets.slice(i, i + chunkSize).forEach(item => {
          batch.delete(doc(db, 'main_shop_sales', item.id));
        });
        await batch.commit();
      }
      playSound('success');
      setIsCleanupOpen(false);
    } catch (err) {
      alert('Failed to clear sales history: ' + String(err));
    } finally {
      setIsCleaning(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Overview */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="glass-panel p-4 rounded-2xl flex items-center gap-3 overflow-hidden">
          <div className="w-12 h-12 bg-blue-100 text-blue-600 rounded-xl flex items-center justify-center shrink-0">
            <ShoppingCart className="w-6 h-6" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-500 uppercase truncate">Total Sales Count</div>
            <div className="text-2xl font-bold text-slate-900 truncate">{metrics.totalCount} <span className="text-xs font-normal text-slate-500">Bills</span></div>
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl flex items-center gap-3 overflow-hidden">
          <div className="w-12 h-12 bg-red-100 text-red-600 rounded-xl flex items-center justify-center shrink-0">
            <DollarSign className="w-6 h-6" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-500 uppercase truncate">Total Revenue (MRP)</div>
            <div className="text-lg font-bold text-slate-900 truncate">{formatLKR(metrics.totalRevenue)}</div>
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl flex items-center gap-3 overflow-hidden">
          <div className="w-12 h-12 bg-amber-100 text-amber-700 rounded-xl flex items-center justify-center shrink-0">
            <Wallet className="w-6 h-6" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-500 uppercase truncate">Total Cost (Buy Price)</div>
            <div className="text-lg font-bold text-amber-800 truncate">{formatLKR(metrics.totalCost)}</div>
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl flex items-center gap-3 overflow-hidden">
          <div className="w-12 h-12 bg-emerald-100 text-emerald-700 rounded-xl flex items-center justify-center shrink-0">
            <TrendingUp className="w-6 h-6" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-500 uppercase truncate">Total Net Profit</div>
            <div className={`text-lg font-bold truncate ${metrics.totalNetProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
              {formatLKR(metrics.totalNetProfit)}
            </div>
          </div>
        </div>
      </div>

      {/* Visual Revenue & Profit Analytics */}
      <div className="glass-panel p-6 rounded-3xl space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-red-600" />
            <div>
              <h2 className="text-base font-bold text-slate-900">Main Shop Sales & Profit Analytics</h2>
              <p className="text-xs text-slate-500">Daily revenue vs net profit breakdown across selected period</p>
            </div>
          </div>
          <div className="flex items-center gap-2 print:hidden">
            {sales.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setCleanupMode('keep_current_month');
                  setIsCleanupOpen(true);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition"
                title="Reset old revenue/sales totals while preserving current-month files"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Reset Old History</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition"
            >
              <Printer className="w-4 h-4" />
              <span>Print Daily Sheet</span>
            </button>
          </div>
        </div>

        {chartDays.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">
            No sales recorded in the selected date period.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-5 lg:grid-cols-10 gap-3 items-end pt-4 h-48">
            {chartDays.map(day => {
              const revPct = Math.max(Math.round((day.revenue / maxChartRev) * 100), 8);
              const profPct = Math.max(Math.round((Math.max(day.profit, 0) / maxChartRev) * 100), 4);
              return (
                <div key={day.date} className="flex flex-col items-center h-full justify-end gap-1 group">
                  <div className="w-full flex items-end justify-center gap-1 h-32">
                    <div
                      style={{ height: `${revPct}%` }}
                      title={`Revenue: ${formatLKR(day.revenue)}`}
                      className="w-3.5 bg-red-500/80 hover:bg-red-600 rounded-t-md transition-all"
                    />
                    <div
                      style={{ height: `${profPct}%` }}
                      title={`Net Profit: ${formatLKR(day.profit)}`}
                      className="w-3.5 bg-emerald-500/85 hover:bg-emerald-600 rounded-t-md transition-all"
                    />
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 truncate w-full text-center">
                    {day.date.slice(5)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div className="flex items-center justify-center gap-6 text-[11px] text-slate-500">
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-red-500 inline-block" /> Revenue (MRP)</span>
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-emerald-500 inline-block" /> Net Profit</span>
        </div>
      </div>

      {/* Filters & History Table */}
      <div className="glass-panel p-6 rounded-3xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(['today', 'yesterday', 'week', 'month', 'all', 'custom'] as const).map(df => (
              <button
                key={df}
                type="button"
                onClick={() => setDateFilter(df)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize transition ${
                  dateFilter === df
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                {df}
              </button>
            ))}
          </div>

          <div className="relative flex-1 min-w-[240px] max-w-sm">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search invoice, customer, model, IMEI..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none"
            />
          </div>
        </div>

        {dateFilter === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 p-3 bg-slate-50 rounded-xl text-xs">
            <Calendar className="w-4 h-4 text-slate-500" />
            <span>From:</span>
            <input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)} className="px-2 py-1 border rounded-lg bg-white" />
            <span>To:</span>
            <input type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} className="px-2 py-1 border rounded-lg bg-white" />
          </div>
        )}

        <div className="border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100 text-xs bg-white/75">
          <div className="hidden md:flex bg-slate-50 p-3 items-center justify-between font-bold text-slate-700">
            <span className="w-32">Invoice &amp; Date</span>
            <span className="flex-1 px-4">Customer &amp; Device</span>
            <span className="w-36 text-right">Rev / Cost / Profit</span>
            <span className="w-24 text-right print:hidden">Actions</span>
          </div>

          {filteredSales.length === 0 ? (
            <div className="p-10 text-center text-slate-400">No direct POS sales found.</div>
          ) : (
            filteredSales.map(s => {
              const rev = Number(s.netTotal) || 0;
              const buy = s.items?.reduce((acc, it) => acc + (Number(it.buyPrice) || 0), 0) || 0;
              const fee = Number(s.staffFee) || 0;
              const profit = s.paymentMethod === 'Dialog Lesi Pay' && buy === 0 ? rev * 0.07 - fee : rev - buy - fee;

              return (
                <div key={s.id} className="p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 hover:bg-slate-50 transition">
                  <div className="w-full md:w-32 space-y-0.5">
                    <div className="font-mono font-bold text-red-600">{s.invoiceNumber}</div>
                    <div className="text-[11px] text-slate-500">{s.date} {s.timestamp}</div>
                    <span className="inline-block px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded text-[10px] font-semibold">
                      {s.paymentMethod}
                    </span>
                  </div>

                  <div className="flex-1 md:px-4 space-y-0.5 min-w-0">
                    <div className="font-bold text-slate-900">{s.customerName}</div>
                    {s.items?.map((it, idx) => (
                      <div key={idx} className="text-[11px] text-slate-600 break-words">
                        <span className="font-semibold">{it.model}</span> &bull; <span className="font-mono">{it.imei}</span>
                      </div>
                    ))}
                  </div>

                  <div className="w-full md:w-36 md:text-right space-y-0.5 flex md:block items-center justify-between">
                    <div className="font-bold text-slate-900">{formatLKR(rev)}</div>
                    <div className="text-[10px] text-slate-500">Cost: {formatLKR(buy)}</div>
                    <div className={`text-[11px] font-bold ${profit >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                      Profit: {formatLKR(profit)}
                    </div>
                  </div>

                  <div className="w-full md:w-24 flex items-center justify-end gap-1 print:hidden">
                    <button
                      type="button"
                      onClick={() => openEditModal(s)}
                      className="p-1.5 text-slate-400 hover:text-slate-700 transition"
                      title="Edit Sale Financials"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSaleAndRestore(s)}
                      className="p-1.5 text-slate-400 hover:text-red-600 transition"
                      title="Delete & Restore IMEI"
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

      {/* Edit Main Sale Modal */}
      {editingSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">Edit Sale ({editingSale.invoiceNumber})</h3>
              <button type="button" onClick={() => setEditingSale(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-slate-600 font-semibold block mb-1">Customer Name</label>
                <input
                  type="text"
                  value={editCustName}
                  onChange={(e) => setEditCustName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">Net Total (MRP)</label>
                  <input
                    type="number"
                    value={editNetTotal}
                    onChange={(e) => setEditNetTotal(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">Buy Cost</label>
                  <input
                    type="number"
                    value={editBuyPrice}
                    onChange={(e) => setEditBuyPrice(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">Staff Fee</label>
                  <input
                    type="number"
                    value={editStaffFee}
                    onChange={(e) => setEditStaffFee(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 text-xs">
              <button type="button" onClick={() => setEditingSale(null)} className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold">
                Cancel
              </button>
              <button type="button" onClick={handleSaveEdit} className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold">
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Old Sales Modal (Preserves Current Month & Recent 3 Days) */}
      {isCleanupOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          onClick={() => setIsCleanupOpen(false)}
        >
          <div
            className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">Reset Old Sales Totals</h3>
              <button type="button" onClick={() => setIsCleanupOpen(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-emerald-200 bg-emerald-50/50 cursor-pointer">
                <input
                  type="radio"
                  name="profitCleanup"
                  checked={cleanupMode === 'keep_current_month'}
                  onChange={() => setCleanupMode('keep_current_month')}
                  className="mt-0.5 text-red-600"
                />
                <div>
                  <div className="font-bold text-slate-900">
                    Keep This Month &amp; Recent 3 Days ({currentMonthSalesCount} bills safe)
                  </div>
                  <div className="text-slate-600">
                    Deletes only {preMonthSales.length} older pre-month invoice(s).
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50">
                <input
                  type="radio"
                  name="profitCleanup"
                  checked={cleanupMode === 'clear_all_old'}
                  onChange={() => setCleanupMode('clear_all_old')}
                  className="mt-0.5 text-red-600"
                />
                <div>
                  <div className="font-bold text-slate-900">
                    Reset ALL Direct POS Sales ({sales.length} bills -&gt; Rs. 0.00)
                  </div>
                  <div className="text-slate-500">Removes all Main Shop POS bills so analytics start at 0.</div>
                </div>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 text-xs">
              <button type="button" onClick={() => setIsCleanupOpen(false)} className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold">
                Cancel
              </button>
              <button
                type="button"
                disabled={isCleaning || (cleanupMode === 'keep_current_month' && preMonthSales.length === 0)}
                onClick={handleConfirmProfitCleanup}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold disabled:opacity-40"
              >
                {isCleaning ? 'Clearing...' : 'Confirm Reset'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
