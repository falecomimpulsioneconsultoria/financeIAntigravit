import crypto from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { FinancesSupabaseManager, SupabaseContext } from '../supabase.js';
import { ASSET_PAYMENT_KINDS, type AssetPaymentKind, type CardPurchaseFormat, type Transaction } from '../types.js';
import { getTodayISO, roundMoney } from '../loanCalculator.js';
import { addMonthsPreserveDay } from '../assetCalculator.js';
import { syncAssetPaidOffStatus } from './assets.js';
import {
  errorResponse,
  okResponse,
  requireDestructiveConfirmation,
} from '../utils.js';

const assetPaymentKindEnum = z.enum(
  ASSET_PAYMENT_KINDS as unknown as [string, ...string[]],
);

export async function fetchAllUserTransactions(
  ctx: SupabaseContext,
  options?: {
    startDate?: string;
    endDate?: string;
    onlyWithContact?: boolean;
    onlyWithTags?: boolean;
    select?: string;
  },
): Promise<any[]> {
  const PAGE_SIZE = 1000;
  const MAX_PAGES = 50;
  const allRows: any[] = [];
  const selectColumns = options?.select || '*';

  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    let q = ctx.client
      .from('transactions')
      .select(selectColumns)
      .eq('user_id', ctx.userId)
      .order('id', { ascending: true })
      .range(from, to);

    if (options?.startDate) q = q.gte('date', options.startDate);
    if (options?.endDate) q = q.lte('date', options.endDate);
    if (options?.onlyWithContact) q = q.not('contact_id', 'is', null);
    if (options?.onlyWithTags) q = q.not('tags', 'is', null);

    const { data, error } = await q;
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;

    allRows.push(...data);
    if (data.length < PAGE_SIZE) break;
  }

  return allRows;
}

export function mapTransaction(t: any) {
  return {
    id: t.id,
    description: t.description,
    amount: roundMoney(Number(t.amount || 0)),
    date: t.date,
    paymentDate: t.payment_date ?? null,
    type: t.type,
    status: t.status,
    categoryId: t.category_id ?? null,
    accountId: t.account_id ?? null,
    toAccountId: t.to_account_id ?? null,
    paymentMethodId: t.payment_method_id ?? null,
    contactId: t.contact_id ?? null,
    observation: t.observation ?? null,
    tags: t.tags ?? [],
    receiptUrl: t.receipt_url ?? null,
    groupId: t.group_id ?? null,
    isRecurring: Boolean(t.is_recurring),
    recurringType: t.recurring_type ?? null,
    installmentCurrent: t.installment_current ?? null,
    installmentTotal: t.installment_total ?? null,
    parentId: t.parent_id ?? null,
    creditCardId: t.credit_card_id ?? null,
    cardPurchaseFormat: (t.card_purchase_format as CardPurchaseFormat) ?? null,
    cardInvoiceMonth: t.card_invoice_month ?? null,
    purchaseDate: t.purchase_date ?? null,
    ownerAmount:
      t.owner_amount !== null && t.owner_amount !== undefined
        ? roundMoney(Number(t.owner_amount))
        : null,
    thirdPartyAmount:
      t.third_party_amount !== null && t.third_party_amount !== undefined
        ? roundMoney(Number(t.third_party_amount))
        : null,
    isCardInvoicePayment: Boolean(t.is_card_invoice_payment),
    isThirdPartyReimbursement: Boolean(t.is_third_party_reimbursement),
    sourceCardTransactionId: t.source_card_transaction_id ?? null,
    assetId: t.asset_id ?? null,
    assetPaymentKind: (t.asset_payment_kind as AssetPaymentKind) ?? null,
  };
}

