import React, { useState, useEffect, useMemo } from 'react';
import { 
  Package, 
  Plus, 
  Upload, 
  Search, 
  Building2, 
  Smartphone, 
  CheckCircle2, 
  AlertTriangle, 
  Camera, 
  RotateCcw,
  Sparkles,
  Download
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { 
  db, 
  collection, 
  onSnapshot, 
  query, 
  addDoc, 
  getDocs, 
  where 
} from '../../services/firebase';
import type { InventoryItem, RegisteredShop } from '../../types';
import { formatLKR, playSound, normalizeShop, normalizeInventory } from '../../utils';
import { ExcelStockUploader } from './ExcelStockUploader';
import { StockBatchDrawer } from './StockBatchDrawer';
import { CameraScannerModal } from '../common/CameraScannerModal';

interface GroupedStock {
  key: string;
  brand: string;
  model: string;
  storage: string;
  totalUnits: number;
  availableUnits: number;
  allocatedUnits: number;
  soldUnits: number;
  minMrp: number;
  maxMrp: number;
  items: InventoryItem[];
}

export const InventoryManager: React.FC = () => {
  const [inventoryList, setInventoryList] = useState<InventoryItem[]>([]);
  const [shops, setShops] = useState<RegisteredShop[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBrand, setSelectedBrand] = useState('all');

  // Modals
  const [isExcelOpen, setIsExcelOpen] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [activeGroup, setActiveGroup] = useState<GroupedStock | null>(null);

  // Add Stock Form State
  const [showAddForm, setShowAddForm] = useState(false);
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [storage, setStorage] = useState('4+128GB');
  const [color, setColor] = useState('');
  const [buyPrice, setBuyPrice] = useState<number>(0);
  const [mrp, setMrp] = useState<number>(0);
  const [batchName, setBatchName] = useState('Retail Stock');
  const [imeiInput, setImeiInput] = useState('');
  const [imeiList, setImeiList] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  // Listen to Inventory (fetch all without orderBy('createdAt') so legacy docs with timestamp also load)
  useEffect(() => {
    const q = query(collection(db, 'inventory'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const items: InventoryItem[] = [];
      snapshot.forEach(d => items.push(normalizeInventory(d.id, d.data() as Record<string, unknown>)));
      items.sort((a, b) => b.timestampMs - a.timestampMs);
      setInventoryList(items);
    }, (err) => {
      console.warn("Inventory listener warning:", err.message);
    });
    return () => unsubscribe();
  }, []);

  // Listen to Registered Shops
  useEffect(() => {
    const q = query(collection(db, 'registered_shops'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const shopItems: RegisteredShop[] = [];
      snapshot.forEach(d => {
        const s = normalizeShop(d.id, d.data() as Record<string, unknown>);
        if (s.status !== 'inactive') shopItems.push(s);
      });
      setShops(shopItems);
    }, (err) => {
      console.warn("Inventory shops listener warning:", err.message);
    });
    return () => unsubscribe();
  }, []);

  // Group Inventory by Model & Storage
  const groupedStock = useMemo(() => {
    const map = new Map<string, GroupedStock>();

    inventoryList.forEach(item => {
      const cleanModel = (item.model || 'Unknown').trim();
      const cleanStorage = (item.storage || 'Std').trim();
      const key = `${cleanModel}__${cleanStorage}`.toLowerCase();

      if (!map.has(key)) {
        map.set(key, {
          key,
          brand: item.brand || 'Other',
          model: cleanModel,
          storage: cleanStorage,
          totalUnits: 0,
          availableUnits: 0,
          allocatedUnits: 0,
          soldUnits: 0,
          minMrp: item.mrp || 0,
          maxMrp: item.mrp || 0,
          items: [],
        });
      }

      const g = map.get(key)!;
      g.totalUnits++;
      if (item.status === 'Available') g.availableUnits++;
      else if (item.status === 'Allocated') g.allocatedUnits++;
      else if (item.status === 'Sold' || item.status === 'Loan Sold' || item.status === 'Cash Sold') g.soldUnits++;

      if (item.mrp < g.minMrp) g.minMrp = item.mrp;
      if (item.mrp > g.maxMrp) g.maxMrp = item.mrp;
      g.items.push(item);
    });

    return Array.from(map.values());
  }, [inventoryList]);

  // Unique Brands for filtering
  const brands = useMemo(() => {
    const set = new Set<string>();
    inventoryList.forEach(i => { if (i.brand) set.add(i.brand.trim()); });
    return Array.from(set);
  }, [inventoryList]);

  // Filter Grouped Stock
  const filteredGroups = useMemo(() => {
    return groupedStock.filter(g => {
      if (selectedBrand !== 'all' && g.brand.toLowerCase() !== selectedBrand.toLowerCase()) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesModel = g.model.toLowerCase().includes(q);
        const matchesImei = g.items.some(i => i.imei?.includes(q) || i.imei2?.includes(q));
        return matchesModel || matchesImei;
      }
      return true;
    });
  }, [groupedStock, selectedBrand, searchQuery]);

  // Add IMEI to form list
  const handleAddImeiToList = (newImei?: string) => {
    const toAdd = (newImei || imeiInput).trim();
    if (!toAdd) return;
    if (imeiList.includes(toAdd)) {
      alert('IMEI already in current list.');
      return;
    }
    setImeiList(prev => [...prev, toAdd]);
    setImeiInput('');
    playSound('beep');
  };

  // Submit Add Stock
  const handleSaveStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (imeiList.length === 0 && !imeiInput.trim()) {
      alert('Please enter at least one IMEI number.');
      return;
    }
    const finalImeis = [...imeiList];
    if (imeiInput.trim() && !finalImeis.includes(imeiInput.trim())) {
      finalImeis.push(imeiInput.trim());
    }

    setIsSaving(true);
    setStatusMsg(null);

    try {
      const now = new Date().toISOString();
      const nowMs = Date.now();
      for (const im of finalImeis) {
        const cleanBrand = brand.trim() || 'Generic';
        await addDoc(collection(db, 'inventory'), {
          brand: cleanBrand,
          category: cleanBrand,
          model: model.trim(),
          storage: storage.trim(),
          color: color.trim() || '',
          imei: im.trim(),
          buyPrice: buyPrice || 0,
          mrp: mrp || buyPrice || 0,
          status: 'Available',
          shop: 'Head Office',
          currentLocation: 'Head Office',
          batchName: batchName || 'Retail Stock',
          timestamp: nowMs,
          createdAt: now,
        });
      }

      playSound('success');
      setStatusMsg({ text: `Successfully added ${finalImeis.length} devices to Head Office inventory!`, type: 'success' });
      setImeiList([]);
      setImeiInput('');
      setShowAddForm(false);
      setTimeout(() => setStatusMsg(null), 4000);
    } catch (err: unknown) {
      setStatusMsg({ text: 'Error saving stock: ' + (err instanceof Error ? err.message : String(err)), type: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // Auto-Restore SPM IMEI Helper (Special safety routine from commit history)
  const handleAutoRestoreSpmImei = async () => {
    const targetImei = '867555082089520';
    try {
      const q = query(collection(db, 'inventory'), where('imei', '==', targetImei));
      const snap = await getDocs(q);
      if (snap.empty) {
        await addDoc(collection(db, 'inventory'), {
          brand: 'VIVO',
          model: 'VIVO Y05',
          storage: '64GB',
          color: 'Black',
          imei: targetImei,
          buyPrice: 32000,
          mrp: 38000,
          status: 'Available',
          currentLocation: 'SPM Solutions',
          batchName: 'Auto Restored',
          createdAt: new Date().toISOString()
        });
        alert(`IMEI ${targetImei} (VIVO Y05) added to SPM Solutions as Available stock!`);
      } else {
        alert(`IMEI ${targetImei} is already verified in inventory.`);
      }
      playSound('success');
    } catch (err) {
      alert('Error verifying SPM IMEI: ' + String(err));
    }
  };

  // Export Inventory to Excel
  const handleExportExcel = () => {
    const rows = inventoryList.map(i => ({
      Brand: i.brand,
      Model: i.model,
      Storage: i.storage,
      Color: i.color || '',
      IMEI: i.imei,
      IMEI2: i.imei2 || '',
      BuyPrice: i.buyPrice,
      MRP: i.mrp,
      Status: i.status,
      Location: i.currentLocation,
      Batch: i.batchName || '',
      AddedDate: i.createdAt,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Inventory');
    XLSX.writeFile(wb, `Methmi_Inventory_${new Date().toISOString().split('T')[0]}.xlsx`);
    playSound('success');
  };

  // KPI calculations
  const totalStockCount = inventoryList.filter(i => i.status === 'Available' || i.status === 'Allocated').length;
  const inHeadOfficeCount = inventoryList.filter(i => i.status === 'Available' && i.currentLocation === 'Head Office').length;
  const inBranchesCount = inventoryList.filter(i => i.status === 'Allocated').length;
  const totalStockValue = inventoryList
    .filter(i => i.status === 'Available' || i.status === 'Allocated')
    .reduce((acc, i) => acc + (i.mrp || 0), 0);

  return (
    <div className="space-y-6">
      {/* KPI Overview */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="glass-panel p-4 rounded-2xl flex items-center gap-3">
          <div className="w-12 h-12 bg-red-100 text-red-600 rounded-xl flex items-center justify-center font-bold">
            <Package className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-500 uppercase">Total Active Stock</div>
            <div className="text-2xl font-bold text-slate-900">{totalStockCount} <span className="text-xs font-normal text-slate-500">Units</span></div>
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl flex items-center gap-3">
          <div className="w-12 h-12 bg-blue-100 text-blue-600 rounded-xl flex items-center justify-center font-bold">
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-500 uppercase">Head Office Shelf</div>
            <div className="text-2xl font-bold text-blue-800">{inHeadOfficeCount} <span className="text-xs font-normal text-slate-500">Units</span></div>
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl flex items-center gap-3">
          <div className="w-12 h-12 bg-amber-100 text-amber-600 rounded-xl flex items-center justify-center font-bold">
            <Smartphone className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-500 uppercase">Allocated in Branches</div>
            <div className="text-2xl font-bold text-amber-800">{inBranchesCount} <span className="text-xs font-normal text-slate-500">Units</span></div>
          </div>
        </div>

        <div className="glass-panel p-4 rounded-2xl flex items-center gap-3">
          <div className="w-12 h-12 bg-emerald-100 text-emerald-600 rounded-xl flex items-center justify-center font-bold">
            <Sparkles className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-500 uppercase">Total Retail Value</div>
            <div className="text-xl font-bold text-emerald-700">{formatLKR(totalStockValue)}</div>
          </div>
        </div>
      </div>

      {statusMsg && (
        <div className={`p-4 rounded-xl flex items-center gap-2 text-sm ${
          statusMsg.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-red-50 text-red-800 border border-red-200'
        }`}>
          {statusMsg.type === 'success' ? <CheckCircle2 className="w-5 h-5 text-emerald-600" /> : <AlertTriangle className="w-5 h-5 text-red-600" />}
          <span className="font-semibold">{statusMsg.text}</span>
        </div>
      )}

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Search & Brand Filter */}
        <div className="flex items-center gap-2 flex-1 min-w-[280px]">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search phone model, storage, or IMEI..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>

          <select
            value={selectedBrand}
            onChange={(e) => setSelectedBrand(e.target.value)}
            className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-red-500"
          >
            <option value="all">All Brands</option>
            {brands.map(b => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleAutoRestoreSpmImei}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition"
            title="Auto-Restore SPM Solutions IMEI Routine"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Verify SPM IMEI</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition shadow-sm"
            title="Export All Stock to Excel"
          >
            <Download className="w-4 h-4" />
            <span>Export Excel</span>
          </button>

          <button
            type="button"
            onClick={() => setIsExcelOpen(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-sm"
          >
            <Upload className="w-4 h-4" />
            <span>Excel / GRN Upload</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAddForm(!showAddForm)}
            className="flex items-center gap-1.5 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>{showAddForm ? 'Close Form' : 'Add New Stock'}</span>
          </button>
        </div>
      </div>

      {/* Add Stock Collapsible Panel */}
      {showAddForm && (
        <form onSubmit={handleSaveStock} className="glass-panel p-6 rounded-3xl space-y-4 animate-fade-in border-2 border-red-500/20">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Plus className="w-4 h-4 text-red-600" />
              <span>Add New Mobile Devices to Inventory</span>
            </h3>
            <span className="text-xs text-slate-500">Supports single or multi-IMEI entry</span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Brand *</label>
              <input
                type="text"
                required
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="e.g. HONOR / VIVO / Samsung"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Model Name *</label>
              <input
                type="text"
                required
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="e.g. X5C Plus / Y05"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Storage / RAM</label>
              <input
                type="text"
                value={storage}
                onChange={(e) => setStorage(e.target.value)}
                placeholder="e.g. 4+128GB"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Color</label>
              <input
                type="text"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                placeholder="e.g. Midnight Black"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Cost / Buy Price (LKR)</label>
              <input
                type="number"
                value={buyPrice || ''}
                onChange={(e) => setBuyPrice(parseFloat(e.target.value) || 0)}
                placeholder="0.00"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Selling MRP (LKR) *</label>
              <input
                type="number"
                required
                value={mrp || ''}
                onChange={(e) => setMrp(parseFloat(e.target.value) || 0)}
                placeholder="0.00"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-bold text-red-600"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">Batch / Invoice Name</label>
              <input
                type="text"
                value={batchName}
                onChange={(e) => setBatchName(e.target.value)}
                placeholder="e.g. Nov 2026 Batch"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>
          </div>

          {/* IMEI Collector */}
          <div className="space-y-2 pt-1">
            <label className="text-xs font-bold text-slate-700 block">
              IMEI Numbers ({imeiList.length} in queue)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={imeiInput}
                onChange={(e) => setImeiInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddImeiToList();
                  }
                }}
                placeholder="Scan or type IMEI (Press Enter to add to queue)..."
                className="flex-1 px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono"
              />
              <button
                type="button"
                onClick={() => handleAddImeiToList()}
                className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold"
              >
                + Add
              </button>
              <button
                type="button"
                onClick={() => setIsScannerOpen(true)}
                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 rounded-xl text-slate-700"
                title="Scan Box Barcode"
              >
                <Camera className="w-4 h-4" />
              </button>
            </div>

            {imeiList.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-2 max-h-32 overflow-y-auto">
                {imeiList.map((im, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-red-50 text-red-700 border border-red-200 rounded-lg text-xs font-mono font-medium"
                  >
                    <span>{im}</span>
                    <button
                      type="button"
                      onClick={() => setImeiList(prev => prev.filter((_, i) => i !== idx))}
                      className="text-red-400 hover:text-red-700 ml-0.5"
                    >
                      &times;
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setImeiList([]);
                setImeiInput('');
                setShowAddForm(false);
              }}
              className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-6 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold shadow-md transition disabled:opacity-50"
            >
              {isSaving ? 'Saving...' : 'Save Stock to Inventory'}
            </button>
          </div>
        </form>
      )}

      {/* Grouped Stock Catalog Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredGroups.length === 0 ? (
          <div className="col-span-full text-center py-16 text-slate-400 glass-panel rounded-3xl">
            No stock models found. Add stock or import an Excel file.
          </div>
        ) : (
          filteredGroups.map(group => (
            <div
              key={group.key}
              onClick={() => setActiveGroup(group)}
              className="glass-card p-5 rounded-2xl hover:shadow-lg hover:border-red-300 transition cursor-pointer space-y-3 relative group"
            >
              <div className="flex items-start justify-between">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-red-600 bg-red-50 px-2 py-0.5 rounded-md">
                    {group.brand}
                  </span>
                  <h3 className="text-base font-bold text-slate-900 mt-1">{group.model}</h3>
                  <div className="text-xs text-slate-500 font-medium">Storage: {group.storage}</div>
                </div>

                <div className="text-right">
                  <div className="text-xs text-slate-400">Retail MRP</div>
                  <div className="text-sm font-bold text-slate-900">
                    {group.minMrp === group.maxMrp ? formatLKR(group.maxMrp) : `${formatLKR(group.minMrp)} - ${formatLKR(group.maxMrp)}`}
                  </div>
                </div>
              </div>

              {/* Status Badges */}
              <div className="flex items-center gap-2 pt-2 border-t border-slate-100 text-xs">
                <span className="flex-1 text-center py-1 px-2 bg-emerald-50 text-emerald-800 rounded-lg font-semibold">
                  {group.availableUnits} Available
                </span>
                <span className="flex-1 text-center py-1 px-2 bg-blue-50 text-blue-800 rounded-lg font-semibold">
                  {group.allocatedUnits} In Branch
                </span>
                <span className="flex-1 text-center py-1 px-2 bg-slate-100 text-slate-600 rounded-lg font-semibold">
                  {group.soldUnits} Sold
                </span>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Excel Uploader Modal */}
      <ExcelStockUploader
        isOpen={isExcelOpen}
        onClose={() => setIsExcelOpen(false)}
        onUploadComplete={() => setIsExcelOpen(false)}
      />

      {/* Stock Batch Drawer (Model IMEI breakdown) */}
      {activeGroup && (
        <StockBatchDrawer
          isOpen={Boolean(activeGroup)}
          onClose={() => setActiveGroup(null)}
          model={activeGroup.model}
          storage={activeGroup.storage}
          items={activeGroup.items}
          shops={shops}
          onDataChanged={() => setActiveGroup(null)}
        />
      )}

      {/* Barcode Camera Scanner Modal */}
      <CameraScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={(code) => handleAddImeiToList(code)}
        title="Scan Box Barcode to Stock Queue"
      />
    </div>
  );
};
