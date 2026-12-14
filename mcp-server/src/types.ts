export type TransactionType = 'INCOME' | 'EXPENSE' | 'TRANSFER';
export type TransactionStatus = 'PAID' | 'PENDING';
export type RecurrenceType = 'FIXED' | 'INSTALLMENT';
export type BankAccountType = 'CHECKING' | 'INVESTMENT' | 'CASH';
export type PersonType = 'FISICA' | 'JURIDICA';

export type ContactLabel =
  | 'Cliente'
  | 'Banqueiro'
  | 'Transportadora'
  | 'Tecnico'
  | 'Fornecedor'
  | 'Colaborador'
  | 'Representada'
  | 'Vendedor'
  | 'Credenciadora'
  | 'Fabricante';

export const CONTACT_LABELS: readonly ContactLabel[] = [
  'Cliente',
  'Banqueiro',
  'Transportadora',
  'Tecnico',
  'Fornecedor',
  'Colaborador',
  'Representada',
  'Vendedor',
  'Credenciadora',
  'Fabricante',
] as const;

export type DreCategory =
  | 'DRE_GROSS_REVENUE'
  | 'DRE_TAXES'
  | 'DRE_COSTS'
  | 'DRE_EXPENSE_PERSONNEL'
  | 'DRE_EXPENSE_COMMERCIAL'
  | 'DRE_EXPENSE_ADMIN'
  | 'DRE_FINANCIAL_INCOME'
  | 'DRE_FINANCIAL_EXPENSE';

export const DRE_CATEGORIES: readonly DreCategory[] = [
  'DRE_GROSS_REVENUE',
  'DRE_TAXES',
  'DRE_COSTS',
  'DRE_EXPENSE_PERSONNEL',
  'DRE_EXPENSE_COMMERCIAL',
  'DRE_EXPENSE_ADMIN',
  'DRE_FINANCIAL_INCOME',
  'DRE_FINANCIAL_EXPENSE',
] as const;

export interface Account {
  id: string;
  name: string;
  balance: number;
  initialBalance?: number;
  color: string;
  type: BankAccountType;
  icon?: string;
}

export const BANK_ICON_IDS = [
  'nubank',
  'itau',
  'inter',
  'c6',
  'santander',
  'mercadopago',
  'infinitepay',
  'bradesco',
  'bb',
  'caixa',
  'btg',
  'xp',
  'sicredi',
  'sicoob',
  'pagbank',
  'picpay',
  'neon',
  'cora',
  'stone',
  'safra',
  'original',
  'asaas',
  'banrisul',
] as const;

export type BankIconId = (typeof BANK_ICON_IDS)[number];

export interface Category {
  id: string;
  name: string;
  type: TransactionType;
  color: string;
  parentId?: string;
  dreCategory?: DreCategory;
  budgetLimit?: number;
}

export interface PaymentMethod {
  id: string;
  name: string;
}

export interface Contact {
  id: string;
  userId: string;
  fantasyName: string;
  legalName?: string;
  personType: PersonType;
  cpfCnpj?: string;
  email?: string;
  phone?: string;
  whatsapp?: string;
  mobile?: string;
  labels: ContactLabel[];
  bankerId?: string;
  isActive: boolean;
  createdAt: string;
}

export interface Transaction {
  id: string;
  description: string;
  amount: number;
  date: string;
  paymentDate?: string;
  type: TransactionType;
  categoryId?: string;
  accountId?: string;
  toAccountId?: string;
  paymentMethodId?: string;
  status: TransactionStatus;
  observation?: string;
  tags?: string[];
  receiptUrl?: string;
  groupId?: string;
  isRecurring: boolean;
  recurringType?: RecurrenceType;
  installmentCurrent?: number;
  installmentTotal?: number;
  parentId?: string;
  contactId?: string;
  creditCardId?: string;
  cardPurchaseFormat?: CardPurchaseFormat;
  cardInvoiceMonth?: string;
  purchaseDate?: string;
  ownerAmount?: number;
  thirdPartyAmount?: number;
  isCardInvoicePayment?: boolean;
  isThirdPartyReimbursement?: boolean;
  sourceCardTransactionId?: string;
  assetId?: string;
  assetPaymentKind?: AssetPaymentKind;
}

export type LoanLateFeeType = 'FIXED' | 'PERCENTAGE';
export type LoanStatus = 'ACTIVE' | 'PAID_OFF';
export type LoanPaymentType =
  | 'INTEREST_ONLY'
  | 'INTEREST_AND_AMORTIZATION'
  | 'EARLY_AMORTIZATION'
  | 'FULL_SETTLEMENT';