export function mapDbTransactionToDomain(t: any): Transaction {
  return {
    id: t.id,
    description: t.description,
    amount: roundMoney(Number(t.amount || 0)),
    date: t.date,
    paymentDate: t.payment_date ?? undefined,
    type: t.type,
    status: t.status,
    categoryId: t.category_id ?? undefined,
    accountId: t.account_id ?? undefined,
    toAccountId: t.to_account_id ?? undefined,
    paymentMethodId: t.payment_method_id ?? undefined,
    contactId: t.contact_id ?? undefined,
    observation: t.observation ?? undefined,
    tags: t.tags ?? undefined,
    receiptUrl: t.receipt_url ?? undefined,
    groupId: t.group_id ?? undefined,
    isRecurring: Boolean(t.is_recurring),
    recurringType: t.recurring_type ?? undefined,
    installmentCurrent: t.installment_current ?? undefined,
    installmentTotal: t.installment_total ?? undefined,
    parentId: t.parent_id ?? undefined,
    creditCardId: t.credit_card_id ?? undefined,
    cardPurchaseFormat: (t.card_purchase_format as CardPurchaseFormat) ?? undefined,
    cardInvoiceMonth: t.card_invoice_month ?? undefined,
    purchaseDate: t.purchase_date ?? undefined,
    ownerAmount:
      t.owner_amount !== null && t.owner_amount !== undefined
        ? Number(t.owner_amount)
        : undefined,
    thirdPartyAmount:
      t.third_party_amount !== null && t.third_party_amount !== undefined
        ? Number(t.third_party_amount)
        : undefined,
    isCardInvoicePayment: Boolean(t.is_card_invoice_payment),
    isThirdPartyReimbursement: Boolean(t.is_third_party_reimbursement),
    sourceCardTransactionId: t.source_card_transaction_id ?? undefined,
    assetId: t.asset_id ?? undefined,
    assetPaymentKind: (t.asset_payment_kind as AssetPaymentKind) ?? undefined,
  };
}

