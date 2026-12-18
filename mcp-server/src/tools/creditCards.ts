import crypto from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { FinancesSupabaseManager, SupabaseContext } from '../supabase.js';
import {
  CREDIT_CARD_BRANDS,
  type CardPurchaseFormat,
  type CardSplitMode,
  type CardThirdPartySplitInput,
  type CreditCard,
  type CreditCardBrand,
  type CreditCardInvoicePayment,
  type Transaction,
} from '../types.js';
import {
  buildInstallmentSplits,
  calculateCardSummary,
  computeInvoiceMonthAndDueDate,
  computePurchaseSplit,
} from '../creditCardCalculator.js';
import { getTodayISO, roundMoney } from '../loanCalculator.js';
import { fetchAllUserTransactions, mapDbTransactionToDomain, mapTransaction } from './transactions.js';
import {
  errorResponse,
  okResponse,
  requireDestructiveConfirmation,
} from '../utils.js';

const creditCardBrandEnum = z.enum(
  CREDIT_CARD_BRANDS as unknown as [string, ...string[]],
);

function mapCreditCardRow(c: any): CreditCard {
  return {
    id: c.id,
    userId: c.user_id,
    name: c.name,
    brand: (c.brand as CreditCardBrand) || 'VISA',
    lastFourDigits: c.last_four_digits ?? undefined,
    creditLimit: roundMoney(Number(c.credit_limit || 0)),
    closingDay: Number(c.closing_day),
    dueDay: Number(c.due_day),
    color: c.color || '#0F172A',
    defaultPaymentAccountId: c.default_payment_account_id ?? undefined,
    isActive: c.is_active ?? true,
    notes: c.notes ?? undefined,
    createdAt: c.created_at,
    updatedAt: c.updated_at ?? undefined,
  };
}

function mapInvoicePaymentRow(p: any): CreditCardInvoicePayment {
  return {
    id: p.id,
    creditCardId: p.credit_card_id,
    userId: p.user_id,
    invoiceMonth: p.invoice_month,
    amount: roundMoney(Number(p.amount || 0)),
    paymentDate: p.payment_date,
    accountId: p.account_id ?? undefined,
    transactionId: p.transaction_id ?? undefined,
    notes: p.notes ?? undefined,
    createdAt: p.created_at,
  };
}

export async function fetchUserCreditCardsData(ctx: SupabaseContext): Promise<{
  cards: CreditCard[];
  invoicePayments: CreditCardInvoicePayment[];
  transactions: Transaction[];
}> {
  const [cardsRes, paymentsRes, rawTransactions] = await Promise.all([
    ctx.client
      .from('credit_cards')
      .select('*')
      .eq('user_id', ctx.userId)
      .order('created_at', { ascending: true }),
    ctx.client
      .from('credit_card_invoice_payments')
      .select('*')
      .eq('user_id', ctx.userId)
      .order('payment_date', { ascending: false })
      .order('created_at', { ascending: false }),
    fetchAllUserTransactions(ctx),
  ]);

  if (cardsRes.error) throw new Error(cardsRes.error.message);
  if (paymentsRes.error) throw new Error(paymentsRes.error.message);

  return {
    cards: (cardsRes.data || []).map(mapCreditCardRow),
    invoicePayments: (paymentsRes.data || []).map(mapInvoicePaymentRow),
    transactions: rawTransactions.map(mapDbTransactionToDomain),
  };
}

function compactInvoiceSummary(inv: ReturnType<typeof calculateCardSummary>['currentInvoice']) {
  if (!inv) return null;
  const { transactions: _txs, ...rest } = inv;
  return rest;
}

