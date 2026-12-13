import React, { useState, useMemo } from 'react';
import { useT } from '../../i18n';
import { Users, Plus, Trash2, X, AlertTriangle, Pencil, Trophy } from 'lucide-react';
import { db, collection, addDoc, updateDoc, deleteDoc, doc, confirmAdminPassword } from '../../services/firebase';
import { useBranchSales, useMainSales, useShops, useStaffProfiles } from '../../services/liveData';
import type { StaffProfile } from '../../types';
import { formatLKR, playSound } from '../../utils';
import { localDateStr, useToday } from '../../utils/dates';

interface UnitRecord {
  id: string;
  staffName: string;
  customerName: string;
  model: string;
  imei: string;
  dateStr: string;
  units: number;
  where: string;
}

export const DEFAULT_MONTHLY_TARGET = 30;
export const DEFAULT_SPECIAL_TARGET = 50;
export const DEFAULT_SPECIAL_BONUS = 10000;

const key = (n?: string) => String(n || '').trim().toLowerCase();
const letters = (n: string) => n.toLowerCase().replace(/[^a-z඀-෿஀-௿]/g, '');

/** Names that look like the same person: same letters, one inside the other, or the same words in another order. */
export function similarStaffNames(name: string, existing: StaffProfile[]): StaffProfile[] {
  const a = letters(name);
  if (a.length < 3) return [];
  const words = (n: string) => n.toLowerCase().split(/[^a-z඀-෿஀-௿]+/).filter((w) => w.length > 2).sort().join(' ');
  const aw = words(name);
  return existing.filter((p) => {
    const b = letters(p.name);
    if (!b) return false;
    return a === b || (Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a))) || (aw && aw === words(p.name));
  });
}

const targetsOf = (p?: StaffProfile) => ({
  target: Number(p?.monthlyTarget) || DEFAULT_MONTHLY_TARGET,
  special: Number(p?.specialTarget) || DEFAULT_SPECIAL_TARGET,
  bonus: p?.specialBonus !== undefined ? Number(p.specialBonus) || 0 : DEFAULT_SPECIAL_BONUS,
});

