import React, { useState, useMemo } from 'react';
import { useT } from '../../i18n';
import {
  Users,
  Plus,
  Trash2,
  X,
  CheckCircle2,
  AlertTriangle,
  Clock
} from 'lucide-react';
import {
  db,
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  writeBatch
} from '../../services/firebase';
import { useBranchSales, useMainSales, useShops, useStaffProfiles } from '../../services/liveData';
import type { StaffProfile } from '../../types';
import { formatLKR, formatDateTime, playSound } from '../../utils';
import { isDayInRange, localDateStr, useToday } from '../../utils/dates';
import { effectiveStaffFee } from '../../utils/profit';

interface StaffActivationRecord {
  id: string;
  collectionName: 'sales' | 'main_shop_sales';
  staffName: string;
  customerName: string;
  model: string;
  imei: string;
  dateStr: string;
  fee: number;
  paid: boolean;
  paidAt?: string;
}

const RANGE_LABELS = { all: 'All time', today: 'Today', week: 'Last 7 days', month: 'This month' } as const;

export const StaffManager: React.FC = () => {
  const t = useT();
  const staffProfiles = useStaffProfiles();
  const shops = useShops();
  const sales = useBranchSales(shops);
  const mainSales = useMainSales();
  const today = useToday();
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | 'week' | 'month'>('all');
  const [selectedStaff, setSelectedStaff] = useState<StaffProfile | null>(null);
  const [showDupesModal, setShowDupesModal] = useState(false);

  // Form State
  const [name, setName] = useState('');
  const [initials, setInitials] = useState('');
  const [phone, setPhone] = useState('');
  const [defaultFee, setDefaultFee] = useState<number>(500);
  const [isSaving, setIsSaving] = useState(false);

  // Merge explicitly registered staff_profiles with staff names discovered in historical main_shop_sales & sales
  const mergedStaffList = useMemo(() => {
    const map = new Map<string, StaffProfile>();
    staffProfiles.forEach(p => {
      map.set(p.name.trim().toLowerCase(), p);
    });

    const discover = (rawName?: string) => {
      const clean = (rawName || '').trim();
      if (!clean || clean === 'DIRECT / OWNER') return;
      const key = clean.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          id: `auto_${key}`,
          name: clean,
          initials: clean.slice(0, 2).toUpperCase(),
          defaultFee: 0,
          active: true,
        });
      }
    };

    mainSales.forEach(m => discover(m.staffName));
    sales.forEach(s => discover(s.staffName));
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [staffProfiles, mainSales, sales]);

  // Unified activation records across main_shop_sales & sales
  const allActivations = useMemo(() => {
    const matchesDate = (d: string) => isDayInRange(d, dateFilter, today);

    const records: StaffActivationRecord[] = [];
    mainSales.forEach(m => {
      if (!m.staffName) return;
      const d = m.date || '';
      if (!matchesDate(d)) return;
      records.push({
        id: m.id,
        collectionName: 'main_shop_sales',
        staffName: m.staffName,
        customerName: m.customerName,
        model: m.items?.[0]?.model || '-',
        imei: m.items?.[0]?.imei || '-',
        dateStr: d,
        fee: effectiveStaffFee(m, staffProfiles),
        paid: Boolean(m.staffPaid),
        paidAt: m.staffPaidAt,
      });
    });

    sales.forEach(s => {
      if (!s.staffName) return;
      const d = s.originalDate || localDateStr(s.timestampMs);
      if (!matchesDate(d)) return;
      records.push({
        id: s.id,
        collectionName: 'sales',
        staffName: s.staffName,
        customerName: s.customerName,
        model: s.model,
        imei: s.imei,
        dateStr: d,
        fee: effectiveStaffFee(s, staffProfiles),
        paid: Boolean(s.staffPaid),
        paidAt: s.staffPaidAt,
      });
    });

    return records;
  }, [mainSales, sales, dateFilter, staffProfiles, today]);

  // Duplicate IMEI detection across main_shop_sales + sales
  const duplicateSales = useMemo(() => {
    const imeiMap = new Map<string, Array<{ id: string; collectionName: 'sales' | 'main_shop_sales'; imei: string; label: string }>>();
    const addEntry = (id: string, col: 'sales' | 'main_shop_sales', imei: string, label: string) => {
      if (!/\d{6,}/.test(imei)) return;
      const arr = imeiMap.get(imei) || [];
      arr.push({ id, collectionName: col, imei, label });
      imeiMap.set(imei, arr);
    };
    sales.filter(s => s.status !== 'rejected').forEach(s => addEntry(s.id, 'sales', s.imei, `${s.customerName} (${s.shopName}, ${s.originalDate || localDateStr(s.timestampMs)})`));
    mainSales.forEach(m => m.items.forEach(it => addEntry(m.id, 'main_shop_sales', it.imei, `${m.customerName} (Main shop, ${m.date})`)));

    const dupes: Array<{ id: string; collectionName: 'sales' | 'main_shop_sales'; imei: string; label: string }> = [];
    imeiMap.forEach(arr => {
      if (arr.length > 1) dupes.push(...arr);
    });
    return dupes;
  }, [sales, mainSales]);

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setIsSaving(true);
    try {
      await addDoc(collection(db, 'staff_profiles'), {
        name: name.trim(),
        initials: initials.trim() || name.slice(0, 2).toUpperCase(),
        phone: phone.trim(),
        defaultFee: defaultFee || 0,
        active: true,
      });
      playSound('success');
      setName('');
      setInitials('');
      setPhone('');
      setDefaultFee(500);
      setIsAddOpen(false);
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteStaff = async (id: string, staffName: string) => {
    if (id.startsWith('auto_')) {
      alert(t('{0} comes from existing sales and has no profile to delete.', staffName));
      return;
    }
    if (!window.confirm(t('Delete staff profile for {0}?', staffName))) return;
    try {
      await deleteDoc(doc(db, 'staff_profiles', id));
      playSound('beep');
    } catch (err) {
      alert(t('Delete failed: {0}', String(err)));
    }
  };

  const handleMarkSingleFeePaid = async (rec: StaffActivationRecord) => {
    try {
      await updateDoc(doc(db, rec.collectionName, rec.id), {
        staffPaid: true,
        staffPaymentStatus: 'Paid',
        staffPaidAt: new Date().toISOString(),
        // Keep the amount that was paid, even if the normal fee changes later
        staffFee: rec.fee,
        staffFeeSet: true,
      });
      playSound('success');
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    }
  };

  const handleBulkPayStaff = async (staff: StaffProfile) => {
    const unpaid = allActivations.filter(
      r => r.staffName.toLowerCase() === staff.name.toLowerCase() && !r.paid
    );
    if (unpaid.length === 0) return;
    const total = unpaid.reduce((sum, r) => sum + r.fee, 0);
    if (!window.confirm(t('Mark {0} sales for {1} as paid? Total {2}', unpaid.length, staff.name, formatLKR(total)))) return;

    try {
      const now = new Date().toISOString();
      for (let i = 0; i < unpaid.length; i += 400) {
        const batch = writeBatch(db);
        unpaid.slice(i, i + 400).forEach((r) => {
          batch.update(doc(db, r.collectionName, r.id), {
            staffPaid: true,
            staffPaymentStatus: 'Paid',
            staffPaidAt: now,
            staffFee: r.fee,
            staffFeeSet: true,
          });
        });
        await batch.commit();
      }
      playSound('success');
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-5 glass-panel rounded-3xl">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center font-bold">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">{t('Staff and their fees')}</h2>
            <p className="text-xs text-slate-500">{t('Fees for each sale, and what is still to be paid')}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 bg-slate-100 p-1 rounded-xl text-xs">
            {(['all', 'today', 'week', 'month'] as const).map(df => (
              <button
                key={df}
                type="button"
                onClick={() => setDateFilter(df)}
                className={`px-2.5 py-1 rounded-lg font-semibold capitalize transition ${
                  dateFilter === df ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t(RANGE_LABELS[df])}
              </button>
            ))}
          </div>

          {duplicateSales.length > 0 && (
            <button
              type="button"
              onClick={() => setShowDupesModal(true)}
              className="flex items-center gap-1.5 px-3 py-2 bg-amber-100 text-amber-800 border border-amber-300 rounded-xl text-xs font-bold hover:bg-amber-200 transition"
            >
              <AlertTriangle className="w-4 h-4" />
              <span>{t('{0} sales share an IMEI', duplicateSales.length)}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsAddOpen(true)}
            className="flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>{t('Add staff member')}</span>
          </button>
        </div>
      </div>

      {/* Staff Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {mergedStaffList.length === 0 ? (
          <div className="col-span-full text-center py-16 text-slate-400 glass-panel rounded-3xl text-sm">{t('No staff yet. Add your first staff member.')}</div>
        ) : (
          mergedStaffList.map(staff => {
            const staffRecs = allActivations.filter(r => r.staffName.toLowerCase() === staff.name.toLowerCase());
            const paidFee = staffRecs.filter(r => r.paid).reduce((acc, r) => acc + r.fee, 0);
            const pendingFee = staffRecs.filter(r => !r.paid).reduce((acc, r) => acc + r.fee, 0);

            return (
              <div key={staff.id} className="glass-card p-5 rounded-2xl space-y-3 relative">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">{staff.name}</h3>
                    <div className="text-xs text-slate-500 font-mono">{t('Initials: {0}', staff.initials)}</div>
                    {staff.phone && <div className="text-xs text-slate-500 mt-0.5">{t('Tel: {0}', staff.phone)}</div>}
                  </div>
                  <span className="px-2.5 py-1 bg-slate-100 text-slate-700 font-bold rounded-lg text-xs">
                    {staff.defaultFee > 0 ? t('Fee per sale: Rs. {0}', staff.defaultFee) : t('No normal fee')}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs">
                  <div className="p-2 bg-slate-50 rounded-xl">
                    <div className="text-[10px] text-slate-400 uppercase font-semibold">{t('Sales')}</div>
                    <div className="text-sm font-bold text-slate-800">{staffRecs.length}</div>
                  </div>

                  <div className="p-2 bg-amber-50 rounded-xl">
                    <div className="text-[10px] text-amber-700 uppercase font-semibold">{t('Pending')}</div>
                    <div className="text-xs font-bold text-amber-800">{formatLKR(pendingFee)}</div>
                  </div>

                  <div className="p-2 bg-emerald-50 rounded-xl">
                    <div className="text-[10px] text-emerald-700 uppercase font-semibold">{t('Paid')}</div>
                    <div className="text-xs font-bold text-emerald-800">{formatLKR(paidFee)}</div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedStaff(staff)}
                      className="px-2.5 py-1 bg-slate-900 text-white rounded-lg font-semibold hover:bg-slate-800 transition"
                    >{t('View sales')}</button>
                    {pendingFee > 0 && (
                      <button
                        type="button"
                        onClick={() => handleBulkPayStaff(staff)}
                        className="px-2.5 py-1 bg-emerald-600 text-white rounded-lg font-bold hover:bg-emerald-700 transition"
                      >{t('Mark all paid')}</button>
                    )}
                  </div>
                  {!staff.id.startsWith('auto_') && (
                    <button
                      type="button"
                      onClick={() => handleDeleteStaff(staff.id, staff.name)}
                      className="text-slate-400 hover:text-red-600 transition p-1"
                      title={t('Delete')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Staff Activation History Modal */}
      {selectedStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl p-6 max-w-2xl w-full max-h-[80vh] flex flex-col space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">{selectedStaff.name}</h3>
                <p className="text-xs text-slate-500">{t(RANGE_LABELS[dateFilter])}</p>
              </div>
              <button type="button" onClick={() => setSelectedStaff(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 text-xs">
              {allActivations
                .filter(r => r.staffName.toLowerCase() === selectedStaff.name.toLowerCase())
                .map(r => (
                  <div key={`${r.collectionName}_${r.id}`} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-bold text-slate-900">{r.customerName} &bull; {r.model}</div>
                      <div className="font-mono text-[11px] text-slate-500">{t('IMEI: {0} • {1}', r.imei, r.dateStr)}</div>
                      {r.paidAt && (
                        <div className="text-[10px] text-emerald-700">{t('Paid on: {0}', formatDateTime(r.paidAt))}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-bold text-slate-800">{formatLKR(r.fee)}</span>
                      {r.paid ? (
                        <span className="flex items-center gap-1 px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-full text-[10px] font-bold">
                          <CheckCircle2 className="w-3 h-3" />{' '}{t('Paid')}</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleMarkSingleFeePaid(r)}
                          className="flex items-center gap-1 px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-[10px] font-bold"
                        >
                          <Clock className="w-3 h-3" />{' '}{t('Mark paid')}</button>
                      )}
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* Duplicate IMEIs Modal */}
      {showDupesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl p-6 max-w-2xl w-full max-h-[80vh] flex flex-col space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 text-amber-700 font-bold text-base">
                <AlertTriangle className="w-5 h-5" />
                <span>{t('Sales that share an IMEI ({0})', duplicateSales.length)}</span>
              </div>
              <button type="button" onClick={() => setShowDupesModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 text-xs">
              {duplicateSales.map(d => (
                <div key={`${d.collectionName}_${d.id}`} className="py-2.5 flex items-center justify-between">
                  <div>
                    <div className="font-mono font-bold text-red-600">{t('IMEI: {0}', d.imei)}</div>
                    <div className="text-slate-700">{d.label}</div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const remaining = duplicateSales.filter((x) => x.imei === d.imei).length;
                      if (remaining < 2 || !window.confirm(t('Delete this sale (IMEI {0})? The other sale with this IMEI stays.', d.imei))) return;
                      try {
                        // The phone stays marked as sold: the other sale still has it
                        await deleteDoc(doc(db, d.collectionName, d.id));
                        playSound('beep');
                      } catch (err) {
                        alert(t('Delete failed: {0}', String(err)));
                      }
                    }}
                    className="px-2.5 py-1 bg-red-100 text-red-700 hover:bg-red-200 rounded-lg font-bold"
                  >{t('Delete this one')}</button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Add Staff Modal */}
      {isAddOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form onSubmit={handleSaveStaff} className="bg-white rounded-3xl p-6 max-w-sm w-full space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">{t('Add staff member')}</h3>
              <button
                type="button"
                onClick={() => setIsAddOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-slate-600 font-semibold block mb-1">{t('Name *')}</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Ruwan Silva"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">{t('Initials')}</label>
                  <input
                    type="text"
                    value={initials}
                    onChange={(e) => setInitials(e.target.value)}
                    placeholder="RS"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm uppercase"
                  />
                </div>

                <div>
                  <label className="text-slate-600 font-semibold block mb-1">{t('Fee per sale (LKR)')}</label>
                  <input
                    type="number"
                    value={defaultFee}
                    onChange={(e) => setDefaultFee(parseFloat(e.target.value) || 0)}
                    placeholder="500"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold text-emerald-700"
                  />
                </div>
              </div>

              <div>
                <label className="text-slate-600 font-semibold block mb-1">{t('Phone number')}</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="0771234567"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 text-xs">
              <button
                type="button"
                onClick={() => setIsAddOpen(false)}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold"
              >{t('Cancel')}</button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold shadow-md transition disabled:opacity-50"
              >
                {isSaving ? t('Saving...') : t('Add staff member')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
