import { supabase } from '../lib/supabaseClient';
import {
  User, Account, Category, Transaction, FinancialSummary,
  PaymentMethod, Plan, Contact, Loan, LoanPayment, LoanLateFeeType, LoanPaymentType,
  CreditCard, CreditCardBrand, CreditCardInvoicePayment, TransactionSplit,
  CreditCardPurchasePayload, PayCreditCardInvoicePayload, CardPurchaseFormat, CardSplitMode,
  Asset, AssetCategory, AssetLiquidity, AssetStatus, AssetPaymentKind, AssetValuation,
  CreateAssetPayload, AssetInstallmentPlanInput, AssetCustomPaymentInput
} from '../types';
import { authService } from './authService';
import {
  addDaysISO,
  formatCurrencyBRL,
  LOAN_PAYMENT_TYPE_LABELS,
  roundMoney,
  simulateLoanPayment,
} from './loanCalculator';
import {
  buildInstallmentSplits,
  computeInvoiceMonthAndDueDate,
  computePurchaseSplit,
} from './creditCardCalculator';
import {
  ASSET_CATEGORY_CONFIG,
  addMonthsPreserveDay,
  buildInstallmentSchedulePreview,
} from './assetCalculator';
import { getSafeUrl } from './uiUtils';


const checkReadOnly = () => {
  if (authService.isImpersonating()) {
    return;
  }
  const user = authService.getCurrentUser();
  if (user && user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN') {
    const expTime = user.expirationDate ? new Date(user.expirationDate).getTime() : NaN;
    const isExpired = Number.isFinite(expTime) && expTime < Date.now();
    const isOverdueOrSuspended =
      user.paymentStatus === 'OVERDUE' ||
      user.paymentStatus === 'SUSPENDED' ||
      isExpired;
    if (isOverdueOrSuspended) {
      alert("Acesso Restrito: Você está no modo somente leitura. Regularize sua assinatura para fazer alterações nos dados.");
      throw new Error("Acesso Restrito (Somente Leitura).");
    }
  }
};

