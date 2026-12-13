import React, { useState, useEffect, useMemo } from 'react';
import { useT } from '../../i18n';
import { 
  Building2, 
  PlusCircle, 
  AlertCircle, 
  Barcode, 
  Search
} from 'lucide-react';
import { db, collection, doc, runTransaction, updateDoc } from '../../services/firebase';
import { useBranchSales, useInventory, useShops, useStaffProfiles } from '../../services/liveData';
import { companyCommissionPercent, companyOwnStockFeePercent, useFinanceCompanies } from '../../services/financeCompanies';
import type { SaleSubmission, RegisteredShop } from '../../types';
import {
  formatLKR,
  formatDateTime,
  playSound,
  doesInventoryMatchShop,
  cleanForFirestore,
  DEFAULT_HO_PROFIT_PERCENT,
  DEFAULT_SHOP_OWN_HO_CUT_PERCENT,
  calculateBranchLoanFinancials,
  calculateShopLedgerSummary,
  cashSaleDue,
  expectedFinancials,
  financialsToFields,
  getSaleEffectiveSettlement,
  getStockSource,
  isCashSaleSubmission,
  isSoldStatus,
  monthlyActivations,
  normalizeSaleSubmission,
  saleBalance,
  type StockSource,
  roundCurrency
} from '../../utils';
import { CameraScannerModal } from '../common/CameraScannerModal';
import { SettlementProofModal } from '../common/SettlementProofModal';
import { SaleStatusBadge } from '../common/SaleStatusBadge';
import { BranchInvoiceModal } from './BranchInvoice';
import { localDateStr, useToday } from '../../utils/dates';
import { DEFAULT_LESI_PAY_PERCENT, LESI_PAY, isCompanyStock, isLesiPay } from '../../utils/profit';

interface BranchDashboardProps {
  currentShopName?: string;
  currentUserEmail?: string;
  isHeadOfficeAdminView?: boolean;
}

/** Who supplies the phone for a finance plan: Lesi Pay phones come from Dialog. */
const supplierName = (plan?: string) => (isLesiPay(plan) ? 'Dialog (Lesi Pay)' : String(plan || '').trim() || 'finance company');

