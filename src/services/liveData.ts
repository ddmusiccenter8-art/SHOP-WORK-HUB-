import { useMemo, useSyncExternalStore } from 'react';
import { db, collection, query, onSnapshot } from './firebase';
import type { InventoryItem, MainShopSale, RegisteredShop, SaleSubmission, StaffProfile } from '../types';
import { normalizeInventory, normalizeMainShopSale, normalizeSaleSubmission, normalizeShop } from '../utils';

/**
 * One shared live listener per Firestore collection.
 *
 * Every screen used to open its own listeners, so each tab change downloaded whole collections
 * again (slow, and billed as fresh reads). Listeners now start on first use and stay open until logout.
 */
export type LiveCollection =
  | 'sales'
  | 'main_shop_sales'
  | 'inventory'
  | 'registered_shops'
  | 'staff_profiles'
  | 'nic_clear'
  | 'pos_finance_companies'
  | 'warranty_claims';

export interface RawDoc {
  id: string;
  raw: Record<string, unknown>;
}

interface LiveState {
  docs: RawDoc[];
  loaded: boolean;
  error: string | null;
}

interface LiveStore {
  state: LiveState;
  listeners: Set<() => void>;
  stop: (() => void) | null;
}

const EMPTY: LiveState = { docs: [], loaded: false, error: null };
const stores = new Map<LiveCollection, LiveStore>();
const statusListeners = new Set<() => void>();
let statusSnapshot: { errors: LiveCollection[] } = { errors: [] };

function getStore(name: LiveCollection): LiveStore {
  let store = stores.get(name);
  if (!store) {
    store = { state: EMPTY, listeners: new Set(), stop: null };
    stores.set(name, store);
  }
  return store;
}

function publish(name: LiveCollection, state: LiveState) {
  const store = getStore(name);
  store.state = state;
  store.listeners.forEach((fn) => fn());

  const errors = Array.from(stores.entries())
    .filter(([, s]) => s.state.error)
    .map(([key]) => key);
  if (errors.join() !== statusSnapshot.errors.join()) {
    statusSnapshot = { errors };
    statusListeners.forEach((fn) => fn());
  }
}

function start(name: LiveCollection) {
  const store = getStore(name);
  if (store.stop) return;
  store.stop = onSnapshot(
    query(collection(db, name)),
    (snapshot) => {
      const docs: RawDoc[] = [];
      snapshot.forEach((d) => docs.push({ id: d.id, raw: d.data() as Record<string, unknown> }));
      publish(name, { docs, loaded: true, error: null });
    },
    (err) => {
      console.warn(`Live data error (${name}):`, err.message);
      // Firestore ends the listener on error; clear it so the next screen that needs it retries.
      store.stop = null;
      publish(name, { ...store.state, loaded: true, error: err.message });
    }
  );
}

export function useCollection(name: LiveCollection): LiveState {
  const store = getStore(name);
  const subscribe = useMemo(
    () => (fn: () => void) => {
      store.listeners.add(fn);
      start(name);
      return () => {
        store.listeners.delete(fn);
      };
    },
    [name, store]
  );
  return useSyncExternalStore(subscribe, () => store.state);
}

/** Collections that could not be read, for the warning bar. */
export function useLiveDataErrors(): LiveCollection[] {
  return useSyncExternalStore(
    (fn) => {
      statusListeners.add(fn);
      return () => {
        statusListeners.delete(fn);
      };
    },
    () => statusSnapshot
  ).errors;
}

/** Stops all listeners and forgets cached data (called at logout). */
export function stopLiveData() {
  stores.forEach((store, name) => {
    store.stop?.();
    store.stop = null;
    publish(name, EMPTY);
  });
}

export function useShops(): RegisteredShop[] {
  const { docs } = useCollection('registered_shops');
  return useMemo(() => docs.map((d) => normalizeShop(d.id, d.raw)), [docs]);
}

export function useInventory(): InventoryItem[] {
  const { docs } = useCollection('inventory');
  return useMemo(
    () => docs.map((d) => normalizeInventory(d.id, d.raw)).sort((a, b) => b.timestampMs - a.timestampMs),
    [docs]
  );
}

export function useBranchSales(shops: RegisteredShop[]): SaleSubmission[] {
  const { docs } = useCollection('sales');
  return useMemo(
    () => docs.map((d) => normalizeSaleSubmission(d.id, d.raw, shops)).sort((a, b) => b.timestampMs - a.timestampMs),
    [docs, shops]
  );
}

export function useMainSales(): MainShopSale[] {
  const { docs } = useCollection('main_shop_sales');
  return useMemo(
    () => docs.map((d) => normalizeMainShopSale(d.id, d.raw)).sort((a, b) => b.timestampMs - a.timestampMs),
    [docs]
  );
}

export function useStaffProfiles(): StaffProfile[] {
  const { docs } = useCollection('staff_profiles');
  return useMemo(
    () => docs.filter((d) => d.raw.name).map((d) => ({ ...d.raw, id: d.id }) as unknown as StaffProfile),
    [docs]
  );
}
