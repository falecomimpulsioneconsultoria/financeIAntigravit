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
}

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
  accountId: string;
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
