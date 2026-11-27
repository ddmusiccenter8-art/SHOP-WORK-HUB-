import React, { useState, useEffect, useMemo } from 'react';
import {
  FileCheck2,
  Plus,
  Search,
  Barcode,
  X
} from 'lucide-react';
import { db, collection, query, onSnapshot, addDoc, updateDoc, deleteDoc, doc } from '../../services/firebase';
import type { NicClearItem } from '../../types';
import { formatDateTime, playSound, normalizeSaleSubmission, normalizeMainShopSale } from '../../utils';
import { CameraScannerModal } from '../common/CameraScannerModal';

export const NicClearTracker: React.FC = () => {
  const [nicCollectionItems, setNicCollectionItems] = useState<NicClearItem[]>([]);
  const [legacySalesNicItems, setLegacySalesNicItems] = useState<NicClearItem[]>([]);
  const [legacyMainNicItems, setLegacyMainNicItems] = useState<NicClearItem[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'cleared'>('pending');

  // Modals
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [activeClearingItem, setActiveClearingItem] = useState<NicClearItem | null>(null);
  const [newSpInput, setNewSpInput] = useState('');

  // Add Form State
  const [custName, setCustName] = useState('');
  const [custNic, setCustNic] = useState('');
  const [phone, setPhone] = useState('');
  const [model, setModel] = useState('');
  const [imei, setImei] = useState('');
  const [oldSp, setOldSp] = useState('');
  const [reason, setReason] = useState('Signature mismatch / Document error, awaiting Fintrex clearance');
  const [isSaving, setIsSaving] = useState(false);

  // Listen to nic_clear + legacy NIC Clear files stored on sales & main_shop_sales
  useEffect(() => {
    const unsub1 = onSnapshot(query(collection(db, 'nic_clear')), (snapshot) => {
      const items: NicClearItem[] = [];
      snapshot.forEach(d => items.push({
        id: d.id,
        sourceCollection: 'nic_clear',
        ...d.data(),
      } as NicClearItem));
      setNicCollectionItems(items);
    }, (err) => {
      console.warn("NIC Clear listener warning:", err);
    });

    const unsub2 = onSnapshot(query(collection(db, 'sales')), (snapshot) => {
      const items: NicClearItem[] = [];
      snapshot.forEach(d => {
        const s = normalizeSaleSubmission(d.id, d.data() as Record<string, unknown>);
        const isNic = s.rawStatus === 'NIC Clear Pending' || s.nicClearStatus === 'Pending' || s.nicClearStatus === 'Cleared';
        if (isNic) {
          items.push({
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
          });
        }
      });
      setLegacySalesNicItems(items);
    }, (err) => {
      console.warn("NIC sales listener warning:", err);
    });

    const unsub3 = onSnapshot(query(collection(db, 'main_shop_sales')), (snapshot) => {
      const items: NicClearItem[] = [];
      snapshot.forEach(d => {
        const m = normalizeMainShopSale(d.id, d.data() as Record<string, unknown>);
        const isNic = m.nicClearStatus === 'Pending' || m.nicClearStatus === 'Cleared';
        if (isNic) {
          items.push({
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
          });
        }
      });
      setLegacyMainNicItems(items);
    }, (err) => {
      console.warn("NIC main_shop_sales listener warning:", err);
    });

    return () => {
      unsub1();
      unsub2();
      unsub3();
    };
  }, []);

  const nicList = useMemo(() => {
    return [...nicCollectionItems, ...legacySalesNicItems, ...legacyMainNicItems];
  }, [nicCollectionItems, legacySalesNicItems, legacyMainNicItems]);

  const handleSaveNewRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!custNic.trim() || !custName.trim() || !imei.trim()) {
      alert('Please enter Customer Name, NIC, and IMEI.');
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
      alert('Error: ' + String(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleAssignNewSpAndClear = async () => {
    if (!activeClearingItem || !newSpInput.trim()) {
      alert('Please enter the New SP number issued by Fintrex.');
      return;
    }

    try {
      const targetRef = doc(db, activeClearingItem.sourceCollection, activeClearingItem.id);
      if (activeClearingItem.sourceCollection === 'nic_clear') {
        await updateDoc(targetRef, {
          newSpNumber: newSpInput.trim(),
          status: 'cleared',
          clearedAt: new Date().toISOString(),
        });
      } else {
        await updateDoc(targetRef, {
          newSpNumber: newSpInput.trim(),
          spNumber: newSpInput.trim(),
          nicClearStatus: 'Cleared',
          status: 'Completed',
          clearedAt: new Date().toISOString(),
        });
      }
      playSound('success');
      alert(`Application cleared! New SP: ${newSpInput.trim()}`);
      setActiveClearingItem(null);
      setNewSpInput('');
    } catch (err) {
      alert('Error updating: ' + String(err));
    }
  };

  const handleDelete = async (item: NicClearItem) => {
    if (!window.confirm('Remove this NIC clearance hold?')) return;
    try {
      if (item.sourceCollection === 'nic_clear') {
        await deleteDoc(doc(db, 'nic_clear', item.id));
      } else {
        await updateDoc(doc(db, item.sourceCollection, item.id), {
          nicClearStatus: null,
          nicClearReason: null,
          status: 'Completed',
        });
      }
      playSound('beep');
    } catch (err) {
      alert('Error: ' + String(err));
    }
  };

  const filteredItems = useMemo(() => {
    return nicList.filter(item => {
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
            <h2 className="text-lg font-bold text-slate-900">NIC Clearance & Re-SP Tracker</h2>
            <p className="text-xs text-slate-500">Syncs held files from all branch submissions, main shop sales, and clearance tracker</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsAddOpen(true)}
          className="flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition shadow-sm"
        >
          <Plus className="w-4 h-4" />
          <span>Add Held Application</span>
        </button>
      </div>

      {/* Toolbar */}
      <div className="glass-panel p-4 rounded-3xl flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 min-w-[280px]">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by SP, IMEI, Customer Name, or NIC..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => setIsScannerOpen(true)}
            className="p-2 bg-slate-900 text-white rounded-xl text-xs hover:bg-slate-800"
            title="Scan Barcode / IMEI"
          >
            <Barcode className="w-4 h-4" />
          </button>
        </div>

        <div className="flex gap-1.5">
          {(['pending', 'cleared', 'all'] as const).map(st => (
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
              {st === 'pending' ? '⏳ Held / Pending' : st === 'cleared' ? '✅ Cleared / Re-SP' : 'All Files'}
            </button>
          ))}
        </div>
      </div>

      {/* Items List */}
      <div className="border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100 text-xs bg-white/70">
        <div className="bg-slate-50 p-3 flex items-center justify-between font-bold text-slate-700">
          <span className="w-36">Date & SP No</span>
          <span className="flex-1 px-4">Customer & Hold Reason</span>
          <span className="w-44">Device Details</span>
          <span className="w-28 text-center">Status</span>
          <span className="w-32 text-right">Actions</span>
        </div>

        {filteredItems.length === 0 ? (
          <div className="p-10 text-center text-slate-400">
            No held files in this view.
          </div>
        ) : (
          filteredItems.map(item => (
            <div key={`${item.sourceCollection}_${item.id}`} className="p-3.5 flex items-center justify-between hover:bg-slate-50 transition">
              <div className="w-36 space-y-0.5">
                <div className="font-mono font-bold text-slate-900">{item.oldSpNumber}</div>
                {item.newSpNumber && (
                  <div className="font-mono text-emerald-700 font-bold text-[11px]">
                    New SP: {item.newSpNumber}
                  </div>
                )}
                <div className="text-[10px] text-slate-400">{formatDateTime(item.createdAt)}</div>
              </div>

              <div className="flex-1 px-4 space-y-0.5">
                <div className="font-bold text-slate-900">{item.customerName}</div>
                <div className="font-mono text-slate-500 text-[11px]">
                  NIC: {item.customerNic} {item.phone ? `• Tel: ${item.phone}` : ''}
                </div>
                <div className="p-1 bg-amber-50 border border-amber-200 rounded text-amber-900 text-[11px] font-medium mt-1">
                  Reason: {item.reason}
                </div>
              </div>

              <div className="w-44 space-y-0.5">
                <div className="font-bold text-slate-900">{item.model}</div>
                <div className="font-mono text-slate-500 text-[11px]">IMEI: {item.imei}</div>
              </div>

              <div className="w-28 text-center">
                <span className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-bold ${
                  item.status === 'cleared'
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800 border border-amber-300'
                }`}>
                  {item.status === 'cleared' ? 'CLEARED' : 'ON HOLD'}
                </span>
              </div>

              <div className="w-32 flex items-center justify-end gap-2">
                {item.status === 'pending' && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveClearingItem(item);
                      setNewSpInput('');
                    }}
                    className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-bold shadow-xs transition"
                  >
                    Assign New SP
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDelete(item)}
                  className="p-1 text-slate-400 hover:text-red-600 transition"
                  title="Delete / Clear Record"
                >
                  &times;
                </button>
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
              <h3 className="text-base font-bold text-slate-900">Add Held Loan File for NIC Clearance</h3>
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
                <label className="text-slate-600 font-semibold block mb-1">Customer Full Name *</label>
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
                  <label className="text-slate-600 font-semibold block mb-1">Customer NIC *</label>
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
                  <label className="text-slate-600 font-semibold block mb-1">Phone Number</label>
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
                  <label className="text-slate-600 font-semibold block mb-1">Phone Model</label>
                  <input
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="HONOR X5C"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">Old SP / File No</label>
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
                <label className="text-slate-600 font-semibold block mb-1">Device IMEI *</label>
                <input
                  type="text"
                  required
                  value={imei}
                  onChange={(e) => setImei(e.target.value)}
                  placeholder="867555..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono"
                />
              </div>

              <div>
                <label className="text-slate-600 font-semibold block mb-1">Hold Reason</label>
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
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold shadow-md transition disabled:opacity-50"
              >
                {isSaving ? 'Saving...' : 'Add Record'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Assign New SP Modal */}
      {activeClearingItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full space-y-4 shadow-2xl border border-slate-200">
            <h3 className="text-base font-bold text-slate-900">Assign New SP Number</h3>
            <p className="text-xs text-slate-500">
              Customer <strong className="text-slate-800">{activeClearingItem.customerName}</strong> has been cleared. Enter the new SP number issued by finance.
            </p>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">New SP Number *</label>
              <input
                type="text"
                required
                value={newSpInput}
                onChange={(e) => setNewSpInput(e.target.value)}
                placeholder="e.g. SP-998822"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono font-bold text-emerald-800"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 text-xs">
              <button
                type="button"
                onClick={() => setActiveClearingItem(null)}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleAssignNewSpAndClear}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold shadow-md transition"
              >
                Clear File & Assign
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Barcode Camera Scanner */}
      <CameraScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={(code) => setSearchQuery(code)}
        title="Scan IMEI to Track NIC Clear File"
      />
    </div>
  );
};
