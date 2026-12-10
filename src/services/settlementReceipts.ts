import { db, doc, getDoc, setDoc, updateDoc, deleteDoc } from './firebase';
import type { SaleSubmission } from '../types';
import { cleanForFirestore } from '../utils';

const RECEIPTS_COLLECTION = 'settlement_receipts';

export interface DispatchSettlementInput {
  sale: SaleSubmission;
  settledAmount: number;
  settlementReference: string;
  receiptDataUrl?: string | null;
  receiptSizeKb?: number;
  removeExistingReceipt?: boolean;
  settledBy?: string;
}

/**
 * Dispatches HQ settlement amount + optional compressed receipt photo / bank reference
 * to the branch, placing the file into `Payment Sent` until the branch confirms receipt.
 */
export async function dispatchSettlementProof(input: DispatchSettlementInput): Promise<void> {
  const {
    sale,
    settledAmount,
    settlementReference,
    receiptDataUrl,
    receiptSizeKb,
    removeExistingReceipt = false,
    settledBy = 'Head Office Admin',
  } = input;

  const nowIso = new Date().toISOString();
  let inlineImageFallback: string | null = null;
  let hasReceiptPhoto = Boolean(sale.hasReceiptPhoto && !removeExistingReceipt);
  let resolvedSizeKb = removeExistingReceipt ? null : (sale.receiptSizeKb ?? null);

  if (removeExistingReceipt) {
    try {
      await deleteDoc(doc(db, RECEIPTS_COLLECTION, sale.id));
    } catch {
      // Ignore if sidecar receipt doc does not exist
    }
    hasReceiptPhoto = false;
    resolvedSizeKb = null;
  }

  if (receiptDataUrl) {
    hasReceiptPhoto = true;
    resolvedSizeKb = receiptSizeKb ?? Math.max(1, Math.round((receiptDataUrl.length * 3) / 4 / 1024));
    try {
      await setDoc(doc(db, RECEIPTS_COLLECTION, sale.id), {
        saleId: sale.id,
        shopName: sale.shopName,
        imei: sale.imei,
        imageData: receiptDataUrl,
        sizeKb: resolvedSizeKb,
        updatedAt: nowIso,
      });
    } catch {
      // Fallback onto the sales doc directly if sidecar collection is restricted by rules
      inlineImageFallback = receiptDataUrl;
    }
  }

  const preserveCompleted = sale.workflowStage === 'completed' || sale.branchConfirmed;
  const completedAt = preserveCompleted ? (sale.completedAt || Date.now()) : null;

  await updateDoc(
    doc(db, 'sales', sale.id),
    cleanForFirestore({
      status: preserveCompleted ? 'Completed' : 'Payment Sent',
      paymentStatus: 'Paid',
      settledAmount,
      settlementReference: settlementReference.trim(),
      fintrexPayment: settlementReference.trim(),
      hasReceiptPhoto,
      receiptSizeKb: resolvedSizeKb,
      receiptImageData: inlineImageFallback ?? (removeExistingReceipt ? null : sale.receiptImageData ?? null),
      settledAt: sale.settledAt || nowIso,
      settledBy,
      branchConfirmed: preserveCompleted ? true : false,
      completedAt,
      autoDeleteAt: null,
    })
  );
}

/**
 * Marks a `Payment Sent` file as received by the Branch, transitioning it to `Completed`.
 * Completed files are kept: they are part of the profit history.
 */
export async function confirmSettlementByBranch(saleId: string): Promise<void> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  await updateDoc(
    doc(db, 'sales', saleId),
    cleanForFirestore({
      status: 'Completed',
      paymentStatus: 'Paid',
      branchConfirmed: true,
      branchConfirmedAt: nowIso,
      completedAt: nowMs,
      autoDeleteAt: null,
    })
  );
}

/**
 * Loads the uploaded receipt image lazily from the `settlement_receipts` collection
 * or falls back to inline `receiptImageData`.
 */
export async function loadSettlementReceiptImage(sale: SaleSubmission): Promise<string | null> {
  if (sale.receiptImageData) {
    return sale.receiptImageData;
  }
  if (!sale.hasReceiptPhoto) {
    return null;
  }
  try {
    const snap = await getDoc(doc(db, RECEIPTS_COLLECTION, sale.id));
    if (snap.exists()) {
      const data = snap.data() as { imageData?: string };
      return data.imageData || null;
    }
  } catch (err) {
    console.warn('Could not load settlement receipt doc:', err);
  }
  return null;
}

/**
 * Resets a settled/sent submission back to Pending and removes attached slip receipts.
 */
export async function resetSettlementAndReceipt(saleId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, RECEIPTS_COLLECTION, saleId));
  } catch {
    // Ignore missing sidecar receipt
  }
  await updateDoc(doc(db, 'sales', saleId), {
    status: 'New',
    paymentStatus: 'Pending',
    settledAt: null,
    settledBy: null,
    settledAmount: null,
    settlementReference: null,
    fintrexPayment: null,
    hasReceiptPhoto: false,
    receiptSizeKb: null,
    receiptImageData: null,
    branchConfirmed: false,
    branchConfirmedAt: null,
    completedAt: null,
    autoDeleteAt: null,
  });
}
