import { db, doc, runTransaction } from './firebase';
import type { InventoryItem } from '../types';

interface SoldPhone {
  imei?: string;
  inventoryDocId?: string;
}

/**
 * Deletes a sale and puts its phones back in stock in one step, so a failure can't leave one without the other.
 * A phone that has since been sold again on a different bill is left as sold.
 * Returns how many phones went back to stock.
 */
export async function deleteSaleAndRestoreStock(
  collectionName: 'sales' | 'main_shop_sales',
  saleId: string,
  phones: SoldPhone[],
  inventory: InventoryItem[]
): Promise<number> {
  const ids = new Set<string>();
  phones.forEach((phone) => {
    const match =
      (phone.inventoryDocId ? inventory.find((i) => i.id === phone.inventoryDocId) : undefined) ||
      (phone.imei ? inventory.find((i) => i.imei === phone.imei || i.imei2 === phone.imei) : undefined);
    if (match) ids.add(match.id);
  });

  return runTransaction(db, async (tx) => {
    const refs = Array.from(ids).map((id) => doc(db, 'inventory', id));
    const snaps = await Promise.all(refs.map((ref) => tx.get(ref)));
    // A phone linked to a different sale stays sold, unless that other sale no longer exists
    const soldElsewhere = await Promise.all(
      snaps.map(async (snap) => {
        const data = (snap.data() || {}) as Record<string, unknown>;
        const linkedSale = String(data.saleDocId || data.salesDocId || '');
        if (!linkedSale || linkedSale === saleId) return false;
        const [branch, main] = await Promise.all([
          tx.get(doc(db, 'sales', linkedSale)),
          tx.get(doc(db, 'main_shop_sales', linkedSale)),
        ]);
        return branch.exists() || main.exists();
      })
    );
    let restored = 0;
    snaps.forEach((snap, i) => {
      if (!snap.exists() || soldElsewhere[i]) return;
      tx.update(refs[i], { status: 'Available', soldAt: null, soldDate: null, saleDocId: null, salesDocId: null });
      restored++;
    });
    tx.delete(doc(db, collectionName, saleId));
    return restored;
  });
}
