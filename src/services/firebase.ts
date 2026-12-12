import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  runTransaction,
  writeBatch
} from 'firebase/firestore';
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  sendPasswordResetEmail,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  type User
} from 'firebase/auth';
import type { AuthUser } from '../types';
import { normalizeShop } from '../utils';

const firebaseConfig = {
  apiKey: "AIzaSyDdSMDIj4Tlt5sRB0Qjnmm1rQRTGKpN7zs",
  authDomain: "methmi-work-hub.firebaseapp.com",
  projectId: "methmi-work-hub",
  storageBucket: "methmi-work-hub.firebasestorage.app",
  messagingSenderId: "786539502768",
  appId: "1:786539502768:web:171f0b674108a8555bef75"
};

const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();
const secondaryApp = getApps().some(a => a.name === 'Secondary')
  ? getApp('Secondary')
  : initializeApp(firebaseConfig, 'Secondary');

export const auth = getAuth(app);
export const secondaryAuth = getAuth(secondaryApp);
export const db = getFirestore(app);

const ADMIN_EMAILS = [
  'admin@methmi.com',
  'methmimobilepvtltd@gmail.com',
  'ddmusiccenter8@gmail.com'
];

/**
 * Resolves a Firebase Auth User into an application AuthUser with role and shop binding.
 */
export async function resolveAuthUser(firebaseUser: User): Promise<AuthUser> {
  const userEmail = (firebaseUser.email || '').trim().toLowerCase();
  // Only the Head Office emails are admin. An email that merely contains "admin" is NOT
  // admin if Head Office registered it as a shop or cashier login.
  let isAdmin = ADMIN_EMAILS.includes(userEmail);
  const looksLikeAdmin = !isAdmin && userEmail.includes('admin');

  let isCashier = userEmail.includes('cashier') || userEmail.includes('pos');
  let shopName: string | undefined;
  let shopId: string | undefined;
  let mustChangePassword = false;

  if (!isAdmin && userEmail) {
    try {
      const shopQ = query(collection(db, 'registered_shops'), where('email', '==', userEmail));
      let shopSnap = await getDocs(shopQ);

      // Fallback in case legacy record stored mixed-case email
      if (shopSnap.empty && firebaseUser.email && firebaseUser.email.trim() !== userEmail) {
        shopSnap = await getDocs(
          query(collection(db, 'registered_shops'), where('email', '==', firebaseUser.email.trim()))
        );
      }

      if (!shopSnap.empty) {
        const shopDoc = shopSnap.docs[0];
        const normalized = normalizeShop(shopDoc.id, shopDoc.data() as Record<string, unknown>);
        shopName = normalized.shopName;
        shopId = normalized.id;
        // A role saved by Head Office beats guessing from the email address
        const raw = shopDoc.data() as Record<string, unknown>;
        if (raw.role || raw.isCashier !== undefined) isCashier = Boolean(normalized.isCashier);
        mustChangePassword = raw.mustChangePassword === true;
      } else if (looksLikeAdmin) {
        // Old Head Office login that is not in the shop list
        isAdmin = true;
      }
    } catch (err) {
      console.warn("Shop profile lookup warning:", err);
    }
  }

  const role = isAdmin ? 'admin' : isCashier ? 'cashier' : 'shop';
  return {
    uid: firebaseUser.uid,
    email: firebaseUser.email,
    displayName: firebaseUser.displayName || shopName || (isAdmin ? 'HQ Administrator' : isCashier ? 'POS Cashier' : 'Branch Staff'),
    role,
    shopName,
    shopId,
    mustChangePassword,
  };
}

/**
 * Changes the signed-in user's password. Firebase asks for the current password again first.
 * Clears the shop's "must change password" flag when that applies.
 */
/** Checks the signed-in admin's own password again before a delete. Nothing is stored. */
export async function confirmAdminPassword(password: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) throw Object.assign(new Error('Not signed in'), { code: 'auth/no-current-user' });
  await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
}

export async function changeOwnPassword(currentPassword: string, newPassword: string, shopId?: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) throw Object.assign(new Error('Not signed in'), { code: 'auth/no-current-user' });
  await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, currentPassword));
  await updatePassword(user, newPassword);
  if (shopId) {
    try {
      await updateDoc(doc(db, 'registered_shops', shopId), { mustChangePassword: false, passwordChangedAt: new Date().toISOString() });
    } catch (err) {
      // The password itself is changed; the flag is only a reminder
      console.warn('Could not clear the password reminder:', err);
    }
  }
}

/**
 * Creates a Firebase Auth login for a shop or cashier using the secondary Auth instance
 * so the active Head Office Admin session is never interrupted.
 */
export async function createShopAuthAccount(email: string, password: string): Promise<{ created: boolean; note?: string }> {
  try {
    await createUserWithEmailAndPassword(secondaryAuth, email.trim().toLowerCase(), password);
    await signOut(secondaryAuth).catch(() => {});
    return { created: true };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'auth/email-already-in-use') {
      return { created: false, note: 'Login email already exists in Firebase Auth; profile updated.' };
    }
    throw err;
  }
}

export const collections = {
  sales: collection(db, 'sales'),
  inventory: collection(db, 'inventory'),
  registeredShops: collection(db, 'registered_shops'),
  mainShopSales: collection(db, 'main_shop_sales'),
  staffProfiles: collection(db, 'staff_profiles'),
  nicClear: collection(db, 'nic_clear'),
};

export {
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  runTransaction,
  writeBatch,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  sendPasswordResetEmail
};
