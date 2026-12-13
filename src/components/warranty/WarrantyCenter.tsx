import React, { useMemo, useState } from 'react';
import { Camera, Eye, EyeOff, MessageCircle, Printer, Search, ShieldCheck, ArrowRight } from 'lucide-react';
import type { AuthUser, MainShopSale, RegisteredShop } from '../../types';
import { db, collection, doc, setDoc, updateDoc, writeBatch } from '../../services/firebase';
import { useBranchSales, useCollection, useInventory, useMainSales, useShops } from '../../services/liveData';
import { useT } from '../../i18n';
import { playSound } from '../../utils';
import { localDateStr, useToday } from '../../utils/dates';
import { CameraScannerModal } from '../common/CameraScannerModal';
import { MAIN_BRANCH } from '../branch/BranchInvoice';
import { PatternLock } from './PatternLock';
import { WarrantyReceiptModal } from './WarrantyReceiptModal';
import {
  CLAIMS,
  TRACKING,
  DEFAULT_WARRANTY_MONTHS,
  SERVICE_WORKING_DAYS,
  STEPS,
  WARRANTY_MONTH_CHOICES,
  addWorkingDays,
  findSaleByImei,
  newClaimNo,
  newToken,
  normalizeClaim,
  openWhatsAppTo,
  publicCopy,
  stepIndex,
  stepLabel,
  trackingUrl,
  warrantyEnd,
  type FoundSale,
  type LockType,
  type WarrantyClaim,
} from './warrantyModel';

interface Props {
  currentUser: AuthUser;
}

/** Head Office (admin, cashier) also look in the main shop bills; a shop only in its own sales. */
export const WarrantyCenter: React.FC<Props> = ({ currentUser }) =>
  currentUser.role === 'shop' ? <WarrantyWorkspace currentUser={currentUser} mainSales={[]} /> : <WithMainSales currentUser={currentUser} />;

const WithMainSales: React.FC<Props> = ({ currentUser }) => {
  const mainSales = useMainSales();
  return <WarrantyWorkspace currentUser={currentUser} mainSales={mainSales} />;
};

const EMPTY_FORM = {
  imei: '',
  model: '',
  storage: '',
  customerName: '',
  customerPhone: '',
  customerNic: '',
  whatsapp: '',
  spNumber: '',
  invoiceNo: '',
  scheme: '',
  saleDate: '',
  soldAt: '',
  warrantyMonths: DEFAULT_WARRANTY_MONTHS,
  issue: '',
  receivedWith: '',
  lockType: 'none' as LockType,
  lockCode: '',
};