export const StaffManager: React.FC = () => {
  const t = useT();
  const staffProfiles = useStaffProfiles();
  const shops = useShops();
  const sales = useBranchSales(shops);
  const mainSales = useMainSales();
  const today = useToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [selectedStaff, setSelectedStaff] = useState<StaffProfile | null>(null);
  const [editing, setEditing] = useState<StaffProfile | null>(null);
  const [deleting, setDeleting] = useState<StaffProfile | null>(null);
  const [adminPassword, setAdminPassword] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [showDupesModal, setShowDupesModal] = useState(false);

  // Add / edit form
  const [name, setName] = useState('');
  const [initials, setInitials] = useState('');
  const [phone, setPhone] = useState('');
  const [monthlyTarget, setMonthlyTarget] = useState<number>(DEFAULT_MONTHLY_TARGET);
  const [specialTarget, setSpecialTarget] = useState<number>(DEFAULT_SPECIAL_TARGET);
  const [specialBonus, setSpecialBonus] = useState<number>(DEFAULT_SPECIAL_BONUS);
  const [isSaving, setIsSaving] = useState(false);

  const profiles = useMemo(() => [...staffProfiles].sort((a, b) => a.name.localeCompare(b.name)), [staffProfiles]);
  const similar = useMemo(() => (isAddOpen ? similarStaffNames(name, profiles) : []), [isAddOpen, name, profiles]);
  const exactExists = similar.some((p) => key(p.name) === key(name));

  // Phones sold in the chosen month, per staff name (main shop bills + branch sales)
  const monthRecords = useMemo(() => {
    const recs: UnitRecord[] = [];
    mainSales.forEach((m) => {
      if (!m.staffName || !String(m.date || '').startsWith(month)) return;
      const phones = (m.items || []).filter((it) => it.imei || it.model);
      recs.push({
        id: m.id,
        staffName: m.staffName,
        customerName: m.customerName,
        model: phones.map((it) => it.model).join(', ') || '-',
        imei: phones.map((it) => it.imei).filter(Boolean).join(', ') || '-',
        dateStr: m.date || '',
        units: Math.max(1, phones.length),
        where: t('Main shop'),
      });
    });
    sales.forEach((s) => {
      const who = s.staffName || s.enteredBy;
      if (!who || s.status === 'rejected') return;
      const d = s.originalDate || localDateStr(s.timestampMs);
      if (!d.startsWith(month)) return;
      recs.push({ id: s.id, staffName: who, customerName: s.customerName, model: s.model, imei: s.imei, dateStr: d, units: 1, where: s.shopName });
    });
    return recs.sort((a, b) => b.dateStr.localeCompare(a.dateStr));
  }, [mainSales, sales, month, t]);

  const unitsFor = (n: string) => monthRecords.filter((r) => key(r.staffName) === key(n)).reduce((sum, r) => sum + r.units, 0);

  // Names used in sales that are not in the staff list
  const unlisted = useMemo(() => {
    const listed = new Set(profiles.map((p) => key(p.name)));
    const map = new Map<string, { name: string; units: number }>();
    monthRecords.forEach((r) => {
      const k = key(r.staffName);
      if (listed.has(k) || k === 'direct / owner') return;
      const cur = map.get(k) || { name: r.staffName.trim(), units: 0 };
      cur.units += r.units;
      map.set(k, cur);
    });
    return Array.from(map.values()).sort((a, b) => b.units - a.units);
  }, [profiles, monthRecords]);

  const bonusDue = profiles.reduce((sum, p) => {
    const tg = targetsOf(p);
    return sum + (unitsFor(p.name) >= tg.special ? tg.bonus : 0);
  }, 0);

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

  const resetForm = () => {
    setName('');
    setInitials('');
    setPhone('');
    setMonthlyTarget(DEFAULT_MONTHLY_TARGET);
    setSpecialTarget(DEFAULT_SPECIAL_TARGET);
    setSpecialBonus(DEFAULT_SPECIAL_BONUS);
  };

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || exactExists) return;
    setIsSaving(true);
    try {
      await addDoc(collection(db, 'staff_profiles'), {
        name: name.trim(),
        initials: initials.trim() || name.trim().slice(0, 2).toUpperCase(),
        phone: phone.trim(),
        defaultFee: 0,
        active: true,
        monthlyTarget: monthlyTarget || DEFAULT_MONTHLY_TARGET,
        specialTarget: specialTarget || DEFAULT_SPECIAL_TARGET,
        specialBonus: specialBonus || 0,
      });
      playSound('success');
      resetForm();
      setIsAddOpen(false);
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    } finally {
      setIsSaving(false);
    }
  };

  const openEdit = (p: StaffProfile) => {
    const tg = targetsOf(p);
    setEditing(p);
    setInitials(p.initials || '');
    setPhone(p.phone || '');
    setMonthlyTarget(tg.target);
    setSpecialTarget(tg.special);
    setSpecialBonus(tg.bonus);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setIsSaving(true);
    try {
      await updateDoc(doc(db, 'staff_profiles', editing.id), {
        initials: initials.trim() || editing.name.slice(0, 2).toUpperCase(),
        phone: phone.trim(),
        monthlyTarget: monthlyTarget || DEFAULT_MONTHLY_TARGET,
        specialTarget: specialTarget || DEFAULT_SPECIAL_TARGET,
        specialBonus: specialBonus || 0,
      });
      playSound('success');
      setEditing(null);
      resetForm();
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleting) return;
    setDeleteError('');
    setIsSaving(true);
    try {
      await confirmAdminPassword(adminPassword);
    } catch {
      setDeleteError(t('Wrong admin password. Nothing was deleted.'));
      setIsSaving(false);
      return;
    }
    try {
      // Only the staff entry goes; their past sales stay as they are
      await deleteDoc(doc(db, 'staff_profiles', deleting.id));
      playSound('beep');
      setDeleting(null);
      setAdminPassword('');
    } catch (err) {
      setDeleteError(t('Delete failed: {0}', String(err)));
    } finally {
      setIsSaving(false);
    }
  };

  const numberField = (label: string, value: number, set: (n: number) => void, unit?: string) => (
    <div>
      <label className="text-slate-600 font-semibold block mb-1">{label}</label>
      <div className="relative">
        <input
          type="number"
          min="0"
          value={value || ''}
          onChange={(e) => set(parseFloat(e.target.value) || 0)}
          className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold"
        />
        {unit && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-slate-400">{unit}</span>}
      </div>
    </div>
  );

  const targetFields = (
    <div className="grid grid-cols-3 gap-2">
      {numberField(t('Monthly target'), monthlyTarget, setMonthlyTarget, t('units'))}
      {numberField(t('Special target'), specialTarget, setSpecialTarget, t('units'))}
      {numberField(t('Special bonus'), specialBonus, setSpecialBonus, 'Rs.')}
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-5 glass-panel rounded-3xl">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center font-bold">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">{t('Staff and their targets')}</h2>
            <p className="text-xs text-slate-500">{t('Phones sold each month against the target. The target is part of the salary; the special target earns the bonus.')}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
            {t('Month')}
            {/* A plain list of months works on every phone and browser (Safari has no month picker) */}
            <select
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs"
            >
              {Array.from({ length: 12 }, (_, i) => {
                const [y, m] = today.slice(0, 7).split('-').map(Number);
                const d = new Date(y, m - 1 - i, 1);
                const v = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
                return (
                  <option key={v} value={v}>
                    {d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}
                  </option>
                );
              })}
            </select>
          </label>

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
            onClick={() => {
              resetForm();
              setIsAddOpen(true);
            }}
            className="flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>{t('Add staff member')}</span>
          </button>
        </div>
      </div>

      {bonusDue > 0 && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-sm font-bold flex items-center gap-2">
          <Trophy className="w-5 h-5" />
          {t('Special target bonuses for {0}: {1}', month, formatLKR(bonusDue))}
        </div>
      )}

      {/* Staff Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {profiles.length === 0 ? (
          <div className="col-span-full text-center py-16 text-slate-400 glass-panel rounded-3xl text-sm">{t('No staff yet. Add your first staff member.')}</div>
        ) : (
          profiles.map((staff) => {
            const units = unitsFor(staff.name);
            const tg = targetsOf(staff);
            const pct = (n: number) => `${Math.min(100, (n / Math.max(1, tg.special)) * 100)}%`;
            const hitSpecial = units >= tg.special;
            const hitTarget = units >= tg.target;
            return (
              <div key={staff.id} className="glass-card p-5 rounded-2xl space-y-3 relative">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-slate-900 truncate">{staff.name}</h3>
                    <div className="text-xs text-slate-500 font-mono">{t('Initials: {0}', staff.initials)}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{staff.phone ? t('Tel: {0}', staff.phone) : t('No phone number')}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-2xl font-extrabold text-slate-900 tabular-nums">{units}</div>
                    <div className="text-[11px] text-slate-500">{t('of {0} target', tg.target)}</div>
                  </div>
                </div>

                <div>
                  <div className="relative h-2.5 bg-slate-100 rounded-full overflow-hidden" aria-hidden="true">
                    <div
                      className={`h-full rounded-full ${hitSpecial ? 'bg-emerald-600' : hitTarget ? 'bg-blue-600' : 'bg-amber-500'}`}
                      style={{ width: pct(units) }}
                    />
                    <div className="absolute top-0 bottom-0 w-0.5 bg-slate-500" style={{ left: pct(tg.target) }} />
                  </div>
                  <div className="relative h-4 text-[10px] text-slate-400 mt-1">
                    <span className="absolute left-0">0</span>
                    <span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: pct(tg.target) }}>{t('Target {0}', tg.target)}</span>
                    <span className="absolute right-0">{t('Special {0}', tg.special)}</span>
                  </div>
                </div>

                <div
                  className={`text-xs font-bold px-3 py-2 rounded-xl ${
                    hitSpecial ? 'bg-emerald-50 text-emerald-800' : hitTarget ? 'bg-blue-50 text-blue-800' : 'bg-amber-50 text-amber-800'
                  }`}
                >
                  {hitSpecial
                    ? t('Special target reached: bonus {0}', formatLKR(tg.bonus))
                    : hitTarget
                      ? t('Target reached. {0} more for the {1} bonus', tg.special - units, formatLKR(tg.bonus))
                      : t('{0} more to reach the target', tg.target - units)}
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedStaff(staff)}
                      className="px-2.5 py-1 bg-slate-900 text-white rounded-lg font-semibold hover:bg-slate-800 transition"
                    >{t('View sales')}</button>
                    <button
                      type="button"
                      onClick={() => openEdit(staff)}
                      className="px-2.5 py-1 bg-slate-100 text-slate-800 rounded-lg font-semibold hover:bg-slate-200 transition flex items-center gap-1"
                    >
                      <Pencil className="w-3 h-3" /> {t('Edit')}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDeleting(staff);
                      setAdminPassword('');
                      setDeleteError('');
                    }}
                    className="text-slate-400 hover:text-red-600 transition p-1"
                    title={t('Delete')}
                    aria-label={t('Delete {0}', staff.name)}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {unlisted.length > 0 && (
        <div className="glass-panel p-5 rounded-3xl space-y-2">
          <h3 className="text-sm font-bold text-slate-900">{t('Names in sales that are not in the staff list')}</h3>
          <p className="text-xs text-slate-500">{t('From older sales or partner shops. They do not count towards a target.')}</p>
          <div className="flex flex-wrap gap-2">
            {unlisted.map((u) => (
              <span key={u.name} className="px-2.5 py-1 bg-slate-100 text-slate-700 rounded-lg text-xs font-semibold">
                {u.name} &middot; {u.units}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Sales of one staff member in the month */}
      {selectedStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl p-6 max-w-2xl w-full max-h-[80vh] flex flex-col space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">{selectedStaff.name}</h3>
                <p className="text-xs text-slate-500">{t('{0}: {1} phones', month, unitsFor(selectedStaff.name))}</p>
              </div>
              <button type="button" onClick={() => setSelectedStaff(null)} aria-label={t('Close')} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 text-xs">
              {monthRecords
                .filter((r) => key(r.staffName) === key(selectedStaff.name))
                .map((r) => (
                  <div key={r.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{r.customerName} &bull; {r.model}</div>
                      <div className="font-mono text-[11px] text-slate-500 truncate">{t('IMEI: {0} • {1}', r.imei, r.dateStr)}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[11px] text-slate-500">{r.where}</div>
                      {r.units > 1 && <div className="font-bold">{t('{0} phones', r.units)}</div>}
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

      {/* Delete with the admin password */}
      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form onSubmit={handleConfirmDelete} className="bg-white rounded-3xl p-6 max-w-sm w-full space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">{t('Delete {0}', deleting.name)}</h3>
              <button type="button" onClick={() => setDeleting(null)} aria-label={t('Close')} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">{t('Only the staff entry is deleted. Their past sales stay as they are.')}</p>
            <div className="text-xs">
              <label className="text-slate-600 font-semibold block mb-1">{t('Your admin password')}</label>
              <input
                type="password"
                required
                autoFocus
                autoComplete="current-password"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
              />
              {deleteError && <div className="text-red-600 font-semibold mt-1.5">{deleteError}</div>}
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 text-xs">
              <button type="button" onClick={() => setDeleting(null)} className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold">{t('Cancel')}</button>
              <button type="submit" disabled={isSaving || !adminPassword} className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold disabled:opacity-50">
                {isSaving ? t('Checking...') : t('Delete')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit phone number and targets */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form onSubmit={handleSaveEdit} className="bg-white rounded-3xl p-6 max-w-sm w-full space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">{editing.name}</h3>
              <button type="button" onClick={() => setEditing(null)} aria-label={t('Close')} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">{t('Initials')}</label>
                  <input type="text" value={initials} onChange={(e) => setInitials(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm uppercase" />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">{t('Phone number')}</label>
                  <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0771234567" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm" />
                </div>
              </div>
              {targetFields}
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 text-xs">
              <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold">{t('Cancel')}</button>
              <button type="submit" disabled={isSaving} className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold disabled:opacity-50">
                {isSaving ? t('Saving...') : t('Save')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Staff Modal */}
      {isAddOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form onSubmit={handleSaveStaff} className="bg-white rounded-3xl p-6 max-w-sm w-full space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">{t('Add staff member')}</h3>
              <button type="button" onClick={() => setIsAddOpen(false)} aria-label={t('Close')} className="p-1 text-slate-400 hover:text-slate-700">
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
                {similar.length > 0 && (
                  <div className={`mt-2 p-2.5 rounded-xl border ${exactExists ? 'bg-red-50 border-red-300 text-red-800' : 'bg-amber-50 border-amber-300 text-amber-900'}`}>
                    <div className="font-bold mb-1">
                      {exactExists ? t('This person is already in the list.') : t('Already in the list with a similar name:')}
                    </div>
                    {similar.map((p) => (
                      <div key={p.id}>
                        {p.name}
                        {p.phone ? ` · ${p.phone}` : ''}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">{t('Initials')}</label>
                  <input type="text" value={initials} onChange={(e) => setInitials(e.target.value)} placeholder="RS" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm uppercase" />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">{t('Phone number')}</label>
                  <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0771234567" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm" />
                </div>
              </div>
              {targetFields}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 text-xs">
              <button type="button" onClick={() => setIsAddOpen(false)} className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold">{t('Cancel')}</button>
              <button
                type="submit"
                disabled={isSaving || exactExists}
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
