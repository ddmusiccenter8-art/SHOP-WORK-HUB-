export interface InventoryItem {
  id: string;
  brand: string;
  model: string;
  storage: string;
  color?: string;
  imei: string;
  imei2?: string;
  buyPrice: number;
  mrp: number;
  status: 'Available' | 'Allocated' | 'Sold' | 'Loan Sold' | 'Cash Sold' | string;
  currentLocation: string; // normalized from shop || currentLocation
  shop?: string;
  category?: string;
  allocatedTo?: string;
  allocatedDate?: string;
  batchName?: string;
  createdAt: string;
  timestampMs: number;
  soldDate?: string;
  saleDocId?: string;
  /** The branch / shop that sold it */
  soldByShop?: string;
  /** Warranty given with this phone, in months (default 12) */
  warrantyMonths?: number;
  notes?: string;
  /** Supplied by a finance company (Dialog Lesi Pay): no cost of ours, price is entered when it is sold */
  companySupplied?: boolean;
}

export interface SaleSubmission {
  id: string;
  shopId: string; // email in legacy, or id
  shopName: string; // resolved display name
  customerName: string;
  customerNic: string;
  customerPhone: string;
  model: string;
  storage?: string;
  color?: string;
  imei: string;
  imei2?: string;
  loanType: 'Dialog Lesi Pay' | 'Fintrex' | 'Pure Loan' | 'Cash Sale' | 'Loan' | string;
  saleType?: string;
  loanAmount: number;
  mrp: number;
  buyPrice?: number;
  downPayment: number;
  docFee?: number;
  document?: number;
  settlement?: number;
  hoCut?: number;
  hoPercent?: number;
  shopOwnPercent?: number;
  calculationVersion?: string;
  cashSalePrice?: number;
  shopCommission?: number;
  headOfficeDue?: number;
  /** 'HO' = our stock, 'Shop' = the shop's own stock, 'Company' = supplied by the finance company (Lesi Pay) */
  stockSource?: 'HO' | 'Head Office' | 'Shop' | 'Company' | string;
  /** Commission (LKR) typed in by Head Office; replaces the % calculation when set */
  manualCommission?: number;
  /** % of MRP the finance company pays us on a phone it supplied, saved at the time of sale */
  companyCommissionPercent?: number;
  /** Person at the branch / partner shop who entered the sale */
  enteredBy?: string;
  companyDueReceived?: boolean;
  /** % of MRP the finance company keeps on our own phone (Lesi Pay: 4) */
  companyFeePercent?: number;
  staffName?: string;
  staffFee?: number;
  staffFeeSet?: boolean;
  staffPaid?: boolean;
  staffPaidAt?: string;
  status: 'pending' | 'paid' | 'rejected' | 'correction_requested';
  workflowStage?: 'pending' | 'correction_requested' | 'payment_sent' | 'completed' | 'rejected';
  rawStatus?: string;
  paymentStatus?: string;
  settledAmount?: number;
  settlementReference?: string;
  hasReceiptPhoto?: boolean;
  receiptSizeKb?: number;
  receiptImageData?: string;
  branchConfirmed?: boolean;
  branchConfirmedAt?: string;
  completedAt?: number;
  autoDeleteAt?: number;
  nicClearStatus?: string;
  nicClearReason?: string;
  oldSpNumber?: string;
  newSpNumber?: string;
  correctionReason?: string;
  inventoryDocId?: string;
  systemDate: string;
  timestampMs: number;
  originalDate?: string;
  settledAt?: string;
  settledBy?: string;
  notes?: string;
  spNumber?: string;
  /** Installment plan chosen by the customer (months) */
  tenureMonths?: number;
  /** Monthly installment amount the finance system gave */
  monthlyRental?: number;
  /** Warranty on the phone, in months (from the stock item) */
  warrantyMonths?: number;
  /** Head Office questions about a NIC hold on this sale (raw list) */
  nicMessages?: unknown;
}