const WarrantyWorkspace: React.FC<Props & { mainSales: MainShopSale[] }> = ({ currentUser, mainSales }) => {
  const t = useT();
  const today = useToday();
  const shops = useShops();
  const branchSales = useBranchSales(shops);
  const inventory = useInventory();
  const claimsState = useCollection('warranty_claims');

  const isShop = currentUser.role === 'shop';
  const myShop: RegisteredShop | undefined = useMemo(() => {
    if (!isShop) return undefined;
    const email = (currentUser.email || '').toLowerCase();
    return shops.find((s) => s.id === currentUser.shopId || s.email.toLowerCase() === email);
  }, [shops, currentUser, isShop]);
  const myKeys = useMemo(
    () => (myShop ? [myShop.id, myShop.email, myShop.shopName].map((k) => (k || '').toLowerCase().trim()).filter(Boolean) : []),
    [myShop]
  );
  const shopKey = isShop ? myShop?.id || (currentUser.email || '').toLowerCase() : 'main';
  const shopInfo = isShop
    ? { name: myShop?.shopName || currentUser.shopName || 'Shop', phone: myShop?.phone || '', address: myShop?.address || myShop?.location || '' }
    : { name: 'Methmi Mobile', phone: MAIN_BRANCH.tel, address: MAIN_BRANCH.address };

  const claims = useMemo(() => {
    const all = claimsState.docs.map((d) => normalizeClaim(d.id, d.raw));
    // Only the super admin sees every shop's claims; a cashier the main shop's, a shop its own
    const mine =
      currentUser.role === 'admin'
        ? all
        : isShop
          ? all.filter((c) => c.shopKey === shopKey || myKeys.includes(c.shopKey.toLowerCase()))
          : all.filter((c) => c.shopKey === 'main');
    return mine.sort((a, b) => b.createdAt - a.createdAt);
  }, [claimsState.docs, isShop, shopKey, myKeys, currentUser.role]);

  // New claim
  const [lookup, setLookup] = useState('');
  const [scanOpen, setScanOpen] = useState(false);
  const [stage, setStage] = useState<'idle' | 'form'>('idle');
  const [found, setFound] = useState<FoundSale | null>(null);
  const [otherShopSale, setOtherShopSale] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const set = (patch: Partial<typeof EMPTY_FORM>) => setForm((f) => ({ ...f, ...patch }));
  const [saving, setSaving] = useState(false);

  // List
  const [filter, setFilter] = useState<'open' | 'ready' | 'done' | 'all' | 'questions'>('open');
  const [search, setSearch] = useState('');
  const [receipt, setReceipt] = useState<WarrantyClaim | null>(null);
  const [showLock, setShowLock] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [waNumbers, setWaNumbers] = useState<Record<string, string>>({});
  const [askText, setAskText] = useState<Record<string, string>>({});
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const isAdmin = currentUser.role === 'admin';
  const me = currentUser.displayName || currentUser.email || '';

  // Head Office asks the shop about a claim; the shop answers. Kept on the claim.
  const askShop = async (c: WarrantyClaim) => {
    const text = (askText[c.id] || '').trim() || t('Have you followed up on this claim? Has the phone come back from the service center?');
    try {
      await updateDoc(doc(db, CLAIMS, c.id), { messages: [...c.messages, { at: Date.now(), by: me, text }] });
      setAskText((a) => ({ ...a, [c.id]: '' }));
      playSound('success');
    } catch (err) {
      alert(t('Could not save: {0}', err instanceof Error ? err.message : String(err)));
    }
  };
  const answer = async (c: WarrantyClaim, index: number) => {
    const reply = (replyText[`${c.id}_${index}`] || '').trim();
    if (!reply) return;
    const messages = c.messages.map((m, i) => (i === index ? { ...m, reply, repliedAt: Date.now(), repliedBy: me } : m));
    try {
      await updateDoc(doc(db, CLAIMS, c.id), { messages });
      setReplyText((r) => ({ ...r, [`${c.id}_${index}`]: '' }));
      playSound('success');
    } catch (err) {
      alert(t('Could not save: {0}', err instanceof Error ? err.message : String(err)));
    }
  };
  const shopPhoneFor = (c: WarrantyClaim) => shops.find((s) => s.id === c.shopKey)?.phone || c.shopPhone;

  const until = warrantyEnd(form.saleDate, form.warrantyMonths);
  const inWarranty = !!until && until >= today;
  const openClaimForImei = (code: string) => claims.find((c) => c.imei === code && c.status !== 'delivered');

  const runLookup = (raw: string) => {
    const code = raw.trim();
    if (!code) return;
    const existing = openClaimForImei(code);
    if (existing && !window.confirm(t('This phone already has an open claim ({0}). Open a new one anyway?', existing.claimNo))) return;
    const sale = findSaleByImei(code, mainSales, branchSales, inventory);
    const allowed = sale && (!isShop || myKeys.includes(sale.soldByKey));
    setOtherShopSale(sale && !allowed ? sale.soldAt : '');
    setFound(allowed ? sale : null);
    const stock = inventory.find((i) => i.imei === code || i.imei2 === code);
    setForm(
      allowed && sale
        ? {
            ...EMPTY_FORM,
            imei: code,
            model: sale.model,
            storage: sale.storage,
            customerName: sale.customerName,
            customerPhone: sale.customerPhone,
            customerNic: sale.customerNic,
            whatsapp: sale.customerPhone,
            spNumber: sale.spNumber,
            invoiceNo: sale.invoiceNo,
            scheme: sale.scheme,
            saleDate: sale.saleDate,
            soldAt: sale.soldAt,
            warrantyMonths: sale.warrantyMonths,
          }
        : {
            ...EMPTY_FORM,
            imei: code,
            model: stock ? [stock.brand, stock.model].filter(Boolean).join(' ') : '',
            storage: stock?.storage || '',
            soldAt: shopInfo.name,
            warrantyMonths: stock?.warrantyMonths ?? DEFAULT_WARRANTY_MONTHS,
          }
    );
    setStage('form');
  };

  const saveClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.imei.trim() || !form.customerName.trim() || !form.customerPhone.trim() || !form.issue.trim()) {
      alert(t('Please fill in the IMEI, customer name, phone and the problem.'));
      return;
    }
    if (form.lockType !== 'none' && !form.lockCode.trim()) {
      alert(t('Please enter the screen lock, or choose "No lock".'));
      return;
    }
    const now = Date.now();
    const by = currentUser.displayName || currentUser.email || '';
    const data: Omit<WarrantyClaim, 'id'> = {
      claimNo: newClaimNo(),
      token: newToken(),
      createdAt: now,
      createdBy: by,
      shopName: shopInfo.name,
      shopPhone: shopInfo.phone,
      shopAddress: shopInfo.address,
      shopKey,
      imei: form.imei.trim(),
      model: form.model.trim(),
      storage: form.storage.trim(),
      customerName: form.customerName.trim(),
      customerPhone: form.customerPhone.trim(),
      customerNic: form.customerNic.trim(),
      whatsapp: form.whatsapp.trim() || form.customerPhone.trim(),
      spNumber: form.spNumber.trim(),
      invoiceNo: form.invoiceNo.trim(),
      scheme: form.scheme.trim(),
      saleDate: form.saleDate,
      soldAt: form.soldAt.trim(),
      warrantyMonths: form.warrantyMonths,
      warrantyUntil: until,
      inWarranty,
      issue: form.issue.trim(),
      receivedWith: form.receivedWith.trim(),
      lockType: form.lockType,
      lockCode: form.lockType === 'none' ? '' : form.lockCode.trim(),
      status: 'received',
      history: [{ step: 'received', at: now, by }],
      expectedBy: addWorkingDays(now, SERVICE_WORKING_DAYS),
      source: found ? found.source : 'manual',
      messages: [],
    };
    setSaving(true);
    try {
      const ref = doc(collection(db, CLAIMS));
      const batch = writeBatch(db);
      batch.set(ref, data);
      batch.set(doc(db, TRACKING, data.token), publicCopy(data));
      await batch.commit();
      playSound('success');
      setReceipt({ id: ref.id, ...data });
      setStage('idle');
      setLookup('');
      setForm(EMPTY_FORM);
      setFound(null);
    } catch (err) {
      alert(t('Could not save: {0}', err instanceof Error ? err.message : String(err)));
    } finally {
      setSaving(false);
    }
  };

  const moveToNext = async (c: WarrantyClaim) => {
    const next = STEPS[stepIndex(c.status) + 1];
    if (!next) return;
    const note = (notes[c.id] || '').trim();
    const entry = { step: next.id, at: Date.now(), by: currentUser.displayName || currentUser.email || '', ...(note ? { note } : {}) };
    const history = [...c.history, entry];
    try {
      await updateDoc(doc(db, CLAIMS, c.id), { status: next.id, history });
      // The customer's tracking copy (written again in full, in case it was missing)
      await setDoc(doc(db, TRACKING, c.token), publicCopy({ ...c, status: next.id, history }));
      setNotes((n) => ({ ...n, [c.id]: '' }));
      playSound('success');
    } catch (err) {
      alert(t('Could not save: {0}', err instanceof Error ? err.message : String(err)));
    }
  };

  const sendUpdate = (c: WarrantyClaim) => {
    const to = (waNumbers[c.id] ?? c.whatsapp) || c.customerPhone;
    const msg = t(
      'Hello {0}, your phone {1} (warranty claim {2}) is now: {3}. Expected by {4}. Follow it here: {5} - {6}',
      c.customerName,
      c.model,
      c.claimNo,
      t(stepLabel(c.status)),
      c.expectedBy,
      trackingUrl(c.token),
      c.shopName
    );
    openWhatsAppTo(to, msg);
  };

  const waitingAnswers = claims.filter((c) => c.messages.some((m) => !m.reply));
  const visible = claims.filter((c) => {
    if (filter === 'questions') return c.messages.some((m) => !m.reply);
    if (filter === 'open' && (c.status === 'delivered' || c.status === 'at_shop')) return false;
    if (filter === 'ready' && c.status !== 'at_shop') return false;
    if (filter === 'done' && c.status !== 'delivered') return false;
    const q = search.trim().toLowerCase();
    return !q || `${c.claimNo} ${c.imei} ${c.customerName} ${c.customerPhone} ${c.model}`.toLowerCase().includes(q);
  });
  const counts = {
    open: claims.filter((c) => c.status !== 'delivered' && c.status !== 'at_shop').length,
    ready: claims.filter((c) => c.status === 'at_shop').length,
    done: claims.filter((c) => c.status === 'delivered').length,
  };

  const input = 'w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm';
  const label = 'text-xs font-semibold text-slate-600 block mb-1';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 p-5 glass-panel rounded-3xl">
        <div className="w-12 h-12 bg-emerald-100 text-emerald-700 rounded-2xl flex items-center justify-center">
          <ShieldCheck className="w-6 h-6" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-slate-900">{t('Warranty claims')}</h2>
          <p className="text-xs text-slate-500">
            {t('Scan the phone, write down the problem, and keep the customer updated on WhatsApp at every step.')}
          </p>
        </div>
      </div>

      {claimsState.error && (
        <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold">
          {t('Warranty claims could not be loaded: {0}', claimsState.error)}
        </div>
      )}

      {!isAdmin && waitingAnswers.length > 0 && (
        <button
          type="button"
          onClick={() => setFilter('questions')}
          className="w-full text-left p-4 rounded-2xl bg-red-50 border border-red-300 text-red-900 text-sm font-bold"
        >
          {t('Head Office has asked about {0} claim(s). Tap to see and answer.', waitingAnswers.length)}
        </button>
      )}

      {/* New claim */}
      <div className="glass-panel p-5 rounded-3xl space-y-4">
        <h3 className="text-sm font-bold text-slate-900">{t('New warranty claim')}</h3>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            runLookup(lookup);
          }}
        >
          <input
            type="text"
            value={lookup}
            onChange={(e) => setLookup(e.target.value)}
            placeholder={t('Scan or type the IMEI, then press Enter')}
            className={`${input} flex-1 min-w-[200px] font-mono`}
          />
          <button type="submit" className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold flex items-center gap-1.5">
            <Search className="w-4 h-4" /> {t('Find')}
          </button>
          <button type="button" onClick={() => setScanOpen(true)} className="px-4 py-2 bg-slate-100 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5">
            <Camera className="w-4 h-4" /> {t('Scan with camera')}
          </button>
        </form>

        {stage === 'form' && (
          <form onSubmit={saveClaim} className="space-y-4">
            {found ? (
              <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-semibold">
                {t('Found the sale: {0}, {1}, sold at {2}. Details filled in below.', found.saleDate, found.scheme || '-', found.soldAt)}
              </div>
            ) : (
              <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold">
                {otherShopSale
                  ? t('This phone was sold at {0}, not at your shop. Fill in the details yourself.', otherShopSale)
                  : t('No sale found for this IMEI. Fill in the details from the customer’s bill.')}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <label className={label}>{t('IMEI *')}</label>
                <input className={`${input} font-mono`} value={form.imei} onChange={(e) => set({ imei: e.target.value })} required />
              </div>
              <div>
                <label className={label}>{t('Model *')}</label>
                <input className={input} value={form.model} onChange={(e) => set({ model: e.target.value })} required />
              </div>
              <div>
                <label className={label}>{t('Storage')}</label>
                <input className={input} value={form.storage} onChange={(e) => set({ storage: e.target.value })} />
              </div>
              <div>
                <label className={label}>{t('SP number')}</label>
                <input className={`${input} font-mono`} value={form.spNumber} onChange={(e) => set({ spNumber: e.target.value })} />
              </div>
              <div>
                <label className={label}>{t('Customer name *')}</label>
                <input className={input} value={form.customerName} onChange={(e) => set({ customerName: e.target.value })} required />
              </div>
              <div>
                <label className={label}>{t('Customer phone *')}</label>
                <input type="tel" className={input} value={form.customerPhone} onChange={(e) => set({ customerPhone: e.target.value })} required />
              </div>
              <div>
                <label className={label}>{t('WhatsApp number (if different)')}</label>
                <input type="tel" className={input} value={form.whatsapp} onChange={(e) => set({ whatsapp: e.target.value })} placeholder="07XXXXXXXX" />
              </div>
              <div>
                <label className={label}>{t('Customer NIC')}</label>
                <input className={`${input} font-mono`} value={form.customerNic} onChange={(e) => set({ customerNic: e.target.value })} />
              </div>
              <div>
                <label className={label}>{t('Invoice No')}</label>
                <input className={`${input} font-mono`} value={form.invoiceNo} onChange={(e) => set({ invoiceNo: e.target.value })} />
              </div>
              <div>
                <label className={label}>{t('How it was sold')}</label>
                <input className={input} value={form.scheme} onChange={(e) => set({ scheme: e.target.value })} placeholder="Dialog Lesi Pay / Fintrex / Cash" />
              </div>
              <div>
                <label className={label}>{t('Sale date')}</label>
                <input type="date" className={input} value={form.saleDate} max={today} onChange={(e) => set({ saleDate: e.target.value })} />
              </div>
              <div>
                <label className={label}>{t('Warranty')}</label>
                <select className={input} value={form.warrantyMonths} onChange={(e) => set({ warrantyMonths: Number(e.target.value) })}>
                  {Array.from(new Set([form.warrantyMonths, ...WARRANTY_MONTH_CHOICES])).map((m) => (
                    <option key={m} value={m}>
                      {m === 0 ? t('No warranty') : t('{0} months', m)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div
              className={`p-3 rounded-2xl text-xs font-bold ${
                !form.saleDate ? 'bg-slate-50 text-slate-600' : inWarranty ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'
              }`}
            >
              {!form.saleDate
                ? t('Enter the sale date to check the warranty.')
                : inWarranty
                  ? t('In warranty until {0}', until)
                  : t('Out of warranty (ended {0}). The repair may be charged.', until || '-')}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className={label}>{t('What is the problem? *')}</label>
                <textarea
                  className={`${input} min-h-[96px]`}
                  value={form.issue}
                  onChange={(e) => set({ issue: e.target.value })}
                  placeholder={t('e.g. Phone restarts by itself, charging port not working')}
                  required
                />
                <label className={`${label} mt-3`}>{t('Received with')}</label>
                <input className={input} value={form.receivedWith} onChange={(e) => set({ receivedWith: e.target.value })} placeholder={t('e.g. Phone only / box and charger')} />
              </div>
              <div>
                <label className={label}>{t('Screen lock')}</label>
                <div className="flex flex-wrap gap-2 mb-2">
                  {(['none', 'pin', 'password', 'pattern'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={form.lockType === k}
                      onClick={() => set({ lockType: k, lockCode: '' })}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                        form.lockType === k ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      {k === 'none' ? t('No lock') : k === 'pin' ? t('PIN') : k === 'password' ? t('Password') : t('Pattern')}
                    </button>
                  ))}
                </div>
                {(form.lockType === 'pin' || form.lockType === 'password') && (
                  <input
                    className={`${input} font-mono`}
                    value={form.lockCode}
                    onChange={(e) => set({ lockCode: e.target.value })}
                    placeholder={form.lockType === 'pin' ? '1234' : t('Password')}
                    inputMode={form.lockType === 'pin' ? 'numeric' : undefined}
                    autoComplete="off"
                  />
                )}
                {form.lockType === 'pattern' && <PatternLock value={form.lockCode} onChange={(v) => set({ lockCode: v })} />}
                <p className="text-[10px] text-slate-500 mt-1">{t('Only staff can see the lock. It is not printed on the receipt.')}</p>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setStage('idle')} className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold">
                {t('Cancel')}
              </button>
              <button type="submit" disabled={saving} className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold disabled:opacity-50">
                {saving ? t('Saving...') : t('Save claim and print receipt')}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Claims */}
      <div className="glass-panel p-5 rounded-3xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['open', t('In progress ({0})', counts.open)],
                ['ready', t('Ready to collect ({0})', counts.ready)],
                ['done', t('Delivered ({0})', counts.done)],
                ['all', t('All')],
                ...(waitingAnswers.length ? ([['questions', t('Head Office questions ({0})', waitingAnswers.length)]] as const) : []),
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                aria-pressed={filter === k}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${filter === k ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-700'}`}
              >
                {l}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Search claim, IMEI, name, phone...')}
              className="pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </div>
        </div>

        {visible.length === 0 ? (
          <div className="text-center py-10 text-slate-400 text-sm">{t('No warranty claims here.')}</div>
        ) : (
          <div className="space-y-3">
            {visible.map((c) => {
              const idx = stepIndex(c.status);
              const next = STEPS[idx + 1];
              const late = c.status !== 'delivered' && c.status !== 'at_shop' && c.expectedBy && c.expectedBy < today;
              return (
                <div key={c.id} className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900">
                        {c.customerName} &bull; {c.model}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {c.claimNo} &bull; IMEI {c.imei} &bull; {c.customerPhone}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {t('Received {0} at {1} • Expected by {2}', localDateStr(c.createdAt), c.shopName, c.expectedBy)}
                        {late && <span className="ml-1 font-bold text-red-600">{t('Late')}</span>}
                      </div>
                      <div className="text-xs text-slate-700 mt-1">{c.issue}</div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                        c.inWarranty ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {c.inWarranty ? t('In warranty') : t('Out of warranty')}
                    </span>
                  </div>

                  {/* Steps */}
                  <ol className="grid grid-cols-4 sm:grid-cols-8 gap-1" aria-label={t('Progress')}>
                    {STEPS.map((s, i) => {
                      const h = c.history.find((x) => x.step === s.id);
                      return (
                        <li key={s.id} className="text-center" title={h ? new Date(h.at).toLocaleString() : ''}>
                          <div className={`h-1.5 rounded-full ${i <= idx ? 'bg-emerald-500' : 'bg-slate-200'}`} />
                          <div className={`text-[10px] mt-1 leading-tight ${i === idx ? 'font-bold text-slate-900' : 'text-slate-500'}`}>{t(s.label)}</div>
                        </li>
                      );
                    })}
                  </ol>

                  <div className="flex flex-wrap items-center gap-2">
                    {next && (
                      <>
                        <input
                          value={notes[c.id] || ''}
                          onChange={(e) => setNotes((n) => ({ ...n, [c.id]: e.target.value }))}
                          placeholder={t('Note (optional), e.g. rep name or job number')}
                          className="flex-1 min-w-[180px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={() => moveToNext(c)}
                          className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold flex items-center gap-1"
                        >
                          <ArrowRight className="w-3.5 h-3.5" /> {t('Next: {0}', t(next.label))}
                        </button>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                    <input
                      type="tel"
                      value={waNumbers[c.id] ?? c.whatsapp ?? ''}
                      onChange={(e) => setWaNumbers((w) => ({ ...w, [c.id]: e.target.value }))}
                      aria-label={t('WhatsApp number')}
                      className="w-36 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => sendUpdate(c)}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1"
                    >
                      <MessageCircle className="w-3.5 h-3.5" /> {t('Send update on WhatsApp')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReceipt(c)}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-bold flex items-center gap-1"
                    >
                      <Printer className="w-3.5 h-3.5" /> {t('Receipt')}
                    </button>
                    {c.lockType !== 'none' && (
                      <button
                        type="button"
                        onClick={() => setShowLock(showLock === c.id ? null : c.id)}
                        className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-bold flex items-center gap-1"
                      >
                        {showLock === c.id ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />} {t('Screen lock')}
                      </button>
                    )}
                  </div>
                  {showLock === c.id && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                      {c.lockType === 'pattern' ? (
                        <PatternLock value={c.lockCode} onChange={() => undefined} readOnly />
                      ) : (
                        <span className="font-mono font-bold text-base">{c.lockCode}</span>
                      )}
                    </div>
                  )}
                  {(c.messages.length > 0 || isAdmin) && (
                    <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2 text-xs">
                      {c.messages.map((m, i) => (
                        <div key={m.at} className="space-y-1">
                          <div>
                            <span className="font-bold text-amber-900">{t('Head Office')}:</span> {m.text}
                            <span className="text-[10px] text-slate-500"> &bull; {new Date(m.at).toLocaleString()}</span>
                          </div>
                          {m.reply ? (
                            <div className="pl-3 border-l-2 border-emerald-400">
                              <span className="font-bold text-emerald-800">{t('Shop')}:</span> {m.reply}
                              <span className="text-[10px] text-slate-500"> &bull; {m.repliedBy}</span>
                            </div>
                          ) : !isAdmin ? (
                            <div className="flex gap-2">
                              <input
                                value={replyText[`${c.id}_${i}`] || ''}
                                onChange={(e) => setReplyText((r) => ({ ...r, [`${c.id}_${i}`]: e.target.value }))}
                                placeholder={t('Your answer')}
                                className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                              />
                              <button type="button" onClick={() => answer(c, i)} className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg font-bold">
                                {t('Answer')}
                              </button>
                            </div>
                          ) : (
                            <div className="text-[11px] font-semibold text-red-700">{t('Waiting for the shop to answer')}</div>
                          )}
                        </div>
                      ))}
                      {isAdmin && (
                        <div className="flex flex-wrap gap-2">
                          <input
                            value={askText[c.id] || ''}
                            onChange={(e) => setAskText((a) => ({ ...a, [c.id]: e.target.value }))}
                            placeholder={t('Have you followed up on this claim? Has the phone come back from the service center?')}
                            className="flex-1 min-w-[200px] px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                          />
                          <button type="button" onClick={() => askShop(c)} className="px-3 py-1.5 bg-amber-600 text-white rounded-lg font-bold">
                            {t('Ask the shop')}
                          </button>
                          {shopPhoneFor(c) && (
                            <button
                              type="button"
                              onClick={() =>
                                openWhatsAppTo(
                                  shopPhoneFor(c),
                                  t('Head Office: about warranty claim {0} ({1}, {2}). {3}', c.claimNo, c.customerName, c.model, (askText[c.id] || '').trim() || t('Have you followed up on this claim? Has the phone come back from the service center?'))
                                )
                              }
                              className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg font-bold flex items-center gap-1"
                            >
                              <MessageCircle className="w-3.5 h-3.5" /> {t('WhatsApp the shop')}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {c.history.some((h) => h.note) && (
                    <ul className="text-[11px] text-slate-500 space-y-0.5">
                      {c.history
                        .filter((h) => h.note)
                        .map((h) => (
                          <li key={h.at}>
                            {new Date(h.at).toLocaleDateString()} &bull; {t(stepLabel(h.step))}: {h.note}
                          </li>
                        ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <CameraScannerModal
        isOpen={scanOpen}
        onClose={() => setScanOpen(false)}
        onScanSuccess={(code) => {
          setScanOpen(false);
          setLookup(code);
          runLookup(code);
        }}
        title={t('Scan the IMEI')}
        mode="imei1"
      />

      {receipt && <WarrantyReceiptModal claim={receipt} onClose={() => setReceipt(null)} onSendLink={() => sendUpdate(receipt)} />}
    </div>
  );
};
