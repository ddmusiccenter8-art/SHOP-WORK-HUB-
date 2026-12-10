import React, { useState } from 'react';
import { useT } from '../../i18n';
import * as XLSX from 'xlsx';
import { UploadCloud, FileSpreadsheet, CheckCircle2, AlertCircle, X, RefreshCw } from 'lucide-react';
import { db, collection, getDocs, writeBatch, doc } from '../../services/firebase';
import type { InventoryItem } from '../../types';
import { parseMoney, playSound } from '../../utils';

interface ExcelStockUploaderProps {
  isOpen: boolean;
  onClose: () => void;
}

interface ParsedRow {
  brand: string;
  model: string;
  storage: string;
  color?: string;
  imei: string;
  imei2?: string;
  buyPrice: number;
  mrp: number;
  batchName?: string;
}

export const ExcelStockUploader: React.FC<ExcelStockUploaderProps> = ({
  isOpen,
  onClose,
}) => {
  const t = useT();
  const [file, setFile] = useState<File | null>(null);
  const [parsedRows, setParsedRows] = useState<ParsedRow[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<{ added: number; skipped: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleClose = () => {
    setFile(null);
    setParsedRows([]);
    setUploadStatus(null);
    setErrorMsg(null);
    onClose();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (!selected) return;
    setFile(selected);
    setErrorMsg(null);
    setUploadStatus(null);
    setParsedRows([]);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws);

        const rows: ParsedRow[] = [];
        data.forEach((row) => {
          // Normalize column names
          const keys = Object.keys(row);
          // Patterns are tried in order, so "MRP" wins over the looser "price"; `skip` keeps
          // "Buy Price" from being read as the selling price and "Batch Name" as the model.
          const findRaw = (patterns: string[], skip: string[] = []): unknown => {
            for (const p of patterns) {
              const key = keys.find((k) => {
                const name = k.toLowerCase().replace(/[_\s]+/g, ' ');
                return name.includes(p) && !skip.some((s) => name.includes(s)) && String(row[k] ?? '').trim() !== '';
              });
              if (key) return row[key];
            }
            return undefined;
          };
          const findVal = (patterns: string[], skip: string[] = []) => String(findRaw(patterns, skip) ?? '').trim();

          const rawImei = findVal(['imei', 'serial', 'barcode'], ['imei2', 'imei 2']);
          if (!rawImei) return;

          // Split multiple IMEIs if in same cell separated by slash, comma, or space
          const imeis = rawImei.split(/[/,\s]+/).map(s => s.trim()).filter(s => s.length >= 10);
          const primaryImei = imeis[0] || rawImei;
          const secondaryImei = imeis[1] || findVal(['imei2', 'imei 2']);

          const brand = findVal(['brand', 'make']) || 'Generic';
          const model = findVal(['model', 'item', 'description', 'name'], ['batch', 'brand', 'shop', 'supplier', 'customer']) || 'Unknown Model';
          const storage = findVal(['storage', 'rom', 'ram', 'capacity']) || 'Standard';
          const color = findVal(['color', 'colour']) || '';
          const buyPrice = parseMoney(findRaw(['cost', 'buy', 'purchase'], ['date']));
          const mrp = parseMoney(findRaw(['mrp', 'sell', 'retail', 'price'], ['cost', 'buy', 'purchase'])) || buyPrice;
          const batchName = findVal(['batch', 'grn', 'invoice']) || 'Excel GRN Import';

          rows.push({
            brand,
            model,
            storage,
            color,
            imei: primaryImei,
            imei2: secondaryImei,
            buyPrice,
            mrp,
            batchName,
          });
        });

        if (rows.length === 0) {
          setErrorMsg(t('No IMEI numbers found. The sheet needs an IMEI column.'));
        } else {
          setParsedRows(rows);
          playSound('beep');
        }
      } catch (err: unknown) {
        console.error("Excel parse error:", err);
        setErrorMsg(t('Could not read the file: {0}', err instanceof Error ? err.message : String(err)));
      }
    };
    reader.readAsBinaryString(selected);
  };

  const handleUploadToFirebase = async () => {
    if (parsedRows.length === 0) return;
    setIsProcessing(true);
    setErrorMsg(null);

    try {
      // 1. Fetch existing IMEIs to prevent duplicates
      const existingSnap = await getDocs(collection(db, 'inventory'));
      const existingImeis = new Set<string>();
      existingSnap.forEach(d => {
        const item = d.data() as InventoryItem;
        if (item.imei) existingImeis.add(String(item.imei).trim());
        if (item.imei2) existingImeis.add(String(item.imei2).trim());
      });

      let addedCount = 0;
      let skippedCount = 0;

      // 2. Write in batches of 450 (Firestore limit is 500)
      const now = new Date().toISOString();
      const chunks: ParsedRow[][] = [];
      const rowsToInsert = parsedRows.filter(r => {
        if (existingImeis.has(r.imei) || (r.imei2 && existingImeis.has(r.imei2))) {
          skippedCount++;
          return false;
        }
        existingImeis.add(r.imei);
        if (r.imei2) existingImeis.add(r.imei2);
        addedCount++;
        return true;
      });

      for (let i = 0; i < rowsToInsert.length; i += 400) {
        chunks.push(rowsToInsert.slice(i, i + 400));
      }

      for (const chunk of chunks) {
        const batch = writeBatch(db);
        const nowMs = Date.now();
        chunk.forEach(row => {
          const docRef = doc(collection(db, 'inventory'));
          batch.set(docRef, {
            brand: row.brand,
            category: row.brand,
            model: row.model,
            storage: row.storage,
            color: row.color || '',
            imei: row.imei,
            imei2: row.imei2 || '',
            buyPrice: row.buyPrice,
            mrp: row.mrp,
            status: 'Available',
            shop: 'Head Office',
            currentLocation: 'Head Office',
            batchName: row.batchName || 'Excel Upload',
            timestamp: nowMs,
            createdAt: now,
          });
        });
        await batch.commit();
      }

      setUploadStatus({ added: addedCount, skipped: skippedCount });
      playSound('success');
    } catch (err: unknown) {
      console.error("Batch upload error:", err);
      setErrorMsg(t('Could not save: {0}', err instanceof Error ? err.message : String(err)));
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-2xl bg-white rounded-3xl p-6 shadow-2xl border border-slate-200 space-y-5">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-10 h-10 bg-emerald-100 text-emerald-700 rounded-xl flex items-center justify-center">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">{t('Add stock from Excel')}</h2>
              <p className="text-xs text-slate-500">{t('Supplier invoice or stock sheet (.xlsx, .csv)')}</p>
            </div>
          </div>
          <button type="button" onClick={handleClose} className="p-2 text-slate-400 hover:text-slate-700 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Upload Dropzone */}
        {!uploadStatus && (
          <div className="border-2 border-dashed border-slate-300 hover:border-red-400 rounded-2xl p-6 text-center transition cursor-pointer relative bg-slate-50/50">
            <input
              type="file"
              accept=".xlsx, .xls, .csv"
              onChange={handleFileChange}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
            <UploadCloud className="w-10 h-10 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-700">
              {file ? file.name : t('Choose an Excel file or drop it here')}
            </p>
            <p className="text-xs text-slate-400 mt-1">{t('Columns needed: Model, Storage, IMEI, Cost, MRP')}</p>
          </div>
        )}

        {/* Error notification */}
        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Results Preview */}
        {parsedRows.length > 0 && !uploadStatus && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span className="font-semibold text-slate-900">{t('{0} phones found in the sheet', parsedRows.length)}</span>
              <span>{t('Phones already in stock are skipped')}</span>
            </div>

            <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 text-xs">
              {parsedRows.slice(0, 10).map((row, idx) => (
                <div key={idx} className="p-2.5 flex items-center justify-between">
                  <div>
                    <span className="font-bold text-slate-900">{row.brand} {row.model}</span>{' '}
                    <span className="text-slate-500 font-mono">({row.storage})</span>
                    <div className="text-[11px] font-mono text-slate-400">{t('IMEI: {0}', row.imei)}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-semibold text-slate-800">{t('MRP: Rs. {0}', row.mrp.toLocaleString())}</div>
                    <div className="text-[11px] text-slate-500">{t('Cost: Rs. {0}', row.buyPrice.toLocaleString())}</div>
                  </div>
                </div>
              ))}
              {parsedRows.length > 10 && (
                <div className="p-2 text-center text-slate-400 text-xs">{t('+ {0} more', parsedRows.length - 10)}</div>
              )}
            </div>

            <button
              type="button"
              onClick={handleUploadToFirebase}
              disabled={isProcessing}
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl font-bold text-sm shadow-md transition flex items-center justify-center gap-2"
            >
              {isProcessing ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>{t('Saving...')}</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{t('Add {0} phones to stock', parsedRows.length)}</span>
                </>
              )}
            </button>
          </div>
        )}

        {/* Success Report */}
        {uploadStatus && (
          <div className="p-6 bg-emerald-50 border border-emerald-200 rounded-2xl text-center space-y-3">
            <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
            <h3 className="text-lg font-bold text-emerald-900">{t('Stock added')}</h3>
            <p className="text-sm text-emerald-800">
              {t('{0} phones added. {1} were already in stock.', uploadStatus.added, uploadStatus.skipped)}</p>
            <div className="pt-2">
              <button
                type="button"
                onClick={handleClose}
                className="px-6 py-2.5 bg-slate-900 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition"
              >{t('Close')}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