export function registerTransactionTools(
  server: McpServer,
  db: FinancesSupabaseManager,
): void {
  server.tool(
    'list_transactions',
    'Lista lançamentos financeiros (receitas, despesas e transferências) com filtros por período, tipo, status, conta, categoria, contato, tag ou busca textual.',
    {
      startDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data inicial (YYYY-MM-DD).'),
      endDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data final (YYYY-MM-DD).'),
      type: z
        .enum(['INCOME', 'EXPENSE', 'TRANSFER'])
        .optional()
        .describe('Filtra por tipo de lançamento.'),
      status: z
        .enum(['PAID', 'PENDING'])
        .optional()
        .describe('Filtra por status (PAID ou PENDING).'),
      accountId: z.string().uuid().optional().describe('Filtra por conta bancária.'),
      categoryId: z.string().uuid().optional().describe('Filtra por categoria.'),
      contactId: z.string().uuid().optional().describe('Filtra por contato/fornecedor.'),
      creditCardId: z.string().uuid().optional().describe('Filtra por cartão de crédito.'),
      cardInvoiceMonth: z
        .string()
        .regex(/^\d{4}-\d{2}$/)
        .optional()
        .describe('Filtra pelo mês da fatura do cartão (YYYY-MM).'),
      assetId: z.string().uuid().optional().describe('Filtra por bem patrimonial vinculado.'),
      recurringType: z
        .enum(['FIXED', 'INSTALLMENT'])
        .optional()
        .describe('Filtra por tipo de recorrência (FIXED ou INSTALLMENT).'),
      onlyFixedExpenses: z
        .boolean()
        .optional()
        .describe('Se true, retorna apenas despesas recorrentes fixas (type=EXPENSE, isRecurring=true, recurringType=FIXED).'),
      onlyThirdPartyReimbursements: z
        .boolean()
        .optional()
        .describe('Se true, retorna apenas reembolsos de compras em cartão de terceiros.'),
      excludeCardInvoicePayments: z
        .boolean()
        .optional()
        .describe('Se true, oculta transferências internas de pagamento de fatura de cartão.'),
      tag: z.string().optional().describe('Filtra por tag específica.'),
      search: z
        .string()
        .optional()
        .describe('Busca textual na descrição ou observação.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(500)
        .default(100)
        .describe('Quantidade máxima de registros retornados (padrão 100, máx 500).'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async (args) => {
      try {
        const ctx = await db.getContext(args.userId);
        let query = ctx.client
          .from('transactions')
          .select('*')
          .eq('user_id', ctx.userId)
          .order('date', { ascending: false })
          .limit(args.limit);

        if (args.startDate) query = query.gte('date', args.startDate);
        if (args.endDate) query = query.lte('date', args.endDate);
        if (args.type) query = query.eq('type', args.type);
        if (args.status) query = query.eq('status', args.status);
        if (args.accountId) query = query.eq('account_id', args.accountId);
        if (args.categoryId) query = query.eq('category_id', args.categoryId);
        if (args.contactId) query = query.eq('contact_id', args.contactId);
        if (args.creditCardId) query = query.eq('credit_card_id', args.creditCardId);
        if (args.cardInvoiceMonth)
          query = query.eq('card_invoice_month', args.cardInvoiceMonth);
        if (args.assetId) query = query.eq('asset_id', args.assetId);
        if (args.recurringType) query = query.eq('recurring_type', args.recurringType);
        if (args.onlyFixedExpenses) {
          query = query
            .eq('type', 'EXPENSE')
            .eq('is_recurring', true)
            .eq('recurring_type', 'FIXED');
        }
        if (args.onlyThirdPartyReimbursements) {
          query = query.eq('is_third_party_reimbursement', true);
        }
        if (args.excludeCardInvoicePayments) {
          query = query.eq('is_card_invoice_payment', false);
        }
        if (args.tag) query = query.contains('tags', [args.tag]);

        const { data, error } = await query;
        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');

        let transactions = (data || []).map(mapTransaction);
        if (args.search?.trim()) {
          const term = args.search.trim().toLowerCase();
          transactions = transactions.filter(
            (t) =>
              t.description?.toLowerCase().includes(term) ||
              t.observation?.toLowerCase().includes(term),
          );
        }

        const totalIncome = roundMoney(
          transactions
            .filter((t) => t.type === 'INCOME')
            .reduce((s, t) => s + t.amount, 0),
        );
        const totalExpense = roundMoney(
          transactions
            .filter((t) => t.type === 'EXPENSE' && !t.isCardInvoicePayment)
            .reduce((s, t) => s + t.amount, 0),
        );

        return okResponse({
          count: transactions.length,
          totals: {
            income: totalIncome,
            expense: totalExpense,
            net: roundMoney(totalIncome - totalExpense),
          },
          transactions,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'create_transaction',
    'Cria um novo lançamento (receita, despesa ou transferência). Suporta lançamento único, parcelado (INSTALLMENT) ou recorrente fixo por 12 meses (FIXED).',
    {
      description: z.string().min(1).describe('Descrição do lançamento.'),
      amount: z
        .number()
        .positive()
        .describe('Valor em reais. Em parcelamento (INSTALLMENT), representa o valor TOTAL a ser dividido pelas parcelas.'),
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .describe('Data de vencimento/competência (YYYY-MM-DD).'),
      paymentDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data efetiva de pagamento (YYYY-MM-DD). Se status=PAID e omitida, usa date.'),
      type: z
        .enum(['INCOME', 'EXPENSE', 'TRANSFER'])
        .describe('Tipo: INCOME, EXPENSE ou TRANSFER.'),
      status: z
        .enum(['PAID', 'PENDING'])
        .default('PENDING')
        .describe('Status: PAID (Pago/Recebido) ou PENDING (Pendente).'),
      accountId: z.string().uuid().describe('ID da conta bancária de origem/principal.'),
      toAccountId: z
        .string()
        .uuid()
        .optional()
        .describe('ID da conta destino (obrigatório quando type=TRANSFER).'),
      categoryId: z.string().uuid().optional().describe('ID da categoria.'),
      paymentMethodId: z
        .string()
        .uuid()
        .optional()
        .describe('ID da forma de pagamento.'),
      contactId: z
        .string()
        .uuid()
        .optional()
        .describe('ID do contato (Cliente/Fornecedor).'),
      assetId: z
        .string()
        .uuid()
        .optional()
        .describe('ID do bem patrimonial vinculado (opcional).'),
      assetPaymentKind: assetPaymentKindEnum
        .optional()
        .describe('Tipo de pagamento patrimonial: INSTALLMENT, DOWN_PAYMENT, BALLOON ou CONTRIBUTION.'),
      observation: z.string().optional().describe('Observações adicionais.'),
      tags: z.array(z.string()).optional().describe('Lista de tags.'),
      isRecurring: z
        .boolean()
        .default(false)
        .describe('Indica se é parcelado ou recorrente fixo.'),
      recurringType: z
        .enum(['FIXED', 'INSTALLMENT'])
        .optional()
        .describe('FIXED (12 meses) ou INSTALLMENT (parcelado).'),
      recurrenceCount: z
        .number()
        .int()
        .min(2)
        .max(120)
        .optional()
        .describe('Número de parcelas quando recurringType=INSTALLMENT.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async (args) => {
      try {
        if (args.type === 'TRANSFER' && !args.toAccountId) {
          return errorResponse(
            'Para lançamentos do tipo TRANSFER, informe toAccountId.',
            'VALIDATION_ERROR',
          );
        }

        const ctx = await db.getContext(args.userId);
        const mainId = crypto.randomUUID();
        const resolvedPaymentDate =
          args.status === 'PAID' ? args.paymentDate || args.date : args.paymentDate || null;

        const basePayload = {
          id: mainId,
          user_id: ctx.userId,
          description: args.description.trim(),
          amount: roundMoney(args.amount),
          date: args.date,
          payment_date: resolvedPaymentDate,
          type: args.type,
          status: args.status,
          category_id: args.categoryId || null,
          account_id: args.accountId,
          to_account_id: args.toAccountId || null,
          payment_method_id: args.paymentMethodId || null,
          contact_id: args.contactId || null,
          asset_id: args.assetId || null,
          asset_payment_kind: args.assetId ? args.assetPaymentKind || 'INSTALLMENT' : null,
          observation: args.observation?.trim() || null,
          tags: args.tags || null,
          is_recurring: args.isRecurring,
          recurring_type: args.isRecurring ? args.recurringType || null : null,
        };

        if (args.isRecurring && args.recurringType === 'INSTALLMENT' && args.recurrenceCount && args.recurrenceCount > 1) {
          const groupId = crypto.randomUUID();
          const count = args.recurrenceCount;
          const installmentValue = roundMoney(args.amount / count);
          const diff = roundMoney(args.amount - installmentValue * count);
          const rows = [];

          for (let i = 0; i < count; i++) {
            const dateStr = addMonthsPreserveDay(args.date, i);

            rows.push({
              ...basePayload,
              id: i === 0 ? mainId : crypto.randomUUID(),
              date: dateStr,
              payment_date: i === 0 ? resolvedPaymentDate : null,
              amount: i === 0 ? roundMoney(installmentValue + diff) : installmentValue,
              group_id: groupId,
              installment_current: i + 1,
              installment_total: count,
              status: i === 0 ? args.status : 'PENDING',
            });
          }

          const { error } = await ctx.client.from('transactions').insert(rows);
          if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
          if (args.assetId) await syncAssetPaidOffStatus(ctx, args.assetId);
          return okResponse(
            { mainId, groupId, createdCount: rows.length, firstInstallmentAmount: rows[0].amount },
            `Lançamento parcelado em ${count}x criado com sucesso.`,
          );
        }

        if (args.isRecurring && args.recurringType === 'FIXED') {
          const groupId = crypto.randomUUID();
          const rows = [];
          for (let i = 0; i < 12; i++) {
            const dateStr = addMonthsPreserveDay(args.date, i);

            rows.push({
              ...basePayload,
              id: i === 0 ? mainId : crypto.randomUUID(),
              date: dateStr,
              payment_date: i === 0 ? resolvedPaymentDate : null,
              group_id: groupId,
              is_recurring: true,
              status: i === 0 ? args.status : 'PENDING',
            });
          }

          const { error } = await ctx.client.from('transactions').insert(rows);
          if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
          if (args.assetId) await syncAssetPaidOffStatus(ctx, args.assetId);
          return okResponse(
            { mainId, groupId, createdCount: rows.length },
            'Lançamento recorrente fixo (12 meses) criado com sucesso.',
          );
        }

        const { data, error } = await ctx.client
          .from('transactions')
          .insert([basePayload])
          .select()
          .single();

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        if (args.assetId) await syncAssetPaidOffStatus(ctx, args.assetId);
        return okResponse(mapTransaction(data), 'Lançamento criado com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'update_transaction',
    'Atualiza campos de um lançamento existente (descrição, valor, data, status, conta, categoria, contato, tags, observação).',
    {
      id: z.string().uuid().describe('ID do lançamento.'),
      description: z.string().min(1).optional(),
      amount: z.number().positive().optional(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      type: z.enum(['INCOME', 'EXPENSE', 'TRANSFER']).optional(),
      status: z.enum(['PAID', 'PENDING']).optional(),
      accountId: z.string().uuid().optional(),
      toAccountId: z.string().uuid().nullable().optional(),
      categoryId: z.string().uuid().nullable().optional(),
      paymentMethodId: z.string().uuid().nullable().optional(),
      contactId: z.string().uuid().nullable().optional(),
      assetId: z.string().uuid().nullable().optional(),
      assetPaymentKind: assetPaymentKindEnum.nullable().optional(),
      observation: z.string().nullable().optional(),
      tags: z.array(z.string()).nullable().optional(),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async (args) => {
      try {
        const ctx = await db.getContext(args.userId);
        const payload: Record<string, unknown> = {};
        if (args.description !== undefined) payload.description = args.description.trim();
        if (args.amount !== undefined) payload.amount = roundMoney(args.amount);
        if (args.date !== undefined) payload.date = args.date;
        if (args.paymentDate !== undefined) payload.payment_date = args.paymentDate;
        if (args.type !== undefined) payload.type = args.type;
        if (args.status !== undefined) payload.status = args.status;
        if (args.accountId !== undefined) payload.account_id = args.accountId;
        if (args.toAccountId !== undefined) payload.to_account_id = args.toAccountId;
        if (args.categoryId !== undefined) payload.category_id = args.categoryId;
        if (args.paymentMethodId !== undefined)
          payload.payment_method_id = args.paymentMethodId;
        if (args.contactId !== undefined) payload.contact_id = args.contactId;
        if (args.assetId !== undefined) payload.asset_id = args.assetId;
        if (args.assetPaymentKind !== undefined)
          payload.asset_payment_kind = args.assetPaymentKind;
        if (args.observation !== undefined) payload.observation = args.observation;
        if (args.tags !== undefined) payload.tags = args.tags;

        if (Object.keys(payload).length === 0) {
          return errorResponse('Informe ao menos um campo para atualizar.', 'VALIDATION_ERROR');
        }

        const { data: prevRow, error: prevErr } = await ctx.client
          .from('transactions')
          .select('asset_id')
          .eq('id', args.id)
          .eq('user_id', ctx.userId)
          .maybeSingle();

        if (prevErr) return errorResponse(prevErr.message, 'SUPABASE_ERROR');

        const { data, error } = await ctx.client
          .from('transactions')
          .update(payload)
          .eq('id', args.id)
          .eq('user_id', ctx.userId)
          .select()
          .single();

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');

        const assetIdsToSync = new Set<string>();
        if ((prevRow as any)?.asset_id) assetIdsToSync.add((prevRow as any).asset_id);
        if ((data as any)?.asset_id) assetIdsToSync.add((data as any).asset_id);
        for (const aId of assetIdsToSync) {
          await syncAssetPaidOffStatus(ctx, aId);
        }

        return okResponse(mapTransaction(data), 'Lançamento atualizado com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'settle_transaction',
    'Dá baixa (marca como PAID) em um lançamento pendente, definindo a data de pagamento (padrão: hoje) e atualizando automaticamente o saldo da conta.',
    {
      id: z.string().uuid().describe('ID do lançamento a baixar.'),
      paymentDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data do pagamento (YYYY-MM-DD). Padrão: hoje.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ id, paymentDate, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const datePaid = paymentDate || getTodayISO();

        const { data, error } = await ctx.client
          .from('transactions')
          .update({ status: 'PAID', payment_date: datePaid })
          .eq('id', id)
          .eq('user_id', ctx.userId)
          .select()
          .single();

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        if ((data as any)?.asset_id) {
          await syncAssetPaidOffStatus(ctx, (data as any).asset_id);
        }
        return okResponse(
          mapTransaction(data),
          `Lançamento baixado como PAID em ${datePaid}.`,
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'delete_transaction',
    'Exclui um ou mais lançamentos financeiros. Operação destrutiva: exige confirm: true.',
    {
      ids: z
        .array(z.string().uuid())
        .min(1)
        .describe('Lista de IDs de lançamentos a excluir (1 ou mais).'),
      confirm: z
        .boolean()
        .default(false)
        .describe('Deve ser true para confirmar a exclusão.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ ids, confirm, userId }) => {
      const guard = requireDestructiveConfirmation(
        confirm,
        `exclusão de ${ids.length} lançamento(s)`,
      );
      if (guard) return guard;

      try {
        const ctx = await db.getContext(userId);
        const { data: affectedRows, error: fetchErr } = await ctx.client
          .from('transactions')
          .select('asset_id')
          .in('id', ids)
          .eq('user_id', ctx.userId);

        if (fetchErr) return errorResponse(fetchErr.message, 'SUPABASE_ERROR');

        const { data: deletedRows, error } = await ctx.client
          .from('transactions')
          .delete()
          .in('id', ids)
          .eq('user_id', ctx.userId)
          .select('id');

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        if (!deletedRows || deletedRows.length === 0) {
          return errorResponse('Nenhum lançamento encontrado para exclusão.', 'NOT_FOUND');
        }

        const assetIds = new Set<string>(
          (affectedRows || [])
            .map((r: any) => r.asset_id)
            .filter((v: any): v is string => Boolean(v)),
        );
        for (const aId of assetIds) {
          await syncAssetPaidOffStatus(ctx, aId);
        }

        const deletedIds = deletedRows.map((r: any) => r.id);
        return okResponse(
          { deletedIds, count: deletedIds.length },
          `${deletedIds.length} lançamento(s) excluído(s) com sucesso.`,
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'manage_tags',
    'Gerencia tags usadas nos lançamentos: lista todas as tags em uso (com contagem), renomeia uma tag ou remove uma tag de todos os lançamentos.',
    {
      action: z
        .enum(['list', 'rename', 'delete'])
        .describe('Ação: list, rename ou delete.'),
      oldTag: z
        .string()
        .optional()
        .describe('Tag alvo (obrigatório para rename e delete).'),
      newTag: z
        .string()
        .optional()
        .describe('Novo nome da tag (obrigatório para rename).'),
      confirm: z
        .boolean()
        .default(false)
        .describe('Obrigatório true quando action=delete.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ action, oldTag, newTag, confirm, userId }) => {
      try {
        const ctx = await db.getContext(userId);

        if (action === 'list') {
          const data = await fetchAllUserTransactions(ctx, {
            select: 'id, tags',
            onlyWithTags: true,
          });

          const counts = new Map<string, number>();
          for (const row of data) {
            for (const tag of (row as any).tags || []) {
              counts.set(tag, (counts.get(tag) || 0) + 1);
            }
          }
          const tags = Array.from(counts.entries())
            .map(([tag, count]) => ({ tag, count }))
            .sort((a, b) => b.count - a.count);

          return okResponse({ count: tags.length, tags });
        }

        if (!oldTag?.trim()) {
          return errorResponse('Informe oldTag.', 'VALIDATION_ERROR');
        }

        if (action === 'rename') {
          if (!newTag?.trim()) {
            return errorResponse('Informe newTag para renomear.', 'VALIDATION_ERROR');
          }
          const { data, error } = await ctx.client
            .from('transactions')
            .select('id, tags')
            .eq('user_id', ctx.userId)
            .contains('tags', [oldTag]);

          if (error) return errorResponse(error.message, 'SUPABASE_ERROR');

          let updated = 0;
          for (const t of data || []) {
            const tagsList: string[] = (t as any).tags || [];
            const mapped = Array.from(
              new Set(
                tagsList.map((tg) =>
                  tg.toLowerCase() === oldTag.toLowerCase() ? newTag.trim() : tg,
                ),
              ),
            );
            const { error: updErr } = await ctx.client
              .from('transactions')
              .update({ tags: mapped })
              .eq('id', (t as any).id)
              .eq('user_id', ctx.userId);
            if (updErr) return errorResponse(updErr.message, 'SUPABASE_ERROR');
            updated++;
          }
          return okResponse(
            { oldTag, newTag: newTag.trim(), updatedTransactions: updated },
            `Tag renomeada em ${updated} lançamento(s).`,
          );
        }

        const guard = requireDestructiveConfirmation(
          confirm,
          `remoção da tag "${oldTag}" de todos os lançamentos`,
        );
        if (guard) return guard;

        const { data, error } = await ctx.client
          .from('transactions')
          .select('id, tags')
          .eq('user_id', ctx.userId)
          .contains('tags', [oldTag]);

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');

        let updated = 0;
        for (const t of data || []) {
          const tagsList: string[] = (t as any).tags || [];
          const filtered = tagsList.filter(
            (tg) => tg.toLowerCase() !== oldTag.toLowerCase(),
          );
          const { error: updErr } = await ctx.client
            .from('transactions')
            .update({ tags: filtered })
            .eq('id', (t as any).id)
            .eq('user_id', ctx.userId);
          if (updErr) return errorResponse(updErr.message, 'SUPABASE_ERROR');
          updated++;
        }
        return okResponse(
          { deletedTag: oldTag, updatedTransactions: updated },
          `Tag removida de ${updated} lançamento(s).`,
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'manage_description_suggestions',
    'Lista, adiciona ou remove sugestões de descrição rápida para lançamentos.',
    {
      action: z.enum(['list', 'add', 'delete']).describe('Ação desejada.'),
      text: z.string().optional().describe('Texto da sugestão (para action=add).'),
      id: z.string().uuid().optional().describe('ID da sugestão (para action=delete).'),
      confirm: z
        .boolean()
        .default(false)
        .describe('Obrigatório true quando action=delete.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ action, text, id, confirm, userId }) => {
      try {
        const ctx = await db.getContext(userId);

        if (action === 'list') {
          const { data, error } = await ctx.client
            .from('description_suggestions')
            .select('id, text')
            .eq('user_id', ctx.userId)
            .order('text', { ascending: true });

          if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
          return okResponse({ count: (data || []).length, suggestions: data || [] });
        }

        if (action === 'add') {
          if (!text?.trim()) {
            return errorResponse('Informe o texto da sugestão.', 'VALIDATION_ERROR');
          }
          const { data, error } = await ctx.client
            .from('description_suggestions')
            .insert({ user_id: ctx.userId, text: text.trim() })
            .select('id, text')
            .single();

          if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
          return okResponse(data, 'Sugestão adicionada com sucesso.');
        }

        const guard = requireDestructiveConfirmation(
          confirm,
          `exclusão da sugestão de descrição ${id || '(não informada)'}`,
        );
        if (guard) return guard;

        if (!id) return errorResponse('Informe id para excluir.', 'VALIDATION_ERROR');

        const { data: deletedRows, error } = await ctx.client
          .from('description_suggestions')
          .delete()
          .eq('id', id)
          .eq('user_id', ctx.userId)
          .select('id');

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        if (!deletedRows || deletedRows.length === 0) {
          return errorResponse('Sugestão não encontrada.', 'NOT_FOUND');
        }
        return okResponse({ deletedId: id }, 'Sugestão excluída com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );
}
