import React, { useState, useEffect, useMemo } from 'react';
import { Building2, Plus, Phone, Mail, MapPin, Percent, Edit2, CheckCircle2, X, Copy, Check, KeyRound, MessageCircle } from 'lucide-react';
import { db, collection, query, onSnapshot, addDoc, updateDoc, doc, createShopAuthAccount } from '../../services/firebase';
import type { RegisteredShop, InventoryItem } from '../../types';
import {
  playSound,
  normalizeShop,
  normalizeSaleSubmission,
  normalizeInventory,
  doesInventoryMatchShop,
  formatLKR,
  DEFAULT_HO_PROFIT_PERCENT,
  DEFAULT_SHOP_OWN_HO_CUT_PERCENT,
  calculateShopLedgerSummary
} from '../../utils';

export const ShopDirectory: React.FC = () => {
  const [shops, setShops] = useState<RegisteredShop[]>([]);
  const [rawSalesDocs, setRawSalesDocs] = useState<Array<{ id: string; raw: Record<string, unknown> }>>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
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
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    const unsub1 = onSnapshot(query(collection(db, 'registered_shops')), (snapshot) => {
      const items: RegisteredShop[] = [];
      snapshot.forEach(d => items.push(normalizeShop(d.id, d.data() as Record<string, unknown>)));
      setShops(items);
    }, (err) => {
      console.warn("Shops listener warning:", err.message);
    });

    const unsub2 = onSnapshot(query(collection(db, 'sales')), (snapshot) => {
      const list: Array<{ id: string; raw: Record<string, unknown> }> = [];
      snapshot.forEach(d => list.push({ id: d.id, raw: d.data() as Record<string, unknown> }));
      setRawSalesDocs(list);
    }, (err) => {
      console.warn("Shops sales listener warning:", err.message);
    });

    const unsub3 = onSnapshot(query(collection(db, 'inventory')), (snapshot) => {
      const list: InventoryItem[] = [];
      snapshot.forEach(d => list.push(normalizeInventory(d.id, d.data() as Record<string, unknown>)));
      setInventory(list);
    }, (err) => {
      console.warn("Shops inventory listener warning:", err.message);
    });

    return () => {
      unsub1();
      unsub2();
      unsub3();
    };
  }, []);

  const allSales = useMemo(() => {
    return rawSalesDocs.map(d => normalizeSaleSubmission(d.id, d.raw, shops));
  }, [rawSalesDocs, shops]);

  // Merge registered_shops with any historical shops discovered in sales
  const mergedShops = useMemo(() => {
    const map = new Map<string, RegisteredShop>();
    shops.forEach(s => {
      const key = (s.email || s.shopName).toLowerCase();
      map.set(key, s);
    });
    allSales.forEach(s => {
      const key = (s.shopId || s.shopName).toLowerCase();
      if (key && !map.has(key)) {
        map.set(key, {
          id: `hist_${key}`,
          shopName: s.shopName,
          ownerName: '',
          email: s.shopId.includes('@') ? s.shopId : '',
          phone: '',
          profitPercentage: DEFAULT_SHOP_OWN_HO_CUT_PERCENT,
          shopOwnPercent: DEFAULT_SHOP_OWN_HO_CUT_PERCENT,
          hoPercent: DEFAULT_HO_PROFIT_PERCENT,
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
  };

  const handleSaveShop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shopName.trim()) return;

    const cleanEmail = email.trim().toLowerCase();
    if (!editingShop && (!cleanEmail || password.length < 6)) {
      alert('Please enter a login email and a password with at least 6 characters so this shop can sign in.');
      return;
    }

    setIsSaving(true);
    try {
      // Create Firebase Auth login when registering (or if password entered during edit)
      let authNote = '';
      if (cleanEmail && password.length >= 6) {
        const res = await createShopAuthAccount(cleanEmail, password);
        if (res.note) authNote = `\n(${res.note})`;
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
        loanCommission: profitPct,
        rateRuleVersion: 'v2',
        role: accountRole,
        isCashier: accountRole === 'headoffice_cashier',
        status: 'active',
        updatedAt: Date.now(),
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
        alert(`Shop account created!${authNote}\nLogin Email: ${cleanEmail}`);
      }

      resetForm();
    } catch (err) {
      alert('Error saving shop: ' + String(err));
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
    setHoPct(shop.hoPercent ?? DEFAULT_HO_PROFIT_PERCENT);
  };

  const buildShopLoginLink = (shop: RegisteredShop) => {
    const baseUrl = window.location.origin + window.location.pathname;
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

  const handleWhatsAppLoginLink = (shop: RegisteredShop) => {
    const link = buildShopLoginLink(shop);
    const waNumber = formatWhatsAppNumber(shop.phone);
    const message = [
      `*Methmi Work Hub — Portal Login*`,
      `Shop: ${shop.shopName}`,
      `Role: ${shop.isCashier ? 'POS Cashier' : 'Sub-Branch Portal'}`,
      `Login Email: ${shop.email}`,
      ``,
      `Direct Login Link:`,
      link,
    ].join('\n');

    const waUrl = waNumber
      ? `https://wa.me/${waNumber}?text=${encodeURIComponent(message)}`
      : `https://wa.me/?text=${encodeURIComponent(message)}`;

    playSound('beep');
    window.open(waUrl, '_blank', 'noopener,noreferrer');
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
            <h2 className="text-lg font-bold text-slate-900">Registered Sub-Shops & Branch Directory</h2>
            <p className="text-xs text-slate-500">Create branch login accounts, manage profit commissions, and copy shop login links</p>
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
          <span>Register New Shop</span>
        </button>
      </div>

      {/* Grid of registered shops */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {mergedShops.length === 0 ? (
          <div className="col-span-full text-center py-16 text-slate-400 glass-panel rounded-3xl text-sm">
            No registered sub-shops found. Click &ldquo;Register New Shop&rdquo; to add your first branch.
          </div>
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
              (i.status === 'Allocated' || i.status === 'Available') && doesInventoryMatchShop(i, shop)
            ).length;

            return (
            <div key={shop.id} className="glass-card p-5 rounded-2xl space-y-3 relative group">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className={`inline-block text-[10px] font-bold uppercase px-2 py-0.5 rounded-md mb-1 ${
                    shop.isCashier ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'
                  }`}>
                    {shop.isCashier ? 'POS Cashier' : 'Sub-Branch Shop'}
                  </span>
                  <h3 className="text-base font-bold text-slate-900">{shop.shopName}</h3>
                  {shop.ownerName && shop.ownerName !== shop.shopName && (
                    <div className="text-xs text-slate-500">Owner: {shop.ownerName}</div>
                  )}
                </div>
                <span className="px-2 py-0.5 bg-red-100 text-red-700 rounded-full text-xs font-bold flex items-center gap-0.5 shrink-0">
                  <Percent className="w-3 h-3" />
                  <span>{shop.hoPercent ?? DEFAULT_HO_PROFIT_PERCENT}% / {shop.shopOwnPercent ?? shop.profitPercentage ?? DEFAULT_SHOP_OWN_HO_CUT_PERCENT}%</span>
                </span>
              </div>

              {/* Inter-Shop Financial Position Summary */}
              {!shop.isCashier && (
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-[11px]">
                  <div className="p-2 bg-slate-50 rounded-xl">
                    <div className="text-[10px] text-slate-400 font-semibold">Submissions / Stock</div>
                    <div className="font-bold text-slate-800">{shopSales.length} Files &bull; {branchAvailStock} In Stock</div>
                  </div>
                  <div className={`p-2 rounded-xl ${netBalance >= 0 ? 'bg-purple-50 text-purple-900' : 'bg-rose-50 text-rose-900'}`}>
                    <div className="text-[10px] font-semibold">
                      {netBalance >= 0 ? 'HQ Owes Shop' : 'Due to HQ'}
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

              <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Active
                </span>
                <div className="flex items-center gap-2.5">
                  {shop.email && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleWhatsAppLoginLink(shop)}
                        className="flex items-center gap-1 px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg font-bold transition"
                        title={shop.phone ? `Send login link via WhatsApp to ${shop.phone}` : 'Share login link via WhatsApp'}
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WhatsApp</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopyLoginLink(shop)}
                        className="flex items-center gap-1 text-blue-600 hover:text-blue-800 font-semibold transition"
                        title="Copy direct login link for this shop"
                      >
                        {copiedId === shop.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedId === shop.id ? 'Copied!' : 'Copy'}</span>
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
                      <span>Edit</span>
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
                {editingShop ? 'Edit Shop / Account Details' : 'Register New Shop / Cashier Login'}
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
                <label className="text-slate-600 font-semibold block mb-1">Account Role *</label>
                <select
                  value={accountRole}
                  onChange={(e) => setAccountRole(e.target.value as 'shop' | 'headoffice_cashier')}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white"
                >
                  <option value="shop">Sub-Branch / Partner Shop (Branch Portal)</option>
                  <option value="headoffice_cashier">Head Office Cashier (POS Billing)</option>
                </select>
              </div>

              <div>
                <label className="text-slate-600 font-semibold block mb-1">Shop / Cashier Name *</label>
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
                <label className="text-slate-600 font-semibold block mb-1">Owner / Manager Name</label>
                <input
                  type="text"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="e.g. A. B. C. Perera"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div>
                <label className="text-slate-600 font-semibold block mb-1">Contact Phone</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="0771234567"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">HO Stock Profit (%)</label>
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
                  <label className="text-slate-600 font-semibold block mb-1">Shop Own HQ Cut (%)</label>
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
                  <span>Shop Login Credentials (Firebase Auth)</span>
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">Login Email *</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="mutur@methmi.com"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">
                    {editingShop ? 'New Password (optional, min 6 chars)' : 'Login Password * (min 6 chars)'}
                  </label>
                  <input
                    type="text"
                    required={!editingShop}
                    minLength={editingShop ? undefined : 6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={editingShop ? 'Leave blank to keep existing' : 'e.g. Methmi@2026'}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono"
                  />
                </div>
              </div>

              {accountRole === 'shop' && (
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">Branch Address / Location</label>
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
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold shadow-md transition disabled:opacity-50"
              >
                {isSaving ? 'Creating...' : editingShop ? 'Save Changes' : 'Create Shop & Login'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
