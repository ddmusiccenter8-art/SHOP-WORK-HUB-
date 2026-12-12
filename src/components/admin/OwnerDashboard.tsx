import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Printer,
  Search,
  ShoppingCart,
  Store,
  Trash2,
  Users,
} from 'lucide-react';
import type { ActiveTab } from '../../App';
import { db, doc, writeBatch } from '../../services/firebase';
import type { MainShopSale } from '../../types';
import { useT } from '../../i18n';
import { useBranchSales, useCollection, useInventory, useMainSales, useShops, useStaffProfiles } from '../../services/liveData';
import { companyCommissionPercent, useFinanceCompanies } from '../../services/financeCompanies';
import { deleteSaleAndRestoreStock } from '../../services/stockRestore';
import { downloadFullBackup } from '../../services/backup';
import { calculateShopLedgerSummary, formatLKR, isWithinCurrentMonthOrRecent, monthlyActivations, playSound } from '../../utils';
import { isDayInRange, localDateStr, useToday, type DateRangeKey } from '../../utils/dates';
import { analyzeBranchSale, analyzeMainSale, findShopForSale, findStockForSale, indexInventory, type ProfitResult } from '../../utils/profit';
import { StatCard } from '../common/StatCard';
import { DangerDeleteModal } from '../common/DangerDeleteModal';
import { EditSaleModal } from './EditSaleModal';
import { ProfitChart, type ProfitBar } from './ProfitChart';
import { CompanyPayments, listCompanyPayments } from './CompanyPayments';

const PAGE_SIZE = 40;
const RANGES: Array<{ key: DateRangeKey; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'week', label: 'Last 7 days' },
  { key: 'month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
  { key: 'all', label: 'All time' },
  { key: 'custom', label: 'Custom' },
];

interface OwnerDashboardProps {
  onNavigate: (tab: ActiveTab) => void;
}

