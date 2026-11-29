import React, { useState } from 'react';
import {
  X,
  Smartphone,
  ArrowRightLeft,
  RotateCcw,
  Trash2,
  Edit3,
  CheckSquare,
  Square,
  Building2,
  Search,
  Lock,
} from 'lucide-react';
import { db, doc, updateDoc, writeBatch } from '../../services/firebase';
import type { InventoryItem, RegisteredShop } from '../../types';
import { ADMIN_DELETE_PIN, formatLKR, playSound } from '../../utils';

interface StockBatchDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  model: string;
  storage: string;
  items: InventoryItem[];
  shops: RegisteredShop[];
  onDataChanged: () => void;
}

export const StockBatchDrawer: React.FC<StockBatchDrawerProps> = ({
  isOpen,
  onClose,
  model,
  storage,
  items,
  shops,
  onDataChanged,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetShop, setTargetShop] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isUpdating, setIsUpdating] = useState(false);

  // Edit single IMEI state
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [editImeiVal, setEditImeiVal] = useState('');

  // Batch Price Editor state
  const [isPriceEditorOpen, setIsPriceEditorOpen] = useState(false);
  const [batchBuyPrice, setBatchBuyPrice] = useState<number>(items[0]?.buyPrice || 0);
  const [batchMrpPrice, setBatchMrpPrice] = useState<number>(items[0]?.mrp || 0);

  // Admin PIN (12343) Protected Delete Modal (handles both single & bulk delete!)
  const [deleteTargetIds, setDeleteTargetIds] = useState<string[] | null>(null);
  const [deletePinInput, setDeletePinInput] = useState('');
  const [deletePinError, setDeletePinError] = useState<string | null>(null);

  if (!isOpen) return null;

  // Filter items
  const filteredItems = items.filter((item) => {
    if (statusFilter !== 'all' && item.status !== statusFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchImei = item.imei?.toLowerCase().includes(q) || item.imei2?.toLowerCase().includes(q);
      const matchLoc = item.currentLocation?.toLowerCase().includes(q);
      return matchImei || matchLoc;
    }
    return true;
  });

  const allFilteredSelected =
    filteredItems.length > 0 && filteredItems.every((i) => selectedIds.includes(i.id));

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredItems.map((i) => i.id));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  // Bulk Transfer to Sub-Shop
  const handleBulkTransfer = async () => {
    if (!targetShop) {
      alert('Please select a target sub-branch shop first.');
      return;
    }
    if (selectedIds.length === 0) return;

    setIsUpdating(true);
    try {
      const batch = writeBatch(db);
      const now = new Date().toISOString();
      selectedIds.forEach((id) => {
        const docRef = doc(db, 'inventory', id);
        batch.update(docRef, {
          shop: targetShop,
          currentLocation: targetShop,
          allocatedTo: targetShop,
          allocatedDate: now,
          status: 'Available',
        });
      });
      await batch.commit();
      playSound('success');
      setSelectedIds([]);
      onDataChanged();
    } catch (err) {
      console.error('Bulk transfer error:', err);
      alert('Failed to transfer stock: ' + String(err));
    } finally {
      setIsUpdating(false);
    }
  };

  // Bulk Recall to Head Office
  const handleBulkRecall = async () => {
    if (selectedIds.length === 0) return;
    if (!window.confirm(`Recall ${selectedIds.length} phones back to Head Office as Available stock?`)) return;

    setIsUpdating(true);
    try {
      const batch = writeBatch(db);
      selectedIds.forEach((id) => {
        const docRef = doc(db, 'inventory', id);
        batch.update(docRef, {
          shop: 'Head Office',
          currentLocation: 'Head Office',
          allocatedTo: null,
          allocatedDate: null,
          status: 'Available',
        });
      });
      await batch.commit();
      playSound('success');
      setSelectedIds([]);
      onDataChanged();
    } catch (err) {
      console.error('Recall error:', err);
      alert('Failed to recall stock: ' + String(err));
    } finally {
      setIsUpdating(false);
    }
  };

  // Request Admin PIN 12343 before single or bulk delete
  const requestProtectedDelete = (ids: string[]) => {
    if (ids.length === 0) return;
    setDeleteTargetIds(ids);
    setDeletePinInput('');
    setDeletePinError(null);
  };

  const handleExecuteProtectedDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTargetIds || deleteTargetIds.length === 0) return;

    if (deletePinInput.trim() !== ADMIN_DELETE_PIN) {
      playSound('error');
      setDeletePinError('Invalid Admin Password! Please enter the correct Admin PIN.');
      return;
    }

    setIsUpdating(true);
    setDeletePinError(null);
    try {
      const chunkSize = 400;
      for (let i = 0; i < deleteTargetIds.length; i += chunkSize) {
        const batch = writeBatch(db);
        deleteTargetIds.slice(i, i + chunkSize).forEach((id) => {
          batch.delete(doc(db, 'inventory', id));
        });
        await batch.commit();
      }
      playSound('success');
      setSelectedIds((prev) => prev.filter((id) => !deleteTargetIds.includes(id)));
      setDeleteTargetIds(null);
      setDeletePinInput('');
      onDataChanged();
    } catch (err) {
      setDeletePinError('Delete failed: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setIsUpdating(false);
    }
  };

  // Save Batch Price Update
  const handleSaveBatchPrices = async () => {
    if (selectedIds.length === 0) return;
    setIsUpdating(true);
    try {
      const batch = writeBatch(db);
      selectedIds.forEach((id) => {
        batch.update(doc(db, 'inventory', id), {
          buyPrice: batchBuyPrice,
          mrp: batchMrpPrice,
        });
      });
      await batch.commit();
      playSound('success');
      setIsPriceEditorOpen(false);
      setSelectedIds([]);
      onDataChanged();
    } catch (err) {
      alert('Failed to update batch prices: ' + String(err));
    } finally {
      setIsUpdating(false);
    }
  };

  // Save single edited IMEI
  const handleSaveEditImei = async () => {
    if (!editingItem || !editImeiVal.trim()) return;
    try {
      await updateDoc(doc(db, 'inventory', editingItem.id), {
        imei: editImeiVal.trim(),
      });
      playSound('success');
      setEditingItem(null);
      onDataChanged();
    } catch (err) {
      alert('Failed to update IMEI: ' + String(err));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-end bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-3xl h-full bg-white shadow-2xl flex flex-col overflow-hidden animate-slide-left">
        {/* Drawer Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 bg-red-100 text-red-600 rounded-xl flex items-center justify-center font-bold shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">{model}</h2>
              <div className="text-xs text-slate-500 font-medium truncate">
                Storage: <span className="font-semibold text-slate-800">{storage}</span> &bull; {items.length} units
              </div>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 text-slate-400 hover:text-slate-700 rounded-lg shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Toolbar & Filters */}
        <div className="p-3 sm:p-4 border-b border-slate-100 bg-white space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            {/* Search */}
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search IMEI or Location..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-red-500"
              />
            </div>

            {/* Status pills + Select All */}
            <div className="flex flex-wrap items-center gap-1.5">
              {['all', 'Available', 'Allocated', 'Sold'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg capitalize transition ${
                    statusFilter === st
                      ? 'bg-red-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {st}
                </button>
              ))}
              {filteredItems.length > 0 && (
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  className="px-2.5 py-1 text-xs font-bold rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition"
                >
                  {allFilteredSelected ? 'Deselect All' : `Select All (${filteredItems.length})`}
                </button>
              )}
            </div>
          </div>

          {/* Bulk Action Bar (Responsive across mobile & desktop) */}
          {selectedIds.length > 0 && (
            <div className="p-3 bg-red-50/90 border border-red-200 rounded-xl space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-red-900">{selectedIds.length} devices selected</span>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                >
                  Clear
                </button>
              </div>

              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                <select
                  value={targetShop}
                  onChange={(e) => setTargetShop(e.target.value)}
                  className="col-span-2 sm:flex-1 min-w-[160px] px-2.5 py-1.5 bg-white border border-red-300 rounded-lg text-xs font-medium focus:outline-none"
                >
                  <option value="">Select Target Branch...</option>
                  {shops.map((s) => (
                    <option key={s.id} value={s.shopName}>
                      {s.shopName}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={handleBulkTransfer}
                  disabled={isUpdating || !targetShop}
                  className="flex items-center justify-center gap-1 px-3 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg font-bold transition cursor-pointer"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  <span>Transfer</span>
                </button>

                <button
                  type="button"
                  onClick={handleBulkRecall}
                  disabled={isUpdating}
                  className="flex items-center justify-center gap-1 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg font-bold transition cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Recall HQ</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsPriceEditorOpen(true)}
                  disabled={isUpdating}
                  className="flex items-center justify-center gap-1 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white rounded-lg font-bold transition cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit Prices</span>
                </button>

                <button
                  type="button"
                  onClick={() => requestProtectedDelete(selectedIds)}
                  disabled={isUpdating}
                  className="flex items-center justify-center gap-1 px-3 py-1.5 bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white rounded-lg font-bold transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete ({selectedIds.length})</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Item List Table */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100 text-xs">
            {/* Header row */}
            <div className="bg-slate-50 p-2.5 flex items-center justify-between font-bold text-slate-700">
              <div className="flex items-center gap-3">
                <button type="button" onClick={toggleSelectAll} className="text-slate-400 hover:text-slate-900">
                  {allFilteredSelected ? (
                    <CheckSquare className="w-4 h-4 text-red-600" />
                  ) : (
                    <Square className="w-4 h-4" />
                  )}
                </button>
                <span>IMEI / Serial Number</span>
              </div>
              <div className="hidden sm:flex items-center gap-8 pr-2">
                <span>Location</span>
                <span>Status</span>
                <span>Actions</span>
              </div>
            </div>

            {/* Rows */}
            {filteredItems.length === 0 ? (
              <div className="p-8 text-center text-slate-400">No items match current filters.</div>
            ) : (
              filteredItems.map((item) => {
                const isSelected = selectedIds.includes(item.id);
                return (
                  <div
                    key={item.id}
                    className={`p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition ${
                      isSelected ? 'bg-red-50/50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => toggleSelectOne(item.id)}
                        className="text-slate-400 hover:text-slate-900 shrink-0"
                      >
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4 text-red-600" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-slate-900 truncate">{item.imei}</div>
                        {item.imei2 && (
                          <div className="font-mono text-[11px] text-slate-400 truncate">SIM 2: {item.imei2}</div>
                        )}
                        <div className="text-[10px] text-slate-400">MRP: {formatLKR(item.mrp)}</div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 sm:gap-5 pl-7 sm:pl-0">
                      <div className="font-semibold text-slate-800 flex items-center gap-1 min-w-0 truncate">
                        <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{item.currentLocation || 'Head Office'}</span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            item.status === 'Available'
                              ? 'bg-emerald-100 text-emerald-800'
                              : item.status === 'Allocated'
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {item.status}
                        </span>

                        <button
                          type="button"
                          onClick={() => {
                            setEditingItem(item);
                            setEditImeiVal(item.imei);
                          }}
                          className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md transition"
                          title="Edit IMEI"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => requestProtectedDelete([item.id])}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded-md transition"
                          title="Delete from Stock (Requires Admin PIN)"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Batch Price Editor Modal */}
        {isPriceEditorOpen && (
          <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/50">
            <div className="bg-white rounded-2xl p-5 max-w-sm w-full space-y-4 shadow-xl">
              <h3 className="text-sm font-bold text-slate-900">
                Multi-Batch Price Editor ({selectedIds.length} Units)
              </h3>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">Buy Cost (LKR)</label>
                  <input
                    type="number"
                    value={batchBuyPrice}
                    onChange={(e) => setBatchBuyPrice(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold"
                  />
                </div>
                <div>
                  <label className="text-slate-600 font-semibold block mb-1">Retail MRP (LKR)</label>
                  <input
                    type="number"
                    value={batchMrpPrice}
                    onChange={(e) => setBatchMrpPrice(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold text-red-600"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setIsPriceEditorOpen(false)}
                  className="px-3 py-1.5 bg-slate-100 text-slate-700 rounded-lg font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveBatchPrices}
                  disabled={isUpdating}
                  className="px-4 py-1.5 bg-amber-600 text-white rounded-lg font-bold"
                >
                  Apply to Selected
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Edit IMEI Modal */}
        {editingItem && (
          <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/50">
            <div className="bg-white rounded-2xl p-5 max-w-sm w-full space-y-4 shadow-xl">
              <h3 className="text-sm font-bold text-slate-900">Edit IMEI Number</h3>
              <div>
                <label className="text-xs text-slate-500 block mb-1">IMEI for {editingItem.model}</label>
                <input
                  type="text"
                  value={editImeiVal}
                  onChange={(e) => setEditImeiVal(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>
              <div className="flex justify-end gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  className="px-3 py-1.5 bg-slate-100 text-slate-700 rounded-lg font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveEditImei}
                  className="px-4 py-1.5 bg-red-600 text-white rounded-lg font-bold"
                >
                  Save Changes
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Admin Password (12343) Protected Delete Modal */}
        {deleteTargetIds && (
          <div
            className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
            onClick={() => setDeleteTargetIds(null)}
          >
            <form
              onSubmit={handleExecuteProtectedDelete}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl p-5 max-w-sm w-full space-y-4 shadow-2xl border border-slate-200"
            >
              <div className="flex items-center gap-2 text-rose-700 font-bold text-sm border-b border-slate-100 pb-2.5">
                <Lock className="w-4 h-4" />
                <span>Admin Password Required</span>
              </div>

              <p className="text-xs text-slate-600">
                You are deleting <strong>{deleteTargetIds.length}</strong> phone(s) from Inventory ({model}). Enter Admin Password to confirm.
              </p>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">Admin Password *</label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoFocus
                  required
                  value={deletePinInput}
                  onChange={(e) => {
                    setDeletePinInput(e.target.value);
                    setDeletePinError(null);
                  }}
                  placeholder="Enter Admin Password"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
                {deletePinError && (
                  <p className="text-xs text-rose-600 font-semibold mt-1">{deletePinError}</p>
                )}
              </div>

              <div className="flex justify-end gap-2 text-xs pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setDeleteTargetIds(null)}
                  className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUpdating || !deletePinInput.trim()}
                  className="px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded-xl font-bold disabled:opacity-40"
                >
                  {isUpdating ? 'Deleting...' : `Confirm Delete (${deleteTargetIds.length})`}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