export interface RegisteredShop {
  id: string;
  shopName: string;
  name?: string;
  ownerName: string;
  email: string;
  phone: string;
  address?: string;
  location?: string;
  profitPercentage: number;
  shopOwnPercent?: number;
  hoPercent?: number;
  /** Partner's % on phones supplied by the finance company (Lesi Pay) */
  lesiPercent?: number;
  /** 'own' = our own branch, never earns commission. 'partner' = a friend's / outside shop. */
  ownership: 'own' | 'partner';
  /** False until Head Office has chosen the shop type */
  ownershipSet: boolean;
  loanCommission: number;
  rateRuleVersion?: string;
  role?: 'shop' | 'headoffice_cashier' | string;
  isCashier?: boolean;
  status: 'active' | 'inactive';
  createdAt: string;
}

export interface MainShopSaleItem {
  imei: string;
  imei2?: string;
  model: string;
  storage?: string;
  color?: string;
  mrp: number;
  buyPrice?: number;
  discount?: number;
  finalPrice: number;
  warranty?: string;
  inventoryDocId?: string;
  companySupplied?: boolean;
  commissionPercent?: number;
}

export interface MainShopSale {
  id: string;
  invoiceNumber: string;
  saleType?: string;
  source?: string;
  customerName: string;
  customerNic?: string;
  customerPhone?: string;
  items: MainShopSaleItem[];
  paymentMethod: string;
  totalMrp: number;
  totalDiscount: number;
  /** Set when the discount was given as a % of the MRP */
  discountPercent?: number;
  /** Head Office questions about a NIC hold on this bill (raw list) */
  nicMessages?: unknown;
  netTotal: number;
  netProfit?: number;
  downPayment?: number;
  docFee?: number;
  tenureMonths?: number;
  monthlyRental?: number;
  warranty?: string;
  companySupplied?: boolean;
  isNonInventory?: boolean;
  leaseFee?: number;
  /** Loan amount the finance company still has to pay us for our own phones (Lesi Pay) */
  companyDue?: number;
  /** What the finance company keeps from the price of our own phones (Lesi Pay: 4% of MRP) */
  companyFee?: number;
  companyDueDate?: string;
  companyDueReceived?: boolean;
  staffName?: string;
  staffFee?: number;
  staffFeeSet?: boolean;
  staffPaid?: boolean;
  staffPaidAt?: string;
  nicClearStatus?: string;
  nicClearReason?: string;
  oldSpNumber?: string;
  newSpNumber?: string;
  spNumber?: string;
  cashPaid: number;
  changeAmount: number;
  cashierName: string;
  branch: string;
  timestamp: string;
  timestampMs: number;
  date: string;
  notes?: string;
}

export interface StaffProfile {
  id: string;
  name: string;
  initials: string;
  phone?: string;
  defaultFee: number;
  active: boolean;
  totalActivations?: number;
  pendingFee?: number;
  paidFee?: number;
  /** Units a month that are part of the salary (default 30) */
  monthlyTarget?: number;
  /** Units a month for the special bonus (default 50) */
  specialTarget?: number;
  /** Bonus paid when the special target is reached (default Rs. 10,000) */
  specialBonus?: number;
}

export interface NicClearItem {
  id: string;
  sourceCollection: 'nic_clear' | 'sales' | 'main_shop_sales';
  customerName: string;
  customerNic: string;
  phone?: string;
  model: string;
  imei: string;
  oldSpNumber: string;
  newSpNumber?: string;
  reason: string;
  status: 'pending' | 'cleared' | 'rejected';
  createdAt: string;
  clearedAt?: string;
  notes?: string;
  /** Who the file belongs to: 'main' for the main shop, otherwise the shop's id (older files have none = main shop) */
  shopKey?: string;
  shopName?: string;
  /** NIC entered when the file was cleared, if the customer's NIC changed */
  newCustomerNic?: string;
  /** Questions from Head Office and the shop's answers */
  messages?: Array<{ at: number; by: string; text: string; reply?: string; repliedAt?: number; repliedBy?: string }>;
}

export type UserRole = 'admin' | 'shop' | 'cashier';

export interface AuthUser {
  uid: string;
  email: string | null;
  displayName?: string | null;
  role: UserRole;
  shopName?: string;
  shopId?: string;
  /** Head Office gave a starting password; the user must set their own before using the app */
  mustChangePassword?: boolean;
}

export interface SettlementPosition {
  totalLoansIssued: number;
  totalPaidSettlement: number;
  totalPendingSettlement: number;
  downPaymentCollected: number;
  docFeeCollected: number;
  netBalanceDueToHq: number;
}
