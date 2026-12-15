import React, { useState, useMemo } from 'react';
import { useT } from '../../i18n';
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
  Sparkles,
  Download,
  Trash2
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { db, collection, doc, writeBatch } from '../../services/firebase';
import { useInventory, useShops } from '../../services/liveData';
import type { InventoryItem } from '../../types';
import { formatLKR, isSoldStatus, passesImeiLuhn, playSound } from '../../utils';
import { localDateStr } from '../../utils/dates';
import { LESI_PAY, isCompanyStock } from '../../utils/profit';
import { DangerDeleteModal } from '../common/DangerDeleteModal';
import { StatCard } from '../common/StatCard';
import { ExcelStockUploader } from './ExcelStockUploader';
import { StockBatchDrawer } from './StockBatchDrawer';
import { CameraScannerModal } from '../common/CameraScannerModal';
import { arrivalLabel, arrivalsOf, tidyStorage } from '../../utils/stockArrivals';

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
  const t = useT();
  const inventoryList = useInventory();
  const allShops = useShops();
  const shops = useMemo(() => allShops.filter((s) => s.status !== 'inactive' && !s.isCashier), [allShops]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBrand, setSelectedBrand] = useState('all');

  // Modals
  const [isExcelOpen, setIsExcelOpen] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [activeGroupKey, setActiveGroupKey] = useState<string | null>(null);

  // Add Stock Form State
  const [showAddForm, setShowAddForm] = useState(false);
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [storage, setStorage] = useState('4+128GB');
  // Warranty for this batch of phones; starts on the day each phone is sold
  const [warrantyMonths, setWarrantyMonths] = useState<number>(12);
  const [color, setColor] = useState('');
  const [buyPrice, setBuyPrice] = useState<number>(0);
  const [mrp, setMrp] = useState<number>(0);
  const [batchName, setBatchName] = useState('Retail Stock');
  // Dialog Lesi Pay stock: IMEI only, the price is entered when it is activated / sold
  const [isLesiStock, setIsLesiStock] = useState(false);
  const [imeiInput, setImeiInput] = useState('');
  const [imeiList, setImeiList] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [isClearModalOpen, setIsClearModalOpen] = useState(false);
  const [clearScope, setClearScope] = useState<'active_only' | 'all'>('active_only');

  // Group Inventory by Model & Storage
  const groupedStock = useMemo(() => {
    const map = new Map<string, GroupedStock>();

    inventoryList.forEach(item => {
      const cleanModel = (item.model || 'Unknown').trim();
      const cleanStorage = (item.storage || 'Std').trim();
      // "4+64gb" and "4+64GB" are the same phone, so they share one card
      const key = `${cleanModel.replace(/\s+/g, ' ')}__${cleanStorage.replace(/\s+/g, '')}`.toLowerCase();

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
      else if (isSoldStatus(item.status)) g.soldUnits++;

      if (item.mrp < g.minMrp) g.minMrp = item.mrp;
      if (item.mrp > g.maxMrp) g.maxMrp = item.mrp;
      g.items.push(item);
    });

    return Array.from(map.values());
  }, [inventoryList]);

  // Read from live data, so the open panel updates after a transfer or price change
  const activeGroup = groupedStock.find((g) => g.key === activeGroupKey) || null;

  // Names already in stock: suggested while typing, so a re-stock uses the same name and joins the same card
  const knownModels = useMemo(
    () => Array.from(new Set(inventoryList.map((i) => (i.model || '').trim()).filter(Boolean))).sort(),
    [inventoryList]
  );
  const knownStorages = useMemo(() => {
    const m = model.trim().toLowerCase();
    return Array.from(
      new Set(inventoryList.filter((i) => !m || (i.model || '').trim().toLowerCase() === m).map((i) => (i.storage || '').trim()).filter(Boolean))
    ).sort();
  }, [inventoryList, model]);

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
      alert(t('This IMEI is already in the list.'));
      return;
    }
    if (inventoryList.some((i) => i.imei === toAdd || i.imei2 === toAdd)) {
      playSound('error');
      alert(t('IMEI {0} is already in stock records.', toAdd));
      return;
    }
    if (!passesImeiLuhn(toAdd) && !window.confirm(t('{0} does not look like a correct 15-digit IMEI. Add it anyway?', toAdd))) return;
    setImeiList(prev => [...prev, toAdd]);
    setImeiInput('');
    playSound('beep');
  };

  // Submit Add Stock
  const handleSaveStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (imeiList.length === 0 && !imeiInput.trim()) {
      alert(t('Please enter at least one IMEI number.'));
      return;
    }
    const finalImeis = [...imeiList];
    if (imeiInput.trim() && !finalImeis.includes(imeiInput.trim())) {
      finalImeis.push(imeiInput.trim());
    }

    const duplicate = finalImeis.find((im) => inventoryList.some((i) => i.imei === im || i.imei2 === im));
    if (duplicate) {
      alert(t('IMEI {0} is already in stock records.', duplicate));
      return;
    }

    setIsSaving(true);
    setStatusMsg(null);

    try {
      const now = new Date().toISOString();
      const nowMs = Date.now();
      const cleanBrand = brand.trim() || (isLesiStock ? 'Dialog' : 'Generic');
      for (let i = 0; i < finalImeis.length; i += 400) {
        const batch = writeBatch(db);
        // A model already in stock keeps its first spelling, so the new arrival joins the same card
        const typed = model.trim();
        const sameModelName = knownModels.find((k) => k.toLowerCase() === typed.toLowerCase()) || typed;
        finalImeis.slice(i, i + 400).forEach((im) => {
          batch.set(doc(collection(db, 'inventory')), {
            brand: cleanBrand,
            category: isLesiStock ? LESI_PAY : cleanBrand,
            model: sameModelName || (isLesiStock ? 'Lesi Pay phone' : ''),
            storage: tidyStorage(storage.trim()),
            color: color.trim() || '',
            imei: im,
            buyPrice: isLesiStock ? 0 : buyPrice || 0,
            mrp: isLesiStock ? 0 : mrp || buyPrice || 0,
            ...(isLesiStock ? { companySupplied: true, stockType: 'lesi_pay', supplier: LESI_PAY } : {}),
            warrantyMonths,
            status: 'Available',
            shop: 'Head Office',
            currentLocation: 'Head Office',
            batchName: isLesiStock && (!batchName || batchName === 'Retail Stock') ? LESI_PAY : batchName || 'Retail Stock',
            timestamp: nowMs,
            createdAt: now,
          });
        });
        await batch.commit();
      }

      playSound('success');
      setStatusMsg({ text: t('{0} phones added to stock.', finalImeis.length), type: 'success' });
      setImeiList([]);
      setImeiInput('');
      setShowAddForm(false);
      setTimeout(() => setStatusMsg(null), 4000);
    } catch (err: unknown) {
      setStatusMsg({ text: t('Could not save: {0}', err instanceof Error ? err.message : String(err)), type: 'error' });
    } finally {
      setIsSaving(false);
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
    XLSX.writeFile(wb, `Methmi_Inventory_${localDateStr()}.xlsx`);
    playSound('success');
  };

  // KPI calculations (ignore corrupted >5M IMEI-in-MRP entries so Retail Value never overflows)
  const totalStockCount = inventoryList.filter(i => i.status === 'Available' || i.status === 'Allocated').length;
  const inHeadOfficeCount = inventoryList.filter(i => i.status === 'Available' && ['head office', 'main shop', 'main'].includes(i.currentLocation.toLowerCase())).length;
  const inBranchesCount = inventoryList.filter(i => i.status === 'Allocated').length;
  const totalStockValue = inventoryList
    .filter(i => (i.status === 'Available' || i.status === 'Allocated') && i.mrp > 0 && i.mrp < 5000000)
    .reduce((acc, i) => acc + (i.mrp || 0), 0);

  const costMissingCount = inventoryList.filter((i) => !isSoldStatus(i.status) && !isCompanyStock(i) && !(i.buyPrice > 0)).length;

  const clearTargets = clearScope === 'active_only' ? inventoryList.filter((i) => !isSoldStatus(i.status)) : inventoryList;

  const handleConfirmClearInventory = async () => {
    for (let i = 0; i < clearTargets.length; i += 400) {
      const batch = writeBatch(db);
      clearTargets.slice(i, i + 400).forEach((item) => batch.delete(doc(db, 'inventory', item.id)));
      await batch.commit();
    }
    setStatusMsg({ text: t('{0} stock records deleted.', clearTargets.length), type: 'success' });
  };

  return (
    <div className="space-y-6">
      {/* KPI Overview */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard icon={Package} label={t('Phones in stock')} value={totalStockCount} tone="info" />
        <StatCard icon={Building2} label={t('In the main shop')} value={inHeadOfficeCount} />
        <StatCard icon={Smartphone} label={t('In branches and shops')} value={inBranchesCount} />
        <StatCard icon={Sparkles} label={t('Value at selling price')} value={formatLKR(totalStockValue)} tone="good" />
      </div>

      {costMissingCount > 0 && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
          {t('{0} phones in stock have no cost price, so their profit cannot be counted when sold. Open the model and press Edit prices.', costMissingCount)}</div>
      )}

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
              placeholder={t('Search model or IMEI')}
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>

          <select
            value={selectedBrand}
            onChange={(e) => setSelectedBrand(e.target.value)}
            className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-red-500"
          >
            <option value="all">{t('All brands')}</option>
            {brands.map(b => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition shadow-sm"
          >
            <Download className="w-4 h-4" />
            <span>{t('Save as Excel')}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsExcelOpen(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-sm"
          >
            <Upload className="w-4 h-4" />
            <span>{t('Add from Excel')}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAddForm(!showAddForm)}
            className="flex items-center gap-1.5 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>{showAddForm ? t('Close form') : t('Add stock')}</span>
          </button>
        </div>
      </div>

      {/* Add Stock Collapsible Panel */}
      {showAddForm && (
        <form onSubmit={handleSaveStock} className="glass-panel p-6 rounded-3xl space-y-4 animate-fade-in border-2 border-red-500/20">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Plus className="w-4 h-4 text-red-600" />
              <span>{t('Add phones to stock')}</span>
            </h3>
          </div>

          <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            {[false, true].map((lesi) => (
              <label
                key={String(lesi)}
                className={`p-3 rounded-xl border cursor-pointer ${isLesiStock === lesi ? 'border-red-500 bg-red-50' : 'border-slate-300 bg-white'}`}
              >
                <input type="radio" name="stockType" checked={isLesiStock === lesi} onChange={() => setIsLesiStock(lesi)} className="mr-1.5" />
                <span className="font-bold text-slate-900">{lesi ? t('Dialog Lesi Pay stock') : t('Our own stock')}</span>
                <span className="block text-slate-500 mt-0.5">
                  {lesi ? t('IMEI only. Price and down payment are entered when it is activated.') : t('Phones we bought, with cost and price.')}
                </span>
              </label>
            ))}
          </fieldset>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{isLesiStock ? t('Brand') : t('Brand *')}</label>
              <input
                type="text"
                required={!isLesiStock}
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="e.g. HONOR / VIVO / Samsung"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{isLesiStock ? t('Model') : t('Model *')}</label>
              <input
                type="text"
                required={!isLesiStock}
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="e.g. X5C Plus / Y05"
                list="stock-model-names"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
              <datalist id="stock-model-names">
                {knownModels.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              {knownModels.some((k) => k.toLowerCase() === model.trim().toLowerCase()) && (
                <p className="text-[10px] text-emerald-700 font-semibold mt-0.5">{t('Already in stock: these phones are added as a new arrival of the same model.')}</p>
              )}
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Storage')}</label>
              <input
                type="text"
                value={storage}
                onChange={(e) => setStorage(e.target.value)}
                onBlur={(e) => setStorage(tidyStorage(e.target.value))}
                placeholder="e.g. 4+128GB"
                list="stock-storage-names"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
              <datalist id="stock-storage-names">
                {knownStorages.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Color')}</label>
              <input
                type="text"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                placeholder="e.g. Midnight Black"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Warranty')}</label>
              <select
                value={warrantyMonths}
                onChange={(e) => setWarrantyMonths(Number(e.target.value))}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              >
                {[0, 1, 3, 6, 12, 18, 24, 36].map((m) => (
                  <option key={m} value={m}>
                    {m === 0 ? t('No warranty') : m % 12 === 0 ? t('{0} year(s)', m / 12) : t('{0} months', m)}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-slate-500 mt-0.5">{t('Starts on the day the phone is sold.')}</p>
            </div>
          </div>

          <div className={isLesiStock ? 'hidden' : 'grid grid-cols-2 md:grid-cols-3 gap-3'}>
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Cost price')}</label>
              <input
                type="number"
                value={buyPrice || ''}
                onChange={(e) => setBuyPrice(parseFloat(e.target.value) || 0)}
                placeholder="0.00"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Price (MRP) *')}</label>
              <input
                type="number"
                required={!isLesiStock}
                value={mrp || ''}
                onChange={(e) => setMrp(parseFloat(e.target.value) || 0)}
                placeholder="0.00"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-bold text-red-600"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Batch name')}</label>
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
            <label className="text-xs font-bold text-slate-700 block">{t('IMEI numbers ({0} added)', imeiList.length)}</label>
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
                placeholder={t('Scan or type the IMEI, then press Enter')}
                className="flex-1 px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono"
              />
              <button
                type="button"
                onClick={() => handleAddImeiToList()}
                className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold"
              >{t('+ Add')}</button>
              <button
                type="button"
                onClick={() => setIsScannerOpen(true)}
                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 rounded-xl text-slate-700"
                title={t('Scan with camera')}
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
            >{t('Cancel')}</button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-6 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold shadow-md transition disabled:opacity-50"
            >
              {isSaving ? t('Saving...') : t('Save stock')}
            </button>
          </div>
        </form>
      )}

      {/* Grouped Stock Catalog Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredGroups.length === 0 ? (
          <div className="col-span-full text-center py-16 text-slate-400 glass-panel rounded-3xl">{t('No phones found. Add stock, or upload an Excel file.')}</div>
        ) : (
          filteredGroups.map(group => (
            <div
              key={group.key}
              onClick={() => setActiveGroupKey(group.key)}
              className="glass-card p-5 rounded-2xl hover:shadow-lg hover:border-red-300 transition cursor-pointer space-y-3 relative group"
            >
              <div className="flex items-start justify-between">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-red-600 bg-red-50 px-2 py-0.5 rounded-md">
                    {group.brand}
                  </span>
                  <h3 className="text-base font-bold text-slate-900 mt-1">{group.model}</h3>
                  <div className="text-xs text-slate-500 font-medium">{t('Storage: {0}', group.storage)}</div>
                </div>

                <div className="text-right">
                  <div className="text-xs text-slate-400">{t('Price (MRP)')}</div>
                  <div className="text-sm font-bold text-slate-900">
                    {group.maxMrp === 0 ? t('Lesi Pay: price at sale') : group.minMrp === group.maxMrp ? formatLKR(group.maxMrp) : `${formatLKR(group.minMrp)} - ${formatLKR(group.maxMrp)}`}
                  </div>
                </div>
              </div>

              {/* Status Badges */}
              <div className="flex items-center gap-2 pt-2 border-t border-slate-100 text-xs">
                <span className="flex-1 text-center py-1 px-2 bg-emerald-50 text-emerald-800 rounded-lg font-semibold">
                  {t('{0} available', group.availableUnits)}</span>
                <span className="flex-1 text-center py-1 px-2 bg-blue-50 text-blue-800 rounded-lg font-semibold">
                  {t('{0} in branches', group.allocatedUnits)}</span>
                <span className="flex-1 text-center py-1 px-2 bg-slate-100 text-slate-600 rounded-lg font-semibold">
                  {t('{0} sold', group.soldUnits)}</span>
              </div>

              {/* Each time this model came in */}
              {(() => {
                const arrivals = arrivalsOf(group.items);
                return (
                  <div className="pt-2 border-t border-slate-100 space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                      {t('Arrivals ({0})', arrivals.length)}
                    </div>
                    {arrivals.slice(0, 3).map((a) => (
                      <div key={a.key} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-slate-700 truncate">{arrivalLabel(a)}</span>
                        <span className="text-slate-500 shrink-0">
                          {t('{0} came • {1} sold • {2} left', a.total, a.sold, a.available + a.inBranches)}
                        </span>
                      </div>
                    ))}
                    {arrivals.length > 3 && <div className="text-[10px] text-slate-400">{t('+{0} older arrivals', arrivals.length - 3)}</div>}
                  </div>
                );
              })()}
            </div>
          ))
        )}
      </div>

      {/* Excel Uploader Modal */}
      <ExcelStockUploader
        isOpen={isExcelOpen}
        onClose={() => setIsExcelOpen(false)}
      />

      {/* Stock Batch Drawer (Model IMEI breakdown) */}
      {activeGroup && (
        <StockBatchDrawer
          isOpen={Boolean(activeGroup)}
          onClose={() => setActiveGroupKey(null)}
          model={activeGroup.model}
          storage={activeGroup.storage}
          key={activeGroup.key}
          items={activeGroup.items}
          shops={shops}
          onDataChanged={() => {}}
        />
      )}

      {/* Barcode Camera Scanner Modal */}
      <CameraScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={(code) => handleAddImeiToList(code)}
        title={t('Scan IMEI')}
      />

      {inventoryList.length > 0 && (
        <div className="text-right">
          <button type="button" onClick={() => setIsClearModalOpen(true)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 hover:underline">
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t('Delete stock records...')}</span>
          </button>
        </div>
      )}

      {isClearModalOpen && (
        <DangerDeleteModal
          title={t('Delete stock records')}
          count={clearTargets.length}
          onConfirm={handleConfirmClearInventory}
          onClose={() => setIsClearModalOpen(false)}
        >
          <p>{t('Bills and branch sales stay. Only the phones in the stock list are removed.')}</p>
          <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer">
            <input type="radio" name="clearScope" checked={clearScope === 'active_only'} onChange={() => setClearScope('active_only')} className="mt-0.5" />
            <span className="font-bold text-slate-900">{t('Only phones not sold yet ({0})', inventoryList.filter((i) => !isSoldStatus(i.status)).length)}</span>
          </label>
          <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer">
            <input type="radio" name="clearScope" checked={clearScope === 'all'} onChange={() => setClearScope('all')} className="mt-0.5" />
            <span>
              <span className="font-bold text-slate-900 block">{t('Everything, including sold phones ({0})', inventoryList.length)}</span>
              <span className="text-slate-500">{t('Older sales that take their cost from here will show no profit.')}</span>
            </span>
          </label>
        </DangerDeleteModal>
      )}
    </div>
  );
};