export interface LoanPayment {
  id: string;
  loanId: string;
  userId: string;
  paymentType: LoanPaymentType;
  paymentDate: string;
  totalPaid: number;
  lateFeePaid: number;
  interestPaid: number;
  principalAmortized: number;
  daysOverdue: number;
  principalBefore: number;
  principalAfter: number;
  previousDueDate: string;
  newDueDate: string;
  accountId?: string;
  transactionId?: string;
  notes?: string;
  createdAt: string;
}

export interface Loan {
  id: string;
  userId: string;
  contactId?: string;
  bankerId?: string;
  bankerName?: string;
  accountId?: string;
  borrowerName: string;
  originalPrincipal: number;
  currentPrincipal: number;
  cyclePrincipal: number;
  interestRate: number;
  lateFeeType: LoanLateFeeType;
  lateFeeValue: number;
  startDate: string;
  dueDate: string;
  renewalsCount: number;
  status: LoanStatus;
  paidOffAt?: string;
  notes?: string;
  createdTransactionId?: string;
  createdAt: string;
  updatedAt?: string;
  payments?: LoanPayment[];
}

// =====================================================
// MÓDULO DE CARTÕES DE CRÉDITO & SALDO POR PESSOA
// =====================================================
export const CREDIT_CARD_BRANDS = [
  'VISA',
  'MASTERCARD',
  'ELO',
  'AMEX',
  'HIPERCARD',
  'OTHER',
] as const;

export type CreditCardBrand = (typeof CREDIT_CARD_BRANDS)[number];
export type CardPurchaseFormat = 'FULL' | 'THIRD_PARTY' | 'MIXED';
export type CardSplitMode = 'PERCENTAGE' | 'AMOUNT';
export type CreditCardInvoiceStatus =
  | 'OPEN'
  | 'CLOSED'
  | 'PARTIAL'
  | 'PAID'
  | 'OVERDUE';

