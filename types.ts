
export type TransactionType = 'INCOME' | 'EXPENSE' | 'TRANSFER';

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

export type TransactionStatus = 'PAID' | 'PENDING';
export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'USER';
export type RecurrenceType = 'FIXED' | 'INSTALLMENT';
export type AccountType = 'PERSONAL' | 'BUSINESS'; // Perfil do Usuário
export type BankAccountType = 'CHECKING' | 'INVESTMENT' | 'CASH'; // Tipo da Conta Bancária
export type PaymentStatus = 'PAID' | 'PENDING' | 'OVERDUE' | 'SUSPENDED'; // Pago, Pendente, Atrasado, Suspenso
export type PlanInterval = 'MONTHLY' | 'QUARTERLY' | 'SEMESTER' | 'ANNUAL';
export type AiKeyPolicy = 'PLATFORM' | 'USER_BYOK' | 'HYBRID';

// Mapeamento para o DRE de Representação Comercial
export type DreCategory =
  | 'DRE_GROSS_REVENUE'        // (+) Receita Bruta
  | 'DRE_TAXES'                // (-) Impostos sobre Vendas
  | 'DRE_COSTS'                // (-) Custos do Serviço (Comissões repassadas)
  | 'DRE_EXPENSE_PERSONNEL'    // (-) Despesas com Pessoal (Pró-labore)
  | 'DRE_EXPENSE_COMMERCIAL'   // (-) Despesas Comerciais (Viagem, Carro)
  | 'DRE_EXPENSE_ADMIN'        // (-) Despesas Administrativas (Contador, Aluguel)
  | 'DRE_FINANCIAL_INCOME'     // (+) Receita Financeira
  | 'DRE_FINANCIAL_EXPENSE';   // (-) Despesa Financeira

export interface Invoice {
    id: string;
    userId: string;
    amount: number;
    status: PaymentStatus;
    dueDate: string;
    paidAt?: string;
    referenceMonth: string; // MM/YYYY
    pdfUrl?: string; // Link para boleto/nf
}

export interface WebhookPayload {
    event: 'PAYMENT_RECEIVED' | 'PAYMENT_FAILED';
    userId: string;
    amount: number;
    transactionId: string;
    gateway: 'STRIPE' | 'MERCADOPAGO' | 'ASAAS';
}

export interface UserPermissions {
  viewDashboard: boolean;
  manageTransactions: boolean; // Criar, Editar, Excluir, Baixar
  manageAccounts: boolean;     // Criar, Editar, Excluir Contas
  manageCategories: boolean;   // Criar, Editar, Excluir Categorias
  viewReports: boolean;        // Acessar Relatórios
  viewSettings: boolean;       // Acessar Configurações
}

export interface SubUser {
  id: string;
  name: string;
  email?: string;
  password?: string;
  role: 'VIEWER' | 'EDITOR'; // Mantido para retrocompatibilidade, mas permissions terá prioridade
  permissions: UserPermissions;
}

export interface Plan {
  id: string;
  name: string;
  interval: PlanInterval;
  price: number;
  description?: string;
  aiKeyPolicy?: AiKeyPolicy;
}

export interface User {
  id: string;
  name: string; // Nome Completo ou Razão Social
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string; // ISO Date
  expirationDate: string; // ISO Date (data_vencimento)
  subscriptionStartDate?: string; // ISO Date (data_inicio_assinatura)
  paymentStatus: PaymentStatus; // Pago, Pendente, Atrasado, Suspenso
  subscriptionPrice?: number; // Valor padrão a ser cobrado (valor_recorrente)
  planId?: string; // ID do plano selecionado
  aiKeyPolicyOverride?: AiKeyPolicy | null; // Override de política de chave de IA definido no Admin
  billingAttempts?: number; // Contador de tentativas de cobrança
  lastInvoiceId?: string; // Link para última fatura


  // New Profile Fields
  accountType: AccountType;
  document?: string; // CPF ou CNPJ
  photoUrl?: string; // Base64 or URL
  subUsers?: SubUser[];
  ownerId?: string; // ID do dono da conta (se for membro de equipe)

  // Active Session Permissions (Injected during login)
  activePermissions?: UserPermissions;
}

export interface Account {
  id: string;
  name: string;
  balance: number; // Current balance
  color: string;
  type: BankAccountType; // Novo campo
  icon?: string;
}

export interface Category {
  id: string;
  name: string;
  type: TransactionType;
  color: string;
  parentId?: string; // ID da categoria pai, se for uma subcategoria
  dreCategory?: DreCategory; // Campo novo para mapeamento do DRE
  budgetLimit?: number; // Meta ou Limite Mensal

  // Optional for AI Generation Structure (Frontend only)
  subcategories?: Omit<Category, 'id'>[];
}

