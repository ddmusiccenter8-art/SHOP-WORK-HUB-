import React, { useState, useMemo } from 'react';
import { useT } from '../../i18n';
import { 
  CheckCircle2, 
  Clock, 
  RotateCcw, 
  Trash2, 
  Search, 
  Building2, 
  Filter, 
  MessageSquare,
  AlertTriangle,
  Edit3,
  RefreshCw
} from 'lucide-react';
import { db, updateDoc, doc, writeBatch } from '../../services/firebase';
import { useBranchSales, useInventory, useShops } from '../../services/liveData';
import { companyCommissionPercent, useFinanceCompanies } from '../../services/financeCompanies';
import { deleteSaleAndRestoreStock } from '../../services/stockRestore';
import type { SaleSubmission } from '../../types';
import {
  cashSaleDue,
  cleanForFirestore,
  expectedFinancials,
  financialsToFields,
  formatDateTime,
  formatLKR,
  getSaleEffectiveSettlement,
  getStockSource,
  isCashSaleSubmission,
  isWithinCurrentMonthOrRecent,
  playSound,
  saleBalance,
} from '../../utils';
import { isDayInRange, localDateStr, useToday } from '../../utils/dates';
import { analyzeBranchSale, findShopForSale, findStockForSale, indexInventory } from '../../utils/profit';
import { DangerDeleteModal } from '../common/DangerDeleteModal';
import { SaleStatusBadge } from '../common/SaleStatusBadge';
import { StatCard } from '../common/StatCard';
import { EditBranchSaleModal } from './EditBranchSaleModal';
import { resetSettlementAndReceipt } from '../../services/settlementReceipts';
import { SettlementProofModal } from '../common/SettlementProofModal';

const PAGE_SIZE = 50;
const STATUS_LABELS = {
  pending: 'Pending',
  payment_sent: 'Payment sent',
  paid: 'Paid',
  correction_requested: 'Needs correction',
  missing_cost: 'No cost price',
  all: 'All',
} as const;
const DATE_LABELS = { all: 'All time', today: 'Today', week: 'Last 7 days', month: 'This month' } as const;

