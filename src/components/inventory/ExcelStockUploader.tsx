import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { UploadCloud, FileSpreadsheet, CheckCircle2, AlertCircle, X, RefreshCw } from 'lucide-react';
import { db, collection, getDocs, writeBatch, doc } from '../../services/firebase';
import type { InventoryItem } from '../../types';
import { playSound } from '../../utils';

interface ExcelStockUploaderProps {
  isOpen: boolean;
  onClose: () => void;
  onUploadComplete: () => void;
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
  onUploadComplete,
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [parsedRows, setParsedRows] = useState<ParsedRow[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<{ added: number; skipped: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (!selected) return;
    setFile(selected);
    setErrorMsg(null);
    setUploadStatus(null);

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
          const findVal = (patterns: string[]) => {
            const foundKey = keys.find(k => patterns.some(p => k.toLowerCase().includes(p)));
            return foundKey ? String(row[foundKey]).trim() : '';
          };

          const rawImei = findVal(['imei', 'serial', 'barcode']);
          if (!rawImei) return;

          // Split multiple IMEIs if in same cell separated by slash, comma, or space
          const imeis = rawImei.split(/[/,\s]+/).map(s => s.trim()).filter(s => s.length >= 10);
          const primaryImei = imeis[0] || rawImei;
          const secondaryImei = imeis[1] || '';

          const brand = findVal(['brand', 'make']) || 'Generic';
          const model = findVal(['model', 'item', 'description', 'name']) || 'Unknown Model';
          const storage = findVal(['storage', 'rom', 'ram', 'capacity']) || 'Standard';
          const color = findVal(['color', 'colour']) || '';
          const buyPrice = parseFloat(findVal(['cost', 'buy', 'purchase'])) || 0;
          const mrp = parseFloat(findVal(['mrp', 'sell', 'retail', 'price'])) || buyPrice;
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
          setErrorMsg('No valid IMEI records found. Please ensure sheet has an "IMEI" column.');
        } else {
          setParsedRows(rows);
          playSound('beep');
        }
      } catch (err: unknown) {
        console.error("Excel parse error:", err);
        setErrorMsg('Failed to parse Excel file: ' + (err instanceof Error ? err.message : String(err)));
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
        if (item.imei) existingImeis.add(item.imei.trim());
        if (item.imei2) existingImeis.add(item.imei2.trim());
      });

      let addedCount = 0;
      let skippedCount = 0;

      // 2. Write in batches of 450 (Firestore limit is 500)
      const now = new Date().toISOString();
      const chunks: ParsedRow[][] = [];
      const rowsToInsert = parsedRows.filter(r => {
        if (existingImeis.has(r.imei)) {
          skippedCount++;
          return false;
        }
        existingImeis.add(r.imei);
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
      onUploadComplete();
    } catch (err: unknown) {
      console.error("Batch upload error:", err);
      setErrorMsg('Error saving to inventory: ' + (err instanceof Error ? err.message : String(err)));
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
              <h2 className="text-base font-bold text-slate-900">Bulk Stock / GRN Excel Upload</h2>
              <p className="text-xs text-slate-500">Upload suppliers' invoice or stock sheets (.xlsx, .csv)</p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-700 rounded-lg">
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
              {file ? file.name : 'Click to select or drag and drop Excel sheet here'}
            </p>
            <p className="text-xs text-slate-400 mt-1">Columns detected: Model, Storage, IMEI, Cost, MRP</p>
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
              <span className="font-semibold text-slate-900">{parsedRows.length} phones detected in sheet</span>
              <span>Duplicate IMEIs will be automatically skipped</span>
            </div>

            <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 text-xs">
              {parsedRows.slice(0, 10).map((row, idx) => (
                <div key={idx} className="p-2.5 flex items-center justify-between">
                  <div>
                    <span className="font-bold text-slate-900">{row.brand} {row.model}</span>{' '}
                    <span className="text-slate-500 font-mono">({row.storage})</span>
                    <div className="text-[11px] font-mono text-slate-400">IMEI: {row.imei}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-semibold text-slate-800">MRP: Rs. {row.mrp.toLocaleString()}</div>
                    <div className="text-[11px] text-slate-500">Cost: Rs. {row.buyPrice.toLocaleString()}</div>
                  </div>
                </div>
              ))}
              {parsedRows.length > 10 && (
                <div className="p-2 text-center text-slate-400 text-xs">
                  + {parsedRows.length - 10} more items...
                </div>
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
                  <span>Importing into Inventory...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Confirm & Import {parsedRows.length} Phones</span>
                </>
              )}
            </button>
          </div>
        )}

        {/* Success Report */}
        {uploadStatus && (
          <div className="p-6 bg-emerald-50 border border-emerald-200 rounded-2xl text-center space-y-3">
            <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
            <h3 className="text-lg font-bold text-emerald-900">Import Successful!</h3>
            <p className="text-sm text-emerald-800">
              <strong className="text-emerald-950 font-extrabold">{uploadStatus.added}</strong> new devices added to Head Office inventory.<br />
              <strong className="text-slate-600 font-semibold">{uploadStatus.skipped}</strong> existing IMEIs were skipped.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-6 py-2.5 bg-slate-900 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition"
              >
                Close & View Stock
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