export interface PaymentMethod {
  id: string;
  name: string;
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
  status: 'PAID' | 'PENDING';
  observation?: string;
  tags?: string[];
  receiptUrl?: string;
  groupId?: string;
  isRecurring: boolean;
  recurringType?: RecurrenceType;
  installmentCurrent?: number;
  installmentTotal?: number;
  parentId?: string;
  contactId?: string; // Pessoa / Fornecedor — opcional para retrocompatibilidade
  creditCardId?: string;
  cardPurchaseFormat?: CardPurchaseFormat;
  cardInvoiceMonth?: string; // YYYY-MM
  purchaseDate?: string; // YYYY-MM-DD
  ownerAmount?: number;
  thirdPartyAmount?: number;
  isCardInvoicePayment?: boolean;
  isThirdPartyReimbursement?: boolean;
  sourceCardTransactionId?: string;
  assetId?: string;
  assetPaymentKind?: AssetPaymentKind;
}

export interface DescriptionSuggestion {
  id: string;
  user_id: string;
  text: string;
  created_at: string;
}

export interface FinancialSummary {
  totalBalance: number;
  totalIncome: number;
  totalExpense: number;
  pendingIncome: number;
  pendingExpense: number;
}

export interface DashboardConfig {
  showBalanceCard: boolean;
  showIncomeCard: boolean;
  showExpenseCard: boolean;
  showPendingCard: boolean;
  showAIAnalysis: boolean;
  showCharts: boolean;
  currency: string;
}

// Interface Estruturada para o Retorno da IA
export interface AIAnalysisResult {
  status: 'HEALTHY' | 'WARNING' | 'CRITICAL';
  summary: string; // Resumo curto (1 frase)
  insights: string[]; // Pontos chave (Bullet points)
  recommendation: string; // Ação imediata
  detailedReasoning: string; // Texto longo para "expandir"
}

// =====================================================
// MÓDULO DE CONTROLE DE EMPRÉSTIMOS
// =====================================================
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
  paymentDate: string; // YYYY-MM-DD
  totalPaid: number;
  lateFeePaid: number;
  interestPaid: number;
  principalAmortized: number;
  daysOverdue: number;
  principalBefore: number;
  principalAfter: number;
  previousDueDate: string; // YYYY-MM-DD
  newDueDate: string; // YYYY-MM-DD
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
  cyclePrincipal: number; // Base de cálculo dos juros do ciclo atual (preservada em amortização antecipada)
  interestRate: number; // % a cada 30 dias
  lateFeeType: LoanLateFeeType; // 'FIXED' (R$/dia) ou 'PERCENTAGE' (%/dia)
  lateFeeValue: number;
  startDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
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
export type CreditCardBrand =
  | 'VISA'
  | 'MASTERCARD'
  | 'ELO'
  | 'AMEX'
  | 'HIPERCARD'
  | 'OTHER';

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

export interface CreditCardPurchasePayload {
  creditCardId: string;
  description: string;
  totalAmount: number;
  purchaseDate: string; // YYYY-MM-DD
  categoryId?: string;
  reimbursementCategoryId?: string;
  contactId?: string;
  paymentMethodId?: string;
  receiptUrl?: string;
  installments?: number;
  isFixedRecurring?: boolean;
  cardPurchaseFormat: CardPurchaseFormat;
  splitMode?: CardSplitMode;
  participants?: CardThirdPartySplitInput[];
  observation?: string;
  tags?: string[];
}

export interface PayCreditCardInvoicePayload {
  creditCardId: string;
  invoiceMonth: string; // YYYY-MM
  amount: number;
  paymentDate: string; // YYYY-MM-DD
  accountId: string;
  notes?: string;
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
// MÓDULO DE PATRIMÔNIO
// =====================================================
export type AssetCategory =
  | 'REAL_ESTATE'
  | 'VEHICLE'
  | 'INVESTMENT'
  | 'CRYPTO_CURRENCY'
  | 'BUSINESS_EQUITY'
  | 'EQUIPMENT_GOODS'
  | 'RIGHTS_OTHER';

export type AssetLiquidity = 'HIGH' | 'MEDIUM' | 'LOW';
export type AssetStatus = 'ACTIVE' | 'SOLD';
export type AssetPaymentKind =
  | 'INSTALLMENT'
  | 'DOWN_PAYMENT'
  | 'BALLOON'
  | 'CONTRIBUTION';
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

export interface CreateAssetPayload {
  name: string;
  category: AssetCategory;
  subcategory?: string;
  liquidity: AssetLiquidity;
  status?: AssetStatus;
  acquisitionDate?: string;
  acquisitionValue?: number;
  marketValue: number;
  lastValuationDate?: string;
  isPaidOff: boolean;
  financingLabel?: string;
  institution?: string;
  locationOrIdentifier?: string;
  color?: string;
  notes?: string;
  installmentPlan?: AssetInstallmentPlanInput;
  customPayments?: AssetCustomPaymentInput[];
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


