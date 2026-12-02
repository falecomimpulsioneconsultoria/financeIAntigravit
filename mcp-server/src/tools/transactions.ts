import crypto from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { FinancesSupabaseManager } from '../supabase.js';
import { getTodayISO, roundMoney } from '../loanCalculator.js';
import {
  errorResponse,
  okResponse,
  requireDestructiveConfirmation,
} from '../utils.js';

function mapTransaction(t: any) {
  return {
    id: t.id,
    description: t.description,
    amount: roundMoney(Number(t.amount || 0)),
    date: t.date,
    paymentDate: t.payment_date ?? null,
    type: t.type,
    status: t.status,
    categoryId: t.category_id ?? null,
    accountId: t.account_id,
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
            .filter((t) => t.type === 'EXPENSE')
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
            const dt = new Date(`${args.date}T12:00:00Z`);
            dt.setUTCMonth(dt.getUTCMonth() + i);
            const dateStr = dt.toISOString().split('T')[0];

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
          return okResponse(
            { mainId, groupId, createdCount: rows.length, firstInstallmentAmount: rows[0].amount },
            `Lançamento parcelado em ${count}x criado com sucesso.`,
          );
        }

        if (args.isRecurring && args.recurringType === 'FIXED') {
          const groupId = crypto.randomUUID();
          const rows = [];
          for (let i = 0; i < 12; i++) {
            const dt = new Date(`${args.date}T12:00:00Z`);
            dt.setUTCMonth(dt.getUTCMonth() + i);
            const dateStr = dt.toISOString().split('T')[0];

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
        if (args.observation !== undefined) payload.observation = args.observation;
        if (args.tags !== undefined) payload.tags = args.tags;

        if (Object.keys(payload).length === 0) {
          return errorResponse('Informe ao menos um campo para atualizar.', 'VALIDATION_ERROR');
        }

        const { data, error } = await ctx.client
          .from('transactions')
          .update(payload)
          .eq('id', args.id)
          .eq('user_id', ctx.userId)
          .select()
          .single();

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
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
        const { error } = await ctx.client
          .from('transactions')
          .delete()
          .in('id', ids)
          .eq('user_id', ctx.userId);

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        return okResponse(
          { deletedIds: ids, count: ids.length },
          `${ids.length} lançamento(s) excluído(s) com sucesso.`,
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
          const { data, error } = await ctx.client
            .from('transactions')
            .select('tags')
            .eq('user_id', ctx.userId)
            .not('tags', 'is', null);

          if (error) return errorResponse(error.message, 'SUPABASE_ERROR');

          const counts = new Map<string, number>();
          for (const row of data || []) {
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
            await ctx.client
              .from('transactions')
              .update({ tags: mapped })
              .eq('id', (t as any).id)
              .eq('user_id', ctx.userId);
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
          await ctx.client
            .from('transactions')
            .update({ tags: filtered })
            .eq('id', (t as any).id)
            .eq('user_id', ctx.userId);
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

        const { error } = await ctx.client
          .from('description_suggestions')
          .delete()
          .eq('id', id)
          .eq('user_id', ctx.userId);

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        return okResponse({ deletedId: id }, 'Sugestão excluída com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );
}
