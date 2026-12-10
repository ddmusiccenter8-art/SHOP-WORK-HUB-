import { db, collection, getDocs } from './firebase';
import { localDateStr } from '../utils/dates';

const BACKUP_COLLECTIONS = [
  'sales',
  'main_shop_sales',
  'inventory',
  'registered_shops',
  'staff_profiles',
  'nic_clear',
  'pos_finance_companies',
  'settlement_receipts',
];

export interface BackupResult {
  total: number;
  failed: string[];
}

/**
 * Reads every collection fresh from Firestore and saves one JSON file on this computer.
 * Read-only: it never changes the database.
 */
export async function downloadFullBackup(): Promise<BackupResult> {
  const data: Record<string, unknown[]> = {};
  const failed: string[] = [];
  let total = 0;

  for (const name of BACKUP_COLLECTIONS) {
    try {
      const snap = await getDocs(collection(db, name));
      const rows: unknown[] = [];
      snap.forEach((d) => rows.push({ _id: d.id, ...d.data() }));
      data[name] = rows;
      total += rows.length;
    } catch (err) {
      console.warn('Backup could not read', name, err);
      failed.push(name);
    }
  }

  const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), data }, null, 1)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `methmi-backup-${localDateStr()}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { total, failed };
}