export const AdminSubmissionsManager: React.FC = () => {
  const t = useT();
  const shops = useShops();
  const submissions = useBranchSales(shops);
  const inventory = useInventory();
  const companies = useFinanceCompanies();
  const today = useToday();
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [editingSale, setEditingSale] = useState<SaleSubmission | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState<keyof typeof STATUS_LABELS>('pending');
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

  const rateFor = useMemo(() => (name?: string) => companyCommissionPercent(companies, name), [companies]);

  // Each sale with its shop, stock record, our profit, and whether its amount is out of date
  const rows = useMemo(() => {
    const { byId, byImei } = indexInventory(inventory);
    return submissions.map((sale) => {
      const shop = findShopForSale(sale, shops);
      const stock = findStockForSale(sale, byId, byImei);
      const settlement = getSaleEffectiveSettlement(sale, shop);
      const expected = expectedFinancials(sale, shop);
      return {
        sale,
        shop,
        stock,
        settlement,
        expected,
        result: analyzeBranchSale(sale, shop, stock, rateFor, []),
        day: sale.originalDate || localDateStr(sale.timestampMs),
        needsUpdate:
          !isCashSaleSubmission(sale) && sale.status === 'pending' && Math.abs(settlement - expected.settlement) > 1,
      };
    });
  }, [submissions, shops, inventory, rateFor]);

  const filteredRows = rows.filter(({ sale, day, result }) => {
    if (statusFilter === 'payment_sent') {
      if (sale.workflowStage !== 'payment_sent') return false;
    } else if (statusFilter === 'missing_cost') {
      if (!result.costMissing || sale.status === 'rejected') return false;
    } else if (statusFilter !== 'all' && sale.status !== statusFilter) {
      return false;
    }
    if (selectedShop !== 'all' && sale.shopName.toLowerCase() !== selectedShop.toLowerCase()) return false;
    if (!isDayInRange(day, dateFilter, today)) return false;

    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return [sale.customerName, sale.customerNic, sale.imei, sale.shopName, sale.spNumber, sale.model, sale.enteredBy].some((v) =>
      String(v || '').toLowerCase().includes(q)
    );
  });

  const outdated = rows.filter((r) => r.needsUpdate);

  // Brings pending sales in line with each shop's current type and commission
  const handleRecalculate = async (targets: typeof rows) => {
    const question =
      targets.length === 1 ? t('Update the amount for {0}? Now: {1}. New: {2}.', targets[0].sale.customerName, formatLKR(targets[0].settlement), formatLKR(targets[0].expected.settlement)) : t("Update {0} pending sales to each shop's current commission? Paid sales do not change.", targets.length);
    if (!window.confirm(question)) return;
    try {
      for (let i = 0; i < targets.length; i += 400) {
        const batch = writeBatch(db);
        targets.slice(i, i + 400).forEach((r) => batch.update(doc(db, 'sales', r.sale.id), cleanForFirestore(financialsToFields(r.expected))));
        await batch.commit();
      }
      playSound('success');
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    }
  };

  // Reset Paid/Sent submission back to Pending
  const handleResetToPending = async (sale: SaleSubmission) => {
    if (!window.confirm(t('Change this sale back to pending? Its bank slip and reference will be removed.'))) return;
    try {
      await resetSettlementAndReceipt(sale.id);
      playSound('beep');
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    }
  };

  // Send Back For Correction
  const handleSendBackForCorrection = async () => {
    if (!correctionTarget || !correctionReason.trim()) {
      alert(t('Please say what needs to be corrected.'));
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
      
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    } finally {
      setIsUpdating(false);
    }
  };

  const handleCancelAndRestoreStock = async (sale: SaleSubmission) => {
    if (!window.confirm(t('Delete this sale ({0}, {1}) and put the phone back in stock?', sale.customerName, sale.model))) return;
    try {
      await deleteSaleAndRestoreStock('sales', sale.id, [{ imei: sale.imei, inventoryDocId: sale.inventoryDocId }], inventory);
      playSound('success');
    } catch (err) {
      alert(t('Delete failed: {0}', String(err)));
    }
  };

  // Overview KPIs
  const pendingCount = submissions.filter(s => s.status === 'pending').length;
  const paidCount = submissions.filter(s => s.status === 'paid').length;
  const correctionCount = submissions.filter(s => s.status === 'correction_requested').length;
  const preMonthSubmissions = useMemo(
    () =>
      submissions.filter(
        s => !isWithinCurrentMonthOrRecent(s.originalDate, s.timestampMs, s.systemDate, 3)
      ),
    [submissions]
  );

  const protectedMonthCount = submissions.length - preMonthSubmissions.length;

  const handleCleanPreMonthSubmissions = async () => {
    for (let i = 0; i < preMonthSubmissions.length; i += 200) {
      const batch = writeBatch(db);
      preMonthSubmissions.slice(i, i + 200).forEach((s) => {
        batch.delete(doc(db, 'sales', s.id));
        batch.delete(doc(db, 'settlement_receipts', s.id));
      });
      await batch.commit();
    }
  };

  const pendingPay = rows.filter((r) => r.sale.status === 'pending' && !isCashSaleSubmission(r.sale)).reduce((acc, r) => acc + r.settlement, 0);

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard icon={Clock} label={t('Waiting for you')} value={pendingCount} tone="warning" />
        <StatCard icon={Building2} label={t('Commission and payments due')} value={formatLKR(pendingPay)} note={t('Before taking off cash the shops hold')} tone="info" />
        <StatCard icon={AlertTriangle} label={t('Needs correction')} value={correctionCount} tone="bad" />
        <StatCard icon={CheckCircle2} label={t('Paid')} value={paidCount} tone="good" />
      </div>

      {outdated.length > 0 && (
        <div className="p-3 bg-amber-50 border border-amber-300 rounded-2xl flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
          <span className="font-semibold">{t("{0} pending sales were saved with a different commission from the shop's current one.", outdated.length)}</span>
          <button
            type="button"
            onClick={() => handleRecalculate(outdated)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-700 hover:bg-amber-800 text-white rounded-lg font-bold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('Update all ({0})', outdated.length)}</span>
          </button>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="glass-panel p-5 rounded-3xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Status Buttons */}
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(STATUS_LABELS) as Array<keyof typeof STATUS_LABELS>).map(st => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setStatusFilter(st);
                  setVisible(PAGE_SIZE);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize transition cursor-pointer ${
                  statusFilter === st
                    ? 'bg-red-600 text-white shadow-md shadow-red-600/30'
                    : 'bg-white/80 text-slate-600 hover:bg-white border border-slate-200'
                }`}
              >
                {t(STATUS_LABELS[st])}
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
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t('Delete old ({0})', preMonthSubmissions.length)}</span>
              </button>
            )}
            <Building2 className="w-4 h-4 text-slate-400" />
            <select
              value={selectedShop}
              onChange={(e) => setSelectedShop(e.target.value)}
              className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-medium focus:outline-none"
            >
              <option value="all">{t('All shops')}</option>
              {shops.filter(s => !s.isCashier).map(s => (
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
              placeholder={t('Customer, NIC, IMEI, model, SP number or shop')}
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-slate-400 font-semibold flex items-center gap-1">
              <Filter className="w-3.5 h-3.5" />{' '}{t('Date:')}</span>
            {(['all', 'today', 'week', 'month'] as const).map(df => (
              <button
                key={df}
                type="button"
                onClick={() => setDateFilter(df)}
                className={`px-2.5 py-1 rounded-lg capitalize transition ${
                  dateFilter === df ? 'bg-slate-900 text-white font-bold' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {t(DATE_LABELS[df])}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Submissions Master Table */}
      <div className="glass-panel p-5 rounded-3xl space-y-3">
        <div className="flex items-center justify-between text-xs text-slate-500 font-medium pb-2 border-b border-slate-200">
          <span>{t('{0} sales', filteredRows.length)}</span>
        </div>

        <div className="border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100 text-xs bg-white/70">
          <div className="hidden md:flex bg-slate-50 p-3 items-center justify-between font-bold text-slate-700">
            <span className="w-36">{t('Shop and date')}</span>
            <span className="flex-1 px-4">{t('Customer')}</span>
            <span className="w-52">{t('Phone and amounts')}</span>
            <span className="w-32 text-center">{t('Status')}</span>
            <span className="w-40 text-right">{t('Actions')}</span>
          </div>

          {filteredRows.length === 0 ? (
            <div className="p-12 text-center text-slate-400">{t('No sales found.')}</div>
          ) : (
            filteredRows.slice(0, visible).map((row) => {
              const { sale, settlement: effectiveSettlement, result } = row;
              const isCash = isCashSaleSubmission(sale);
              const source = getStockSource(sale);
              const docCharge = Number(sale.docFee ?? sale.document) || 0;

              return (
              <div
                key={sale.id}
                onClick={() => setActiveSettlementTarget({ sale, expectedSettlement: effectiveSettlement })}
                className="p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 hover:bg-slate-50 transition cursor-pointer"
              >
                <div className="w-full md:w-36 space-y-0.5 min-w-0">
                  <div className="font-bold text-slate-900 truncate" title={sale.shopName}>
                    {sale.shopName}
                  </div>
                  <div className="text-[11px] text-slate-500 font-medium">{sale.originalDate || '-'}</div>
                  <div className="text-[10px] text-slate-400">{t('Entered {0}', formatDateTime(sale.systemDate))}</div>
                  {sale.enteredBy && <div className="text-[11px] text-slate-600">{t('Sold by {0}', sale.enteredBy)}</div>}
                </div>

                <div className="flex-1 md:px-4 space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-slate-900">{sale.customerName}</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                      {isCash ? t('Cash sale') : source === 'HO' ? t('Main shop stock') : source === 'Company' ? t('Lesi Pay phone') : t("Shop's own stock")}
                    </span>
                    {sale.hasReceiptPhoto && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800">{t('Bank slip')}</span>
                    )}
                  </div>
                  <div className="text-slate-500 font-mono text-[11px] break-all">{t('NIC: {0} • Tel: {1}', sale.customerNic || '-', sale.customerPhone || '-')}
                  </div>
                  {sale.settlementReference && (
                    <div className="text-[10px] text-blue-700 font-medium truncate">{t('Payment ref: {0}', sale.settlementReference)}
                    </div>
                  )}
                  {sale.correctionReason && (
                    <div className="p-1.5 bg-rose-50 border border-rose-200 rounded-md text-rose-700 font-semibold text-[11px] mt-1">{t('You asked: {0}', sale.correctionReason)}
                    </div>
                  )}
                </div>

                <div className="w-full md:w-52 space-y-0.5 min-w-0">
                  <div className="font-bold text-slate-900 truncate" title={sale.model}>{sale.model}</div>
                  <div className="text-slate-500 font-mono text-[11px] truncate">{t('IMEI: {0}', sale.imei)}</div>
                  {(sale.tenureMonths || sale.monthlyRental) ? (
                    <div className="text-[11px] text-blue-700 font-semibold">{t('{0} months installment: {1} a month', sale.tenureMonths || '-', formatLKR(sale.monthlyRental || 0))}</div>
                  ) : null}
                  <div className="text-[11px]">
                    <span className="font-semibold text-slate-800">{t('MRP: {0}', formatLKR(sale.mrp))}</span>{' '}
                    <span className="text-[10px] text-slate-400">({sale.loanType})</span>
                  </div>
                  {isCash ? (
                    <div className="text-[11px] font-semibold text-slate-800">{t('Shop pays us: {0}', formatLKR(cashSaleDue(sale)))}</div>
                  ) : (
                    <>
                      {(() => {
                        const bal = saleBalance(sale, sale.settledAmount ?? effectiveSettlement);
                        const ours = getStockSource(sale) !== 'Shop';
                        return (
                          <>
                            {(sale.downPayment > 0 || docCharge > 0) && (
                              <div className="text-[11px] text-slate-500">{t('Shop collected: {0}', formatLKR(bal.collected))}</div>
                            )}
                            {ours && bal.shopShare > 0 && (
                              <div className="text-[11px] text-slate-500">{t('Shop commission: {0}', formatLKR(bal.shopShare))}
                                {sale.manualCommission !== undefined && <span>{' '}{t('(typed in)')}</span>}
                              </div>
                            )}
                            {bal.toMainShop > 0 ? (
                              <div className="text-[11px] font-bold text-rose-700">{t('Shop owes us: {0}', formatLKR(bal.toMainShop))}</div>
                            ) : (
                              <div className="text-[11px] font-bold text-emerald-700">{t('We pay the shop: {0}', formatLKR(bal.toShop))}
                                {!ours && sale.manualCommission !== undefined && <span className="font-normal text-slate-500">{' '}{t('(typed in)')}</span>}
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </>
                  )}
                  {result.costMissing ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingSale(sale);
                      }}
                      className="text-[11px] font-bold text-amber-800 underline"
                    >{t('Add cost to see our profit')}</button>
                  ) : (
                    <div className={`text-[11px] font-bold ${result.profit < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{t('Our profit: {0}', formatLKR(result.profit))}</div>
                  )}
                </div>

                <div className="flex md:block items-center justify-between w-full md:w-32 md:text-center space-y-0.5 pt-1 md:pt-0 border-t md:border-t-0 border-slate-100">
                  <SaleStatusBadge sale={sale} />
                </div>

                <div className="w-full md:w-40 flex flex-wrap items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                  {sale.status === 'pending' && (
                    <>
                      {row.needsUpdate && (
                        <button
                          type="button"
                          onClick={() => handleRecalculate([row])}
                          className="px-2 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-md text-[11px] font-bold transition shadow-xs"
                          title={t('New amount: {0}', formatLKR(row.expected.settlement))}
                        >{t('Update amount')}</button>
                      )}
                      <button
                        type="button"
                        onClick={() => setActiveSettlementTarget({ sale, expectedSettlement: effectiveSettlement })}
                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-bold transition shadow-xs"
                      >{t('Settle')}</button>

                      <button
                        type="button"
                        onClick={() => {
                          setCorrectionTarget(sale);
                          setCorrectionReason('');
                        }}
                        className="p-1 text-slate-400 hover:text-amber-600 transition"
                        title={t('Send back for correction')}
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
                      >
                        {sale.hasReceiptPhoto || sale.settlementReference ? t('Bank slip') : t('Add slip')}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResetToPending(sale)}
                        className="flex items-center gap-1 px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-md text-[10px] font-semibold transition"
                        title={t('Change back to pending')}
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{t('Reset')}</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => setEditingSale(sale)}
                    className="p-1 text-slate-400 hover:text-slate-800 transition"
                    title={t('Price, cost and commission')}
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCancelAndRestoreStock(sale)}
                    className="p-1 text-slate-400 hover:text-red-600 transition"
                    title={t('Delete sale and return the phone to stock')}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
              );
            })
          )}
        </div>
        {filteredRows.length > visible && (
          <button type="button" onClick={() => setVisible((v) => v + PAGE_SIZE)} className="w-full py-2 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-bold text-slate-700">{t('Show more ({0} left)', filteredRows.length - visible)}</button>
        )}
      </div>

      {editingSale && (
        <EditBranchSaleModal
          key={editingSale.id}
          sale={editingSale}
          shop={rows.find((r) => r.sale.id === editingSale.id)?.shop}
          stock={rows.find((r) => r.sale.id === editingSale.id)?.stock}
          rateFor={rateFor}
          onClose={() => setEditingSale(null)}
        />
      )}

      {/* Send Back for Correction Modal */}
      {correctionTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <MessageSquare className="w-5 h-5 text-amber-600" />
              <h3 className="text-base font-bold text-slate-900">{t('Send back for correction')}</h3>
            </div>

            <p className="text-xs text-slate-500">
              <strong className="text-slate-800">{correctionTarget.customerName}</strong> ({correctionTarget.shopName})
            </p>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">{t('What should the shop correct? *')}</label>
              <textarea
                rows={3}
                required
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
                placeholder="e.g. The signature on page 2 does not match"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 text-xs">
              <button
                type="button"
                onClick={() => setCorrectionTarget(null)}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold"
              >{t('Cancel')}</button>
              <button
                type="button"
                onClick={handleSendBackForCorrection}
                disabled={isUpdating}
                className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold shadow-md transition disabled:opacity-50"
              >
                {isUpdating ? t('Sending...') : t('Send back')}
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

      {isArchiveCleanupOpen && (
        <DangerDeleteModal
          title={t('Delete old branch sales')}
          count={preMonthSubmissions.length}
          onConfirm={handleCleanPreMonthSubmissions}
          onClose={() => setIsArchiveCleanupOpen(false)}
        >
          <p className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-900">{t('This permanently removes {0} branch sales from before this month, with their bank slips. Their profit will no longer be counted. The other {1} sales stay.', preMonthSubmissions.length, protectedMonthCount)}</p>
        </DangerDeleteModal>
      )}
    </div>
  );
};