export function registerCreditCardTools(
  server: McpServer,
  db: FinancesSupabaseManager,
): void {
  server.tool(
    'list_credit_cards',
    'Lista todos os cartões de crédito com limite utilizado, limite disponível, melhor dia de compra, fatura atual e próxima fatura.',
    {
      onlyActive: z
        .boolean()
        .default(false)
        .describe('Se true, retorna apenas cartões ativos.'),
      includeInvoices: z
        .boolean()
        .default(false)
        .describe('Se true, inclui o histórico completo de faturas resumidas (sem duplicar transações).'),
      referenceDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data de referência (YYYY-MM-DD). Padrão: hoje.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ onlyActive, includeInvoices, referenceDate, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const refDate = referenceDate || getTodayISO();
        const { cards, invoicePayments, transactions } =
          await fetchUserCreditCardsData(ctx);

        const filteredCards = onlyActive ? cards.filter((c) => c.isActive) : cards;

        const enriched = filteredCards.map((card) => {
          const summary = calculateCardSummary(
            card,
            transactions,
            invoicePayments,
            refDate,
          );
          return {
            ...card,
            calculated: {
              creditLimit: summary.creditLimit,
              usedLimit: summary.usedLimit,
              availableLimit: summary.availableLimit,
              usagePercent: summary.usagePercent,
              bestPurchaseDay: summary.bestPurchaseDay,
              currentInvoiceMonth: summary.currentInvoiceMonth,
              currentInvoice: compactInvoiceSummary(summary.currentInvoice),
              nextInvoice: compactInvoiceSummary(summary.nextInvoice),
              ...(includeInvoices
                ? {
                    invoices: summary.invoices.map((inv) => compactInvoiceSummary(inv)),
                  }
                : {}),
            },
          };
        });

        const totalCreditLimit = roundMoney(
          enriched
            .filter((c) => c.isActive)
            .reduce((s, c) => s + c.calculated.creditLimit, 0),
        );
        const totalUsedLimit = roundMoney(
          enriched
            .filter((c) => c.isActive)
            .reduce((s, c) => s + c.calculated.usedLimit, 0),
        );

        return okResponse({
          referenceDate: refDate,
          count: enriched.length,
          totals: {
            totalCreditLimit,
            totalUsedLimit,
            totalAvailableLimit: roundMoney(totalCreditLimit - totalUsedLimit),
          },
          creditCards: enriched,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'get_credit_card_invoice',
    'Retorna os detalhes completos de uma fatura de cartão de crédito: lançamentos, valor próprio vs. terceiros, rateios (splits) e pagamentos registrados.',
    {
      creditCardId: z.string().uuid().describe('ID do cartão de crédito.'),
      invoiceMonth: z
        .string()
        .regex(/^\d{4}-\d{2}$/)
        .optional()
        .describe('Mês da fatura (YYYY-MM). Se omitido, usa o mês da fatura atual.'),
      referenceDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data de referência (YYYY-MM-DD). Padrão: hoje.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ creditCardId, invoiceMonth, referenceDate, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const refDate = referenceDate || getTodayISO();
        const { cards, invoicePayments, transactions } =
          await fetchUserCreditCardsData(ctx);

        const card = cards.find((c) => c.id === creditCardId);
        if (!card) {
          return errorResponse('Cartão de crédito não encontrado.', 'NOT_FOUND');
        }

        const summary = calculateCardSummary(
          card,
          transactions,
          invoicePayments,
          refDate,
        );
        const targetMonth = invoiceMonth || summary.currentInvoiceMonth;
        const invoice = summary.invoices.find(
          (inv) => inv.invoiceMonth === targetMonth,
        );

        if (!invoice) {
          return okResponse({
            creditCard: card,
            invoiceMonth: targetMonth,
            status: 'OPEN',
            totalAmount: 0,
            ownerAmount: 0,
            thirdPartyAmount: 0,
            paidAmount: 0,
            remainingAmount: 0,
            itemsCount: 0,
            transactions: [],
            payments: [],
            splits: [],
          });
        }

        const txIds = invoice.transactions.map((t) => t.id);
        let splits: any[] = [];
        if (txIds.length > 0) {
          const { data: splitRows, error: splitErr } = await ctx.client
            .from('transaction_splits')
            .select('*')
            .eq('user_id', ctx.userId)
            .in('source_transaction_id', txIds);

          if (splitErr) return errorResponse(splitErr.message, 'SUPABASE_ERROR');
          if (splitRows) {
            splits = splitRows.map((s: any) => ({
              id: s.id,
              sourceTransactionId: s.source_transaction_id,
              receivableTransactionId: s.receivable_transaction_id ?? null,
              contactId: s.contact_id,
              splitMode: s.split_mode,
              splitValue: Number(s.split_value || 0),
              amount: roundMoney(Number(s.amount || 0)),
            }));
          }
        }

        return okResponse({
          referenceDate: refDate,
          creditCard: {
            id: card.id,
            name: card.name,
            brand: card.brand,
            lastFourDigits: card.lastFourDigits ?? null,
            closingDay: card.closingDay,
            dueDay: card.dueDay,
            defaultPaymentAccountId: card.defaultPaymentAccountId ?? null,
          },
          invoice: {
            ...invoice,
            splits,
          },
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'create_credit_card',
    'Cadastra um novo cartão de crédito com bandeira, limite, dia de fechamento, dia de vencimento e conta padrão de pagamento.',
    {
      name: z.string().min(1).describe('Nome/apelido do cartão (ex: Nubank Ultravioleta, Itaú Black).'),
      brand: creditCardBrandEnum
        .default('VISA')
        .describe('Bandeira: VISA, MASTERCARD, ELO, AMEX, HIPERCARD ou OTHER.'),
      lastFourDigits: z
        .string()
        .regex(/^\d{4}$/)
        .optional()
        .describe('Últimos 4 dígitos do cartão (opcional).'),
      creditLimit: z.number().min(0).describe('Limite total do cartão em reais.'),
      closingDay: z.number().int().min(1).max(31).describe('Dia de fechamento da fatura (1 a 31).'),
      dueDay: z.number().int().min(1).max(31).describe('Dia de vencimento da fatura (1 a 31).'),
      color: z.string().default('#0F172A').describe('Cor hexadecimal do cartão.'),
      defaultPaymentAccountId: z
        .string()
        .uuid()
        .optional()
        .describe('ID da conta bancária padrão para pagamento da fatura.'),
      isActive: z.boolean().default(true).describe('Se o cartão está ativo.'),
      notes: z.string().optional().describe('Observações.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async (args) => {
      try {
        const ctx = await db.getContext(args.userId);
        const { data, error } = await ctx.client
          .from('credit_cards')
          .insert([
            {
              user_id: ctx.userId,
              name: args.name.trim(),
              brand: args.brand,
              last_four_digits: args.lastFourDigits?.trim() || null,
              credit_limit: roundMoney(args.creditLimit),
              closing_day: Math.min(31, Math.max(1, Math.trunc(args.closingDay))),
              due_day: Math.min(31, Math.max(1, Math.trunc(args.dueDay))),
              color: args.color,
              default_payment_account_id: args.defaultPaymentAccountId || null,
              is_active: args.isActive,
              notes: args.notes?.trim() || null,
            },
          ])
          .select()
          .single();

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        return okResponse(
          mapCreditCardRow(data),
          `Cartão "${args.name.trim()}" criado com sucesso.`,
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'update_credit_card',
    'Atualiza os dados de um cartão de crédito existente (nome, bandeira, limite, fechamento, vencimento, conta padrão, status).',
    {
      id: z.string().uuid().describe('ID do cartão de crédito.'),
      name: z.string().min(1).optional(),
      brand: creditCardBrandEnum.optional(),
      lastFourDigits: z.string().regex(/^\d{4}$/).nullable().optional(),
      creditLimit: z.number().min(0).optional(),
      closingDay: z.number().int().min(1).max(31).optional(),
      dueDay: z.number().int().min(1).max(31).optional(),
      color: z.string().optional(),
      defaultPaymentAccountId: z.string().uuid().nullable().optional(),
      isActive: z.boolean().optional(),
      notes: z.string().nullable().optional(),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async (args) => {
      try {
        const ctx = await db.getContext(args.userId);
        const payload: Record<string, unknown> = {};

        if (args.name !== undefined) payload.name = args.name.trim();
        if (args.brand !== undefined) payload.brand = args.brand;
        if (args.lastFourDigits !== undefined)
          payload.last_four_digits = args.lastFourDigits
            ? args.lastFourDigits.trim()
            : null;
        if (args.creditLimit !== undefined)
          payload.credit_limit = roundMoney(args.creditLimit);
        if (args.closingDay !== undefined)
          payload.closing_day = Math.min(31, Math.max(1, Math.trunc(args.closingDay)));
        if (args.dueDay !== undefined)
          payload.due_day = Math.min(31, Math.max(1, Math.trunc(args.dueDay)));
        if (args.color !== undefined) payload.color = args.color;
        if (args.defaultPaymentAccountId !== undefined)
          payload.default_payment_account_id = args.defaultPaymentAccountId;
        if (args.isActive !== undefined) payload.is_active = args.isActive;
        if (args.notes !== undefined)
          payload.notes = args.notes ? args.notes.trim() : null;

        if (Object.keys(payload).length === 0) {
          return errorResponse(
            'Informe ao menos um campo para atualizar.',
            'VALIDATION_ERROR',
          );
        }

        payload.updated_at = new Date().toISOString();

        const { data, error } = await ctx.client
          .from('credit_cards')
          .update(payload)
          .eq('id', args.id)
          .eq('user_id', ctx.userId)
          .select()
          .single();

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        return okResponse(mapCreditCardRow(data), 'Cartão atualizado com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'delete_credit_card',
    'Exclui um cartão de crédito. Operação destrutiva: exige confirm: true.',
    {
      id: z.string().uuid().describe('ID do cartão a excluir.'),
      confirm: z
        .boolean()
        .default(false)
        .describe('Deve ser true para confirmar a exclusão.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ id, confirm, userId }) => {
      const guard = requireDestructiveConfirmation(
        confirm,
        `exclusão do cartão de crédito ${id}`,
      );
      if (guard) return guard;

      try {
        const ctx = await db.getContext(userId);
        const { data: deletedRows, error } = await ctx.client
          .from('credit_cards')
          .delete()
          .eq('id', id)
          .eq('user_id', ctx.userId)
          .select('id');

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        if (!deletedRows || deletedRows.length === 0) {
          return errorResponse('Cartão de crédito não encontrado.', 'NOT_FOUND');
        }
        return okResponse({ deletedId: id }, 'Cartão de crédito excluído com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'create_credit_card_purchase',
    'Lança uma compra no cartão de crédito, alocando automaticamente na(s) fatura(s) conforme dia de fechamento/vencimento. Suporta compra à vista, parcelada, recorrente fixa (12 meses) e rateio para terceiros (FULL, THIRD_PARTY, MIXED) com geração automática de contas a receber.',
    {
      creditCardId: z.string().uuid().describe('ID do cartão de crédito.'),
      description: z.string().min(1).describe('Descrição da compra.'),
      totalAmount: z
        .number()
        .positive()
        .describe('Valor TOTAL da compra em reais (ou valor mensal se isFixedRecurring=true).'),
      purchaseDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data da compra (YYYY-MM-DD). Padrão: hoje.'),
      categoryId: z.string().uuid().optional().describe('Categoria da despesa.'),
      reimbursementCategoryId: z
        .string()
        .uuid()
        .optional()
        .describe('Categoria das receitas de reembolso (quando houver rateio com terceiros).'),
      contactId: z.string().uuid().optional().describe('Estabelecimento/fornecedor da compra.'),
      paymentMethodId: z.string().uuid().optional().describe('Forma de pagamento.'),
      installments: z
        .number()
        .int()
        .min(1)
        .max(120)
        .default(1)
        .describe('Quantidade de parcelas (ignorado se isFixedRecurring=true).'),
      isFixedRecurring: z
        .boolean()
        .default(false)
        .describe('Se true, cria assinatura/despesa fixa mensal por 12 meses na fatura.'),
      cardPurchaseFormat: z
        .enum(['FULL', 'THIRD_PARTY', 'MIXED'])
        .default('FULL')
        .describe('FULL (100% minha), THIRD_PARTY (100% de terceiros) ou MIXED (dividida entre mim e terceiros).'),
      splitMode: z
        .enum(['PERCENTAGE', 'AMOUNT'])
        .default('AMOUNT')
        .describe('Modo de rateio: AMOUNT (valor em reais) ou PERCENTAGE (%).'),
      participants: z
        .array(
          z.object({
            contactId: z.string().uuid().describe('ID do contato que deve reembolsar.'),
            splitValue: z.number().positive().describe('Valor ou percentual atribuído ao contato.'),
          }),
        )
        .optional()
        .describe('Participantes do rateio (obrigatório para THIRD_PARTY e MIXED).'),
      observation: z.string().optional().describe('Observação.'),
      tags: z.array(z.string()).optional().describe('Tags.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async (args) => {
      try {
        const ctx = await db.getContext(args.userId);
        const purchaseDate = args.purchaseDate || getTodayISO();

        const { data: cardRow, error: cardErr } = await ctx.client
          .from('credit_cards')
          .select('*')
          .eq('id', args.creditCardId)
          .eq('user_id', ctx.userId)
          .single();

        if (cardErr || !cardRow) {
          return errorResponse('Cartão de crédito não encontrado.', 'NOT_FOUND');
        }

        const splitResult = computePurchaseSplit(
          args.totalAmount,
          args.cardPurchaseFormat as CardPurchaseFormat,
          (args.splitMode || 'AMOUNT') as CardSplitMode,
          (args.participants || []) as CardThirdPartySplitInput[],
        );

        if (!splitResult.valid) {
          return errorResponse(
            splitResult.error || 'Rateio inválido.',
            'VALIDATION_ERROR',
          );
        }

        const isFixedRecurring = Boolean(args.isFixedRecurring);
        const installments = isFixedRecurring
          ? 1
          : Math.max(1, Math.trunc(args.installments || 1));

        const allocations = isFixedRecurring
          ? Array.from({ length: 12 }, (_, monthIndex) => ({
              installmentIndex: monthIndex,
              installmentNumber: 1,
              totalAmount: roundMoney(args.totalAmount),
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

        const groupId =
          isFixedRecurring || installments > 1 ? crypto.randomUUID() : null;
        const description = args.description.trim();
        const closingDay = Number((cardRow as any).closing_day);
        const dueDay = Number((cardRow as any).due_day);
        const defaultAccountId =
          (cardRow as any).default_payment_account_id || null;

        const expenseRows: any[] = [];
        const reimbursementRows: any[] = [];
        const splitRows: any[] = [];

        for (const alloc of allocations) {
          const schedule = computeInvoiceMonthAndDueDate(
            purchaseDate,
            closingDay,
            dueDay,
            alloc.installmentIndex,
          );

          const expenseId = crypto.randomUUID();
          expenseRows.push({
            id: expenseId,
            user_id: ctx.userId,
            description,
            amount: alloc.totalAmount,
            date: schedule.dueDate,
            payment_date: null,
            type: 'EXPENSE',
            status: 'PENDING',
            category_id: args.categoryId || null,
            account_id: null,
            to_account_id: null,
            payment_method_id: args.paymentMethodId || null,
            observation: args.observation?.trim() || null,
            tags: args.tags && args.tags.length > 0 ? args.tags : null,
            receipt_url: null,
            group_id: groupId,
            is_recurring: isFixedRecurring || installments > 1,
            recurring_type: isFixedRecurring
              ? 'FIXED'
              : installments > 1
                ? 'INSTALLMENT'
                : null,
            installment_current:
              !isFixedRecurring && installments > 1 ? alloc.installmentNumber : null,
            installment_total:
              !isFixedRecurring && installments > 1 ? installments : null,
            parent_id: null,
            contact_id: args.contactId || null,
            credit_card_id: (cardRow as any).id,
            card_purchase_format: args.cardPurchaseFormat,
            card_invoice_month: schedule.invoiceMonth,
            purchase_date: purchaseDate,
            owner_amount: alloc.ownerAmount,
            third_party_amount: alloc.thirdPartyAmount,
            is_card_invoice_payment: false,
            is_third_party_reimbursement: false,
            source_card_transaction_id: null,
          });

          if (
            args.cardPurchaseFormat !== 'FULL' &&
            alloc.participants.length > 0
          ) {
            for (const participant of alloc.participants) {
              const reimbursementId = crypto.randomUUID();
              reimbursementRows.push({
                id: reimbursementId,
                user_id: ctx.userId,
                description: `Reembolso ${(cardRow as any).name} - ${description}`,
                amount: participant.amount,
                date: schedule.dueDate,
                payment_date: null,
                type: 'INCOME',
                status: 'PENDING',
                category_id: args.reimbursementCategoryId || null,
                account_id: defaultAccountId,
                to_account_id: null,
                payment_method_id: null,
                observation: args.observation?.trim() || null,
                tags: args.tags && args.tags.length > 0 ? args.tags : null,
                group_id: null,
                is_recurring: isFixedRecurring || installments > 1,
                recurring_type: isFixedRecurring
                  ? 'FIXED'
                  : installments > 1
                    ? 'INSTALLMENT'
                    : null,
                installment_current:
                  !isFixedRecurring && installments > 1
                    ? alloc.installmentNumber
                    : null,
                installment_total:
                  !isFixedRecurring && installments > 1 ? installments : null,
                parent_id: null,
                contact_id: participant.contactId,
                credit_card_id: (cardRow as any).id,
                card_purchase_format: null,
                card_invoice_month: schedule.invoiceMonth,
                purchase_date: purchaseDate,
                owner_amount: null,
                third_party_amount: null,
                is_card_invoice_payment: false,
                is_third_party_reimbursement: true,
                source_card_transaction_id: expenseId,
              });

              splitRows.push({
                user_id: ctx.userId,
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

        const { error: expErr } = await ctx.client
          .from('transactions')
          .insert(expenseRows);
        if (expErr) return errorResponse(expErr.message, 'SUPABASE_ERROR');

        if (reimbursementRows.length > 0) {
          const { error: reimbErr } = await ctx.client
            .from('transactions')
            .insert(reimbursementRows);
          if (reimbErr) {
            await ctx.client
              .from('transactions')
              .delete()
              .in(
                'id',
                expenseRows.map((r) => r.id),
              )
              .eq('user_id', ctx.userId);
            return errorResponse(reimbErr.message, 'SUPABASE_ERROR');
          }
        }

        if (splitRows.length > 0) {
          const { error: splitErr } = await ctx.client
            .from('transaction_splits')
            .insert(splitRows);
          if (splitErr) {
            const idsToCleanup = [
              ...expenseRows.map((r) => r.id),
              ...reimbursementRows.map((r) => r.id),
            ];
            await ctx.client
              .from('transactions')
              .delete()
              .in('id', idsToCleanup)
              .eq('user_id', ctx.userId);
            return errorResponse(splitErr.message, 'SUPABASE_ERROR');
          }
        }

        return okResponse(
          {
            creditCardId: (cardRow as any).id,
            cardName: (cardRow as any).name,
            groupId,
            firstInvoiceMonth: expenseRows[0]?.card_invoice_month ?? null,
            createdExpenseCount: expenseRows.length,
            createdReimbursementCount: reimbursementRows.length,
            ownerAmountPerUnit: splitResult.ownerAmount,
            thirdPartyAmountPerUnit: splitResult.thirdPartyAmount,
            expenses: expenseRows.map(mapTransaction),
          },
          `Compra lançada no cartão "${(cardRow as any).name}" (${expenseRows.length} lançamento(s)).`,
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'pay_credit_card_invoice',
    'Registra o pagamento (total ou parcial) de uma fatura de cartão de crédito, debitando a conta bancária via transferência e quitando automaticamente os itens da fatura quando o total é atingido.',
    {
      creditCardId: z.string().uuid().describe('ID do cartão de crédito.'),
      invoiceMonth: z
        .string()
        .regex(/^\d{4}-\d{2}$/)
        .describe('Mês da fatura (YYYY-MM).'),
      amount: z.number().positive().describe('Valor pago em reais.'),
      paymentDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data do pagamento (YYYY-MM-DD). Padrão: hoje.'),
      accountId: z
        .string()
        .uuid()
        .optional()
        .describe('ID da conta bancária de origem (usa a conta padrão do cartão se omitida).'),
      notes: z.string().optional().describe('Observações do pagamento.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async (args) => {
      try {
        const ctx = await db.getContext(args.userId);
        const amount = roundMoney(args.amount);
        const paymentDate = args.paymentDate || getTodayISO();

        const { data: cardRow, error: cardErr } = await ctx.client
          .from('credit_cards')
          .select('id, name, default_payment_account_id')
          .eq('id', args.creditCardId)
          .eq('user_id', ctx.userId)
          .single();

        if (cardErr || !cardRow) {
          return errorResponse('Cartão de crédito não encontrado.', 'NOT_FOUND');
        }

        const resolvedAccountId =
          args.accountId || (cardRow as any).default_payment_account_id;
        if (!resolvedAccountId) {
          return errorResponse(
            'Informe accountId (este cartão não possui conta padrão de pagamento configurada).',
            'VALIDATION_ERROR',
          );
        }

        const txId = crypto.randomUUID();
        const { error: txErr } = await ctx.client.from('transactions').insert([
          {
            id: txId,
            user_id: ctx.userId,
            description: `Pagamento Fatura ${(cardRow as any).name || 'Cartão'} (${args.invoiceMonth})`,
            amount,
            date: paymentDate,
            payment_date: paymentDate,
            type: 'TRANSFER',
            status: 'PAID',
            account_id: resolvedAccountId,
            to_account_id: null,
            category_id: null,
            payment_method_id: null,
            observation: args.notes?.trim() || null,
            is_recurring: false,
            credit_card_id: args.creditCardId,
            card_invoice_month: args.invoiceMonth,
            is_card_invoice_payment: true,
            is_third_party_reimbursement: false,
          },
        ]);

        if (txErr) return errorResponse(txErr.message, 'SUPABASE_ERROR');

        const { data: payRow, error: payErr } = await ctx.client
          .from('credit_card_invoice_payments')
          .insert([
            {
              credit_card_id: args.creditCardId,
              user_id: ctx.userId,
              invoice_month: args.invoiceMonth,
              amount,
              payment_date: paymentDate,
              account_id: resolvedAccountId,
              transaction_id: txId,
              notes: args.notes?.trim() || null,
            },
          ])
          .select()
          .single();

        if (payErr) {
          await ctx.client
            .from('transactions')
            .delete()
            .eq('id', txId)
            .eq('user_id', ctx.userId);
          return errorResponse(payErr.message, 'SUPABASE_ERROR');
        }

        const [paymentsRes, invoiceTxRes] = await Promise.all([
          ctx.client
            .from('credit_card_invoice_payments')
            .select('amount')
            .eq('user_id', ctx.userId)
            .eq('credit_card_id', args.creditCardId)
            .eq('invoice_month', args.invoiceMonth),
          ctx.client
            .from('transactions')
            .select('id, amount, status')
            .eq('user_id', ctx.userId)
            .eq('credit_card_id', args.creditCardId)
            .eq('card_invoice_month', args.invoiceMonth)
            .eq('type', 'EXPENSE')
            .eq('is_card_invoice_payment', false)
            .eq('is_third_party_reimbursement', false)
            .is('parent_id', null),
        ]);

        if (paymentsRes.error) return errorResponse(paymentsRes.error.message, 'SUPABASE_ERROR');
        if (invoiceTxRes.error) return errorResponse(invoiceTxRes.error.message, 'SUPABASE_ERROR');

        const totalPaid = roundMoney(
          (paymentsRes.data || []).reduce(
            (acc: number, p: any) => acc + Number(p.amount || 0),
            0,
          ),
        );
        const invoiceItems = invoiceTxRes.data || [];
        const invoiceTotal = roundMoney(
          invoiceItems.reduce((acc: number, t: any) => acc + Number(t.amount || 0), 0),
        );

        let settledItemsCount = 0;
        if (invoiceTotal > 0 && totalPaid >= invoiceTotal - 0.01) {
          const pendingIds = invoiceItems
            .filter((t: any) => t.status === 'PENDING')
            .map((t: any) => t.id);

          if (pendingIds.length > 0) {
            const { error: settleErr } = await ctx.client
              .from('transactions')
              .update({
                status: 'PAID',
                payment_date: paymentDate,
              })
              .in('id', pendingIds)
              .eq('user_id', ctx.userId);
            if (settleErr) return errorResponse(settleErr.message, 'SUPABASE_ERROR');
            settledItemsCount = pendingIds.length;
          }
        }

        return okResponse(
          {
            payment: mapInvoicePaymentRow(payRow),
            transactionId: txId,
            invoiceTotal,
            totalPaid,
            remainingAmount: roundMoney(Math.max(0, invoiceTotal - totalPaid)),
            settledItemsCount,
          },
          `Pagamento de fatura ${args.invoiceMonth} registrado com sucesso.`,
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'delete_credit_card_invoice_payment',
    'Estorna/exclui um pagamento de fatura de cartão, remove a movimentação bancária vinculada e reabre os itens da fatura se necessário. Operação destrutiva: exige confirm: true.',
    {
      paymentId: z.string().uuid().describe('ID do registro em credit_card_invoice_payments.'),
      confirm: z
        .boolean()
        .default(false)
        .describe('Deve ser true para confirmar o estorno/exclusão.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ paymentId, confirm, userId }) => {
      const guard = requireDestructiveConfirmation(
        confirm,
        `exclusão do pagamento de fatura ${paymentId}`,
      );
      if (guard) return guard;

      try {
        const ctx = await db.getContext(userId);
        const { data: payRow, error: findErr } = await ctx.client
          .from('credit_card_invoice_payments')
          .select('*')
          .eq('id', paymentId)
          .eq('user_id', ctx.userId)
          .maybeSingle();

        if (findErr) return errorResponse(findErr.message, 'SUPABASE_ERROR');
        if (!payRow) {
          return errorResponse('Pagamento de fatura não encontrado.', 'NOT_FOUND');
        }

        const payment = mapInvoicePaymentRow(payRow);

        const { error: delPayErr } = await ctx.client
          .from('credit_card_invoice_payments')
          .delete()
          .eq('id', payment.id)
          .eq('user_id', ctx.userId);

        if (delPayErr) return errorResponse(delPayErr.message, 'SUPABASE_ERROR');

        if (payment.transactionId) {
          const { error: delTxErr } = await ctx.client
            .from('transactions')
            .delete()
            .eq('id', payment.transactionId)
            .eq('user_id', ctx.userId);
          if (delTxErr) {
            await ctx.client.from('credit_card_invoice_payments').insert([payRow]);
            return errorResponse(delTxErr.message, 'SUPABASE_ERROR');
          }
        }

        const [paymentsRes, invoiceTxRes] = await Promise.all([
          ctx.client
            .from('credit_card_invoice_payments')
            .select('amount')
            .eq('user_id', ctx.userId)
            .eq('credit_card_id', payment.creditCardId)
            .eq('invoice_month', payment.invoiceMonth),
          ctx.client
            .from('transactions')
            .select('id, amount, status')
            .eq('user_id', ctx.userId)
            .eq('credit_card_id', payment.creditCardId)
            .eq('card_invoice_month', payment.invoiceMonth)
            .eq('type', 'EXPENSE')
            .eq('is_card_invoice_payment', false)
            .eq('is_third_party_reimbursement', false)
            .is('parent_id', null),
        ]);

        if (paymentsRes.error) return errorResponse(paymentsRes.error.message, 'SUPABASE_ERROR');
        if (invoiceTxRes.error) return errorResponse(invoiceTxRes.error.message, 'SUPABASE_ERROR');

        const remainingPaid = roundMoney(
          (paymentsRes.data || []).reduce(
            (acc: number, p: any) => acc + Number(p.amount || 0),
            0,
          ),
        );
        const invoiceItems = invoiceTxRes.data || [];
        const invoiceTotal = roundMoney(
          invoiceItems.reduce((acc: number, t: any) => acc + Number(t.amount || 0), 0),
        );

        let reopenedItemsCount = 0;
        if (remainingPaid < invoiceTotal - 0.01) {
          const paidIds = invoiceItems
            .filter((t: any) => t.status === 'PAID')
            .map((t: any) => t.id);

          if (paidIds.length > 0) {
            const { error: reopenErr } = await ctx.client
              .from('transactions')
              .update({
                status: 'PENDING',
                payment_date: null,
              })
              .in('id', paidIds)
              .eq('user_id', ctx.userId);
            if (reopenErr) return errorResponse(reopenErr.message, 'SUPABASE_ERROR');
            reopenedItemsCount = paidIds.length;
          }
        }

        return okResponse(
          {
            deletedPaymentId: payment.id,
            invoiceMonth: payment.invoiceMonth,
            reopenedItemsCount,
          },
          'Pagamento de fatura excluído com sucesso.',
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );
}