export const OwnerDashboard: React.FC<OwnerDashboardProps> = ({ onNavigate }) => {
  const t = useT();
  const today = useToday();
  const shops = useShops();
  const mainSales = useMainSales();
  const branchSales = useBranchSales(shops);
  const inventory = useInventory();
  const staffProfiles = useStaffProfiles();
  const companies = useFinanceCompanies();
  const nicHolds = useCollection('nic_clear').docs.filter((d) => d.raw.status === 'pending').length;
  const branchLoaded = useCollection('sales').loaded;
  const mainLoaded = useCollection('main_shop_sales').loaded;

  const [range, setRange] = useState<DateRangeKey>('month');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [search, setSearch] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [editing, setEditing] = useState<MainShopSale | null>(null);
  const [cleanup, setCleanup] = useState<'old' | 'all' | null>(null);
  const [backupNote, setBackupNote] = useState<string | null>(null);

  const rateFor = useMemo(() => (name?: string) => companyCommissionPercent(companies, name), [companies]);

  const mainRows = useMemo(
    () => mainSales.map((sale) => ({ sale, day: sale.date, result: analyzeMainSale(sale, rateFor, staffProfiles) })),
    [mainSales, rateFor, staffProfiles]
  );

  const branchRows = useMemo(() => {
    const { byId, byImei } = indexInventory(inventory);
    return branchSales
      .filter((s) => s.status !== 'rejected')
      .map((sale) => {
        const shop = findShopForSale(sale, shops);
        return {
          sale,
          shop,
          day: sale.originalDate || localDateStr(sale.timestampMs),
          result: analyzeBranchSale(sale, shop, findStockForSale(sale, byId, byImei), rateFor, staffProfiles),
        };
      });
  }, [branchSales, shops, inventory, rateFor, staffProfiles]);

  const inRange = (day: string) => isDayInRange(day, range, today, customStart, customEnd);
  const mainInRange = mainRows.filter((r) => inRange(r.day));
  const branchInRange = branchRows.filter((r) => inRange(r.day));

  const sum = (rows: Array<{ result: ProfitResult }>, pick: (r: ProfitResult) => number) =>
    rows.reduce((acc, row) => acc + pick(row.result), 0);
  const beforeStaff = (r: ProfitResult) => r.profit + r.staffFee;

  const ownBranchRows = branchInRange.filter((r) => r.shop?.ownership === 'own');
  const partnerRows = branchInRange.filter((r) => r.shop?.ownership !== 'own');
  const companyIncome = sum(mainInRange, (r) => r.companyIncome);
  const staffFees = sum(mainInRange, (r) => r.staffFee) + sum(branchInRange, (r) => r.staffFee);
  const netProfit = sum(mainInRange, (r) => r.profit) + sum(branchInRange, (r) => r.profit);
  const revenue = sum(mainInRange, (r) => r.revenue) + sum(branchInRange, (r) => r.revenue);
  const missingMain = mainInRange.filter((r) => r.result.costMissing).length;
  const missingBranch = branchInRange.filter((r) => r.result.costMissing).length;

  const breakdown = [
    { label: t('Main shop: our own phones'), value: sum(mainInRange, beforeStaff) - companyIncome },
    { label: t('Main shop: Lesi Pay / company commission'), value: companyIncome },
    { label: t('My own branches'), value: sum(ownBranchRows, beforeStaff) },
    { label: t('Partner shops, after their commission'), value: sum(partnerRows, beforeStaff) },
    { label: t('Staff fees'), value: -staffFees },
  ];

  const bars = useMemo<ProfitBar[]>(() => {
    const rows = [...mainInRange, ...branchInRange].filter((r) => r.day);
    const days = new Set(rows.map((r) => r.day.slice(0, 10)));
    const keyLength = days.size > 31 ? 7 : 10;
    const map = new Map<string, ProfitBar>();
    rows.forEach((r) => {
      const key = r.day.slice(0, keyLength);
      const bar = map.get(key) || { key, profit: 0, sales: 0 };
      bar.profit += r.result.profit;
      bar.sales += 1;
      map.set(key, bar);
    });
    return Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key)).slice(-31);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainRows, branchRows, range, today, customStart, customEnd]);

  // Balances are always up to the minute, whatever period is selected
  const shopRows = useMemo(() => {
    const groups = new Map<string, { name: string; shop?: (typeof shops)[number]; rows: typeof branchRows }>();
    shops.filter((s) => !s.isCashier).forEach((s) => groups.set(s.id, { name: s.shopName, shop: s, rows: [] }));
    branchRows.forEach((row) => {
      const key = row.shop?.id || row.sale.shopName.toLowerCase();
      const group = groups.get(key) || { name: row.sale.shopName, shop: row.shop, rows: [] };
      group.rows.push(row);
      groups.set(key, group);
    });
    return Array.from(groups.values()).map((g) => ({
      ...g,
      ledger: calculateShopLedgerSummary(g.rows.map((r) => r.sale), g.shop),
    }));
  }, [shops, branchRows]);

  const toPay = shopRows.reduce((acc, r) => acc + Math.max(0, r.ledger.netBalancePosition), 0);
  const toCollect = shopRows.reduce((acc, r) => acc + Math.max(0, -r.ledger.netBalancePosition), 0);
  const unpaidStaff =
    mainRows.filter((r) => !r.sale.staffPaid).reduce((acc, r) => acc + r.result.staffFee, 0) +
    branchRows.filter((r) => !r.sale.staffPaid).reduce((acc, r) => acc + r.result.staffFee, 0);

  const companyPayments = useMemo(() => listCompanyPayments(mainSales, branchSales, companies), [mainSales, branchSales, companies]);

  const todo = [
    { count: companyPayments.filter((p) => p.dueDate < today).length, label: t('finance company payments overdue (see below)'), tab: 'profit' as const },
    { count: branchSales.filter((s) => s.status === 'pending').length, label: t('branch sales waiting for you to settle'), tab: 'submissions' as const },
    { count: branchSales.filter((s) => s.workflowStage === 'payment_sent').length, label: t('payments sent, waiting for the shop to confirm'), tab: 'submissions' as const },
    { count: branchSales.filter((s) => s.status === 'correction_requested').length, label: t('files sent back for correction'), tab: 'submissions' as const },
    { count: missingBranch, label: t('branch sales with no cost price'), tab: 'submissions' as const },
    { count: shops.filter((s) => !s.isCashier && !s.ownershipSet).length, label: t('shops not marked as own branch or partner'), tab: 'shops' as const },
    { count: nicHolds, label: t('NIC files on hold'), tab: 'nic' as const },
  ].filter((item) => item.count > 0);

  const bills = mainInRange.filter(({ sale, result }) => {
    if (onlyMissing && !result.costMissing) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      sale.invoiceNumber.toLowerCase().includes(q) ||
      sale.customerName.toLowerCase().includes(q) ||
      sale.items.some((i) => i.imei.includes(q) || i.model.toLowerCase().includes(q))
    );
  });

  const oldSales = useMemo(() => mainSales.filter((s) => !isWithinCurrentMonthOrRecent(s.date, s.timestampMs, undefined, 3)), [mainSales]);

  const handleDeleteSale = async (sale: MainShopSale) => {
    if (!window.confirm(t('Delete bill {0} and put its phones back in stock?', sale.invoiceNumber))) return;
    try {
      await deleteSaleAndRestoreStock('main_shop_sales', sale.id, sale.items, inventory);
      playSound('success');
    } catch (err) {
      alert(t('Delete failed: {0}', String(err)));
    }
  };

  const handleCleanup = async () => {
    const targets = cleanup === 'all' ? mainSales : oldSales;
    for (let i = 0; i < targets.length; i += 400) {
      const batch = writeBatch(db);
      targets.slice(i, i + 400).forEach((s) => batch.delete(doc(db, 'main_shop_sales', s.id)));
      await batch.commit();
    }
  };

  const handleBackup = async () => {
    setBackupNote(t('Saving backup...'));
    const result = await downloadFullBackup();
    setBackupNote(
      result.failed.length > 0
        ? t('Backup saved, but these could not be read: {0}', result.failed.join(', '))
        : t('Backup saved: {0} records.', result.total)
    );
  };

  const money = (value: number) => <span className={value < 0 ? 'text-rose-700' : undefined}>{formatLKR(value)}</span>;

  return (
    <div className="space-y-5">
      {/* Period */}
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        {RANGES.map((r) => (
          <button
            key={r.key}
            type="button"
            onClick={() => {
              setRange(r.key);
              setVisible(PAGE_SIZE);
            }}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              range === r.key ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            {t(r.label)}
          </button>
        ))}
        {range === 'custom' && (
          <span className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <input type="date" aria-label={t('From')} value={customStart} onChange={(e) => setCustomStart(e.target.value)} className="px-2 py-1 border border-slate-300 rounded-lg bg-white" />
            {t('to')}
            <input type="date" aria-label={t('To')} value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} className="px-2 py-1 border border-slate-300 rounded-lg bg-white" />
          </span>
        )}
      </div>

      {/* Profit */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        <section className="lg:col-span-2 glass-panel p-5 rounded-3xl space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-600">{t('Total profit')}</h2>
            <div className={`text-3xl font-bold tracking-tight ${netProfit < 0 ? 'text-rose-700' : 'text-slate-900'}`}>
              {branchLoaded && mainLoaded ? formatLKR(netProfit) : t('Loading...')}
            </div>
          </div>
          <dl className="text-sm divide-y divide-slate-200/80">
            {breakdown.map((row) => (
              <div key={row.label} className="flex items-baseline justify-between gap-3 py-2">
                <dt className="text-slate-600">{row.label}</dt>
                <dd className="font-semibold text-slate-900 tabular-nums whitespace-nowrap">{money(row.value)}</dd>
              </div>
            ))}
          </dl>
          {missingMain + missingBranch > 0 && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 space-y-1">
              <div>{t('{0} sales have no cost price, so their profit is not counted yet.', missingMain + missingBranch)}</div>
              {missingMain > 0 && (
                <button type="button" onClick={() => setOnlyMissing(true)} className="font-bold underline">
                  {t('Show main shop bills ({0})', missingMain)}
                </button>
              )}
            </div>
          )}
        </section>

        <section className="lg:col-span-3 glass-panel p-5 rounded-3xl">
          <h2 className="text-sm font-semibold text-slate-600">{bars[0]?.key.length === 7 ? t('Profit per month') : t('Profit per day')}</h2>
          <ProfitChart bars={bars} />
        </section>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard icon={ShoppingCart} label={t('Sales in this period')} value={mainInRange.length + branchInRange.length} note={t('Value {0}', formatLKR(revenue))} tone="info" />
        <StatCard icon={Store} label={t('To pay to shops now')} value={formatLKR(toPay)} note={t('After cash they are holding')} tone="warning" />
        <StatCard icon={Store} label={t('To collect from shops now')} value={formatLKR(toCollect)} note={t('After commission owed to them')} tone="good" />
        <StatCard icon={Users} label={t('Staff fees not paid yet')} value={formatLKR(unpaidStaff)} tone="warning" />
      </div>

      {/* To do */}
      <section className="glass-panel p-5 rounded-3xl space-y-2 print:hidden">
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
          {todo.length > 0 ? <Clock className="w-5 h-5 text-amber-600" /> : <CheckCircle2 className="w-5 h-5 text-emerald-600" />}
          {todo.length > 0 ? t('Needs your attention') : t('Nothing waiting for you')}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6">
          {todo.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => onNavigate(item.tab)}
              className="flex items-center gap-3 py-2 text-left text-sm text-slate-700 hover:text-red-700 border-b border-slate-200/70"
            >
              <span className="min-w-8 text-right font-bold text-slate-900 tabular-nums">{item.count}</span>
              <span className="flex-1">{item.label}</span>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          ))}
        </div>
      </section>

      <CompanyPayments payments={companyPayments} today={today} />

      {/* Shops */}
      <section className="glass-panel p-5 rounded-3xl space-y-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">{t('Branches and partner shops')}</h2>
          <p className="text-xs text-slate-500">{t('Sales, profit and commission follow the period above. The balance is the amount right now.')}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-slate-500 text-right border-b border-slate-200">
                <th className="py-2 pr-3 text-left font-semibold">{t('Shop')}</th>
                <th className="py-2 px-3 font-semibold">{t('Sales')}</th>
                <th className="py-2 px-3 font-semibold">{t('Our profit')}</th>
                <th className="py-2 px-3 font-semibold">{t('Commission to shop')}</th>
                <th className="py-2 pl-3 font-semibold">{t('Balance now')}</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {shopRows.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400">
                    {t('No branches or partner shops yet.')}
                  </td>
                </tr>
              )}
              {shopRows.map(({ name, shop, rows, ledger }) => {
                const period = rows.filter((r) => inRange(r.day));
                const net = ledger.netBalancePosition;
                return (
                  <tr key={shop?.id || name} className="border-b border-slate-100 text-right">
                    <td className="py-2.5 pr-3 text-left">
                      <div className="font-semibold text-slate-900">{name}</div>
                      <div className="text-[11px] text-slate-500">{shop?.ownership === 'own' ? t('My own branch') : t('Partner shop')}</div>
                      {(() => {
                        const acts = monthlyActivations(rows.map((r) => r.sale), today.slice(0, 7));
                        return acts.length > 0 ? (
                          <div className="text-[11px] text-blue-700 font-semibold">
                            {t('This month: {0}', acts.map((a) => `${a.name} ${a.count}`).join(' · '))}
                          </div>
                        ) : null;
                      })()}
                    </td>
                    <td className="py-2.5 px-3">{period.length}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">{money(sum(period, (r) => r.profit))}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">{formatLKR(sum(period, (r) => r.partnerCommission))}</td>
                    <td className="py-2.5 pl-3 whitespace-nowrap">
                      <div className="font-bold text-slate-900">{formatLKR(Math.abs(net))}</div>
                      <div className="text-[11px] text-slate-500">{net > 0 ? t('we pay them') : net < 0 ? t('they pay us') : t('settled')}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Main shop bills */}
      <section className="glass-panel p-5 rounded-3xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900">{t('Main shop bills ({0})', bills.length)}</h2>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {onlyMissing && (
              <button type="button" onClick={() => setOnlyMissing(false)} className="px-3 py-1.5 bg-amber-100 text-amber-900 rounded-xl text-xs font-bold">
                {t('No cost price')} &times;
              </button>
            )}
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('Bill, customer, model or IMEI')}
                className="w-60 max-w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-xl"
              />
            </div>
            <button type="button" onClick={() => window.print()} className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 text-white rounded-xl text-xs font-bold">
              <Printer className="w-4 h-4" /> {t('Print')}
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100 text-xs">
          {bills.length === 0 && <div className="py-10 text-center text-slate-400">{t('No bills found.')}</div>}
          {bills.slice(0, visible).map(({ sale, result }) => (
            <div key={sale.id} className="py-3 flex flex-wrap sm:flex-nowrap items-start gap-x-4 gap-y-1">
              <div className="w-full sm:w-36 shrink-0">
                <div className="font-mono font-bold text-slate-900">{sale.invoiceNumber}</div>
                <div className="text-slate-500">
                  {sale.date} {sale.timestamp}
                </div>
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-bold text-slate-900">{sale.customerName}</div>
                {sale.items.map((it, idx) => (
                  <div key={idx} className="text-slate-600 break-words">
                    {it.model} {it.imei && <span className="font-mono text-slate-400">{it.imei}</span>}
                  </div>
                ))}
                <div className="text-slate-500">
                  {sale.saleType || sale.paymentMethod}
                  {sale.staffName ? ` · ${sale.staffName}` : ''}
                </div>
              </div>
              <div className="text-right tabular-nums">
                <div className="font-bold text-slate-900">{formatLKR(result.revenue)}</div>
                {result.costMissing ? (
                  <button type="button" onClick={() => setEditing(sale)} className="mt-0.5 inline-flex items-center gap-1 font-bold text-amber-800 underline">
                    <AlertCircle className="w-3.5 h-3.5" /> {t('Add cost')}
                  </button>
                ) : (
                  <>
                    <div className="text-slate-500">
                      {result.companyIncome > 0 ? t('Commission {0}', formatLKR(result.companyIncome)) : t('Cost {0}', formatLKR(result.cost))}
                    </div>
                    <div className={`font-bold ${result.profit < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{t('Profit {0}', formatLKR(result.profit))}</div>
                  </>
                )}
              </div>
              <div className="flex gap-1 print:hidden">
                <button type="button" onClick={() => setEditing(sale)} title={t('Edit bill')} aria-label={t('Edit bill')} className="p-1.5 text-slate-400 hover:text-slate-700">
                  <Edit3 className="w-4 h-4" />
                </button>
                <button type="button" onClick={() => handleDeleteSale(sale)} title={t('Delete bill')} aria-label={t('Delete bill')} className="p-1.5 text-slate-400 hover:text-red-600">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
        {bills.length > visible && (
          <button type="button" onClick={() => setVisible((v) => v + PAGE_SIZE)} className="w-full py-2 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-bold text-slate-700 print:hidden">
            {t('Show more ({0} left)', bills.length - visible)}
          </button>
        )}
      </section>

      {/* Data safety */}
      <section className="glass-panel p-5 rounded-3xl space-y-3 print:hidden">
        <div>
          <h2 className="text-base font-bold text-slate-900">{t('Your data')}</h2>
          <p className="text-xs text-slate-500">{t('Download a backup regularly and keep it somewhere safe.')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button type="button" onClick={handleBackup} className="flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white rounded-xl font-bold">
            <Download className="w-4 h-4" /> {t('Download full backup')}
          </button>
          <button type="button" onClick={() => setCleanup('old')} disabled={oldSales.length === 0} className="px-3 py-2 text-rose-700 font-semibold hover:underline disabled:opacity-40">
            {t('Delete old bills ({0})...', oldSales.length)}
          </button>
          <button type="button" onClick={() => setCleanup('all')} disabled={mainSales.length === 0} className="px-3 py-2 text-rose-700 font-semibold hover:underline disabled:opacity-40">
            {t('Delete all main shop bills ({0})...', mainSales.length)}
          </button>
        </div>
        {backupNote && <div className="text-xs font-semibold text-slate-700">{backupNote}</div>}
      </section>

      {editing && <EditSaleModal key={editing.id} sale={editing} rateFor={rateFor} onClose={() => setEditing(null)} />}

      {cleanup && (
        <DangerDeleteModal
          title={cleanup === 'all' ? t('Delete all main shop bills') : t('Delete old bills')}
          count={cleanup === 'all' ? mainSales.length : oldSales.length}
          onConfirm={handleCleanup}
          onClose={() => setCleanup(null)}
        >
          <p className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-900">
            {cleanup === 'all'
              ? t('This permanently removes all {0} main shop bills. Their profit will no longer be counted.', mainSales.length)
              : t("This permanently removes {0} bills from before this month. Their profit will no longer be counted. This month's bills stay.", oldSales.length)}
          </p>
        </DangerDeleteModal>
      )}
    </div>
  );
};
