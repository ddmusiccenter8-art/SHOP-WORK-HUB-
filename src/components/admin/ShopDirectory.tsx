import React, { useState, useMemo } from 'react';
import { useT } from '../../i18n';
import { Building2, Plus, Phone, Mail, MapPin, Edit2, CheckCircle2, X, Copy, Check, KeyRound, MessageCircle } from 'lucide-react';
import { db, auth, collection, addDoc, updateDoc, doc, createShopAuthAccount, sendPasswordResetEmail } from '../../services/firebase';
import { useBranchSales, useInventory, useShops } from '../../services/liveData';
import type { RegisteredShop } from '../../types';
import {
  playSound,
  doesInventoryMatchShop,
  formatLKR,
  DEFAULT_HO_PROFIT_PERCENT,
  DEFAULT_SHOP_OWN_HO_CUT_PERCENT,
  calculateShopLedgerSummary
} from '../../utils';

export const ShopDirectory: React.FC = () => {
  const t = useT();
  const shops = useShops();
  const allSales = useBranchSales(shops);
  const inventory = useInventory();
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingShop, setEditingShop] = useState<RegisteredShop | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Form State
  const [shopName, setShopName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [accountRole, setAccountRole] = useState<'shop' | 'headoffice_cashier'>('shop');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [profitPct, setProfitPct] = useState<number>(DEFAULT_SHOP_OWN_HO_CUT_PERCENT);
  const [hoPct, setHoPct] = useState<number>(DEFAULT_HO_PROFIT_PERCENT);
  const [lesiPct, setLesiPct] = useState<number>(DEFAULT_HO_PROFIT_PERCENT);
  const [ownership, setOwnership] = useState<'own' | 'partner' | ''>('');
  const [isSaving, setIsSaving] = useState(false);

  // Merge registered_shops with any historical shops discovered in sales
  const mergedShops = useMemo(() => {
    const map = new Map<string, RegisteredShop>();
    shops.forEach(s => {
      const key = (s.email || s.shopName).toLowerCase();
      map.set(key, s);
    });
    allSales.forEach(s => {
      const key = (s.shopId || s.shopName).toLowerCase();
      const known = shops.some((shop) => shop.shopName.toLowerCase() === s.shopName.toLowerCase() || shop.id === s.shopId);
      if (key && !known && !map.has(key)) {
        map.set(key, {
          id: `hist_${key}`,
          shopName: s.shopName,
          ownerName: '',
          email: s.shopId.includes('@') ? s.shopId : '',
          phone: '',
          profitPercentage: DEFAULT_SHOP_OWN_HO_CUT_PERCENT,
          shopOwnPercent: DEFAULT_SHOP_OWN_HO_CUT_PERCENT,
          hoPercent: DEFAULT_HO_PROFIT_PERCENT,
          lesiPercent: DEFAULT_HO_PROFIT_PERCENT,
          ownership: 'partner',
          ownershipSet: true,
          loanCommission: DEFAULT_SHOP_OWN_HO_CUT_PERCENT,
          status: 'active',
          createdAt: '',
        });
      }
    });
    return Array.from(map.values());
  }, [shops, allSales]);

  const resetForm = () => {
    setShopName('');
    setOwnerName('');
    setEmail('');
    setPassword('');
    setAccountRole('shop');
    setPhone('');
    setAddress('');
    setProfitPct(DEFAULT_SHOP_OWN_HO_CUT_PERCENT);
    setHoPct(DEFAULT_HO_PROFIT_PERCENT);
    setLesiPct(DEFAULT_HO_PROFIT_PERCENT);
    setOwnership('');
  };

  const handleSaveShop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shopName.trim()) return;

    const cleanEmail = email.trim().toLowerCase();
    if (!editingShop && (!cleanEmail || password.length < 6)) {
      alert(t('Please enter a login email and a password with at least 6 characters so this shop can sign in.'));
      return;
    }

    if (accountRole === 'shop' && !ownership) {
      alert(t('Please choose whether this is your own branch or a partner shop.'));
      return;
    }

    setIsSaving(true);
    try {
      // Create Firebase Auth login when registering (or if password entered during edit)
      let passwordUnchanged = false;
      let loginCreated = false;
      if (cleanEmail && password.length >= 6) {
        const res = await createShopAuthAccount(cleanEmail, password);
        passwordUnchanged = !res.created;
        loginCreated = res.created;
      }

      const cleanName = shopName.trim();
      const cleanAddress = accountRole === 'headoffice_cashier' ? 'HEAD OFFICE / MAIN SHOP' : address.trim();
      const payload = {
        shopName: cleanName,
        name: cleanName,
        ownerName: ownerName.trim() || cleanName,
        email: cleanEmail,
        phone: phone.trim(),
        address: cleanAddress,
        location: cleanAddress,
        profitPercentage: profitPct,
        shopOwnPercent: profitPct,
        hoPercent: hoPct,
        lesiPercent: lesiPct,
        ...(accountRole === 'shop' ? { ownership } : {}),
        loanCommission: profitPct,
        rateRuleVersion: 'v2',
        role: accountRole,
        isCashier: accountRole === 'headoffice_cashier',
        status: editingShop?.status ?? 'active',
        updatedAt: Date.now(),
        // A new login starts with Head Office's password; the shop must set its own at first sign-in
        ...(loginCreated ? { mustChangePassword: true } : {}),
      };

      if (editingShop) {
        await updateDoc(doc(db, 'registered_shops', editingShop.id), payload);
        playSound('success');
        setEditingShop(null);
      } else {
        await addDoc(collection(db, 'registered_shops'), {
          ...payload,
          createdAt: new Date().toISOString(),
        });
        playSound('success');
        setIsAddOpen(false);
        if (loginCreated && window.confirm(t('Shop login created: {0}. Send the link and starting password on WhatsApp now?', cleanEmail))) {
          openWhatsApp(phone.trim(), buildLoginMessage(cleanName, cleanEmail, password));
        }
      }
      if (passwordUnchanged) {
        alert(t('{0} already has a login, so its password was NOT changed. The shop details were saved. To change the password, use Firebase Console > Authentication.', cleanEmail));
      }

      resetForm();
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    } finally {
      setIsSaving(false);
    }
  };

  const openEdit = (shop: RegisteredShop) => {
    setEditingShop(shop);
    setShopName(shop.shopName);
    setOwnerName(shop.ownerName || '');
    setEmail(shop.email || '');
    setPassword('');
    setAccountRole(shop.isCashier ? 'headoffice_cashier' : 'shop');
    setPhone(shop.phone || '');
    setAddress(shop.address || '');
    setProfitPct(shop.shopOwnPercent ?? shop.profitPercentage ?? DEFAULT_SHOP_OWN_HO_CUT_PERCENT);
    // An own branch reads as 0%; show normal rates in case it is switched to a partner
    const isOwn = shop.ownership === 'own';
    if (isOwn) setProfitPct(DEFAULT_SHOP_OWN_HO_CUT_PERCENT);
    setHoPct(isOwn ? DEFAULT_HO_PROFIT_PERCENT : shop.hoPercent ?? DEFAULT_HO_PROFIT_PERCENT);
    setLesiPct(isOwn ? DEFAULT_HO_PROFIT_PERCENT : shop.lesiPercent ?? DEFAULT_HO_PROFIT_PERCENT);
    setOwnership(shop.ownershipSet ? shop.ownership : '');
  };

  const buildShopLoginLink = (shop: RegisteredShop) => {
    // Always the site's main address, whichever page the admin copied it from
    const baseUrl = window.location.origin + window.location.pathname.replace(/[^/]*\.html$/, '');
    return shop.email ? `${baseUrl}?email=${encodeURIComponent(shop.email)}` : baseUrl;
  };

  const formatWhatsAppNumber = (rawPhone?: string): string => {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('0') && digits.length === 10) {
      return `94${digits.slice(1)}`;
    }
    if (digits.length === 9 && digits.startsWith('7')) {
      return `94${digits}`;
    }
    return digits;
  };

  const handleCopyLoginLink = async (shop: RegisteredShop) => {
    const link = buildShopLoginLink(shop);
    try {
      await navigator.clipboard.writeText(link);
      setCopiedId(shop.id);
      playSound('beep');
      setTimeout(() => setCopiedId(null), 2500);
    } catch {
      prompt('Copy this shop login link:', link);
    }
  };

  const [resetSentId, setResetSentId] = useState<string | null>(null);

  // Firebase emails the shop a link to set its own password
  const handleSendPasswordEmail = async (shop: RegisteredShop) => {
    if (!window.confirm(t('Send a "set your password" email to {0}?', shop.email))) return;
    try {
      await sendPasswordResetEmail(auth, shop.email);
      setResetSentId(shop.id);
      playSound('success');
      setTimeout(() => setResetSentId(null), 4000);
    } catch (err) {
      alert(t('Could not send the email: {0}', err instanceof Error ? err.message : String(err)));
    }
  };

  const buildLoginMessage = (name: string, loginEmail: string, startPassword?: string) => {
    const link = buildShopLoginLink({ email: loginEmail } as RegisteredShop);
    return [
      `*Methmi Work Hub - ${name}*`,
      ``,
      `Your login link:`,
      link,
      ``,
      `Login email: ${loginEmail}`,
      startPassword ? `Starting password: ${startPassword}` : `Password: the one the main shop gave you`,
      ``,
      `1. Open the link in Chrome and sign in.`,
      `2. The first time, it asks you to set your own password.`,
      `3. Forgot it later? Press "Forgot password?" and a reset link comes to ${loginEmail}.`,
      `4. Chrome 3 dots > "Add to Home screen" to open it like an app.`,
      ``,
      `ලින්ක් එකෙන් ලොග් වෙන්න. පළමු වතාවේ ඔබේම පාස්වර්ඩ් එකක් හදාගන්න කියලා අහනවා. අමතක වුණොත් "Forgot password?" ඔබන්න.`,
    ].join('\n');
  };

  const openWhatsApp = (rawPhone: string | undefined, message: string) => {
    const waNumber = formatWhatsAppNumber(rawPhone);
    const waUrl = waNumber
      ? `https://wa.me/${waNumber}?text=${encodeURIComponent(message)}`
      : `https://wa.me/?text=${encodeURIComponent(message)}`;
    playSound('beep');
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  const handleWhatsAppLoginLink = (shop: RegisteredShop) => {
    openWhatsApp(shop.phone, buildLoginMessage(shop.shopName, shop.email));
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-5 glass-panel rounded-3xl">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center font-bold">
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">{t('Branches and partner shops')}</h2>
            <p className="text-xs text-slate-500">{t('Your own branches earn no commission. Partner shops earn the % you set here.')}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setEditingShop(null);
            resetForm();
            setIsAddOpen(true);
          }}
          className="flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition shadow-sm"
        >
          <Plus className="w-4 h-4" />
          <span>{t('Add shop')}</span>
        </button>
      </div>

      {/* Grid of registered shops */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {mergedShops.length === 0 ? (
          <div className="col-span-full text-center py-16 text-slate-400 glass-panel rounded-3xl text-sm">{t('No shops yet. Add your first branch or partner shop.')}</div>
        ) : (
          mergedShops.map(shop => {
            const shopEmailLow = (shop.email || '').toLowerCase();
            const shopNameLow = shop.shopName.toLowerCase();
            const shopSales = allSales.filter(s =>
              (shopEmailLow && s.shopId.toLowerCase() === shopEmailLow) || s.shopName.toLowerCase() === shopNameLow
            );
            const shopLedger = calculateShopLedgerSummary(shopSales, shop);
            const netBalance = shopLedger.netBalancePosition;
            const branchAvailStock = inventory.filter(i =>
              (i.status === 'Allocated' || i.status === 'Available') && doesInventoryMatchShop(i, shop, shops)
            ).length;

            return (
            <div key={shop.id} className="glass-card p-5 rounded-2xl space-y-3 relative group">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className={`inline-block text-[10px] font-bold uppercase px-2 py-0.5 rounded-md mb-1 ${
                    shop.isCashier ? 'bg-slate-100 text-slate-700' : !shop.ownershipSet ? 'bg-amber-100 text-amber-800' : shop.ownership === 'own' ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-700'
                  }`}>
                    {shop.isCashier ? t('Cashier login') : !shop.ownershipSet ? t('Type not chosen') : shop.ownership === 'own' ? t('My own branch') : t('Partner shop')}
                  </span>
                  <h3 className="text-base font-bold text-slate-900">{shop.shopName}</h3>
                  {shop.ownerName && shop.ownerName !== shop.shopName && (
                    <div className="text-xs text-slate-500">{t('Owner: {0}', shop.ownerName)}</div>
                  )}
                </div>
              </div>

              {!shop.isCashier && (
                <div className="text-xs text-slate-600">
                  {shop.ownership === 'own' ? (
                    <span>{t('No commission')}</span>
                  ) : (
                    <dl className="space-y-0.5">
                      <div className="flex justify-between gap-2"><dt>{t('Our stock: shop earns')}</dt><dd className="font-bold text-slate-900">{shop.hoPercent}%</dd></div>
                      <div className="flex justify-between gap-2"><dt>{t('Lesi Pay phone: shop earns')}</dt><dd className="font-bold text-slate-900">{shop.lesiPercent}%</dd></div>
                      <div className="flex justify-between gap-2"><dt>{t("Shop's own stock: we keep")}</dt><dd className="font-bold text-slate-900">{shop.shopOwnPercent}%</dd></div>
                    </dl>
                  )}
                  {!shop.ownershipSet && (
                    <button type="button" onClick={() => openEdit(shop)} className="mt-1 font-bold text-amber-800 underline">{t('Choose: own branch or partner?')}</button>
                  )}
                </div>
              )}

              {/* Inter-Shop Financial Position Summary */}
              {!shop.isCashier && (
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-[11px]">
                  <div className="p-2 bg-slate-50 rounded-xl">
                    <div className="text-[10px] text-slate-400 font-semibold">{t('Sales / stock')}</div>
                    <div className="font-bold text-slate-800">{t('{0} sales • {1} phones', shopSales.length, branchAvailStock)}</div>
                  </div>
                  <div className={`p-2 rounded-xl ${netBalance >= 0 ? 'bg-purple-50 text-purple-900' : 'bg-rose-50 text-rose-900'}`}>
                    <div className="text-[10px] font-semibold">
                      {netBalance >= 0 ? t('We pay them') : t('They pay us')}
                    </div>
                    <div className="font-bold">{formatLKR(Math.abs(netBalance))}</div>
                  </div>
                </div>
              )}

              <div className="text-xs text-slate-600 space-y-1 pt-1 border-t border-slate-100">
                {shop.phone && (
                  <div className="flex items-center gap-2">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    <span>{shop.phone}</span>
                  </div>
                )}
                {shop.email && (
                  <div className="flex items-center gap-2">
                    <Mail className="w-3.5 h-3.5 text-slate-400" />
                    <span className="truncate">{shop.email}</span>
                  </div>
                )}
                {shop.address && (
                  <div className="flex items-center gap-2">
                    <MapPin className="w-3.5 h-3.5 text-slate-400" />
                    <span>{shop.address}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> {shop.status === 'inactive' ? t('Inactive') : t('Active')}
                </span>
                <div className="flex flex-wrap items-center justify-end gap-2.5">
                  {shop.email && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleWhatsAppLoginLink(shop)}
                        className="flex items-center gap-1 px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg font-bold transition"
                        title={t('Send the login link on WhatsApp')}
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>{t('WhatsApp')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopyLoginLink(shop)}
                        className="flex items-center gap-1 text-blue-600 hover:text-blue-800 font-semibold transition"
                        title={t('Copy the login link')}
                      >
                        {copiedId === shop.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedId === shop.id ? t('Copied!') : t('Copy')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSendPasswordEmail(shop)}
                        className="flex items-center gap-1 text-slate-600 hover:text-slate-900 font-semibold transition"
                        title={t('Email the shop a link to set its password')}
                      >
                        {resetSentId === shop.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <KeyRound className="w-3.5 h-3.5" />}
                        <span>{resetSentId === shop.id ? t('Sent!') : t('Password')}</span>
                      </button>
                    </>
                  )}
                  {!shop.id.startsWith('hist_') && (
                    <button
                      type="button"
                      onClick={() => openEdit(shop)}
                      className="flex items-center gap-1 text-slate-500 hover:text-red-600 font-semibold transition"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>{t('Edit')}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
            );
          })
        )}
      </div>

      {/* Add / Edit Shop Modal */}
      {(isAddOpen || editingShop) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form onSubmit={handleSaveShop} className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {editingShop ? t('Edit shop') : t('Add shop or cashier login')}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setIsAddOpen(false);
                  setEditingShop(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-slate-600 font-semibold block mb-1">{t('Type of login *')}</label>
                <select
                  value={accountRole}
                  onChange={(e) => setAccountRole(e.target.value as 'shop' | 'headoffice_cashier')}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
                >
                  <option value="shop">{t('Branch or partner shop')}</option>
                  <option value="headoffice_cashier">{t('Main shop cashier')}</option>
                </select>
              </div>

              <div>
                <label className="text-slate-600 font-semibold block mb-1">{t('Name *')}</label>
                <input
                  type="text"
                  required
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  placeholder="e.g. Methmi Mobile - Mutur"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div>
                <label className="text-slate-600 font-semibold block mb-1">{t('Owner or manager')}</label>
                <input
                  type="text"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="e.g. A. B. C. Perera"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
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

              {accountRole === 'shop' && (
                <fieldset className="grid grid-cols-2 gap-2">
                  <legend className="text-slate-600 font-semibold mb-1">{t('Whose shop is it? *')}</legend>
                  {(['own', 'partner'] as const).map((kind) => (
                    <label
                      key={kind}
                      className={`p-3 rounded-xl border cursor-pointer ${ownership === kind ? 'border-red-500 bg-red-50' : 'border-slate-300'}`}
                    >
                      <input type="radio" name="ownership" checked={ownership === kind} onChange={() => setOwnership(kind)} className="mr-1.5" />
                      <span className="font-bold text-slate-900">{kind === 'own' ? t('My own branch') : t('Partner shop')}</span>
                      <span className="block text-slate-500 mt-0.5">{kind === 'own' ? t('No commission. All profit is ours.') : t('Earns the commission below.')}</span>
                    </label>
                  ))}
                </fieldset>
              )}

              <div className={accountRole === 'shop' && ownership === 'partner' ? 'grid grid-cols-1 sm:grid-cols-3 gap-2 items-end' : 'hidden'}>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">{t('Our stock: shop earns %')}</label>
                  <input
                    type="number"
                    step="0.1"
                    value={hoPct}
                    onChange={(e) => setHoPct(parseFloat(e.target.value) || 0)}
                    placeholder="4"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold text-emerald-700"
                  />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">{t('Lesi Pay phone: shop earns %')}</label>
                  <input
                    type="number"
                    step="0.1"
                    value={lesiPct}
                    onChange={(e) => setLesiPct(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold text-emerald-700"
                  />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">{t("Shop's own stock: we keep %")}</label>
                  <input
                    type="number"
                    step="0.1"
                    value={profitPct}
                    onChange={(e) => setProfitPct(parseFloat(e.target.value) || 0)}
                    placeholder="4"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold text-red-600"
                  />
                </div>
              </div>

              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-2.5">
                <div className="text-[11px] font-bold text-slate-700 flex items-center gap-1">
                  <KeyRound className="w-3.5 h-3.5 text-red-600" />
                  <span>{t('Login for this shop')}</span>
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">{t('Login email *')}</label>
                  <input
                    type="email"
                    required
                    readOnly={Boolean(editingShop?.email)}
                    title={editingShop?.email ? t('Sales are linked to this email, so it cannot be changed') : undefined}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="mutur@methmi.com"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm read-only:bg-slate-100"
                  />
                </div>
                <div className={editingShop?.email ? 'hidden' : undefined}>
                  <label className="text-slate-600 font-semibold block mb-1">{t('Password * (at least 6 characters)')}</label>
                  <input
                    type="text"
                    required={!editingShop}
                    minLength={editingShop ? undefined : 6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={editingShop ? t('Leave blank to keep existing') : t('e.g. Methmi@2026')}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono"
                  />
                </div>
              </div>

              {accountRole === 'shop' && (
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">{t('Address')}</label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="e.g. Main Street, Mutur"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 text-xs">
              <button
                type="button"
                onClick={() => {
                  setIsAddOpen(false);
                  setEditingShop(null);
                }}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold"
              >{t('Cancel')}</button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold shadow-md transition disabled:opacity-50"
              >
                {isSaving ? t('Saving...') : editingShop ? t('Save changes') : t('Create shop and login')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