export const BranchDashboard: React.FC<BranchDashboardProps> = ({
  currentShopName = 'Methmi Mobile - Serunuwara',
  currentUserEmail,
  isHeadOfficeAdminView = false,
}) => {
  const t = useT();
  const [activeShopName, setActiveShopName] = useState(currentShopName);
  const shops = useShops();
  const allSales = useBranchSales(shops);
  const allInventory = useInventory();
  const staffProfiles = useStaffProfiles();
  const companies = useFinanceCompanies();
  const today = useToday();

  // Submissions Filter
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'payment_sent' | 'paid' | 'correction_requested'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [branchVerifyTarget, setBranchVerifyTarget] = useState<{
    sale: SaleSubmission;
    expectedSettlement: number;
  } | null>(null);

  // New Submission Form
  const [showNewEntry, setShowNewEntry] = useState(false);
  const [loanType, setLoanType] = useState<'Dialog Lesi Pay' | 'Fintrex' | 'Pure Loan' | 'Cash Sale'>('Dialog Lesi Pay');
  const [customerName, setCustomerName] = useState('');
  const [customerNic, setCustomerNic] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [imei, setImei] = useState('');
  const [imei2, setImei2] = useState('');
  const [model, setModel] = useState('');
  const [storage, setStorage] = useState('4+128GB');
  const [mrp, setMrp] = useState<number>(0);
  const [downPayment, setDownPayment] = useState<number>(0);
  const [docFee, setDocFee] = useState<number>(0);
  const [cashCommission, setCashCommission] = useState<number>(0);
  const [spNumber, setSpNumber] = useState('');
  const [tenureMonths, setTenureMonths] = useState<number>(0);
  const [monthlyRental, setMonthlyRental] = useState<number>(0);
  const [typedDate, setTypedDate] = useState<string>('');
  const originalDate = typedDate || today;
  const [enteredBy, setEnteredBy] = useState(() => {
    try {
      return localStorage.getItem('methmi_last_branch_staff') || '';
    } catch {
      return '';
    }
  });
  const [chosenSource, setChosenSource] = useState<StockSource | null>(null);
  const [invoiceSale, setInvoiceSale] = useState<SaleSubmission | null>(null);
  const printAfterSaveRef = React.useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isScannerOpen, setIsScannerOpen] = useState(false);

  // Correction Modal State
  const [correctingSale, setCorrectingSale] = useState<SaleSubmission | null>(null);
  const [correctionCustomerName, setCorrectionCustomerName] = useState('');
  const [correctionNic, setCorrectionNic] = useState('');
  const [correctionPhone, setCorrectionPhone] = useState('');
  const [correctionImei, setCorrectionImei] = useState('');
  const [correctionModel, setCorrectionModel] = useState('');
  const [correctionMrp, setCorrectionMrp] = useState<number>(0);
  const [correctionDownPayment, setCorrectionDownPayment] = useState<number>(0);
  const [correctionDocFee, setCorrectionDocFee] = useState<number>(0);
  // The rest of the sale form, so a sent-back sale can be fixed in full (SP number, months, monthly rental...)
  const [correctionExtra, setCorrectionExtra] = useState({ storage: '', spNumber: '', tenureMonths: 0, monthlyRental: 0, enteredBy: '' });
  const setExtra = (patch: Partial<typeof correctionExtra>) => setCorrectionExtra((prev) => ({ ...prev, ...patch }));
  const [isResubmitting, setIsResubmitting] = useState(false);

  // Active Shop Details
  const activeShop = useMemo(() => {
    const emailLow = (currentUserEmail || '').toLowerCase();
    return shops.find(s =>
      (!isHeadOfficeAdminView && emailLow && s.email.toLowerCase() === emailLow) ||
      s.shopName.toLowerCase() === activeShopName.toLowerCase()
    );
  }, [shops, activeShopName, currentUserEmail, isHeadOfficeAdminView]);

  const isOwnBranch = activeShop?.ownership === 'own';
  const hoProfitPct = activeShop?.hoPercent ?? DEFAULT_HO_PROFIT_PERCENT;
  const shopOwnCutPct = activeShop?.shopOwnPercent ?? activeShop?.profitPercentage ?? DEFAULT_SHOP_OWN_HO_CUT_PERCENT;
  const lesiProfitPct = activeShop?.lesiPercent ?? hoProfitPct;

  // Keep the selected shop valid once the shop list arrives
  useEffect(() => {
    if (shops.length === 0) return;
    if (isHeadOfficeAdminView) {
      if (!shops.some((s) => s.shopName.toLowerCase() === activeShopName.toLowerCase())) {
        setActiveShopName((shops.find((s) => !s.isCashier) || shops[0]).shopName);
      }
    } else if (currentUserEmail) {
      const matched = shops.find((s) => s.email.toLowerCase() === currentUserEmail.toLowerCase());
      if (matched && matched.shopName !== activeShopName) setActiveShopName(matched.shopName);
    }
  }, [shops, activeShopName, isHeadOfficeAdminView, currentUserEmail]);

  const submissions = useMemo(() => {
    const activeEmail = (activeShop?.email || (!isHeadOfficeAdminView ? currentUserEmail : '') || '').toLowerCase();
    const activeLow = activeShopName.toLowerCase();
    return allSales.filter(s => {
      if (activeEmail && s.shopId.toLowerCase() === activeEmail) return true;
      return s.shopName.toLowerCase() === activeLow;
    });
  }, [allSales, activeShop, activeShopName, currentUserEmail, isHeadOfficeAdminView]);

  const branchStock = useMemo(() => {
    const targetShop: RegisteredShop = activeShop || {
      id: '',
      shopName: activeShopName,
      ownerName: '',
      email: (!isHeadOfficeAdminView ? currentUserEmail : '') || '',
      phone: '',
      profitPercentage: DEFAULT_SHOP_OWN_HO_CUT_PERCENT,
      loanCommission: DEFAULT_SHOP_OWN_HO_CUT_PERCENT,
      ownership: 'partner',
      ownershipSet: false,
      status: 'active',
      createdAt: '',
    };
    // Every shop (our branches and partners) sees only the phones the main shop transferred to it
    return allInventory.filter(item => doesInventoryMatchShop(item, targetShop, shops));
  }, [allInventory, shops, activeShop, activeShopName, currentUserEmail, isHeadOfficeAdminView]);
  const [stockSearch, setStockSearch] = useState('');

  // The IMEI fills the form only from phones transferred to this shop
  const matchedInventoryItem = useMemo(() => {
    const clean = imei.trim();
    if (!clean) return undefined;
    return branchStock.find(
      (i) =>
        (i.imei === clean || i.imei2 === clean) &&
        !String(i.status || '').toLowerCase().includes('sold')
    );
  }, [branchStock, imei]);

  // Our phone that is still somewhere else (main shop or another shop): it cannot be sold here
  const notTransferredItem = useMemo(() => {
    const clean = imei.trim();
    if (!clean || matchedInventoryItem) return undefined;
    return allInventory.find(
      (i) =>
        (i.imei === clean || i.imei2 === clean) &&
        !String(i.status || '').toLowerCase().includes('sold')
    );
  }, [allInventory, imei, matchedInventoryItem]);

  const alreadySoldInventoryItem = useMemo(() => {
    const clean = imei.trim();
    if (!clean || matchedInventoryItem) return undefined;
    return allInventory.find(
      (i) =>
        (i.imei === clean || i.imei2 === clean) &&
        String(i.status || '').toLowerCase().includes('sold')
    );
  }, [allInventory, imei, matchedInventoryItem]);

  // Our stock when the IMEI is in inventory; a Lesi Pay phone comes from Dialog; otherwise the shop's own.
  // Everything in our own branch is our stock.
  const stockSource: StockSource = matchedInventoryItem
    ? isCompanyStock(matchedInventoryItem)
      ? 'Company'
      : 'HO'
    : chosenSource === 'Shop' && isOwnBranch
    ? 'HO'
    : chosenSource ?? (isOwnBranch ? 'HO' : 'Shop');
  const loanCommissionPct = stockSource === 'Company' ? lesiProfitPct : hoProfitPct;

  // Live financial preview for the submission form
  const liveLoanPreview = useMemo(() => {
    return calculateBranchLoanFinancials({
      mrp,
      downPayment,
      docFee,
      stockSource,
      hoPercent: loanCommissionPct,
      shopOwnPercent: shopOwnCutPct,
    });
  }, [mrp, downPayment, docFee, stockSource, loanCommissionPct, shopOwnCutPct]);

  // Handle IMEI lookup for submission (checks all unsold Head Office inventory)
  const handleImeiScan = (scanned: string) => {
    const clean = scanned.trim();
    setImei(clean);
    if (!clean) return;
    const stockItem =
      branchStock.find(
        (i) =>
          (i.imei === clean || i.imei2 === clean) &&
          !String(i.status || '').toLowerCase().includes('sold')
      );
    if (stockItem) {
      // Lesi Pay stock has no price yet: the shop types it from the activation
      if (isCompanyStock(stockItem) && !isLesiPay(loanType)) setLoanType(LESI_PAY);
      setModel(stockItem.model);
      setStorage(stockItem.storage || '4+128GB');
      const stockMrp = stockItem.mrp || 0;
      setMrp(stockMrp);
      if (loanType === 'Cash Sale') {
        setCashCommission(roundCurrency(stockMrp * (hoProfitPct / 100)));
      }
      playSound('beep');
    }
  };

  // Our own branches pick from the Staff list (monthly targets); a partner types their own staff
  const ourStaffNames = useMemo(
    () => Array.from(new Set(staffProfiles.filter((p) => p.active !== false).map((p) => p.name.trim()).filter(Boolean))).sort(),
    [staffProfiles]
  );
  const staffSuggestions = useMemo(() => {
    const names = new Set<string>();
    submissions.forEach((s) => s.enteredBy && names.add(s.enteredBy));
    return Array.from(names).sort();
  }, [submissions]);
  const pickFromStaffList = isOwnBranch && ourStaffNames.length > 0;

  // Balance between this shop and the main shop
  const settlement = useMemo(() => {
    return calculateShopLedgerSummary(submissions, activeShop);
  }, [submissions, activeShop]);

  // Finance activations this month (Lesi Pay, Fintrex, ...)
  const thisMonth = today.slice(0, 7);
  const activations = useMemo(() => monthlyActivations(submissions, thisMonth), [submissions, thisMonth]);
  const activationTotal = activations.reduce((n, a) => n + a.count, 0);

  const awaitingBranchConfirmCount = useMemo(
    () => submissions.filter(s => s.workflowStage === 'payment_sent').length,
    [submissions]
  );

  // Bring a pending sale in line with the shop's current commission
  const handleRecalculatePendingSale = async (sale: SaleSubmission) => {
    const fin = expectedFinancials(sale, activeShop);
    const question = t('Update the amount for {0}? Now: {1}. New: {2}.', sale.customerName, formatLKR(sale.settlement ?? 0), formatLKR(fin.settlement));
    if (!window.confirm(question)) return;
    try {
      await updateDoc(doc(db, 'sales', sale.id), cleanForFirestore(financialsToFields(fin)));
      playSound('success');
    } catch (err) {
      alert(t('Could not save: {0}', String(err)));
    }
  };

  // Submit New Sale (writing both legacy and modern fields)
  const handleSubmitEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const needsImei = stockSource !== 'Company' || loanType === 'Cash Sale';
    if ((needsImei && !imei.trim()) || !customerName.trim() || !model.trim() || !mrp) {
      alert(t('Please fill in the customer name, model, IMEI and price.'));
      return;
    }
    if (alreadySoldInventoryItem) {
      alert(t('IMEI {0} is already sold.', imei.trim()));
      return;
    }
    if (notTransferredItem) {
      alert(t('This phone has not been transferred to your shop. Ask the main shop to transfer it first.'));
      return;
    }
    const earlier = imei.trim() && allSales.find((s) => s.imei === imei.trim() && s.status !== 'rejected');
    if (earlier && !window.confirm(t('IMEI {0} is already on another sale. Send it anyway?', imei.trim()))) return;

    setIsSubmitting(true);
    try {
      const now = new Date();
      const nowMs = Date.now();
      const matchedStock = matchedInventoryItem;
      const isCash = loanType === 'Cash Sale';

      const loanFinancials = calculateBranchLoanFinancials({
        mrp,
        downPayment: isCash ? 0 : downPayment,
        docFee: isCash ? 0 : docFee,
        stockSource,
        hoPercent: loanCommissionPct,
        shopOwnPercent: shopOwnCutPct,
      });

      const resolvedCashComm = isCash ? roundCurrency(cashCommission) : 0;
      const resolvedHeadOfficeDue = isCash ? roundCurrency(Math.max(0, mrp - resolvedCashComm)) : 0;

      const newSubmissionPayload = cleanForFirestore({
        shopId: activeShop?.email || currentUserEmail || activeShop?.id || activeShopName,
        shopName: activeShopName,
        customerName: customerName.trim(),
        name: customerName.trim(),
        customerNic: customerNic.trim(),
        nic: customerNic.trim(),
        customerPhone: customerPhone.trim(),
        phone: customerPhone.trim(),
        model: model.trim(),
        storage: storage.trim(),
        imei: imei.trim(),
        imei2: imei2.trim(),
        loanType: loanType,
        saleType: isCash ? 'Cash Sale' : 'Loan',
        loanAmount: isCash ? 0 : loanFinancials.loanAmount,
        mrp: mrp,
        downPayment: isCash ? 0 : downPayment,
        docFee: isCash ? 0 : docFee,
        document: isCash ? 0 : docFee,
        settlement: isCash ? 0 : loanFinancials.settlement,
        hoCut: isCash ? resolvedHeadOfficeDue : loanFinancials.hoCut,
        hoPercent: loanCommissionPct,
        shopOwnPercent: shopOwnCutPct,
        calculationVersion: 'v3_shop_type',
        ...(isCash
          ? {
              cashSalePrice: mrp,
              shopCommission: resolvedCashComm,
              headOfficeDue: resolvedHeadOfficeDue,
            }
          : {}),
        stockSource,
        // Saved with the sale so the profit survives even if the stock list is cleared later
        buyPrice: matchedStock?.buyPrice || null,
        companyCommissionPercent:
          stockSource === 'Company'
            ? companyCommissionPercent(companies, loanType) || (isLesiPay(loanType) ? DEFAULT_LESI_PAY_PERCENT : 0)
            : undefined,
        enteredBy: enteredBy.trim(),
        // Our phone on Lesi Pay: Dialog keeps a % of MRP and pays us the rest later
        ...(isLesiPay(loanType) && stockSource === 'HO'
          ? { companyDueReceived: false, companyFeePercent: companyOwnStockFeePercent(companies, loanType) }
          : {}),
        // Only our own branch staff are on our fee list; a partner pays their own staff
        staffName: isOwnBranch ? enteredBy.trim() || undefined : undefined,
        inventoryDocId: matchedStock?.id || null,
        spNumber: spNumber.trim(),
        ...(!isCash && tenureMonths > 0 ? { tenureMonths } : {}),
        // Warranty from the stock item (12 months when it is not one of our stock phones)
        warrantyMonths: matchedStock?.warrantyMonths ?? 12,
        ...(!isCash && monthlyRental > 0 ? { monthlyRental: roundCurrency(monthlyRental) } : {}),
        status: isCash ? 'Cash Payment Pending' : 'New',
        paymentStatus: 'Pending',
        timestamp: nowMs,
        systemDate: now.toISOString(),
        date: originalDate,
        originalDate: originalDate,
        entryDate: localDateStr(now),
      });

      const saleDocRef = doc(collection(db, 'sales'));
      await runTransaction(db, async (tx) => {
        const stockRef = matchedStock ? doc(db, 'inventory', matchedStock.id) : null;
        if (stockRef) {
          const snap = await tx.get(stockRef);
          if (!snap.exists() || isSoldStatus(String(snap.data()?.status || ''))) {
            throw new Error(t('IMEI {0} is already sold.', imei.trim()));
          }
        }
        tx.set(saleDocRef, newSubmissionPayload);
        if (stockRef) {
          tx.update(stockRef, {
            status: isCash ? 'Cash Sold (Pending HO Payment)' : 'Sold',
            soldAt: nowMs,
            soldDate: now.toISOString(),
            salesDocId: saleDocRef.id,
            saleDocId: saleDocRef.id,
            soldByShop: activeShopName,
          });
        }
      });

      try {
        localStorage.setItem('methmi_last_branch_staff', enteredBy.trim());
      } catch {
        // Not saved on this device; the list still has the name
      }
      playSound('success');
      if (printAfterSaveRef.current) {
        setInvoiceSale(normalizeSaleSubmission(saleDocRef.id, newSubmissionPayload as Record<string, unknown>));
      } else {
        alert(t('Sale sent to the main shop.'));
      }

      setShowNewEntry(false);
      setCustomerName('');
      setCustomerNic('');
      setCustomerPhone('');
      setImei('');
      setImei2('');
      setModel('');
      setMrp(0);
      setDownPayment(0);
      setDocFee(0);
      setTenureMonths(0);
      setMonthlyRental(0);
      setCashCommission(0);
      setSpNumber('');
      setTypedDate('');
      setChosenSource(null);
    } catch (err: unknown) {
      alert(t('The sale was not saved: {0}', err instanceof Error ? err.message : String(err)));
    } finally {
      setIsSubmitting(false);
    }
  };

  const openCorrection = (sale: SaleSubmission) => {
    setCorrectingSale(sale);
    setCorrectionCustomerName(sale.customerName);
    setCorrectionNic(sale.customerNic);
    setCorrectionPhone(sale.customerPhone);
    setCorrectionImei(sale.imei);
    setCorrectionModel(sale.model);
    setCorrectionMrp(Number(sale.mrp) || 0);
    setCorrectionDownPayment(Number(sale.downPayment) || 0);
    setCorrectionDocFee(Number(sale.docFee ?? sale.document) || 0);
    setCorrectionExtra({
      storage: sale.storage || '',
      spNumber: sale.spNumber || '',
      tenureMonths: Number(sale.tenureMonths) || 0,
      monthlyRental: Number(sale.monthlyRental) || 0,
      enteredBy: sale.enteredBy || '',
    });
  };

  // Submit Correction
  const handleSaveCorrection = async () => {
    if (!correctingSale) return;
    const sale = correctingSale;
    const isCash = isCashSaleSubmission(sale);
    const newImei = correctionImei.trim();
    const imeiChanged = newImei !== sale.imei;
    const matches = (code: string) => allInventory.find((i) => code && (i.imei === code || i.imei2 === code));
    const oldStock = imeiChanged ? allInventory.find((i) => i.id === sale.inventoryDocId) || matches(sale.imei) : undefined;
    const newStock = imeiChanged ? matches(newImei) : undefined;
    if (newStock && isSoldStatus(newStock.status)) {
      alert(t('IMEI {0} is already sold.', newImei));
      return;
    }

    const edited: SaleSubmission = { ...sale, mrp: correctionMrp, downPayment: correctionDownPayment, docFee: correctionDocFee };
    const source = !imeiChanged ? undefined : newStock ? 'HO' : getStockSource(sale) === 'HO' && !isOwnBranch ? 'Shop' : undefined;
    const money = isCash
      ? {
          mrp: correctionMrp,
          cashSalePrice: correctionMrp,
          headOfficeDue: roundCurrency(Math.max(0, correctionMrp - (Number(sale.shopCommission) || 0))),
        }
      : {
          mrp: correctionMrp,
          downPayment: correctionDownPayment,
          docFee: correctionDocFee,
          document: correctionDocFee,
          ...financialsToFields(expectedFinancials(edited, activeShop, source)),
        };
    const moneyChanged =
      source !== undefined ||
      correctionMrp !== Number(sale.mrp) ||
      correctionDownPayment !== Number(sale.downPayment) ||
      correctionDocFee !== (Number(sale.docFee ?? sale.document) || 0);

    setIsResubmitting(true);
    try {
      await runTransaction(db, async (tx) => {
        const newRef = newStock ? doc(db, 'inventory', newStock.id) : null;
        const oldRef = oldStock ? doc(db, 'inventory', oldStock.id) : null;
        const newSnap = newRef ? await tx.get(newRef) : null;
        const oldSnap = oldRef ? await tx.get(oldRef) : null;
        if (newSnap && (!newSnap.exists() || isSoldStatus(String(newSnap.data()?.status || '')))) {
          throw new Error(t('IMEI {0} is already sold.', newImei));
        }
        tx.update(doc(db, 'sales', sale.id), {
          customerName: correctionCustomerName.trim(),
          name: correctionCustomerName.trim(),
          customerNic: correctionNic.trim(),
          nic: correctionNic.trim(),
          customerPhone: correctionPhone.trim(),
          phone: correctionPhone.trim(),
          model: correctionModel.trim(),
          imei: newImei,
          storage: correctionExtra.storage.trim(),
          spNumber: correctionExtra.spNumber.trim(),
          tenureMonths: !isCash && correctionExtra.tenureMonths > 0 ? correctionExtra.tenureMonths : null,
          monthlyRental: !isCash && correctionExtra.monthlyRental > 0 ? roundCurrency(correctionExtra.monthlyRental) : null,
          ...(correctionExtra.enteredBy.trim()
            ? { enteredBy: correctionExtra.enteredBy.trim(), ...(isOwnBranch ? { staffName: correctionExtra.enteredBy.trim() } : {}) }
            : {}),
          ...(moneyChanged ? money : {}),
          ...(imeiChanged ? { inventoryDocId: newStock?.id || null, buyPrice: newStock?.buyPrice || null } : {}),
          status: isCash ? 'Cash Payment Pending' : 'New',
          paymentStatus: 'Pending',
          correctionReason: null,
        });
        // The wrongly typed phone was never sold, so it goes back to stock
        if (oldRef && oldSnap?.exists()) {
          const data = oldSnap.data() as Record<string, unknown>;
          if ((data.saleDocId || data.salesDocId) === sale.id) {
            tx.update(oldRef, { status: 'Available', soldAt: null, soldDate: null, saleDocId: null, salesDocId: null });
          }
        }
        if (newRef) {
          tx.update(newRef, {
            status: isCash ? 'Cash Sold (Pending HO Payment)' : 'Sold',
            soldAt: Date.now(),
            soldDate: new Date().toISOString(),
            salesDocId: sale.id,
            saleDocId: sale.id,
          });
        }
      });
      playSound('success');
      alert(t('Correction sent to the main shop.'));
      setCorrectingSale(null);
    } catch (err) {
      alert(t('Could not save: {0}', err instanceof Error ? err.message : String(err)));
    } finally {
      setIsResubmitting(false);
    }
  };

  // Filter submissions list
  const filteredSubmissions = useMemo(() => {
    return submissions.filter(s => {
      if (statusFilter === 'payment_sent') {
        if (s.workflowStage !== 'payment_sent') return false;
      } else if (statusFilter !== 'all' && s.status !== statusFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          s.customerName?.toLowerCase().includes(q) ||
          s.customerNic?.toLowerCase().includes(q) ||
          s.imei?.includes(q) ||
          s.spNumber?.toLowerCase().includes(q) ||
          s.model?.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [submissions, statusFilter, searchQuery]);

  return (
    <div className="space-y-6">
      {/* Branch Header & Selector */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-5 glass-panel rounded-3xl">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 bg-red-600 text-white rounded-2xl flex items-center justify-center font-bold shadow-md shadow-red-500/30">
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">{t('Branch Portal')}</div>
            <div className="flex flex-wrap items-center gap-2">
              {isHeadOfficeAdminView ? (
                <select
                  value={activeShopName}
                  onChange={(e) => setActiveShopName(e.target.value)}
                  className="min-w-[200px] text-lg font-bold text-slate-900 bg-transparent border-b border-red-500 pb-0.5 focus:outline-none cursor-pointer"
                >
                  {shops.length === 0 ? (
                    <option value={activeShopName}>{activeShopName}</option>
                  ) : (
                    shops.filter(s => !s.isCashier).map(s => (
                      <option key={s.id} value={s.shopName}>{s.shopName}</option>
                    ))
                  )}
                </select>
              ) : (
                <h1 className="text-lg font-bold text-slate-900">{activeShopName}</h1>
              )}
              <span className="text-xs font-bold px-2.5 py-0.5 bg-slate-100 text-slate-700 rounded-full">
                {isOwnBranch ? t('My own branch') : t('Commission {0}%', hoProfitPct)}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowNewEntry(!showNewEntry)}
          className="flex items-center gap-2 px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition shadow-md shadow-red-600/30"
        >
          <PlusCircle className="w-4 h-4" />
          <span>{showNewEntry ? t('Close form') : t('Add a sale')}</span>
        </button>
      </div>

      {/* Head Office vs Shop Agent Settlement Position Card */}
      <div className="glass-panel p-6 rounded-3xl space-y-4 border border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">{t('Balance with the main shop')}</h2>
            <p className="text-xs text-slate-500">{t('What the main shop owes this shop, and what this shop is holding for the main shop')}</p>
          </div>
          <div className="text-right">
            <span className="text-xs text-slate-400">{t('Total sales value:')}{' '}</span>
            <span className="text-xs font-bold text-slate-800">{formatLKR(settlement.totalLoans)}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-2xl">
            <div className="text-xs text-emerald-800 font-semibold">{t('Main shop still has to pay')}</div>
            <div className="text-lg sm:text-xl font-bold text-emerald-700 mt-1">{formatLKR(settlement.pendingSettlement)}</div>
            <div className="text-[11px] text-emerald-700 mt-0.5">{t('Pending sales only')}</div>
          </div>

          <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-2xl">
            <div className="text-xs text-amber-800 font-semibold">{t('Cash held for the main shop')}</div>
            <div className="text-lg sm:text-xl font-bold text-amber-700 mt-1">{formatLKR(settlement.totalCashHeldByAgent)}</div>
            <div className="text-[10px] text-amber-700 mt-0.5">{t('Down payments {0}, cash sales {1}', formatLKR(settlement.pendingHODpDocTotal), formatLKR(settlement.pendingDirectCashDueToHO))}
            </div>
          </div>

          <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-2xl">
            <div className="text-xs text-blue-800 font-semibold">{t('Already paid by main shop')}</div>
            <div className="text-lg sm:text-xl font-bold text-blue-700 mt-1">{formatLKR(settlement.paidSettlement)}</div>
            <div className="text-[10px] text-blue-600 mt-0.5">{t('Paid sales')}</div>
          </div>

          <div className={`p-4 rounded-2xl border ${
            settlement.netBalancePosition >= 0
              ? 'bg-purple-50/70 border-purple-200 text-purple-900'
              : 'bg-rose-50/70 border-rose-200 text-rose-900'
          }`}>
            <div className="text-xs font-semibold">
              {settlement.netBalancePosition >= 0 ? t('Main shop pays this shop') : t('This shop pays main shop')}
            </div>
            <div className="text-lg sm:text-xl font-bold mt-1">
              {formatLKR(Math.abs(settlement.netBalancePosition))}
            </div>
            <div className="text-[11px] opacity-80 mt-0.5">{t('Final balance')}</div>
          </div>
        </div>
      </div>

      {/* Finance activations this month */}
      <div className="bg-white/80 border border-slate-200 rounded-3xl p-4 sm:p-5 shadow-sm">
        <div className="flex items-baseline justify-between gap-2 mb-3">
          <h3 className="text-sm font-bold text-slate-900">{t('Activations this month ({0})', thisMonth)}</h3>
          <span className="text-xs text-slate-500">{t('{0} in total', activationTotal)}</span>
        </div>
        {activations.length === 0 ? (
          <div className="text-xs text-slate-400">{t('No finance activations yet this month.')}</div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {activations.map((a) => (
              <div key={a.name} className="px-3 py-2 rounded-xl bg-blue-50 border border-blue-200 text-blue-900">
                <div className="text-[11px] font-semibold">{a.name}</div>
                <div className="text-lg font-bold tabular-nums">{a.count}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* New Submission Form Modal / Collapsible */}
      {showNewEntry && (
        <form onSubmit={handleSubmitEntry} className="glass-panel p-6 rounded-3xl space-y-4 animate-fade-in border-2 border-red-500/20">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <PlusCircle className="w-4 h-4 text-red-600" />
              <span>{t('Add a sale')}</span>
            </h3>
            <span className="text-xs text-slate-500 font-mono">{t('Branch: {0}', activeShopName)}</span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('How is it sold? *')}</label>
              <select
                value={loanType}
                onChange={(e) => {
                  const lt = e.target.value as 'Dialog Lesi Pay' | 'Fintrex' | 'Pure Loan' | 'Cash Sale';
                  setLoanType(lt);
                  setChosenSource(null);
                  if (lt === 'Fintrex') {
                    setDocFee(2600);
                  } else if (lt === 'Cash Sale') {
                    setDocFee(0);
                    setDownPayment(0);
                    setCashCommission(roundCurrency(mrp * (hoProfitPct / 100)));
                  } else {
                    setDocFee(0);
                  }
                }}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              >
                <option value="Dialog Lesi Pay">{t('Dialog Lesi Pay')}</option>
                <option value="Fintrex">{t('Fintrex')}</option>
                <option value="Pure Loan">{t('Other loan')}</option>
                <option value="Cash Sale">{t('Cash sale')}</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Sale date *')}</label>
              <input
                type="date"
                required
                value={originalDate}
                onChange={(e) => setTypedDate(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Customer name *')}</label>
              <input
                type="text"
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Nimal Perera"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Customer NIC *')}</label>
              <input
                type="text"
                required
                value={customerNic}
                onChange={(e) => setCustomerNic(e.target.value)}
                placeholder="199512345678"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Customer phone *')}</label>
              <input
                type="tel"
                required
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="0771234567"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Model *')}</label>
              <input
                type="text"
                required
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="HONOR X5C Plus"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Storage')}</label>
              <input
                type="text"
                value={storage}
                onChange={(e) => setStorage(e.target.value)}
                placeholder="4+128GB"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('SP number')}</label>
              <input
                type="text"
                value={spNumber}
                onChange={(e) => setSpNumber(e.target.value)}
                placeholder="SP-098234"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono"
              />
            </div>
          </div>

          {/* IMEI & Pricing */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">
                {stockSource === 'Company' && loanType !== 'Cash Sale' ? t('IMEI (optional)') : t('IMEI *')}
              </label>
              <div className="flex gap-1">
                <input
                  type="text"
                  value={imei}
                  onChange={(e) => handleImeiScan(e.target.value)}
                  placeholder="867555..."
                  className="flex-1 min-w-0 px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono"
                />
                <button
                  type="button"
                  aria-label={t('Scan with camera')}
                  onClick={() => setIsScannerOpen(true)}
                  className="p-2 bg-slate-900 text-white rounded-xl text-xs hover:bg-slate-800"
                >
                  <Barcode className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">
                {loanType === 'Cash Sale' ? t('Selling price (LKR) *') : t('Price (MRP) *')}
              </label>
              <input
                type="number"
                required
                value={mrp || ''}
                onChange={(e) => {
                  const val = parseFloat(e.target.value) || 0;
                  setMrp(val);
                  if (loanType === 'Cash Sale') {
                    setCashCommission(roundCurrency(val * (hoProfitPct / 100)));
                  }
                }}
                placeholder="0.00"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-bold text-red-600"
              />
            </div>

            {loanType === 'Cash Sale' ? (
              <>
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Shop commission (LKR)')}</label>
                  <input
                    type="number"
                    value={cashCommission || ''}
                    onChange={(e) => setCashCommission(parseFloat(e.target.value) || 0)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold text-emerald-700"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Pay to main shop')}</label>
                  <div className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-sm font-bold text-rose-700">
                    {formatLKR(Math.max(0, mrp - cashCommission))}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Down payment (phone only, no document fee)')}</label>
                  <input
                    type="number"
                    value={downPayment || ''}
                    onChange={(e) => setDownPayment(parseFloat(e.target.value) || 0)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Document fee')}</label>
                  <input
                    type="number"
                    value={docFee || ''}
                    onChange={(e) => setDocFee(parseFloat(e.target.value) || 0)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Installment period')}</label>
                  <select
                    value={tenureMonths}
                    onChange={(e) => setTenureMonths(Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
                  >
                    <option value={0}>{t('Choose months')}</option>
                    {[3, 6, 9, 12, 15, 18, 24, 30, 36].map((m) => (
                      <option key={m} value={m}>{t('{0} months', m)}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Monthly installment (from the finance system)')}</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={monthlyRental || ''}
                    onChange={(e) => setMonthlyRental(parseFloat(e.target.value) || 0)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold"
                  />
                </div>
              </>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Sold by (staff name) *')}</label>
              {pickFromStaffList ? (
                <select
                  required
                  value={ourStaffNames.includes(enteredBy) ? enteredBy : ''}
                  onChange={(e) => setEnteredBy(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
                >
                  <option value="">{t('Choose staff member')}</option>
                  {ourStaffNames.map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              ) : (
              <input
                type="text"
                required
                list="branch-staff-names"
                value={enteredBy}
                onChange={(e) => setEnteredBy(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
              />
              )}
              <datalist id="branch-staff-names">
                {staffSuggestions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
            {matchedInventoryItem ? (
              <div>
                <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Whose phone is it?')}</label>
                <div className="w-full px-3 py-2 bg-emerald-50 border border-emerald-300 rounded-xl text-sm font-semibold text-emerald-800">
                  {stockSource === 'Company'
                    ? t('Supplied by {0} (found by IMEI)', supplierName(isLesiPay(matchedInventoryItem.category) ? LESI_PAY : matchedInventoryItem.category || loanType))
                    : t('Head office stock (found by IMEI)')}
                </div>
              </div>
            ) : (
              loanType !== 'Cash Sale' && (
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">{t('Whose phone is it?')}</label>
                  <select
                    value={stockSource}
                    onChange={(e) => setChosenSource(e.target.value as StockSource)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
                  >
                    {isOwnBranch ? (
                      <option value="HO">{t('Our stock (Methmi Mobile)')}</option>
                    ) : (
                      <option value="Shop">{t('Own stock ({0})', activeShopName || t('this shop'))}</option>
                    )}
                    <option value="Company">{t('Supplied by {0}', supplierName(loanType))}</option>
                  </select>
                  <p className="text-[11px] text-slate-500 mt-1">{t('Head office phones fill in by themselves when you type or scan the IMEI.')}</p>
                </div>
              )
            )}

          </div>

          {/* What this sale means for the shop */}
          {alreadySoldInventoryItem ? (
            <div className="p-3.5 rounded-2xl border bg-rose-50 border-rose-300 text-rose-900 text-xs font-bold">{t('IMEI {0} is already sold.', imei)}</div>
          ) : notTransferredItem ? (
            <div className="p-3.5 rounded-2xl border bg-rose-50 border-rose-300 text-rose-900 text-xs font-bold">
              {t('This phone has not been transferred to your shop. Ask the main shop to transfer it first.')}
            </div>
          ) : (
            (matchedInventoryItem || (mrp > 0 && loanType !== 'Cash Sale')) && (
              <div className="p-3.5 rounded-2xl border bg-slate-50 border-slate-200 text-slate-800 text-xs space-y-2">
                {matchedInventoryItem && (
                  <div className="font-bold text-emerald-800">{t('Found in main shop stock: {0} {1} ({2})', matchedInventoryItem.brand, matchedInventoryItem.model, matchedInventoryItem.storage)}</div>
                )}
                {loanType !== 'Cash Sale' && mrp > 0 && (
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div>
                      <div className="text-slate-500">{t('Loan amount')}</div>
                      <div className="font-bold">{formatLKR(liveLoanPreview.loanAmount)}</div>
                    </div>
                    {!isOwnBranch && (
                      <div>
                        <div className="text-slate-500">
                          {stockSource === 'Shop' ? t('Main shop keeps {0}%', shopOwnCutPct) : t('Shop commission {0}%', loanCommissionPct)}
                        </div>
                        <div className="font-bold">{formatLKR(stockSource === 'Shop' ? liveLoanPreview.hoCut : liveLoanPreview.shopProfit)}</div>
                      </div>
                    )}
                    <div>
                      <div className="text-slate-500">{stockSource === 'Shop' ? t('Cash already collected') : t('Cash to hand to main shop')}</div>
                      <div className="font-bold">{formatLKR(downPayment + docFee)}</div>
                    </div>
                    {stockSource === 'Shop' || liveLoanPreview.settlement >= downPayment + docFee ? (
                      <div>
                        <div className="text-slate-500">{t('Main shop pays this shop')}</div>
                        <div className="font-bold text-sm text-emerald-700">
                          {formatLKR(stockSource === 'Shop' ? liveLoanPreview.settlement : liveLoanPreview.settlement - downPayment - docFee)}
                        </div>
                      </div>
                    ) : (
                      <div>
                        <div className="text-slate-500">{t('This shop pays main shop')}</div>
                        <div className="font-bold text-sm text-rose-700">
                          {formatLKR(downPayment + docFee - liveLoanPreview.settlement)}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowNewEntry(false)}
              className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold"
            >{t('Cancel')}</button>
            <button
              type="submit"
              disabled={isSubmitting}
              onClick={() => (printAfterSaveRef.current = true)}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold shadow-md transition disabled:opacity-50"
            >
              {t('Send & print invoice')}
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              onClick={() => (printAfterSaveRef.current = false)}
              className="px-6 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold shadow-md transition disabled:opacity-50"
            >
              {isSubmitting ? t('Sending...') : t('Send to main shop')}
            </button>
          </div>
        </form>
      )}

      {/* My Head Office Allocated Stock */}
      <div className="glass-panel p-6 rounded-3xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {t('Phones in this shop ({0})', branchStock.filter(i => !isSoldStatus(i.status)).length)}
            </h3>
            <p className="text-xs text-slate-500">
              {t('Sent by the main shop. Press Sell to fill in the form.')}
            </p>
          </div>
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={stockSearch}
              onChange={(e) => setStockSearch(e.target.value)}
              placeholder={t('Search model or IMEI...')}
              className="pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none"
            />
          </div>
        </div>

        {branchStock.filter(i => !isSoldStatus(i.status)).length === 0 ? (
          <div className="text-center py-6 text-xs text-slate-400">{t('No phones from the main shop here right now.')}</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-72 overflow-y-auto pr-1">
            {branchStock
              .filter((i) => !isSoldStatus(i.status))
              .filter((i) => {
                const q = stockSearch.trim().toLowerCase();
                return !q || `${i.brand} ${i.model} ${i.imei} ${i.imei2 || ''}`.toLowerCase().includes(q);
              })
              .map(item => {
              const isReady = item.status === 'Allocated' || item.status === 'Available';
              return (
                <div key={item.id} className="p-3 bg-white/80 border border-slate-200 rounded-xl flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{item.brand} {item.model} ({item.storage})</div>
                    <div className="font-mono text-[11px] text-slate-500">{t('IMEI: {0}', item.imei)}</div>
                    <div className="text-[11px] font-semibold text-red-600">{isCompanyStock(item) ? t('Lesi Pay: price at sale') : formatLKR(item.mrp)}</div>
                    <div className={`text-[10px] font-bold ${isCompanyStock(item) ? 'text-blue-700' : 'text-emerald-700'}`}>
                      {isCompanyStock(item) ? t('From Dialog Lesi Pay') : t('Our stock')}
                    </div>
                  </div>
                  {isReady ? (
                    <button
                      type="button"
                      onClick={() => {
                        handleImeiScan(item.imei);
                        setShowNewEntry(true);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="px-2.5 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-[11px] font-bold shrink-0 transition"
                    >{t('Sell')}</button>
                  ) : (
                    <span className="px-2 py-0.5 bg-slate-100 text-slate-500 rounded-full text-[10px] font-bold shrink-0">
                      {item.status}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Submissions List with Two-Way Correction */}
      <div className="glass-panel p-6 rounded-3xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">{t('Sales from this shop ({0})', submissions.length)}</h3>
            <p className="text-xs text-slate-500">{t('See which are paid, waiting, or need a correction')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('Search sales...')}
                className="pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              {(['all', 'pending', 'payment_sent', 'paid', 'correction_requested'] as const).map(st => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg capitalize transition ${
                    statusFilter === st ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {st === 'payment_sent' ? t('To confirm ({0})', awaitingBranchConfirmCount) : st === 'paid' ? t('Paid') : st === 'correction_requested' ? t('Needs correction') : st === 'pending' ? t('Pending') : t('All')}
                </button>
              ))}
            </div>
          </div>
        </div>

        {awaitingBranchConfirmCount > 0 && statusFilter !== 'payment_sent' && (
          <div className="p-3 bg-blue-50 border border-blue-200 rounded-2xl flex flex-wrap items-center justify-between gap-2 text-xs text-blue-900">
            <span className="font-semibold">
              {t('{0} payments were sent by the main shop. Check the bank slip and confirm you received them.', awaitingBranchConfirmCount)}</span>
            <button
              type="button"
              onClick={() => setStatusFilter('payment_sent')}
              className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-bold transition"
            >{t('Check and confirm')}</button>
          </div>
        )}

        {/* Submissions Table */}
        <div className="border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100 text-xs bg-white/70">
          <div className="hidden md:flex bg-slate-50/80 p-3 items-center justify-between font-bold text-slate-700">
            <span className="w-32">{t('Date')}</span>
            <span className="flex-1 px-4">{t('Customer')}</span>
            <span className="w-48">{t('Amounts')}</span>
            <span className="w-32 text-center">{t('Status')}</span>
            <span className="w-28 text-right">{t('Actions')}</span>
          </div>

          {filteredSubmissions.length === 0 ? (
            <div className="p-8 text-center text-slate-400">{t('No sales found.')}</div>
          ) : (
            filteredSubmissions.map(sale => {
              const isCash = isCashSaleSubmission(sale);
              const source = getStockSource(sale);
              const docCharge = Number(sale.docFee ?? sale.document) || 0;
              const effectiveSettlement = getSaleEffectiveSettlement(sale, activeShop);
              const expected = expectedFinancials(sale, activeShop);
              const needsUpdate =
                !isCash && sale.status === 'pending' && Math.abs(effectiveSettlement - expected.settlement) > 1;

              return (
              <div
                key={sale.id}
                onClick={() => {
                  if (sale.status === 'paid' || sale.hasReceiptPhoto || sale.settlementReference) {
                    setBranchVerifyTarget({ sale, expectedSettlement: effectiveSettlement });
                  }
                }}
                className={`p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 hover:bg-slate-50 transition ${
                  sale.status === 'paid' || sale.hasReceiptPhoto || sale.settlementReference ? 'cursor-pointer' : ''
                }`}
              >
                <div className="w-full md:w-32 space-y-0.5">
                  <div className="font-semibold text-slate-900">{sale.originalDate || '-'}</div>
                  <div className="text-[10px] text-slate-400">{t('Entered {0}', formatDateTime(sale.systemDate))}</div>
                </div>

                <div className="flex-1 md:px-4 space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-slate-900">{sale.customerName}</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                      {isCash ? t('Cash sale') : source === 'HO' ? t('Main shop stock') : source === 'Company' ? t('Lesi Pay phone') : t("Shop's own stock")}
                    </span>
                    {sale.hasReceiptPhoto && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800">{t('Bank slip')}</span>
                    )}
                  </div>
                  <div className="text-slate-500 font-mono text-[11px] break-all">{t('NIC: {0} • Tel: {1}', sale.customerNic || '-', sale.customerPhone || '-')}
                  </div>
                  <div className="text-[11px] font-semibold text-slate-700 break-words">
                    {sale.model} &bull; <span className="font-mono text-slate-500">{t('IMEI: {0}', sale.imei)}</span>
                  </div>
                  {sale.enteredBy && <div className="text-[11px] text-slate-500">{t('Sold by {0}', sale.enteredBy)}</div>}
                  {(sale.tenureMonths || sale.monthlyRental) ? (
                    <div className="text-[11px] text-blue-700 font-semibold">{t('{0} months installment: {1} a month', sale.tenureMonths || '-', formatLKR(sale.monthlyRental || 0))}</div>
                  ) : null}
                  {sale.settlementReference && (
                    <div className="text-[10px] text-blue-700 font-medium truncate">{t('Payment ref: {0}', sale.settlementReference)}
                    </div>
                  )}
                  {sale.correctionReason && (
                    <div className="mt-1 p-1.5 bg-red-50 border border-red-200 rounded-md text-red-700 font-semibold text-[11px] flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{t('Main shop says: {0}', sale.correctionReason)}</span>
                    </div>
                  )}
                </div>

                <div className="w-full md:w-48 space-y-0.5">
                  <div className="font-bold text-slate-900">{t('MRP: {0}', formatLKR(sale.mrp))}</div>
                  {isCash ? (
                    <>
                      <div className="text-[11px] text-rose-700 font-semibold">{t('Pay to main shop: {0}', formatLKR(cashSaleDue(sale)))}</div>
                      {!isOwnBranch && <div className="text-[11px] text-emerald-700">{t('Commission {0}', formatLKR(sale.shopCommission || 0))}</div>}
                    </>
                  ) : (
                    (() => {
                      const bal = saleBalance(sale, sale.settledAmount ?? effectiveSettlement);
                      const ours = getStockSource(sale) !== 'Shop';
                      return (
                        <>
                          {(sale.downPayment > 0 || docCharge > 0) && (
                            <div className="text-[11px] text-slate-500">{t('Collected (down payment + doc fee): {0}', formatLKR(bal.collected))}</div>
                          )}
                          {ours && !isOwnBranch && (
                            <div className="text-[11px] text-slate-500">{t('Shop commission: {0}', formatLKR(bal.shopShare))}</div>
                          )}
                          {bal.toMainShop > 0 ? (
                            <div className="text-[11px] text-rose-700 font-bold">{t('Pay to main shop: {0}', formatLKR(bal.toMainShop))}</div>
                          ) : (
                            <div className="text-[11px] text-emerald-700 font-bold">{t('Main shop pays: {0}', formatLKR(bal.toShop))}</div>
                          )}
                        </>
                      );
                    })()
                  )}
                </div>

                <div className="flex md:block items-center justify-between w-full md:w-32 md:text-center space-y-0.5 pt-1 md:pt-0 border-t md:border-t-0 border-slate-100">
                  <SaleStatusBadge sale={sale} />
                </div>

                <div className="w-full md:w-28 text-right space-y-1" onClick={(e) => e.stopPropagation()}>
                  {sale.workflowStage === 'payment_sent' ? (
                    <button
                      type="button"
                      onClick={() => setBranchVerifyTarget({ sale, expectedSettlement: effectiveSettlement })}
                      className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-bold transition shadow-xs"
                    >{t('Check and confirm')}</button>
                  ) : sale.status === 'correction_requested' ? (
                    <button
                      type="button"
                      onClick={() => openCorrection(sale)}
                      className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white rounded-md text-[11px] font-bold transition shadow-xs"
                    >{t('Correct it')}</button>
                  ) : needsUpdate ? (
                    <button
                      type="button"
                      onClick={() => handleRecalculatePendingSale(sale)}
                      className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-md text-[10px] font-bold transition shadow-xs"
                      title={t('New amount: {0}', formatLKR(expected.settlement))}
                    >{t('Update amount')}</button>
                  ) : sale.status === 'paid' && (sale.hasReceiptPhoto || sale.settlementReference) ? (
                    <button
                      type="button"
                      onClick={() => setBranchVerifyTarget({ sale, expectedSettlement: effectiveSettlement })}
                      className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-md text-[11px] font-bold transition"
                    >{t('View slip')}</button>
                  ) : (
                    null
                  )}
                  {sale.status !== 'rejected' && (
                    <button
                      type="button"
                      onClick={() => setInvoiceSale(sale)}
                      className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-md text-[11px] font-bold transition"
                    >{t('Invoice')}</button>
                  )}
                </div>
              </div>
              );
            })
          )}
        </div>
      </div>

      {invoiceSale && (
        <BranchInvoiceModal
          sale={invoiceSale}
          shop={shops.find((s) => s.shopName.toLowerCase() === String(invoiceSale.shopName || '').toLowerCase()) || activeShop}
          onClose={() => setInvoiceSale(null)}
        />
      )}

      {/* Two-Way Correction Modal */}
      {correctingSale && (
        <div className="fixed inset-0 z-[60] flex items-start sm:items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white rounded-3xl p-6 max-w-2xl w-full space-y-4 shadow-2xl border border-slate-200 my-auto">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <AlertCircle className="w-5 h-5 text-red-600" />
              <h3 className="text-base font-bold text-slate-900">{t('Correct this sale')}</h3>
              <span className="ml-auto text-[11px] font-semibold text-slate-500">{correctingSale.loanType}</span>
            </div>

            {correctingSale.correctionReason && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 font-medium">
                {t('Main shop says: {0}', correctingSale.correctionReason)}
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-slate-600 block mb-1 font-semibold">{t('Customer name')}</label>
                <input
                  type="text"
                  value={correctionCustomerName}
                  onChange={(e) => setCorrectionCustomerName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-600 block mb-1 font-semibold">{t('Customer NIC')}</label>
                  <input
                    type="text"
                    value={correctionNic}
                    onChange={(e) => setCorrectionNic(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-600 block mb-1 font-semibold">{t('Customer phone')}</label>
                  <input
                    type="text"
                    value={correctionPhone}
                    onChange={(e) => setCorrectionPhone(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="col-span-2 sm:col-span-1">
                  <label className="text-slate-600 block mb-1 font-semibold">{t('Model')}</label>
                  <input
                    type="text"
                    value={correctionModel}
                    onChange={(e) => setCorrectionModel(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="text-slate-600 block mb-1 font-semibold">{t('Selling price')}</label>
                  <input
                    type="number"
                    value={correctionMrp || ''}
                    onChange={(e) => setCorrectionMrp(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
                <div className={isCashSaleSubmission(correctingSale) ? 'hidden' : undefined}>
                  <label className="text-slate-600 block mb-1 font-semibold">{t('Down payment')}</label>
                  <input
                    type="number"
                    value={correctionDownPayment || ''}
                    onChange={(e) => setCorrectionDownPayment(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
                <div className={isCashSaleSubmission(correctingSale) ? 'hidden' : undefined}>
                  <label className="text-slate-600 block mb-1 font-semibold">{t('Document fee')}</label>
                  <input
                    type="number"
                    value={correctionDocFee || ''}
                    onChange={(e) => setCorrectionDocFee(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="sm:col-span-2">
                  <label className="text-slate-600 block mb-1 font-semibold">{t('IMEI')}</label>
                  <input
                    type="text"
                    value={correctionImei}
                    onChange={(e) => setCorrectionImei(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-600 block mb-1 font-semibold">{t('Storage')}</label>
                  <input
                    type="text"
                    value={correctionExtra.storage}
                    onChange={(e) => setExtra({ storage: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
              </div>

              {!isCashSaleSubmission(correctingSale) && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 bg-blue-50/60 border border-blue-200 rounded-2xl">
                  <div>
                    <label className="text-slate-600 block mb-1 font-semibold">{t('SP number')}</label>
                    <input
                      type="text"
                      value={correctionExtra.spNumber}
                      onChange={(e) => setExtra({ spNumber: e.target.value })}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-slate-600 block mb-1 font-semibold">{t('Installment period')}</label>
                    <select
                      value={correctionExtra.tenureMonths}
                      onChange={(e) => setExtra({ tenureMonths: Number(e.target.value) || 0 })}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm"
                    >
                      <option value={0}>{t('Choose months')}</option>
                      {[3, 6, 9, 12, 15, 18, 24, 30, 36].map((mo) => (
                        <option key={mo} value={mo}>{t('{0} months', mo)}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-600 block mb-1 font-semibold">{t('Monthly installment (from the finance system)')}</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={correctionExtra.monthlyRental || ''}
                      onChange={(e) => setExtra({ monthlyRental: parseFloat(e.target.value) || 0 })}
                      placeholder="0.00"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="text-slate-600 block mb-1 font-semibold">{t('Sold by (staff name) *')}</label>
                {pickFromStaffList ? (
                  <select
                    value={ourStaffNames.includes(correctionExtra.enteredBy) ? correctionExtra.enteredBy : ''}
                    onChange={(e) => setExtra({ enteredBy: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  >
                    <option value="">{t('Choose staff member')}</option>
                    {ourStaffNames.map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    list="branch-staff-names"
                    value={correctionExtra.enteredBy}
                    onChange={(e) => setExtra({ enteredBy: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                  />
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setCorrectingSale(null)}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold"
              >{t('Cancel')}</button>
              <button
                type="button"
                onClick={handleSaveCorrection}
                disabled={isResubmitting}
                className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition shadow-md"
              >
                {isResubmitting ? t('Sending...') : t('Send correction')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Branch Settlement Slip & Confirmation Modal */}
      <SettlementProofModal
        sale={branchVerifyTarget?.sale || null}
        mode="branch"
        expectedSettlement={branchVerifyTarget?.expectedSettlement || 0}
        onClose={() => setBranchVerifyTarget(null)}
      />

      {/* Barcode Camera Scanner */}
      <CameraScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={(code) => handleImeiScan(code)}
        title={t('Scan IMEI')}
      />
    </div>
  );
};
