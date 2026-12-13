import React, { useState, useMemo } from 'react';
import { useT } from '../../i18n';
import {
  FileCheck2,
  Plus,
  Search,
  Barcode,
  X
} from 'lucide-react';
import { db, collection, addDoc, updateDoc, deleteDoc, doc } from '../../services/firebase';
import type { AuthUser, MainShopSale, NicClearItem } from '../../types';
import { useBranchSales, useCollection, useInventory, useMainSales, useShops } from '../../services/liveData';
import { findSaleByImei, normalizeMessages, openWhatsAppTo } from '../warranty/warrantyModel';
import { formatDateTime, playSound } from '../../utils';
import { CameraScannerModal } from '../common/CameraScannerModal';

/**
 * Head Office (admin, cashiers) also see the main shop bills; a branch or partner shop sees only its own files.
 * Without a user (old callers) it behaves as before, for the admin.
 */
export const NicClearTracker: React.FC<{ currentUser?: AuthUser }> = ({ currentUser }) =>
  currentUser?.role === 'shop' ? <NicClearWorkspace currentUser={currentUser} mainSales={[]} /> : <NicWithMainSales currentUser={currentUser} />;

const NicWithMainSales: React.FC<{ currentUser?: AuthUser }> = ({ currentUser }) => {
  const mainSales = useMainSales();
  return <NicClearWorkspace currentUser={currentUser} mainSales={mainSales} />;
};

