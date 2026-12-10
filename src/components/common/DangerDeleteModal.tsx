import React, { useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { downloadFullBackup } from '../../services/backup';
import { useT } from '../../i18n';
import { ADMIN_DELETE_PIN, playSound } from '../../utils';

interface DangerDeleteModalProps {
  title: string;
  /** What will be removed and what stays */
  children: React.ReactNode;
  count: number;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

/** Bulk delete always saves a full backup to this computer first, and needs the admin PIN. */
export const DangerDeleteModal: React.FC<DangerDeleteModalProps> = ({ title, children, count, onConfirm, onClose }) => {
  const t = useT();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState<'backup' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.trim() !== ADMIN_DELETE_PIN) {
      playSound('error');
      setError(t('Wrong admin PIN.'));
      return;
    }
    setError(null);
    try {
      setBusy('backup');
      const backup = await downloadFullBackup();
      // Receipts can be restricted by rules; every other collection must be in the file before we delete.
      const missing = backup.failed.filter((name) => name !== 'settlement_receipts' && name !== 'pos_finance_companies');
      if (missing.length > 0) {
        setError(t('Nothing was deleted: the backup could not read {0}.', missing.join(', ')));
        return;
      }
      setBusy('delete');
      await onConfirm();
      playSound('success');
      onClose();
    } catch (err) {
      setError(t('Delete failed: {0}', err instanceof Error ? err.message : String(err)));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" onClick={busy ? undefined : onClose}>
      <form
        onSubmit={handleConfirm}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl border border-slate-200 text-xs max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h3 className="flex items-center gap-2 text-rose-700 font-bold text-base">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <span>{title}</span>
          </h3>
          <button type="button" onClick={onClose} disabled={Boolean(busy)} aria-label={t('Close')} className="p-1 text-slate-400 hover:text-slate-700">
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
        <p className="text-slate-600">{t('A full backup file is saved to this computer before anything is deleted.')}</p>
        <div>
          <label className="font-semibold text-slate-700 block mb-1">{t('Admin PIN')} *</label>
          <input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono focus:outline-none focus:ring-2 focus:ring-rose-500"
          />
        </div>
        {error && <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 font-medium">{error}</div>}
        <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
          <button type="button" onClick={onClose} disabled={Boolean(busy)} className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl font-semibold">
            {t('Cancel')}
          </button>
          <button
            type="submit"
            disabled={Boolean(busy) || count === 0 || !pin.trim()}
            className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold disabled:opacity-40"
          >
            {busy === 'backup' ? t('Saving backup...') : busy === 'delete' ? t('Deleting...') : t('Back up & delete ({0})', count)}
          </button>
        </div>
      </form>
    </div>
  );
};