export interface CreditCard {
  id: string;
  userId: string;
  name: string;
  brand: CreditCardBrand;
  lastFourDigits?: string;
  creditLimit: number;
  closingDay: number;
  dueDay: number;
  color: string;
  defaultPaymentAccountId?: string;
  isActive: boolean;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface CreditCardInvoicePayment {
  id: string;
  creditCardId: string;
  userId: string;
  invoiceMonth: string; // YYYY-MM
  amount: number;
  paymentDate: string; // YYYY-MM-DD
  accountId?: string;
  transactionId?: string;
  notes?: string;
  createdAt: string;
}

export interface TransactionSplit {
  id: string;
  userId: string;
  sourceTransactionId: string;
  receivableTransactionId?: string;
  contactId: string;
  splitMode: CardSplitMode;
  splitValue: number;
  amount: number;
  createdAt: string;
}

export interface CardThirdPartySplitInput {
  contactId: string;
  splitValue: number;
}

export interface CreditCardInvoiceSummary {
  creditCardId: string;
  invoiceMonth: string; // YYYY-MM
  closingDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  totalAmount: number;
  ownerAmount: number;
  thirdPartyAmount: number;
  paidAmount: number;
  remainingAmount: number;
  status: CreditCardInvoiceStatus;
  itemsCount: number;
  transactions: Transaction[];
  payments: CreditCardInvoicePayment[];
}

export interface CreditCardCalculatedSummary {
  creditCardId: string;
  creditLimit: number;
  usedLimit: number;
  availableLimit: number;
  usagePercent: number;
  bestPurchaseDay: number;
  currentInvoiceMonth: string;
  currentInvoice?: CreditCardInvoiceSummary;
  nextInvoice?: CreditCardInvoiceSummary;
  invoices: CreditCardInvoiceSummary[];
}

export interface ContactBalanceItem {
  transaction: Transaction;
  originalAmount: number;
  paidAmount: number;
  pendingAmount: number;
  isCardThirdParty: boolean;
  isOverdue: boolean;
}

export interface ContactBalanceSummary {
  contactId: string;
  contactName: string;
  cardThirdPartyPending: number;
  cardThirdPartyPaid: number;
  otherReceivablePending: number;
  totalPendingToReceive: number;
  totalReceived: number;
  totalPayablePending: number;
  netBalance: number;
  overduePendingAmount: number;
  pendingCount: number;
  items: ContactBalanceItem[];
}

// =====================================================
// MÓDULO DE PATRIMÔNIO (ASSETS)
// =====================================================
export const ASSET_CATEGORIES = [
  'REAL_ESTATE',
  'VEHICLE',
  'INVESTMENT',
  'CRYPTO_CURRENCY',
  'BUSINESS_EQUITY',
  'EQUIPMENT_GOODS',
  'RIGHTS_OTHER',
] as const;

export const ASSET_LIQUIDITIES = ['HIGH', 'MEDIUM', 'LOW'] as const;

export const ASSET_PAYMENT_KINDS = [
  'INSTALLMENT',
  'DOWN_PAYMENT',
  'BALLOON',
  'CONTRIBUTION',
] as const;

export type AssetCategory = (typeof ASSET_CATEGORIES)[number];
export type AssetLiquidity = (typeof ASSET_LIQUIDITIES)[number];
export type AssetStatus = 'ACTIVE' | 'SOLD';
export type AssetPaymentKind = (typeof ASSET_PAYMENT_KINDS)[number];
export type AssetDebtStatus = 'PAID_OFF' | 'FINANCING' | 'OVERDUE' | 'SOLD';

export interface AssetValuation {
  id: string;
  assetId: string;
  userId: string;
  valuationDate: string; // YYYY-MM-DD
  marketValue: number;
  notes?: string;
  createdAt: string;
}

export interface Asset {
  id: string;
  userId: string;
  name: string;
  category: AssetCategory;
  subcategory?: string;
  liquidity: AssetLiquidity;
  status: AssetStatus;
  acquisitionDate?: string; // YYYY-MM-DD
  acquisitionValue?: number;
  marketValue: number;
  lastValuationDate?: string; // YYYY-MM-DD
  isPaidOff: boolean;
  financingLabel?: string;
  institution?: string;
  locationOrIdentifier?: string;
  color: string;
  notes?: string;
  soldDate?: string; // YYYY-MM-DD
  soldValue?: number;
  createdAt: string;
  updatedAt?: string;
  valuations?: AssetValuation[];
}

export interface AssetInstallmentPlanInput {
  installmentsCount: number;
  inputMode: 'PER_INSTALLMENT' | 'TOTAL_AMOUNT';
  amount: number;
  firstDueDate: string; // YYYY-MM-DD
  accountId?: string;
  categoryId?: string;
  paymentMethodId?: string;
  contactId?: string;
  descriptionPrefix?: string;
}

export interface AssetCustomPaymentInput {
  description: string;
  amount: number;
  dueDate: string; // YYYY-MM-DD
  paymentKind: AssetPaymentKind;
  accountId?: string;
  categoryId?: string;
  paymentMethodId?: string;
  contactId?: string;
  status?: 'PENDING' | 'PAID';
}

export interface AssetInstallmentItem {
  transaction: Transaction;
  plannedAmount: number;
  paidAmount: number;
  remainingAmount: number;
  status: 'PAID' | 'PARTIAL' | 'PENDING' | 'OVERDUE';
  isOverdue: boolean;
  daysOverdue: number;
}

export interface AssetCalculatedSummary {
  assetId: string;
  marketValue: number;
  acquisitionValue?: number;
  appreciationAmount?: number;
  appreciationPercent?: number;
  totalScheduled: number;
  totalPaid: number;
  outstandingDebt: number;
  netEquity: number;
  paidOffPercent: number;
  totalInstallmentsCount: number;
  paidInstallmentsCount: number;
  partialInstallmentsCount: number;
  pendingInstallmentsCount: number;
  overdueInstallmentsCount: number;
  overdueAmount: number;
  nextDueInstallment?: AssetInstallmentItem;
  effectiveStatus: AssetDebtStatus;
  installments: AssetInstallmentItem[];
}

export interface AssetCategoryBreakdown {
  category: AssetCategory;
  label: string;
  color: string;
  count: number;
  marketValue: number;
  outstandingDebt: number;
  netEquity: number;
  shareOfGrossPercent: number;
  shareOfNetPercent: number;
}

export interface AssetLiquidityBreakdown {
  liquidity: AssetLiquidity;
  label: string;
  count: number;
  marketValue: number;
  outstandingDebt: number;
  netEquity: number;
  sharePercent: number;
}

export interface AssetMonthlyDebtScheduleItem {
  monthKey: string;
  label: string;
  pendingAmount: number;
  overdueAmount: number;
  paidAmount: number;
  totalAmount: number;
  count: number;
}

export interface AssetPortfolioSummary {
  activeAssetsCount: number;
  soldAssetsCount: number;
  paidOffAssetsCount: number;
  financingAssetsCount: number;
  overdueAssetsCount: number;
  totalGrossAssets: number;
  totalBankAccountsBalance: number;
  totalGrossPatrimony: number;
  totalOutstandingDebt: number;
  totalOverdueDebt: number;
  totalNetEquity: number;
  totalAcquisitionValue: number;
  totalAppreciation: number;
  totalAppreciationPercent?: number;
  overallPaidOffRatio: number;
  byCategory: AssetCategoryBreakdown[];
  byLiquidity: AssetLiquidityBreakdown[];
  monthlySchedule: AssetMonthlyDebtScheduleItem[];
  assetSummaries: Array<{ asset: Asset; summary: AssetCalculatedSummary }>;
}