const NicClearWorkspace: React.FC<{ currentUser?: AuthUser; mainSales: MainShopSale[] }> = ({ currentUser, mainSales }) => {
  const t = useT();
  const allNicDocs = useCollection('nic_clear').docs;
  const shops = useShops();
  const allSales = useBranchSales(shops);
  const inventory = useInventory();
  const role = currentUser?.role || 'admin';
  const isShop = role === 'shop';

  // Which shop is signed in (for a branch / partner login)
  const myShop = useMemo(() => {
    if (!isShop) return undefined;
    const email = (currentUser?.email || '').toLowerCase();
    return shops.find((s) => s.id === currentUser?.shopId || s.email.toLowerCase() === email);
  }, [shops, currentUser, isShop]);
  const myKeys = useMemo(
    () => (myShop ? [myShop.id, myShop.email, myShop.shopName].map((k) => (k || '').toLowerCase().trim()).filter(Boolean) : []),
    [myShop]
  );
  const myShopKey = isShop ? myShop?.id || (currentUser?.email || '').toLowerCase() : 'main';
  const myShopName = isShop ? myShop?.shopName || currentUser?.shopName || '' : 'Main shop';

  // Admin sees everything; a cashier the main shop files; a shop only its own
  const nicDocs = useMemo(
    () =>
      allNicDocs.filter((d) => {
        const key = String(d.raw.shopKey || 'main').toLowerCase();
        if (role === 'admin') return true;
        if (role === 'cashier') return key === 'main';
        return key === String(myShopKey).toLowerCase() || myKeys.includes(key);
      }),
    [allNicDocs, role, myShopKey, myKeys]
  );
  const sales = useMemo(
    () => (isShop ? allSales.filter((s) => myKeys.includes((s.shopId || '').toLowerCase()) || myKeys.includes((s.shopName || '').toLowerCase())) : role === 'cashier' ? [] : allSales),
    [allSales, isShop, myKeys, role]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'cleared' | 'questions'>('pending');

  // Modals
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [activeClearingItem, setActiveClearingItem] = useState<NicClearItem | null>(null);
  const [newSpInput, setNewSpInput] = useState('');
  const [newNicInput, setNewNicInput] = useState('');

  // Add Form State
  const [custName, setCustName] = useState('');
  const [custNic, setCustNic] = useState('');
  const [phone, setPhone] = useState('');
  const [model, setModel] = useState('');
  const [imei, setImei] = useState('');
  const [oldSp, setOldSp] = useState('');
  const [reason, setReason] = useState('Signature mismatch / Document error, awaiting Fintrex clearance');
  const [isSaving, setIsSaving] = useState(false);

  // nic_clear records plus the files held on branch sales and main shop bills
  const nicList = useMemo<NicClearItem[]>(() => {
    const held: NicClearItem[] = nicDocs.map((d) => ({
      ...(d.raw as unknown as NicClearItem),
      id: d.id,
      sourceCollection: 'nic_clear',
      messages: normalizeMessages(d.raw.messages),
    }));
    const shopOf = new Map(allSales.map((s) => [s.id, s.shopName]));
    sales.forEach((s) => {
      if (s.rawStatus !== 'NIC Clear Pending' && s.nicClearStatus !== 'Pending' && s.nicClearStatus !== 'Cleared') return;
      held.push({
        id: s.id,
        sourceCollection: 'sales',
        customerName: s.customerName,
        customerNic: s.customerNic,
        phone: s.customerPhone,
        model: s.model,
        imei: s.imei,
        oldSpNumber: s.oldSpNumber || s.spNumber || 'N/A',
        newSpNumber: s.newSpNumber,
        reason: s.nicClearReason || 'Fintrex / NIC Clearance Hold',
        status: s.nicClearStatus === 'Cleared' ? 'cleared' : 'pending',
        createdAt: s.systemDate,
        shopName: shopOf.get(s.id) || s.shopName,
        shopKey: s.shopId,
        messages: normalizeMessages(s.nicMessages),
      });
    });
    mainSales.forEach((m) => {
      if (m.nicClearStatus !== 'Pending' && m.nicClearStatus !== 'Cleared') return;
      held.push({
        id: m.id,
        sourceCollection: 'main_shop_sales',
        customerName: m.customerName,
        customerNic: m.customerNic || '-',
        phone: m.customerPhone,
        model: m.items?.[0]?.model || '-',
        imei: m.items?.[0]?.imei || '-',
        oldSpNumber: m.oldSpNumber || m.spNumber || m.invoiceNumber,
        newSpNumber: m.newSpNumber,
        reason: m.nicClearReason || 'Fintrex / NIC Clearance Hold',
        status: m.nicClearStatus === 'Cleared' ? 'cleared' : 'pending',
        createdAt: m.date,
        shopName: 'Main shop',
        shopKey: 'main',
        messages: normalizeMessages(m.nicMessages),
      });
    });
    return held;
  }, [nicDocs, sales, mainSales, allSales]);

  // Clearing a NIC hold is not a payment. A held branch sale goes back to pending so it still gets
  // settled; any other status is left as it is.
  const statusAfterHold = (item: NicClearItem) =>
    item.sourceCollection === 'sales' && sales.find((s) => s.id === item.id)?.rawStatus === 'NIC Clear Pending'
      ? { status: 'New' }
      : {};

  // Typing / scanning the IMEI fills the customer and SP from the sale (own shop's sales only for a shop)
  const fillFromSale = (code: string) => {
    const sale = findSaleByImei(code, mainSales, sales, inventory);
    if (!sale) return;
    if (!custName.trim()) setCustName(sale.customerName);
    if (!custNic.trim()) setCustNic(sale.customerNic);
    if (!phone.trim()) setPhone(sale.customerPhone);
    if (!model.trim()) setModel([sale.model, sale.storage].filter(Boolean).join(' - '));
    if (!oldSp.trim()) setOldSp(sale.spNumber);
  };

  const handleSaveNewRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!custNic.trim() || !custName.trim() || !imei.trim()) {
      alert(t('Please enter the customer name, NIC and IMEI.'));
      return;
    }

    setIsSaving(true);
    try {
      await addDoc(collection(db, 'nic_clear'), {
        customerName: custName.trim(),
        customerNic: custNic.trim(),
        phone: phone.trim(),
        model: model.trim(),
        imei: imei.trim(),
        oldSpNumber: oldSp.trim() || 'N/A',
        reason: reason.trim(),
        status: 'pending',
        createdAt: new Date().toISOString(),
        shopKey: myShopKey,
        shopName: myShopName,
        createdBy: currentUser?.displayName || currentUser?.email || '',
      });
      playSound('success');
      setCustName('');
      setCustNic('');
      setPhone('');
      setModel('');
      setImei('');
      setOldSp('');
      setIsAddOpen(false);
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    } finally {
      setIsSaving(false);
    }
  };

  const handleAssignNewSpAndClear = async () => {
    if (!activeClearingItem || !newSpInput.trim()) {
      alert(t('Please enter the new SP number.'));
      return;
    }

    try {
      const targetRef = doc(db, activeClearingItem.sourceCollection, activeClearingItem.id);
      if (activeClearingItem.sourceCollection === 'nic_clear') {
        await updateDoc(targetRef, {
          newSpNumber: newSpInput.trim(),
          ...(newNicInput.trim() ? { newCustomerNic: newNicInput.trim() } : {}),
          status: 'cleared',
          clearedAt: new Date().toISOString(),
          clearedBy: currentUser?.displayName || currentUser?.email || '',
        });
      } else {
        await updateDoc(targetRef, {
          newSpNumber: newSpInput.trim(),
          spNumber: newSpInput.trim(),
          nicClearStatus: 'Cleared',
          ...(newNicInput.trim() ? { newCustomerNic: newNicInput.trim() } : {}),
          ...statusAfterHold(activeClearingItem),
          clearedAt: new Date().toISOString(),
        });
      }
      playSound('success');
      setActiveClearingItem(null);
      setNewSpInput('');
      setNewNicInput('');
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    }
  };

  const handleDelete = async (item: NicClearItem) => {
    if (!window.confirm(t('Remove this file from the hold list?'))) return;
    try {
      if (item.sourceCollection === 'nic_clear') {
        await deleteDoc(doc(db, 'nic_clear', item.id));
      } else {
        await updateDoc(doc(db, item.sourceCollection, item.id), {
          nicClearStatus: null,
          nicClearReason: null,
          ...statusAfterHold(item),
        });
      }
      playSound('beep');
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    }
  };

  // Head Office questions to the shop about a held file, and the shop's answers
  const me = currentUser?.displayName || currentUser?.email || '';
  const [askText, setAskText] = useState<Record<string, string>>({});
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const msgField = (item: NicClearItem) => (item.sourceCollection === 'nic_clear' ? 'messages' : 'nicMessages');
  const defaultAsk = t('Have you followed up on this file? Has the finance company cleared it?');
  const askShop = async (item: NicClearItem) => {
    const text = (askText[item.id] || '').trim() || defaultAsk;
    try {
      await updateDoc(doc(db, item.sourceCollection, item.id), { [msgField(item)]: [...(item.messages || []), { at: Date.now(), by: me, text }] });
      setAskText((a) => ({ ...a, [item.id]: '' }));
      playSound('success');
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    }
  };
  const answer = async (item: NicClearItem, index: number) => {
    const reply = (replyText[`${item.id}_${index}`] || '').trim();
    if (!reply) return;
    const list = (item.messages || []).map((m, i) => (i === index ? { ...m, reply, repliedAt: Date.now(), repliedBy: me } : m));
    try {
      await updateDoc(doc(db, item.sourceCollection, item.id), { [msgField(item)]: list });
      setReplyText((r) => ({ ...r, [`${item.id}_${index}`]: '' }));
      playSound('success');
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    }
  };
  const shopPhoneFor = (item: NicClearItem) => shops.find((s) => s.id === item.shopKey || s.shopName === item.shopName)?.phone || '';
  const waiting = nicList.filter((i) => (i.messages || []).some((m) => !m.reply));

  const filteredItems = useMemo(() => {
    return nicList.filter(item => {
      if (statusFilter === 'questions') return (item.messages || []).some((m) => !m.reply);
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.customerName?.toLowerCase().includes(q) ||
          item.customerNic?.toLowerCase().includes(q) ||
          item.imei?.includes(q) ||
          item.oldSpNumber?.toLowerCase().includes(q) ||
          item.newSpNumber?.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [nicList, statusFilter, searchQuery]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-5 glass-panel rounded-3xl">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center font-bold">
            <FileCheck2 className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">{t('NIC clearance')}</h2>
            <p className="text-xs text-slate-500">{t('Loan files on hold until the finance company clears them')}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsAddOpen(true)}
          className="flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition shadow-sm"
        >
          <Plus className="w-4 h-4" />
          <span>{t('Add a held file')}</span>
        </button>
      </div>

      {role !== 'admin' && waiting.length > 0 && (
        <button
          type="button"
          onClick={() => setStatusFilter('questions')}
          className="w-full text-left p-4 rounded-2xl bg-red-50 border border-red-300 text-red-900 text-sm font-bold"
        >
          {t('Head Office has asked about {0} held file(s). Tap to see and answer.', waiting.length)}
        </button>
      )}

      {/* Toolbar */}
      <div className="glass-panel p-4 rounded-3xl flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 min-w-[280px]">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('Search SP, IMEI, customer or NIC')}
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => setIsScannerOpen(true)}
            className="p-2 bg-slate-900 text-white rounded-xl text-xs hover:bg-slate-800"
            title={t('Scan IMEI')}
          >
            <Barcode className="w-4 h-4" />
          </button>
        </div>

        <div className="flex gap-1.5">
          {([...(['pending', 'cleared', 'all'] as const), ...(waiting.length ? (['questions'] as const) : [])]).map(st => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize transition ${
                statusFilter === st
                  ? 'bg-red-600 text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
              }`}
            >
              {st === 'pending' ? t('On hold') : st === 'cleared' ? t('Cleared') : st === 'questions' ? t('Head Office questions ({0})', waiting.length) : t('All')}
            </button>
          ))}
        </div>
      </div>

      {/* Items List */}
      <div className="border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100 text-xs bg-white/70">
        <div className="hidden md:flex bg-slate-50 p-3 items-center justify-between font-bold text-slate-700">
          <span className="w-36">{t('Date and SP number')}</span>
          <span className="flex-1 px-4">{t('Customer and reason')}</span>
          <span className="w-44">{t('Phone')}</span>
          <span className="w-28 text-center">{t('Status')}</span>
          <span className="w-32 text-right">{t('Actions')}</span>
        </div>

        {filteredItems.length === 0 ? (
          <div className="p-10 text-center text-slate-400">{t('No files found.')}</div>
        ) : (
          filteredItems.map(item => (
            <div key={`${item.sourceCollection}_${item.id}`} className="p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-2 hover:bg-slate-50 transition">
              <div className="w-36 space-y-0.5">
                <div className="font-mono font-bold text-slate-900">{item.oldSpNumber}</div>
                {item.newSpNumber && (
                  <div className="font-mono text-emerald-700 font-bold text-[11px]">{t('New SP: {0}', item.newSpNumber)}
                  </div>
                )}
                <div className="text-[10px] text-slate-400">{formatDateTime(item.createdAt)}</div>
                {!isShop && item.shopName && <div className="text-[10px] font-semibold text-blue-700">{item.shopName}</div>}
              </div>

              <div className="flex-1 md:px-4 space-y-0.5">
                <div className="font-bold text-slate-900">{item.customerName}</div>
                <div className="font-mono text-slate-500 text-[11px]">{t('NIC: {0} {1}', item.customerNic, item.phone ? t('• Tel: {0}', item.phone) : '')}
                </div>
                {item.newCustomerNic && <div className="font-mono text-emerald-700 text-[11px] font-bold">{t('New NIC: {0}', item.newCustomerNic)}</div>}
                {((item.messages || []).length > 0 || role === 'admin') && (
                  <div className="mt-1.5 p-2 rounded-lg bg-amber-50/70 border border-amber-200 space-y-1.5 text-[11px]">
                    {(item.messages || []).map((m, i) => (
                      <div key={m.at} className="space-y-1">
                        <div>
                          <span className="font-bold text-amber-900">{t('Head Office')}:</span> {m.text}
                        </div>
                        {m.reply ? (
                          <div className="pl-2 border-l-2 border-emerald-400">
                            <span className="font-bold text-emerald-800">{t('Shop')}:</span> {m.reply}
                          </div>
                        ) : role !== 'admin' ? (
                          <div className="flex gap-1.5">
                            <input
                              value={replyText[`${item.id}_${i}`] || ''}
                              onChange={(e) => setReplyText((r) => ({ ...r, [`${item.id}_${i}`]: e.target.value }))}
                              placeholder={t('Your answer')}
                              className="flex-1 px-2 py-1 border border-slate-300 rounded-md bg-white"
                            />
                            <button type="button" onClick={() => answer(item, i)} className="px-2.5 py-1 bg-emerald-600 text-white rounded-md font-bold">
                              {t('Answer')}
                            </button>
                          </div>
                        ) : (
                          <div className="font-semibold text-red-700">{t('Waiting for the shop to answer')}</div>
                        )}
                      </div>
                    ))}
                    {role === 'admin' && item.status === 'pending' && (
                      <div className="flex flex-wrap gap-1.5">
                        <input
                          value={askText[item.id] || ''}
                          onChange={(e) => setAskText((a) => ({ ...a, [item.id]: e.target.value }))}
                          placeholder={defaultAsk}
                          className="flex-1 min-w-[160px] px-2 py-1 border border-slate-300 rounded-md bg-white"
                        />
                        <button type="button" onClick={() => askShop(item)} className="px-2.5 py-1 bg-amber-600 text-white rounded-md font-bold">
                          {t('Ask the shop')}
                        </button>
                        {shopPhoneFor(item) && (
                          <button
                            type="button"
                            onClick={() =>
                              openWhatsAppTo(
                                shopPhoneFor(item),
                                t('Head Office: about the held file of {0} (SP {1}). {2}', item.customerName, item.oldSpNumber, (askText[item.id] || '').trim() || defaultAsk)
                              )
                            }
                            className="px-2.5 py-1 bg-emerald-600 text-white rounded-md font-bold"
                          >
                            {t('WhatsApp the shop')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
                <div className="p-1 bg-amber-50 border border-amber-200 rounded text-amber-900 text-[11px] font-medium mt-1">{t('Reason: {0}', item.reason)}
                </div>
              </div>

              <div className="w-44 space-y-0.5">
                <div className="font-bold text-slate-900">{item.model}</div>
                <div className="font-mono text-slate-500 text-[11px]">{t('IMEI: {0}', item.imei)}</div>
              </div>

              <div className="md:w-28 md:text-center">
                <span className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-bold ${
                  item.status === 'cleared'
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800 border border-amber-300'
                }`}>
                  {item.status === 'cleared' ? t('Cleared') : t('On hold')}
                </span>
              </div>

              <div className="md:w-32 flex items-center md:justify-end gap-2">
                {item.status === 'pending' && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveClearingItem(item);
                      setNewSpInput('');
                    }}
                    className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-bold shadow-xs transition"
                  >{t('Enter new SP')}</button>
                )}
                {role === 'admin' && (
                  <button
                    type="button"
                    onClick={() => handleDelete(item)}
                    className="p-1 text-slate-400 hover:text-red-600 transition"
                    title={t('Delete')}
                  >
                    &times;
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Add Record Modal */}
      {isAddOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form onSubmit={handleSaveNewRequest} className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">{t('Add a held file')}</h3>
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
                <label className="text-slate-600 font-semibold block mb-1">{t('Customer name *')}</label>
                <input
                  type="text"
                  required
                  value={custName}
                  onChange={(e) => setCustName(e.target.value)}
                  placeholder="e.g. S. M. Perera"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">{t('Customer NIC *')}</label>
                  <input
                    type="text"
                    required
                    value={custNic}
                    onChange={(e) => setCustNic(e.target.value)}
                    placeholder="199512345678"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono"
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
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">{t('Model')}</label>
                  <input
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="HONOR X5C"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">{t('Old SP number')}</label>
                  <input
                    type="text"
                    value={oldSp}
                    onChange={(e) => setOldSp(e.target.value)}
                    placeholder="SP-0123"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="text-slate-600 font-semibold block mb-1">{t('IMEI *')}</label>
                <input
                  type="text"
                  required
                  value={imei}
                  onChange={(e) => setImei(e.target.value)}
                  onBlur={(e) => fillFromSale(e.target.value)}
                  placeholder="867555..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono"
                />
              </div>

              <div>
                <label className="text-slate-600 font-semibold block mb-1">{t('Reason')}</label>
                <textarea
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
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
                {isSaving ? t('Saving...') : t('Save')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Assign New SP Modal */}
      {activeClearingItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full space-y-4 shadow-2xl border border-slate-200">
            <h3 className="text-base font-bold text-slate-900">{t('New SP number')}</h3>
            <p className="text-xs text-slate-500">
              <strong className="text-slate-800">{activeClearingItem.customerName}</strong> {t('Enter the new SP number from the finance company.')}
            </p>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">{t('New SP number')}</label>
              <input
                type="text"
                required
                value={newSpInput}
                onChange={(e) => setNewSpInput(e.target.value)}
                placeholder="e.g. SP-998822"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono font-bold text-emerald-800"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">{t('New NIC (only if it changed)')}</label>
              <input
                type="text"
                value={newNicInput}
                onChange={(e) => setNewNicInput(e.target.value)}
                placeholder={activeClearingItem.customerNic}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 text-xs">
              <button
                type="button"
                onClick={() => setActiveClearingItem(null)}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold"
              >{t('Cancel')}</button>
              <button
                type="button"
                onClick={handleAssignNewSpAndClear}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold shadow-md transition"
              >{t('Save and clear')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Barcode Camera Scanner */}
      <CameraScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={(code) => setSearchQuery(code)}
        title={t('Scan IMEI')}
      />
    </div>
  );
};