export const dataService = {
  // --- TRANSACTIONS ---
  getTransactions: async (userId: string): Promise<Transaction[]> => {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('user_id', userId);

    if (error) {
      console.error('Error fetching transactions:', error.message);
      return [];
    }

    if (!data) return [];

    return data.map((t: any) => ({
      id: t.id,
      description: t.description,
      amount: t.amount,
      date: t.date,
      paymentDate: t.payment_date,
      type: t.type,
      categoryId: t.category_id,
      accountId: t.account_id,
      toAccountId: t.to_account_id,
      paymentMethodId: t.payment_method_id,
      status: t.status,
      observation: t.observation,
      tags: t.tags,
      receiptUrl: t.receipt_url,
      groupId: t.group_id,
      isRecurring: t.is_recurring,
      recurringType: t.recurring_type,
      installmentCurrent: t.installment_current,
      installmentTotal: t.installment_total,
      parentId: t.parent_id,
      contactId: t.contact_id ?? undefined,
      creditCardId: t.credit_card_id ?? undefined,
      cardPurchaseFormat: (t.card_purchase_format as CardPurchaseFormat) ?? undefined,
      cardInvoiceMonth: t.card_invoice_month ?? undefined,
      purchaseDate: t.purchase_date ?? undefined,
      ownerAmount: t.owner_amount !== null && t.owner_amount !== undefined ? Number(t.owner_amount) : undefined,
      thirdPartyAmount: t.third_party_amount !== null && t.third_party_amount !== undefined ? Number(t.third_party_amount) : undefined,
      isCardInvoicePayment: Boolean(t.is_card_invoice_payment),
      isThirdPartyReimbursement: Boolean(t.is_third_party_reimbursement),
      sourceCardTransactionId: t.source_card_transaction_id ?? undefined,
      assetId: t.asset_id ?? undefined,
      assetPaymentKind: (t.asset_payment_kind as AssetPaymentKind) ?? undefined,
    }));

  },

  createTransaction: async (userId: string, transaction: any): Promise<Transaction | null> => {
    checkReadOnly();
    const dbPayload = {
      id: transaction.id || crypto.randomUUID(),
      user_id: userId,
      description: transaction.description,
      amount: transaction.amount,
      date: transaction.date,
      payment_date: transaction.paymentDate,
      type: transaction.type,
      status: transaction.status,
      category_id: transaction.categoryId ?? null,
      account_id: transaction.accountId ?? null,
      to_account_id: transaction.toAccountId ?? null,
      payment_method_id: transaction.paymentMethodId ?? null,
      observation: transaction.observation,
      tags: transaction.tags,
      receipt_url: transaction.receiptUrl,
      group_id: transaction.groupId,
      is_recurring: transaction.isRecurring,
      recurring_type: transaction.recurringType,
      installment_current: transaction.installmentCurrent,
      installment_total: transaction.installmentTotal,
      parent_id: transaction.parentId,
      contact_id: transaction.contactId ?? null,
      credit_card_id: transaction.creditCardId ?? null,
      card_purchase_format: transaction.cardPurchaseFormat ?? null,
      card_invoice_month: transaction.cardInvoiceMonth ?? null,
      purchase_date: transaction.purchaseDate ?? null,
      owner_amount: transaction.ownerAmount ?? null,
      third_party_amount: transaction.thirdPartyAmount ?? null,
      is_card_invoice_payment: Boolean(transaction.isCardInvoicePayment),
      is_third_party_reimbursement: Boolean(transaction.isThirdPartyReimbursement),
      source_card_transaction_id: transaction.sourceCardTransactionId ?? null,
      asset_id: transaction.assetId ?? null,
      asset_payment_kind: transaction.assetPaymentKind ?? null,
    };


    // HANDLE RECURRENCE / INSTALLMENTS
    if (transaction.isRecurring && !transaction.groupId) { // Only if not already part of a group (avoid recursion if passed)
      const groupId = crypto.randomUUID();
      const mainTransactionId = dbPayload.id;

      if (transaction.recurringType === 'INSTALLMENT' && transaction.recurrenceCount && transaction.recurrenceCount > 1) {
        const installmentValue = roundMoney(transaction.amount / transaction.recurrenceCount);
        // Adjust first installment to match total exactly if round issues
        const totalCalculated = roundMoney(installmentValue * transaction.recurrenceCount);
        const diff = roundMoney(transaction.amount - totalCalculated);

        const transactionsToInsert = [];

        for (let i = 0; i < transaction.recurrenceCount; i++) {
          const dateStr = addMonthsPreserveDay(transaction.date, i);

          const value = i === 0 ? roundMoney(installmentValue + diff) : installmentValue;

          transactionsToInsert.push({
            ...dbPayload,
            id: i === 0 ? mainTransactionId : crypto.randomUUID(), // Keep main ID for first
            date: dateStr,
            amount: value,
            group_id: groupId,
            installment_current: i + 1,
            installment_total: transaction.recurrenceCount,
            status: i === 0 ? dbPayload.status : 'PENDING'
          });
        }

        const { error } = await supabase.from('transactions').insert(transactionsToInsert);
        if (error) { console.error('Error creating installments:', error); return null; }
        return { ...transaction, id: mainTransactionId };

      } else if (transaction.recurringType === 'FIXED') {
        // Create for next 12 months
        const transactionsToInsert = [];
        for (let i = 0; i < 12; i++) {
          const dateStr = addMonthsPreserveDay(transaction.date, i);

          transactionsToInsert.push({
            ...dbPayload,
            id: i === 0 ? mainTransactionId : crypto.randomUUID(),
            date: dateStr,
            group_id: groupId,
            is_recurring: true,
            status: i === 0 ? dbPayload.status : 'PENDING'
          });
        }
        const { error } = await supabase.from('transactions').insert(transactionsToInsert);
        if (error) { console.error('Error creating fixed recurrence:', error); return null; }
        return { ...transaction, id: mainTransactionId };
      }
    }

    // NORMAL SINGLE INSERT

    const { error } = await supabase
      .from('transactions')
      .insert([dbPayload]);

    if (error) {
      console.error('Error creating transaction:', error.message);
      return null;
    }
    return { ...transaction, id: dbPayload.id };
  },

  renameTag: async (userId: string, oldTag: string, newTag: string): Promise<void> => {
    checkReadOnly();
    // Select transactions that contain the old tag
    const { data, error } = await supabase.from('transactions').select('id, tags').eq('user_id', userId).contains('tags', [oldTag]);
    if (error) {
      console.error('Error fetching tags for rename:', error.message);
      throw new Error(error.message);
    }
    if (!data) return;

    for (const t of data) {
        if (!t.tags) continue;
        const updatedTags = t.tags.map((tag: string) => tag.toLowerCase() === oldTag.toLowerCase() ? newTag : tag);
        const uniqueTags = Array.from(new Set(updatedTags));
        const { error: updErr } = await supabase.from('transactions').update({ tags: uniqueTags }).eq('id', t.id).eq('user_id', userId);
        if (updErr) {
          console.error('Error renaming tag:', updErr.message);
          throw new Error(updErr.message);
        }
    }
  },

  deleteTag: async (userId: string, tagToDelete: string): Promise<void> => {
    checkReadOnly();
    const { data, error } = await supabase.from('transactions').select('id, tags').eq('user_id', userId).contains('tags', [tagToDelete]);
    if (error) {
      console.error('Error fetching tags for delete:', error.message);
      throw new Error(error.message);
    }
    if (!data) return;

    for (const t of data) {
        if (!t.tags) continue;
        const updatedTags = t.tags.filter((tag: string) => tag.toLowerCase() !== tagToDelete.toLowerCase());
        const { error: updErr } = await supabase.from('transactions').update({ tags: updatedTags }).eq('id', t.id).eq('user_id', userId);
        if (updErr) {
          console.error('Error deleting tag:', updErr.message);
          throw new Error(updErr.message);
        }
    }
  },

  updateTransaction: async (userId: string, transaction: Transaction): Promise<void> => {
    checkReadOnly();
    const dbPayload = {
      description: transaction.description,
      amount: transaction.amount,
      date: transaction.date,
      payment_date: transaction.paymentDate,
      type: transaction.type,
      status: transaction.status,
      category_id: transaction.categoryId ?? null,
      account_id: transaction.accountId ?? null,
      to_account_id: transaction.toAccountId ?? null,
      payment_method_id: transaction.paymentMethodId ?? null,
      observation: transaction.observation,
      tags: transaction.tags ?? null,
      receipt_url: transaction.receiptUrl ?? null,
      is_recurring: transaction.isRecurring,
      recurring_type: transaction.recurringType,
      parent_id: transaction.parentId,
      contact_id: transaction.contactId ?? null,
      credit_card_id: transaction.creditCardId ?? null,
      card_purchase_format: transaction.cardPurchaseFormat ?? null,
      card_invoice_month: transaction.cardInvoiceMonth ?? null,
      purchase_date: transaction.purchaseDate ?? null,
      owner_amount: transaction.ownerAmount ?? null,
      third_party_amount: transaction.thirdPartyAmount ?? null,
      is_card_invoice_payment: Boolean(transaction.isCardInvoicePayment),
      is_third_party_reimbursement: Boolean(transaction.isThirdPartyReimbursement),
      source_card_transaction_id: transaction.sourceCardTransactionId ?? null,
      asset_id: transaction.assetId ?? null,
      asset_payment_kind: transaction.assetPaymentKind ?? null,
    };


    const { error } = await supabase
      .from('transactions')
      .update(dbPayload)
      .eq('id', transaction.id)
      .eq('user_id', userId);

    if (error) {
      console.error('Error updating transaction:', error.message);
      throw new Error(error.message);
    }
  },

  deleteTransaction: async (userId: string, id: string): Promise<void> => {
    checkReadOnly();
    const { error } = await supabase
      .from('transactions')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) {
      console.error('Error deleting transaction:', error.message);
      throw error;
    }
  },

  deleteTransactions: async (userId: string, ids: string[]): Promise<void> => {
    checkReadOnly();
    if (ids.length === 0) return;
    const { error } = await supabase
      .from('transactions')
      .delete()
      .in('id', ids)
      .eq('user_id', userId);

    if (error) {
      console.error('Error deleting transactions:', error.message);
      throw error;
    }
  },

  // --- ACCOUNTS ---
  getAccounts: async (userId: string): Promise<Account[]> => {
    const { data, error } = await supabase
      .from('accounts')
      .select('*')
      .eq('user_id', userId);

    if (error) {
      console.error('Error fetching accounts:', error.message);
      return [];
    }
    return (data || []).map((acc: any) => ({
      ...acc,
      type: acc.type || 'CHECKING',
      icon: acc.icon ?? undefined,
    }));
  },

  createAccount: async (userId: string, account: Omit<Account, 'id'>): Promise<Account | null> => {
    checkReadOnly();
    const payload: any = {
      user_id: userId,
      name: account.name,
      balance: account.balance,
      initial_balance: account.balance,
      color: account.color,
      type: account.type || 'CHECKING',
      icon: account.icon ?? null,
    };

    const { data, error } = await supabase
      .from('accounts')
      .insert([payload])
      .select()
      .single();

    if (error) {
      console.error('Error creating account:', error.message);
      return null;
    }
    return data;
  },

  updateAccount: async (userId: string, account: Account): Promise<void> => {
    checkReadOnly();
    // Do NOT include balance here — it's managed by the database trigger
    const payload: any = {
      name: account.name,
      color: account.color,
      type: account.type,
      icon: account.icon ?? null,
    };

    const { error } = await supabase
      .from('accounts')
      .update(payload)
      .eq('id', account.id)
      .eq('user_id', userId);

    if (error) {
      console.error('Error updating account:', error.message);
      throw new Error(error.message);
    }
  },

  // updateAccountBalance removed — balance is now managed by the database trigger
  // (tr_recalculate_balance) automatically on every transaction change.

  deleteAccount: async (userId: string, id: string): Promise<void> => {
    checkReadOnly();
    const { error } = await supabase
      .from('accounts')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) {
      console.error('Error deleting account:', error.message);
      throw new Error(error.message);
    }
  },

  // --- CATEGORIES ---
  getCategories: async (userId: string): Promise<Category[]> => {
    const { data, error } = await supabase
      .from('categories')
      .select('*')
      .eq('user_id', userId);

    if (error) {
      console.error('Error fetching categories:', error.message);
      return [];
    }

    if (!data) return [];

    return data.map((c: any) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      color: c.color,
      parentId: c.parent_id,
      dreCategory: c.dre_category,
      budgetLimit: c.budget_limit
    }));
  },

  createCategory: async (userId: string, category: Category): Promise<Category | null> => {
    checkReadOnly();
    const { error } = await supabase
      .from('categories')
      .insert([{
        id: category.id,
        user_id: userId,
        name: category.name,
        type: category.type,
        color: category.color,
        parent_id: category.parentId,
        dre_category: category.dreCategory,
        budget_limit: category.budgetLimit
      }]);

    if (error) {
      console.error('Error creating category:', error.message);
      return null;
    }
    return category;
  },

  createCategoriesBatch: async (userId: string, categoriesTree: any[]): Promise<void> => {
    checkReadOnly();
    for (const parent of categoriesTree) {
      const parentId = crypto.randomUUID();

      const { error: pErr } = await supabase.from('categories').insert([{
        id: parentId,
        user_id: userId,
        name: parent.name,
        type: parent.type,
        color: parent.color,
        dre_category: parent.dreCategory,
        parent_id: null,
        budget_limit: 0
      }]);

      if (pErr) continue;

      if (parent.subcategories && parent.subcategories.length > 0) {
        const children = parent.subcategories.map((child: any) => ({
          id: crypto.randomUUID(),
          user_id: userId,
          name: child.name,
          type: child.type,
          color: child.color,
          dre_category: child.dreCategory,
          parent_id: parentId,
          budget_limit: 0
        }));
        await supabase.from('categories').insert(children);
      }
    }
  },

  updateCategory: async (userId: string, category: Category): Promise<void> => {
    checkReadOnly();
    const { error } = await supabase
      .from('categories')
      .update({
        name: category.name,
        type: category.type,
        color: category.color,
        parent_id: category.parentId,
        dre_category: category.dreCategory,
        budget_limit: category.budgetLimit
      })
      .eq('id', category.id)
      .eq('user_id', userId);

    if (error) {
      console.error('Error updating category:', error.message);
      throw new Error(error.message);
    }
  },

  deleteCategory: async (userId: string, id: string): Promise<void> => {
    checkReadOnly();
    const { error } = await supabase
      .from('categories')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) {
      console.error('Error deleting category:', error.message);
      throw new Error(error.message);
    }
  },

  getPaymentMethods: async (userId: string): Promise<PaymentMethod[]> => {
    const { data, error } = await supabase
      .from('payment_methods')
      .select('*')
      .eq('user_id', userId);

    if (error) return [];
    return data || [];
  },

  createPaymentMethod: async (userId: string, name: string): Promise<PaymentMethod | null> => {
    checkReadOnly();
    const { data, error } = await supabase
      .from('payment_methods')
      .insert([{ user_id: userId, name }])
      .select()
      .single();

    if (error) {
      console.error('Error creating payment method:', error.message);
      return null;
    }
    return data;
  },

  deletePaymentMethod: async (userId: string, id: string): Promise<void> => {
    checkReadOnly();
    const { error } = await supabase
      .from('payment_methods')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) {
      console.error('Error deleting payment method:', error.message);
      throw new Error(error.message);
    }
  },

  // Admin: Get all accounts from all users
  getAllAccountsForAdmin: async (): Promise<any[]> => {
    const { data, error } = await supabase
      .from('accounts')
      .select(`
  *,
  profiles: user_id(name, email, account_type)
    `);

    if (error) {
      console.error('Error fetching all accounts:', error.message);
      return [];
    }
    return data || [];
  },

  getAllTransactionsForAdmin: async (limit = 50): Promise<any[]> => {
    const { data, error } = await supabase
      .from('transactions')
      .select(`
        *,
        profiles: user_id(name, email)
      `)
      .order('date', { ascending: false })
      .limit(limit);

    if (error) {
      console.error('Error fetching all transactions:', error.message);
      return [];
    }
    return data || [];
  },


  resetUserData: async (userId: string, deleteCategories: boolean): Promise<void> => {
    checkReadOnly();
    const tablesToClear = [
      'transaction_splits',
      'credit_card_invoice_payments',
      'loan_payments',
      'loans',
      'transactions',
      'credit_cards',
      'asset_valuations',
      'assets',
      'contacts',
      'description_suggestions',
    ];

    for (const table of tablesToClear) {
      const { error } = await supabase.from(table).delete().eq('user_id', userId);
      if (error) {
        console.error(`Error resetting table ${table}:`, error.message);
        throw new Error(`Erro ao limpar ${table}: ${error.message}`);
      }
    }

    const { error: accResetErr } = await supabase
      .from('accounts')
      .update({ balance: 0, initial_balance: 0 })
      .eq('user_id', userId);
    if (accResetErr) {
      console.error('Error resetting accounts:', accResetErr.message);
      throw new Error(accResetErr.message);
    }

    if (deleteCategories) {
      const { error: catDelErr } = await supabase.from('categories').delete().eq('user_id', userId);
      if (catDelErr) {
        console.error('Error deleting categories during reset:', catDelErr.message);
        throw new Error(catDelErr.message);
      }
    }
  },
  uploadReceipt: async (userId: string, file: File): Promise<string | null> => {
    checkReadOnly();
    try {
      const fileExt = (file.name.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '') || 'bin';
      const filePath = `${userId}/${crypto.randomUUID()}.${fileExt}`;

      const { error: uploadError } = await supabase.storage
        .from('receipts')
        .upload(filePath, file);

      if (uploadError) {
        console.error('Error uploading receipt:', uploadError);
        return null;
      }

      // Bucket 'receipts' é privado: persistimos apenas o path relativo e geramos Signed URLs na leitura
      return filePath;
    } catch (error) {
      console.error('Upload exception:', error);
      return null;
    }
  },
  getReceiptSignedUrl: async (
    receiptRef?: string | null,
    expiresInSeconds = 3600,
  ): Promise<string | null> => {
    const raw = (receiptRef || '').trim();
    if (!raw) return null;

    let storagePath: string | null = null;

    const legacyMatch = raw.match(/\/storage\/v1\/object\/(?:public|sign)\/receipts\/([^?]+)/i);
    if (legacyMatch?.[1]) {
      try {
        storagePath = decodeURIComponent(legacyMatch[1]);
      } catch {
        storagePath = legacyMatch[1];
      }
    } else if (raw.startsWith('receipts://')) {
      storagePath = raw.slice('receipts://'.length);
    } else if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(raw) && !raw.startsWith('//')) {
      storagePath = raw.replace(/^\/+/, '');
    }

    if (storagePath) {
      const { data, error } = await supabase.storage
        .from('receipts')
        .createSignedUrl(storagePath, expiresInSeconds);

      if (error || !data?.signedUrl) {
        console.error('Error creating signed URL for receipt:', error?.message);
        return null;
      }
      return getSafeUrl(data.signedUrl) || null;
    }

    return getSafeUrl(raw) || null;
  },
  // --- PLANS ---
  getPlans: async (): Promise<Plan[]> => {
    const { data, error } = await supabase.from('plans').select('*');
    if (error) return [];
    return data || [];
  },

  // =====================================================
  // --- CONTACTS (Pessoas / Fornecedores) ---
  // =====================================================

  getContacts: async (userId: string): Promise<Contact[]> => {
    const { data, error } = await supabase
      .from('contacts')
      .select('*')
      .eq('user_id', userId)
      .order('fantasy_name', { ascending: true });

    if (error) {
      console.error('Error fetching contacts:', error.message);
      return [];
    }

    return (data || []).map((c: any) => ({
      id: c.id,
      userId: c.user_id,
      fantasyName: c.fantasy_name,
      legalName: c.legal_name ?? undefined,
      personType: c.person_type ?? 'FISICA',
      cpfCnpj: c.cpf_cnpj ?? undefined,
      email: c.email ?? undefined,
      phone: c.phone ?? undefined,
      whatsapp: c.whatsapp ?? undefined,
      mobile: c.mobile ?? undefined,
      labels: c.labels ?? [],
      bankerId: c.banker_id ?? undefined,
      isActive: c.is_active ?? true,
      createdAt: c.created_at,
    }));
  },

  // Check for duplicates: returns field name that is duplicated, or null
  checkContactDuplicate: async (
    userId: string,
    fields: { cpfCnpj?: string; email?: string; phone?: string },
    excludeId?: string
  ): Promise<string | null> => {
    if (fields.cpfCnpj?.trim()) {
      const cleaned = fields.cpfCnpj.replace(/\D/g, '');
      if (cleaned) {
        let cpfQuery = supabase
          .from('contacts')
          .select('id, cpf_cnpj')
          .eq('user_id', userId)
          .not('cpf_cnpj', 'is', null);

        if (excludeId) cpfQuery = cpfQuery.neq('id', excludeId);

        const { data: cpfRows, error: cpfErr } = await cpfQuery;
        if (cpfErr) {
          console.error('Error checking CPF/CNPJ duplicate:', cpfErr.message);
          throw new Error(cpfErr.message);
        }
        const hasCpfDup = (cpfRows || []).some(
          (row: any) => String(row.cpf_cnpj || '').replace(/\D/g, '') === cleaned,
        );
        if (hasCpfDup) return 'CPF/CNPJ';
      }
    }

    const checks: { field: string; column: string; value: string }[] = [];

    if (fields.email?.trim()) {
      checks.push({ field: 'E-mail', column: 'email', value: fields.email.trim().toLowerCase() });
    }
    if (fields.phone?.trim()) {
      checks.push({ field: 'Telefone', column: 'phone', value: fields.phone.trim() });
    }

    for (const check of checks) {
      let query = supabase
        .from('contacts')
        .select('id')
        .eq('user_id', userId)
        .eq(check.column, check.value);

      if (excludeId) query = query.neq('id', excludeId);

      const { data, error } = await query.limit(1);
      if (error) {
        console.error(`Error checking ${check.field} duplicate:`, error.message);
        throw new Error(error.message);
      }
      if (data && data.length > 0) return check.field;
    }

    return null;
  },

  createContact: async (userId: string, contact: Omit<Contact, 'id' | 'userId' | 'createdAt'>): Promise<{ data: Contact | null; duplicateField?: string }> => {
    checkReadOnly();

    const duplicate = await dataService.checkContactDuplicate(userId, {
      cpfCnpj: contact.cpfCnpj,
      email: contact.email,
      phone: contact.phone,
    });

    if (duplicate) return { data: null, duplicateField: duplicate };

    const { data, error } = await supabase
      .from('contacts')
      .insert([{
        user_id: userId,
        fantasy_name: contact.fantasyName,
        legal_name: contact.legalName || null,
        person_type: contact.personType,
        cpf_cnpj: contact.cpfCnpj || null,
        email: contact.email ? contact.email.toLowerCase() : null,
        phone: contact.phone || null,
        whatsapp: contact.whatsapp || null,
        mobile: contact.mobile || null,
        labels: contact.labels,
        banker_id: contact.bankerId || null,
        is_active: contact.isActive,
      }])
      .select()
      .single();

    if (error) {
      console.error('Error creating contact:', error.message);
      return { data: null };
    }

    return {
      data: {
        id: data.id,
        userId: data.user_id,
        fantasyName: data.fantasy_name,
        legalName: data.legal_name ?? undefined,
        personType: data.person_type,
        cpfCnpj: data.cpf_cnpj ?? undefined,
        email: data.email ?? undefined,
        phone: data.phone ?? undefined,
        whatsapp: data.whatsapp ?? undefined,
        mobile: data.mobile ?? undefined,
        labels: data.labels ?? [],
        bankerId: data.banker_id ?? undefined,
        isActive: data.is_active,
        createdAt: data.created_at,
      },
    };
  },

  updateContact: async (userId: string, contact: Contact): Promise<{ ok: boolean; duplicateField?: string }> => {
    checkReadOnly();

    const duplicate = await dataService.checkContactDuplicate(userId, {
      cpfCnpj: contact.cpfCnpj,
      email: contact.email,
      phone: contact.phone,
    }, contact.id);

    if (duplicate) return { ok: false, duplicateField: duplicate };

    const { error } = await supabase
      .from('contacts')
      .update({
        fantasy_name: contact.fantasyName,
        legal_name: contact.legalName || null,
        person_type: contact.personType,
        cpf_cnpj: contact.cpfCnpj || null,
        email: contact.email ? contact.email.toLowerCase() : null,
        phone: contact.phone || null,
        whatsapp: contact.whatsapp || null,
        mobile: contact.mobile || null,
        labels: contact.labels,
        banker_id: contact.bankerId || null,
        is_active: contact.isActive,
      })
      .eq('id', contact.id)
      .eq('user_id', userId);

    if (error) {
      console.error('Error updating contact:', error.message);
      return { ok: false };
    }

    return { ok: true };
  },

  deleteContact: async (userId: string, id: string): Promise<void> => {
    checkReadOnly();
    const { error } = await supabase
      .from('contacts')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) {
      console.error('Error deleting contact:', error.message);
      throw new Error(error.message);
    }
  },

  // --- DESCRIPTION SUGGESTIONS ---
  getDescriptionSuggestions: async (userId: string): Promise<any[]> => {
    const { data, error } = await supabase
      .from('description_suggestions')
      .select('id, text')
      .eq('user_id', userId)
      .order('text', { ascending: true });

    if (error) {
      console.error('Error fetching description suggestions:', error.message);
      return [];
    }

    return data || [];
  },

  addDescriptionSuggestion: async (userId: string, text: string): Promise<void> => {
    checkReadOnly();
    
    // Evitar duplicidade exata no lado do cliente
    const existing = await dataService.getDescriptionSuggestions(userId);
    if (existing.some(s => s.text.toLowerCase() === text.toLowerCase())) return;

    const { error } = await supabase
      .from('description_suggestions')
      .insert({
        user_id: userId,
        text
      });

    if (error) {
      console.error('Error adding description suggestion:', error.message);
      throw new Error(error.message);
    }
  },

  deleteDescriptionSuggestion: async (userId: string, id: string): Promise<void> => {
    checkReadOnly();
    const { error } = await supabase
      .from('description_suggestions')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) {
      console.error('Error deleting description suggestion:', error.message);
      throw new Error(error.message);
    }
  },

  // --- LOANS (EMPRÉSTIMOS) ---
  getLoans: async (userId: string): Promise<Loan[]> => {
    const [loansRes, paymentsRes] = await Promise.all([
      supabase
        .from('loans')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false }),
      supabase
        .from('loan_payments')
        .select('*')
        .eq('user_id', userId)
        .order('payment_date', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);

    if (loansRes.error) {
      console.error('Error fetching loans:', loansRes.error.message);
      return [];
    }

    const paymentsByLoan = new Map<string, LoanPayment[]>();
    if (!paymentsRes.error && paymentsRes.data) {
      for (const p of paymentsRes.data as any[]) {
        const mapped: LoanPayment = {
          id: p.id,
          loanId: p.loan_id,
          userId: p.user_id,
          paymentType: p.payment_type,
          paymentDate: p.payment_date,
          totalPaid: Number(p.total_paid),
          lateFeePaid: Number(p.late_fee_paid),
          interestPaid: Number(p.interest_paid),
          principalAmortized: Number(p.principal_amortized),
          daysOverdue: Number(p.days_overdue),
          principalBefore: Number(p.principal_before),
          principalAfter: Number(p.principal_after),
          previousDueDate: p.previous_due_date,
          newDueDate: p.new_due_date,
          accountId: p.account_id ?? undefined,
          transactionId: p.transaction_id ?? undefined,
          notes: p.notes ?? undefined,
          createdAt: p.created_at,
        };
        const list = paymentsByLoan.get(mapped.loanId) || [];
        list.push(mapped);
        paymentsByLoan.set(mapped.loanId, list);
      }
    }

    return (loansRes.data || []).map((l: any): Loan => ({
      id: l.id,
      userId: l.user_id,
      contactId: l.contact_id ?? undefined,
      bankerId: l.banker_id ?? undefined,
      bankerName: l.banker_name ?? undefined,
      accountId: l.account_id ?? undefined,
      borrowerName: l.borrower_name,
      originalPrincipal: Number(l.original_principal),
      currentPrincipal: Number(l.current_principal),
      cyclePrincipal: Number(l.cycle_principal),
      interestRate: Number(l.interest_rate),
      lateFeeType: l.late_fee_type as LoanLateFeeType,
      lateFeeValue: Number(l.late_fee_value),
      startDate: l.start_date,
      dueDate: l.due_date,
      renewalsCount: Number(l.renewals_count),
      status: l.status,
      paidOffAt: l.paid_off_at ?? undefined,
      notes: l.notes ?? undefined,
      createdTransactionId: l.created_transaction_id ?? undefined,
      createdAt: l.created_at,
      updatedAt: l.updated_at ?? undefined,
      payments: paymentsByLoan.get(l.id) || [],
    }));
  },

  createLoan: async (
    userId: string,
    payload: {
      contactId?: string;
      bankerId?: string;
      bankerName?: string;
      borrowerName: string;
      originalPrincipal: number;
      interestRate: number;
      lateFeeType: LoanLateFeeType;
      lateFeeValue: number;
      startDate: string;
      notes?: string;
      postToCashFlow: boolean;
      accountId?: string;
      categoryId?: string;
      paymentMethodId?: string;
    },
  ): Promise<{ ok: boolean; error?: string }> => {
    checkReadOnly();

    const principal = roundMoney(payload.originalPrincipal);
    const dueDate = addDaysISO(payload.startDate, 30);
    let createdTransactionId: string | null = null;

    if (payload.postToCashFlow && payload.accountId) {
      const tx = await dataService.createTransaction(userId, {
        description: `Empréstimo concedido - ${payload.borrowerName}`,
        amount: principal,
        date: payload.startDate,
        paymentDate: payload.startDate,
        type: 'EXPENSE',
        status: 'PAID',
        accountId: payload.accountId,
        categoryId: payload.categoryId || null,
        paymentMethodId: payload.paymentMethodId || null,
        contactId: payload.contactId || null,
        isRecurring: false,
        observation: `Capital emprestado: ${formatCurrencyBRL(principal)} | Juros: ${payload.interestRate}% / 30 dias | 1º vencimento: ${dueDate}${payload.notes ? ` | ${payload.notes}` : ''}`,
      });
      if (!tx?.id) {
        return {
          ok: false,
          error: 'Não foi possível registrar a saída do empréstimo no fluxo de caixa.',
        };
      }
      createdTransactionId = tx.id;
    }

    const { error } = await supabase.from('loans').insert([
      {
        user_id: userId,
        contact_id: payload.contactId || null,
        banker_id: payload.bankerId || null,
        banker_name: payload.bankerName?.trim() || null,
        account_id: payload.accountId || null,
        borrower_name: payload.borrowerName.trim(),
        original_principal: principal,
        current_principal: principal,
        cycle_principal: principal,
        interest_rate: payload.interestRate,
        late_fee_type: payload.lateFeeType,
        late_fee_value: payload.lateFeeValue,
        start_date: payload.startDate,
        due_date: dueDate,
        renewals_count: 0,
        status: 'ACTIVE',
        notes: payload.notes?.trim() || null,
        created_transaction_id: createdTransactionId,
      },
    ]);

    if (error) {
      console.error('Error creating loan:', error.message);
      if (createdTransactionId) {
        await supabase
          .from('transactions')
          .delete()
          .eq('id', createdTransactionId)
          .eq('user_id', userId);
      }
      return { ok: false, error: error.message };
    }

    return { ok: true };
  },

  registerLoanPayment: async (
    userId: string,
    loan: Loan,
    payload: {
      paymentType: LoanPaymentType;
      paymentDate: string;
      amount: number;
      notes?: string;
      postToCashFlow: boolean;
      accountId?: string;
      categoryId?: string;
      paymentMethodId?: string;
    },
  ): Promise<{ ok: boolean; error?: string }> => {
    checkReadOnly();

    const { data: freshRow, error: freshErr } = await supabase
      .from('loans')
      .select('*')
      .eq('id', loan.id)
      .eq('user_id', userId)
      .maybeSingle();

    if (freshErr) {
      return { ok: false, error: freshErr.message };
    }
    if (!freshRow) {
      return { ok: false, error: 'Empréstimo não encontrado.' };
    }

    const freshLoan: Loan = {
      ...loan,
      contactId: freshRow.contact_id ?? undefined,
      borrowerName: freshRow.borrower_name,
      originalPrincipal: Number(freshRow.original_principal),
      currentPrincipal: Number(freshRow.current_principal),
      cyclePrincipal: Number(freshRow.cycle_principal),
      interestRate: Number(freshRow.interest_rate),
      lateFeeType: freshRow.late_fee_type as LoanLateFeeType,
      lateFeeValue: Number(freshRow.late_fee_value),
      startDate: freshRow.start_date,
      dueDate: freshRow.due_date,
      renewalsCount: Number(freshRow.renewals_count),
      status: freshRow.status,
    };

    const sim = simulateLoanPayment(
      freshLoan,
      payload.paymentType,
      payload.paymentDate,
      payload.amount,
    );

    if (!sim.valid) {
      return { ok: false, error: sim.error || 'Simulação de pagamento inválida.' };
    }

    let transactionId: string | null = null;
    if (payload.postToCashFlow && payload.accountId) {
      const breakdownParts: string[] = [];
      if (sim.lateFeePaid > 0) {
        breakdownParts.push(`Encargos: ${formatCurrencyBRL(sim.lateFeePaid)}`);
      }
      if (sim.interestPaid > 0) {
        breakdownParts.push(`Juros: ${formatCurrencyBRL(sim.interestPaid)}`);
      }
      if (sim.principalAmortized > 0) {
        breakdownParts.push(`Amortização: ${formatCurrencyBRL(sim.principalAmortized)}`);
      }

      const tx = await dataService.createTransaction(userId, {
        description: `${LOAN_PAYMENT_TYPE_LABELS[sim.paymentType]} - ${freshLoan.borrowerName}`,
        amount: sim.totalPaid,
        date: sim.paymentDate,
        paymentDate: sim.paymentDate,
        type: 'INCOME',
        status: 'PAID',
        accountId: payload.accountId,
        categoryId: payload.categoryId || null,
        paymentMethodId: payload.paymentMethodId || null,
        contactId: freshLoan.contactId || null,
        isRecurring: false,
        observation: `${breakdownParts.join(' | ')} | Saldo após: ${formatCurrencyBRL(sim.principalAfter)}${payload.notes ? ` | ${payload.notes}` : ''}`,
      });
      if (!tx?.id) {
        return {
          ok: false,
          error: 'Não foi possível registrar o recebimento do empréstimo no fluxo de caixa.',
        };
      }
      transactionId = tx.id;
    }

    const { data: insertedPayment, error: paymentError } = await supabase
      .from('loan_payments')
      .insert([
        {
          loan_id: freshLoan.id,
          user_id: userId,
          payment_type: sim.paymentType,
          payment_date: sim.paymentDate,
          total_paid: sim.totalPaid,
          late_fee_paid: sim.lateFeePaid,
          interest_paid: sim.interestPaid,
          principal_amortized: sim.principalAmortized,
          days_overdue: sim.daysOverdue,
          principal_before: sim.principalBefore,
          principal_after: sim.principalAfter,
          previous_due_date: sim.previousDueDate,
          new_due_date: sim.newDueDate,
          account_id: payload.accountId || null,
          transaction_id: transactionId,
          notes: payload.notes?.trim() || null,
        },
      ])
      .select('id')
      .single();

    if (paymentError || !insertedPayment) {
      console.error('Error registering loan payment:', paymentError?.message);
      if (transactionId) {
        await supabase
          .from('transactions')
          .delete()
          .eq('id', transactionId)
          .eq('user_id', userId);
      }
      return { ok: false, error: paymentError?.message || 'Erro ao registrar pagamento.' };
    }

    const { error: loanUpdateError } = await supabase
      .from('loans')
      .update({
        current_principal: sim.principalAfter,
        cycle_principal: sim.nextCyclePrincipal,
        due_date: sim.newDueDate,
        renewals_count: sim.newRenewalsCount,
        status: sim.newStatus,
        paid_off_at: sim.newStatus === 'PAID_OFF' ? sim.paymentDate : null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', freshLoan.id)
      .eq('user_id', userId);

    if (loanUpdateError) {
      console.error('Error updating loan after payment:', loanUpdateError.message);
      await supabase
        .from('loan_payments')
        .delete()
        .eq('id', insertedPayment.id)
        .eq('user_id', userId);
      if (transactionId) {
        await supabase
          .from('transactions')
          .delete()
          .eq('id', transactionId)
          .eq('user_id', userId);
      }
      return { ok: false, error: loanUpdateError.message };
    }

    return { ok: true };
  },

  deleteLoan: async (userId: string, loanId: string): Promise<void> => {
    checkReadOnly();
    const { error } = await supabase
      .from('loans')
      .delete()
      .eq('id', loanId)
      .eq('user_id', userId);

    if (error) {
      console.error('Error deleting loan:', error.message);
      throw new Error(error.message);
    }
  },

  // =====================================================
  // --- CREDIT CARDS (CARTÕES DE CRÉDITO) ---
  // =====================================================

  getCreditCards: async (userId: string): Promise<CreditCard[]> => {
    const { data, error } = await supabase
      .from('credit_cards')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: true });

    if (error) {
      console.error('Error fetching credit cards:', error.message);
      return [];
    }

    return (data || []).map((c: any): CreditCard => ({
      id: c.id,
      userId: c.user_id,
      name: c.name,
      brand: (c.brand as CreditCardBrand) || 'VISA',
      lastFourDigits: c.last_four_digits ?? undefined,
      creditLimit: Number(c.credit_limit || 0),
      closingDay: Number(c.closing_day),
      dueDay: Number(c.due_day),
      color: c.color || '#0F172A',
      defaultPaymentAccountId: c.default_payment_account_id ?? undefined,
      isActive: c.is_active ?? true,
      notes: c.notes ?? undefined,
      createdAt: c.created_at,
      updatedAt: c.updated_at ?? undefined,
    }));
  },

  createCreditCard: async (
    userId: string,
    card: Omit<CreditCard, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
  ): Promise<{ ok: boolean; data?: CreditCard; error?: string }> => {
    checkReadOnly();

    const { data, error } = await supabase
      .from('credit_cards')
      .insert([
        {
          user_id: userId,
          name: card.name.trim(),
          brand: card.brand || 'VISA',
          last_four_digits: card.lastFourDigits?.trim() || null,
          credit_limit: roundMoney(card.creditLimit),
          closing_day: Math.min(31, Math.max(1, Math.trunc(card.closingDay))),
          due_day: Math.min(31, Math.max(1, Math.trunc(card.dueDay))),
          color: card.color || '#0F172A',
          default_payment_account_id: card.defaultPaymentAccountId || null,
          is_active: card.isActive ?? true,
          notes: card.notes?.trim() || null,
        },
      ])
      .select()
      .single();

    if (error || !data) {
      console.error('Error creating credit card:', error?.message);
      return { ok: false, error: error?.message || 'Erro ao criar cartão.' };
    }

    return {
      ok: true,
      data: {
        id: data.id,
        userId: data.user_id,
        name: data.name,
        brand: (data.brand as CreditCardBrand) || 'VISA',
        lastFourDigits: data.last_four_digits ?? undefined,
        creditLimit: Number(data.credit_limit || 0),
        closingDay: Number(data.closing_day),
        dueDay: Number(data.due_day),
        color: data.color || '#0F172A',
        defaultPaymentAccountId: data.default_payment_account_id ?? undefined,
        isActive: data.is_active ?? true,
        notes: data.notes ?? undefined,
        createdAt: data.created_at,
        updatedAt: data.updated_at ?? undefined,
      },
    };
  },

  updateCreditCard: async (
    userId: string,
    card: CreditCard,
  ): Promise<{ ok: boolean; error?: string }> => {
    checkReadOnly();

    const { error } = await supabase
      .from('credit_cards')
      .update({
        name: card.name.trim(),
        brand: card.brand || 'VISA',
        last_four_digits: card.lastFourDigits?.trim() || null,
        credit_limit: roundMoney(card.creditLimit),
        closing_day: Math.min(31, Math.max(1, Math.trunc(card.closingDay))),
        due_day: Math.min(31, Math.max(1, Math.trunc(card.dueDay))),
        color: card.color || '#0F172A',
        default_payment_account_id: card.defaultPaymentAccountId || null,
        is_active: card.isActive,
        notes: card.notes?.trim() || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', card.id)
      .eq('user_id', userId);

    if (error) {
      console.error('Error updating credit card:', error.message);
      return { ok: false, error: error.message };
    }

    return { ok: true };
  },

  deleteCreditCard: async (
    userId: string,
    cardId: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    checkReadOnly();

    const { error } = await supabase
      .from('credit_cards')
      .delete()
      .eq('id', cardId)
      .eq('user_id', userId);

    if (error) {
      console.error('Error deleting credit card:', error.message);
      return { ok: false, error: error.message };
    }

    return { ok: true };
  },

  getCreditCardInvoicePayments: async (
    userId: string,
  ): Promise<CreditCardInvoicePayment[]> => {
    const { data, error } = await supabase
      .from('credit_card_invoice_payments')
      .select('*')
      .eq('user_id', userId)
      .order('payment_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching credit card invoice payments:', error.message);
      return [];
    }

    return (data || []).map((p: any): CreditCardInvoicePayment => ({
      id: p.id,
      creditCardId: p.credit_card_id,
      userId: p.user_id,
      invoiceMonth: p.invoice_month,
      amount: Number(p.amount || 0),
      paymentDate: p.payment_date,
      accountId: p.account_id ?? undefined,
      transactionId: p.transaction_id ?? undefined,
      notes: p.notes ?? undefined,
      createdAt: p.created_at,
    }));
  },

  getTransactionSplits: async (userId: string): Promise<TransactionSplit[]> => {
    const { data, error } = await supabase
      .from('transaction_splits')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching transaction splits:', error.message);
      return [];
    }

    return (data || []).map((s: any): TransactionSplit => ({
      id: s.id,
      userId: s.user_id,
      sourceTransactionId: s.source_transaction_id,
      receivableTransactionId: s.receivable_transaction_id ?? undefined,
      contactId: s.contact_id,
      splitMode: s.split_mode as CardSplitMode,
      splitValue: Number(s.split_value || 0),
      amount: Number(s.amount || 0),
      createdAt: s.created_at,
    }));
  },

  createCreditCardPurchase: async (
    userId: string,
    payload: CreditCardPurchasePayload,
  ): Promise<{ ok: boolean; error?: string }> => {
    checkReadOnly();

    const { data: cardRow, error: cardErr } = await supabase
      .from('credit_cards')
      .select('*')
      .eq('id', payload.creditCardId)
      .eq('user_id', userId)
      .single();

    if (cardErr || !cardRow) {
      return { ok: false, error: 'Cartão de crédito não encontrado.' };
    }

    const splitResult = computePurchaseSplit(
      payload.totalAmount,
      payload.cardPurchaseFormat,
      payload.splitMode || 'AMOUNT',
      payload.participants || [],
    );

    if (!splitResult.valid) {
      return { ok: false, error: splitResult.error || 'Rateio inválido.' };
    }

    const isFixedRecurring = Boolean(payload.isFixedRecurring);
    const installments = isFixedRecurring
      ? 1
      : Math.max(1, Math.trunc(payload.installments || 1));
    const allocations = isFixedRecurring
      ? Array.from({ length: 12 }, (_, monthIndex) => ({
          installmentIndex: monthIndex,
          installmentNumber: 1,
          totalAmount: roundMoney(payload.totalAmount),
          ownerAmount: splitResult.ownerAmount,
          thirdPartyAmount: splitResult.thirdPartyAmount,
          participants: splitResult.participants.map((p) => ({
            contactId: p.contactId,
            splitMode: p.splitMode,
            splitValue: p.splitValue,
            amount: p.amount,
          })),
        }))
      : buildInstallmentSplits(splitResult, installments);
    const groupId = isFixedRecurring || installments > 1 ? crypto.randomUUID() : null;
    const description = payload.description.trim();
    const closingDay = Number(cardRow.closing_day);
    const dueDay = Number(cardRow.due_day);
    const defaultAccountId = cardRow.default_payment_account_id || null;

    const expenseRows: any[] = [];
    const reimbursementRows: any[] = [];
    const splitRows: any[] = [];

    for (const alloc of allocations) {
      const schedule = computeInvoiceMonthAndDueDate(
        payload.purchaseDate,
        closingDay,
        dueDay,
        alloc.installmentIndex,
      );

      const expenseId = crypto.randomUUID();
      expenseRows.push({
        id: expenseId,
        user_id: userId,
        description,
        amount: alloc.totalAmount,
        date: schedule.dueDate,
        payment_date: null,
        type: 'EXPENSE',
        status: 'PENDING',
        category_id: payload.categoryId || null,
        account_id: null,
        to_account_id: null,
        payment_method_id: payload.paymentMethodId || null,
        observation: payload.observation?.trim() || null,
        tags: payload.tags && payload.tags.length > 0 ? payload.tags : null,
        receipt_url: payload.receiptUrl || null,
        group_id: groupId,
        is_recurring: isFixedRecurring || installments > 1,
        recurring_type: isFixedRecurring
          ? 'FIXED'
          : installments > 1
          ? 'INSTALLMENT'
          : null,
        installment_current: !isFixedRecurring && installments > 1 ? alloc.installmentNumber : null,
        installment_total: !isFixedRecurring && installments > 1 ? installments : null,
        parent_id: null,
        contact_id: payload.contactId || null,
        credit_card_id: cardRow.id,
        card_purchase_format: payload.cardPurchaseFormat,
        card_invoice_month: schedule.invoiceMonth,
        purchase_date: payload.purchaseDate,
        owner_amount: alloc.ownerAmount,
        third_party_amount: alloc.thirdPartyAmount,
        is_card_invoice_payment: false,
        is_third_party_reimbursement: false,
        source_card_transaction_id: null,
      });

      if (payload.cardPurchaseFormat !== 'FULL' && alloc.participants.length > 0) {
        for (const participant of alloc.participants) {
          const reimbursementId = crypto.randomUUID();
          reimbursementRows.push({
            id: reimbursementId,
            user_id: userId,
            description: `Reembolso ${cardRow.name} - ${description}`,
            amount: participant.amount,
            date: schedule.dueDate,
            payment_date: null,
            type: 'INCOME',
            status: 'PENDING',
            category_id: payload.reimbursementCategoryId || null,
            account_id: defaultAccountId,
            to_account_id: null,
            payment_method_id: null,
            observation: payload.observation?.trim() || null,
            tags: payload.tags && payload.tags.length > 0 ? payload.tags : null,
            group_id: null,
            is_recurring: isFixedRecurring || installments > 1,
            recurring_type: isFixedRecurring
              ? 'FIXED'
              : installments > 1
              ? 'INSTALLMENT'
              : null,
            installment_current: !isFixedRecurring && installments > 1 ? alloc.installmentNumber : null,
            installment_total: !isFixedRecurring && installments > 1 ? installments : null,
            parent_id: null,
            contact_id: participant.contactId,
            credit_card_id: cardRow.id,
            card_purchase_format: null,
            card_invoice_month: schedule.invoiceMonth,
            purchase_date: payload.purchaseDate,
            owner_amount: null,
            third_party_amount: null,
            is_card_invoice_payment: false,
            is_third_party_reimbursement: true,
            source_card_transaction_id: expenseId,
          });

          splitRows.push({
            user_id: userId,
            source_transaction_id: expenseId,
            receivable_transaction_id: reimbursementId,
            contact_id: participant.contactId,
            split_mode: participant.splitMode,
            split_value: participant.splitValue,
            amount: participant.amount,
          });
        }
      }
    }

    const { error: expErr } = await supabase.from('transactions').insert(expenseRows);
    if (expErr) {
      console.error('Error creating card purchase expenses:', expErr.message);
      return { ok: false, error: expErr.message };
    }

    if (reimbursementRows.length > 0) {
      const { error: reimbErr } = await supabase
        .from('transactions')
        .insert(reimbursementRows);
      if (reimbErr) {
        console.error('Error creating third-party reimbursements:', reimbErr.message);
        await supabase
          .from('transactions')
          .delete()
          .in('id', expenseRows.map((r) => r.id))
          .eq('user_id', userId);
        return { ok: false, error: reimbErr.message };
      }
    }

    if (splitRows.length > 0) {
      const { error: splitErr } = await supabase
        .from('transaction_splits')
        .insert(splitRows);
      if (splitErr) {
        console.error('Error creating transaction splits:', splitErr.message);
        const idsToCleanup = [
          ...expenseRows.map((r) => r.id),
          ...reimbursementRows.map((r) => r.id),
        ];
        await supabase
          .from('transactions')
          .delete()
          .in('id', idsToCleanup)
          .eq('user_id', userId);
        return { ok: false, error: splitErr.message };
      }
    }

    return { ok: true };
  },

  payCreditCardInvoice: async (
    userId: string,
    payload: PayCreditCardInvoicePayload,
  ): Promise<{ ok: boolean; error?: string }> => {
    checkReadOnly();

    const amount = roundMoney(payload.amount);
    if (amount <= 0) {
      return { ok: false, error: 'O valor do pagamento deve ser maior que zero.' };
    }
    if (!payload.accountId) {
      return { ok: false, error: 'Selecione a conta de origem do pagamento.' };
    }

    const { data: cardRow, error: cardErr } = await supabase
      .from('credit_cards')
      .select('id, name')
      .eq('id', payload.creditCardId)
      .eq('user_id', userId)
      .maybeSingle();

    if (cardErr || !cardRow) {
      return { ok: false, error: 'Cartão de crédito não encontrado ou sem permissão.' };
    }

    const txId = crypto.randomUUID();
    const { error: txErr } = await supabase.from('transactions').insert([
      {
        id: txId,
        user_id: userId,
        description: `Pagamento Fatura ${cardRow?.name || 'Cartão'} (${payload.invoiceMonth})`,
        amount,
        date: payload.paymentDate,
        payment_date: payload.paymentDate,
        type: 'TRANSFER',
        status: 'PAID',
        account_id: payload.accountId,
        to_account_id: null,
        category_id: null,
        payment_method_id: null,
        observation: payload.notes?.trim() || null,
        is_recurring: false,
        credit_card_id: payload.creditCardId,
        card_invoice_month: payload.invoiceMonth,
        is_card_invoice_payment: true,
        is_third_party_reimbursement: false,
      },
    ]);

    if (txErr) {
      console.error('Error creating invoice payment transaction:', txErr.message);
      return { ok: false, error: txErr.message };
    }

    const { error: payErr } = await supabase
      .from('credit_card_invoice_payments')
      .insert([
        {
          credit_card_id: payload.creditCardId,
          user_id: userId,
          invoice_month: payload.invoiceMonth,
          amount,
          payment_date: payload.paymentDate,
          account_id: payload.accountId,
          transaction_id: txId,
          notes: payload.notes?.trim() || null,
        },
      ]);

    if (payErr) {
      console.error('Error registering invoice payment:', payErr.message);
      await supabase.from('transactions').delete().eq('id', txId).eq('user_id', userId);
      return { ok: false, error: payErr.message };
    }

    const [paymentsRes, invoiceTxRes] = await Promise.all([
      supabase
        .from('credit_card_invoice_payments')
        .select('amount')
        .eq('user_id', userId)
        .eq('credit_card_id', payload.creditCardId)
        .eq('invoice_month', payload.invoiceMonth),
      supabase
        .from('transactions')
        .select('id, amount, status')
        .eq('user_id', userId)
        .eq('credit_card_id', payload.creditCardId)
        .eq('card_invoice_month', payload.invoiceMonth)
        .eq('type', 'EXPENSE')
        .eq('is_card_invoice_payment', false)
        .eq('is_third_party_reimbursement', false)
        .is('parent_id', null),
    ]);

    if (paymentsRes.error) {
      console.error('Error fetching invoice payments after pay:', paymentsRes.error.message);
      return { ok: false, error: paymentsRes.error.message };
    }
    if (invoiceTxRes.error) {
      console.error('Error fetching invoice items after pay:', invoiceTxRes.error.message);
      return { ok: false, error: invoiceTxRes.error.message };
    }

    const totalPaid = roundMoney(
      (paymentsRes.data || []).reduce((acc: number, p: any) => acc + Number(p.amount || 0), 0),
    );
    const invoiceItems = invoiceTxRes.data || [];
    const invoiceTotal = roundMoney(
      invoiceItems.reduce((acc: number, t: any) => acc + Number(t.amount || 0), 0),
    );

    if (invoiceTotal > 0 && totalPaid >= invoiceTotal - 0.01) {
      const pendingIds = invoiceItems
        .filter((t: any) => t.status === 'PENDING')
        .map((t: any) => t.id);

      if (pendingIds.length > 0) {
        const { error: settleErr } = await supabase
          .from('transactions')
          .update({
            status: 'PAID',
            payment_date: payload.paymentDate,
          })
          .in('id', pendingIds)
          .eq('user_id', userId);
        if (settleErr) {
          console.error('Error settling invoice transactions:', settleErr.message);
          return { ok: false, error: settleErr.message };
        }
      }
    }

    return { ok: true };
  },

  deleteCreditCardInvoicePayment: async (
    userId: string,
    payment: CreditCardInvoicePayment,
  ): Promise<{ ok: boolean; error?: string }> => {
    checkReadOnly();

    const { error: delPayErr } = await supabase
      .from('credit_card_invoice_payments')
      .delete()
      .eq('id', payment.id)
      .eq('user_id', userId);

    if (delPayErr) {
      console.error('Error deleting invoice payment:', delPayErr.message);
      return { ok: false, error: delPayErr.message };
    }

    if (payment.transactionId) {
      const { error: delTxErr } = await supabase
        .from('transactions')
        .delete()
        .eq('id', payment.transactionId)
        .eq('user_id', userId);
      if (delTxErr) {
        console.error('Error deleting linked invoice payment transaction:', delTxErr.message);
        await supabase.from('credit_card_invoice_payments').insert([
          {
            id: payment.id,
            credit_card_id: payment.creditCardId,
            user_id: userId,
            invoice_month: payment.invoiceMonth,
            amount: payment.amount,
            payment_date: payment.paymentDate,
            account_id: payment.accountId ?? null,
            transaction_id: payment.transactionId ?? null,
            notes: payment.notes ?? null,
          },
        ]);
        return { ok: false, error: delTxErr.message };
      }
    }

    const [paymentsRes, invoiceTxRes] = await Promise.all([
      supabase
        .from('credit_card_invoice_payments')
        .select('amount')
        .eq('user_id', userId)
        .eq('credit_card_id', payment.creditCardId)
        .eq('invoice_month', payment.invoiceMonth),
      supabase
        .from('transactions')
        .select('id, amount, status')
        .eq('user_id', userId)
        .eq('credit_card_id', payment.creditCardId)
        .eq('card_invoice_month', payment.invoiceMonth)
        .eq('type', 'EXPENSE')
        .eq('is_card_invoice_payment', false)
        .eq('is_third_party_reimbursement', false)
        .is('parent_id', null),
    ]);

    if (paymentsRes.error) {
      console.error('Error fetching remaining invoice payments:', paymentsRes.error.message);
      return { ok: false, error: paymentsRes.error.message };
    }
    if (invoiceTxRes.error) {
      console.error('Error fetching invoice items on reversal:', invoiceTxRes.error.message);
      return { ok: false, error: invoiceTxRes.error.message };
    }

    const remainingPaid = roundMoney(
      (paymentsRes.data || []).reduce((acc: number, p: any) => acc + Number(p.amount || 0), 0),
    );
    const invoiceItems = invoiceTxRes.data || [];
    const invoiceTotal = roundMoney(
      invoiceItems.reduce((acc: number, t: any) => acc + Number(t.amount || 0), 0),
    );

    if (remainingPaid < invoiceTotal - 0.01) {
      const paidIds = invoiceItems
        .filter((t: any) => t.status === 'PAID')
        .map((t: any) => t.id);

      if (paidIds.length > 0) {
        const { error: reopenErr } = await supabase
          .from('transactions')
          .update({
            status: 'PENDING',
            payment_date: null,
          })
          .in('id', paidIds)
          .eq('user_id', userId);
        if (reopenErr) {
          console.error('Error reopening invoice items:', reopenErr.message);
          return { ok: false, error: reopenErr.message };
        }
      }
    }

    return { ok: true };
  },

  // =====================================================
  // --- ASSETS (PATRIMÔNIO) ---
  // =====================================================

  getAssets: async (userId: string): Promise<Asset[]> => {
    const [assetsRes, valuationsRes] = await Promise.all([
      supabase
        .from('assets')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false }),
      supabase
        .from('asset_valuations')
        .select('*')
        .eq('user_id', userId)
        .order('valuation_date', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);

    if (assetsRes.error) {
      console.error('Error fetching assets:', assetsRes.error.message);
      return [];
    }

    const valuationsByAsset = new Map<string, AssetValuation[]>();
    if (!valuationsRes.error && valuationsRes.data) {
      for (const v of valuationsRes.data as any[]) {
        const mapped: AssetValuation = {
          id: v.id,
          assetId: v.asset_id,
          userId: v.user_id,
          valuationDate: v.valuation_date,
          marketValue: Number(v.market_value || 0),
          notes: v.notes ?? undefined,
          createdAt: v.created_at,
        };
        const list = valuationsByAsset.get(mapped.assetId) || [];
        list.push(mapped);
        valuationsByAsset.set(mapped.assetId, list);
      }
    }

    return (assetsRes.data || []).map((a: any): Asset => ({
      id: a.id,
      userId: a.user_id,
      name: a.name,
      category: (a.category as AssetCategory) || 'RIGHTS_OTHER',
      subcategory: a.subcategory ?? undefined,
      liquidity: (a.liquidity as AssetLiquidity) || 'LOW',
      status: (a.status as AssetStatus) || 'ACTIVE',
      acquisitionDate: a.acquisition_date ?? undefined,
      acquisitionValue:
        a.acquisition_value !== null && a.acquisition_value !== undefined
          ? Number(a.acquisition_value)
          : undefined,
      marketValue: Number(a.market_value || 0),
      lastValuationDate: a.last_valuation_date ?? undefined,
      isPaidOff: Boolean(a.is_paid_off),
      financingLabel: a.financing_label ?? undefined,
      institution: a.institution ?? undefined,
      locationOrIdentifier: a.location_or_identifier ?? undefined,
      color: a.color || '#2563EB',
      notes: a.notes ?? undefined,
      soldDate: a.sold_date ?? undefined,
      soldValue:
        a.sold_value !== null && a.sold_value !== undefined
          ? Number(a.sold_value)
          : undefined,
      createdAt: a.created_at,
      updatedAt: a.updated_at ?? undefined,
      valuations: valuationsByAsset.get(a.id) || [],
    }));
  },

  createAsset: async (
    userId: string,
    payload: CreateAssetPayload,
  ): Promise<{
    ok: boolean;
    data?: Asset;
    createdTransactionsCount?: number;
    error?: string;
  }> => {
    checkReadOnly();

    const now = new Date();
    const todayISO = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const lastValuationDate =
      payload.lastValuationDate || payload.acquisitionDate || todayISO;
    const marketValue = roundMoney(payload.marketValue);
    const acquisitionValue =
      payload.acquisitionValue !== undefined && payload.acquisitionValue !== null
        ? roundMoney(payload.acquisitionValue)
        : null;
    const defaultColor =
      payload.color || ASSET_CATEGORY_CONFIG[payload.category]?.defaultColor || '#2563EB';

    const assetId = crypto.randomUUID();
    const transactionRows = buildAssetTransactionRows(
      userId,
      assetId,
      payload.name.trim(),
      payload.installmentPlan,
      payload.customPayments,
    );
    const hasPendingTransactions = transactionRows.some(
      (row) => row.status === 'PENDING',
    );
    const effectiveIsPaidOff = hasPendingTransactions
      ? false
      : Boolean(payload.isPaidOff);

    const { data: assetRow, error: assetErr } = await supabase
      .from('assets')
      .insert([
        {
          id: assetId,
          user_id: userId,
          name: payload.name.trim(),
          category: payload.category,
          subcategory: payload.subcategory?.trim() || null,
          liquidity: payload.liquidity,
          status: payload.status || 'ACTIVE',
          acquisition_date: payload.acquisitionDate || null,
          acquisition_value: acquisitionValue,
          market_value: marketValue,
          last_valuation_date: lastValuationDate,
          is_paid_off: effectiveIsPaidOff,
          financing_label: payload.financingLabel?.trim() || null,
          institution: payload.institution?.trim() || null,
          location_or_identifier: payload.locationOrIdentifier?.trim() || null,
          color: defaultColor,
          notes: payload.notes?.trim() || null,
        },
      ])
      .select()
      .single();

    if (assetErr || !assetRow) {
      console.error('Error creating asset:', assetErr?.message);
      return { ok: false, error: assetErr?.message || 'Erro ao criar bem.' };
    }

    const { data: valRow, error: valErr } = await supabase
      .from('asset_valuations')
      .insert([
        {
          asset_id: assetRow.id,
          user_id: userId,
          valuation_date: lastValuationDate,
          market_value: marketValue,
          notes: 'Avaliação inicial',
        },
      ])
      .select()
      .single();

    if (valErr) {
      console.error('Error creating initial asset valuation:', valErr.message);
      await supabase.from('assets').delete().eq('id', assetRow.id).eq('user_id', userId);
      return { ok: false, error: valErr.message };
    }

    if (transactionRows.length > 0) {
      const { error: txErr } = await supabase
        .from('transactions')
        .insert(transactionRows);
      if (txErr) {
        console.error('Error creating asset transactions:', txErr.message);
        await supabase.from('assets').delete().eq('id', assetRow.id).eq('user_id', userId);
        return { ok: false, error: txErr.message };
      }
    }

    const mappedValuations: AssetValuation[] = valRow
      ? [
          {
            id: valRow.id,
            assetId: valRow.asset_id,
            userId: valRow.user_id,
            valuationDate: valRow.valuation_date,
            marketValue: Number(valRow.market_value || 0),
            notes: valRow.notes ?? undefined,
            createdAt: valRow.created_at,
          },
        ]
      : [];

    const mappedAsset: Asset = {
      id: assetRow.id,
      userId: assetRow.user_id,
      name: assetRow.name,
      category: (assetRow.category as AssetCategory) || 'RIGHTS_OTHER',
      subcategory: assetRow.subcategory ?? undefined,
      liquidity: (assetRow.liquidity as AssetLiquidity) || 'LOW',
      status: (assetRow.status as AssetStatus) || 'ACTIVE',
      acquisitionDate: assetRow.acquisition_date ?? undefined,
      acquisitionValue:
        assetRow.acquisition_value !== null && assetRow.acquisition_value !== undefined
          ? Number(assetRow.acquisition_value)
          : undefined,
      marketValue: Number(assetRow.market_value || 0),
      lastValuationDate: assetRow.last_valuation_date ?? undefined,
      isPaidOff: Boolean(assetRow.is_paid_off),
      financingLabel: assetRow.financing_label ?? undefined,
      institution: assetRow.institution ?? undefined,
      locationOrIdentifier: assetRow.location_or_identifier ?? undefined,
      color: assetRow.color || '#2563EB',
      notes: assetRow.notes ?? undefined,
      soldDate: assetRow.sold_date ?? undefined,
      soldValue:
        assetRow.sold_value !== null && assetRow.sold_value !== undefined
          ? Number(assetRow.sold_value)
          : undefined,
      createdAt: assetRow.created_at,
      updatedAt: assetRow.updated_at ?? undefined,
      valuations: mappedValuations,
    };

    return {
      ok: true,
      data: mappedAsset,
      createdTransactionsCount: transactionRows.length,
    };
  },

  updateAsset: async (
    userId: string,
    asset: Asset,
  ): Promise<{ ok: boolean; error?: string }> => {
    checkReadOnly();

    const { error } = await supabase
      .from('assets')
      .update({
        name: asset.name.trim(),
        category: asset.category,
        subcategory: asset.subcategory?.trim() || null,
        liquidity: asset.liquidity,
        status: asset.status,
        acquisition_date: asset.acquisitionDate || null,
        acquisition_value:
          asset.acquisitionValue !== undefined && asset.acquisitionValue !== null
            ? roundMoney(asset.acquisitionValue)
            : null,
        market_value: roundMoney(asset.marketValue),
        last_valuation_date: asset.lastValuationDate || null,
        is_paid_off: Boolean(asset.isPaidOff),
        financing_label: asset.financingLabel?.trim() || null,
        institution: asset.institution?.trim() || null,
        location_or_identifier: asset.locationOrIdentifier?.trim() || null,
        color: asset.color || '#2563EB',
        notes: asset.notes?.trim() || null,
        sold_date: asset.status === 'SOLD' ? asset.soldDate || null : null,
        sold_value:
          asset.status === 'SOLD' &&
          asset.soldValue !== undefined &&
          asset.soldValue !== null
            ? roundMoney(asset.soldValue)
            : null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', asset.id)
      .eq('user_id', userId);

    if (error) {
      console.error('Error updating asset:', error.message);
      return { ok: false, error: error.message };
    }

    return { ok: true };
  },

  recordAssetValuation: async (
    userId: string,
    assetId: string,
    marketValue: number,
    valuationDate: string,
    notes?: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    checkReadOnly();

    const normalizedValue = roundMoney(marketValue);
    if (normalizedValue < 0) {
      return { ok: false, error: 'O valor de mercado não pode ser negativo.' };
    }

    const { data: assetRow, error: assetCheckErr } = await supabase
      .from('assets')
      .select('id')
      .eq('id', assetId)
      .eq('user_id', userId)
      .maybeSingle();

    if (assetCheckErr || !assetRow) {
      return { ok: false, error: 'Bem/ativo não encontrado ou sem permissão.' };
    }

    const { data: insertedVal, error: valErr } = await supabase
      .from('asset_valuations')
      .insert([
        {
          asset_id: assetId,
          user_id: userId,
          valuation_date: valuationDate,
          market_value: normalizedValue,
          notes: notes?.trim() || null,
        },
      ])
      .select('id')
      .single();

    if (valErr || !insertedVal) {
      console.error('Error recording asset valuation:', valErr?.message);
      return { ok: false, error: valErr?.message || 'Erro ao registrar avaliação.' };
    }

    const { error: assetErr } = await supabase
      .from('assets')
      .update({
        market_value: normalizedValue,
        last_valuation_date: valuationDate,
        updated_at: new Date().toISOString(),
      })
      .eq('id', assetId)
      .eq('user_id', userId);

    if (assetErr) {
      console.error('Error updating asset market value:', assetErr.message);
      await supabase
        .from('asset_valuations')
        .delete()
        .eq('id', insertedVal.id)
        .eq('user_id', userId);
      return { ok: false, error: assetErr.message };
    }

    return { ok: true };
  },

  addAssetFuturePayments: async (
    userId: string,
    asset: Asset,
    installmentPlan?: AssetInstallmentPlanInput,
    customPayments?: AssetCustomPaymentInput[],
  ): Promise<{ ok: boolean; createdCount?: number; error?: string }> => {
    checkReadOnly();

    const transactionRows = buildAssetTransactionRows(
      userId,
      asset.id,
      asset.name,
      installmentPlan,
      customPayments,
    );

    if (transactionRows.length === 0) {
      return { ok: true, createdCount: 0 };
    }

    const { error } = await supabase
      .from('transactions')
      .insert(transactionRows);

    if (error) {
      console.error('Error adding asset future payments:', error.message);
      return { ok: false, error: error.message };
    }

    await dataService.syncAssetPaidOffStatus(userId, asset.id);

    return { ok: true, createdCount: transactionRows.length };
  },

  syncAssetPaidOffStatus: async (
    userId: string,
    assetId: string,
  ): Promise<void> => {
    const { data: rootRows, error: rootErr } = await supabase
      .from('transactions')
      .select('id, amount, status')
      .eq('user_id', userId)
      .eq('asset_id', assetId)
      .is('parent_id', null);

    if (rootErr || !rootRows) {
      if (rootErr) {
        console.error('Error syncing asset paid off status:', rootErr.message);
      }
      return;
    }

    if (rootRows.length === 0) {
      return;
    }

    const rootIds = rootRows.map((r: any) => r.id);
    const { data: childRows } = await supabase
      .from('transactions')
      .select('parent_id, amount, status')
      .eq('user_id', userId)
      .in('parent_id', rootIds);

    const childrenByParent = new Map<string, any[]>();
    for (const c of childRows || []) {
      const list = childrenByParent.get(c.parent_id) || [];
      list.push(c);
      childrenByParent.set(c.parent_id, list);
    }

    let totalRemaining = 0;
    for (const root of rootRows as any[]) {
      const planned = roundMoney(Number(root.amount || 0));
      const children = childrenByParent.get(root.id) || [];
      const paid =
        children.length > 0
          ? roundMoney(
              children
                .filter((c) => c.status === 'PAID')
                .reduce((acc, c) => acc + Number(c.amount || 0), 0),
            )
          : root.status === 'PAID'
            ? planned
            : 0;
      totalRemaining = roundMoney(totalRemaining + Math.max(0, planned - paid));
    }

    const isPaidOff = totalRemaining <= 0.01;
    const { error: updateErr } = await supabase
      .from('assets')
      .update({
        is_paid_off: isPaidOff,
        updated_at: new Date().toISOString(),
      })
      .eq('id', assetId)
      .eq('user_id', userId);

    if (updateErr) {
      console.error('Error updating asset is_paid_off:', updateErr.message);
    }
  },

  deleteAsset: async (
    userId: string,
    assetId: string,
    options?: { deletePendingTransactions?: boolean },
  ): Promise<{ ok: boolean; error?: string }> => {
    checkReadOnly();

    if (options?.deletePendingTransactions) {
      const { data: pendingRoots, error: fetchErr } = await supabase
        .from('transactions')
        .select('id')
        .eq('user_id', userId)
        .eq('asset_id', assetId)
        .eq('status', 'PENDING')
        .is('parent_id', null);

      if (fetchErr) {
        console.error('Error fetching pending asset transactions:', fetchErr.message);
        return { ok: false, error: fetchErr.message };
      }

      const pendingIds = (pendingRoots || []).map((r: any) => r.id);
      if (pendingIds.length > 0) {
        const { data: paidChildren, error: childErr } = await supabase
          .from('transactions')
          .select('parent_id')
          .eq('user_id', userId)
          .eq('status', 'PAID')
          .in('parent_id', pendingIds);

        if (childErr) {
          console.error('Error checking paid children of asset transactions:', childErr.message);
          return { ok: false, error: childErr.message };
        }

        const parentsWithPaidChildren = new Set(
          (paidChildren || []).map((c: any) => c.parent_id),
        );
        const deletableIds = pendingIds.filter(
          (id: string) => !parentsWithPaidChildren.has(id),
        );

        if (deletableIds.length > 0) {
          const { error: delTxErr } = await supabase
            .from('transactions')
            .delete()
            .in('id', deletableIds)
            .eq('user_id', userId);

          if (delTxErr) {
            console.error('Error deleting pending asset transactions:', delTxErr.message);
            return { ok: false, error: delTxErr.message };
          }
        }
      }
    }

    const { error } = await supabase
      .from('assets')
      .delete()
      .eq('id', assetId)
      .eq('user_id', userId);

    if (error) {
      console.error('Error deleting asset:', error.message);
      return { ok: false, error: error.message };
    }

    return { ok: true };
  },
};

function buildAssetTransactionRows(
  userId: string,
  assetId: string,
  assetName: string,
  installmentPlan?: AssetInstallmentPlanInput,
  customPayments?: AssetCustomPaymentInput[],
): any[] {
  const rows: any[] = [];

  if (installmentPlan && installmentPlan.installmentsCount > 0 && installmentPlan.amount > 0) {
    const schedule = buildInstallmentSchedulePreview(assetName, installmentPlan);
    const groupId = schedule.length > 1 ? crypto.randomUUID() : null;

    for (const item of schedule) {
      rows.push({
        id: crypto.randomUUID(),
        user_id: userId,
        description: item.description,
        amount: item.amount,
        date: item.dueDate,
        payment_date: null,
        type: 'EXPENSE',
        status: 'PENDING',
        category_id: installmentPlan.categoryId || null,
        account_id: installmentPlan.accountId || null,
        to_account_id: null,
        payment_method_id: installmentPlan.paymentMethodId || null,
        observation: null,
        tags: ['Patrimônio'],
        receipt_url: null,
        group_id: groupId,
        is_recurring: schedule.length > 1,
        recurring_type: schedule.length > 1 ? 'INSTALLMENT' : null,
        installment_current: schedule.length > 1 ? item.installmentCurrent : null,
        installment_total: schedule.length > 1 ? item.installmentTotal : null,
        parent_id: null,
        contact_id: installmentPlan.contactId || null,
        asset_id: assetId,
        asset_payment_kind: 'INSTALLMENT' as AssetPaymentKind,
      });
    }
  }

  if (customPayments && customPayments.length > 0) {
    for (const cp of customPayments) {
      const amount = roundMoney(cp.amount);
      if (amount <= 0 || !cp.dueDate) continue;
      const status = cp.status === 'PAID' ? 'PAID' : 'PENDING';
      rows.push({
        id: crypto.randomUUID(),
        user_id: userId,
        description: cp.description.trim() || `${assetName}`,
        amount,
        date: cp.dueDate,
        payment_date: status === 'PAID' ? cp.dueDate : null,
        type: 'EXPENSE',
        status,
        category_id: cp.categoryId || null,
        account_id: cp.accountId || null,
        to_account_id: null,
        payment_method_id: cp.paymentMethodId || null,
        observation: null,
        tags: ['Patrimônio'],
        receipt_url: null,
        group_id: null,
        is_recurring: false,
        recurring_type: null,
        installment_current: null,
        installment_total: null,
        parent_id: null,
        contact_id: cp.contactId || null,
        asset_id: assetId,
        asset_payment_kind: cp.paymentKind,
      });
    }
  }

  return rows;
}

