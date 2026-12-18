import crypto from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { FinancesSupabaseManager, SupabaseContext } from '../supabase.js';
import type { Loan, LoanLateFeeType, LoanPayment } from '../types.js';
import {
  addDaysISO,
  calculateLoanSummary,
  formatCurrencyBRL,
  getTodayISO,
  LOAN_PAYMENT_TYPE_LABELS,
  roundMoney,
  simulateLoanPayment,
} from '../loanCalculator.js';
import {
  errorResponse,
  okResponse,
  requireDestructiveConfirmation,
} from '../utils.js';

export async function fetchUserLoans(ctx: SupabaseContext): Promise<Loan[]> {
  const [loansRes, paymentsRes] = await Promise.all([
    ctx.client
      .from('loans')
      .select('*')
      .eq('user_id', ctx.userId)
      .order('created_at', { ascending: false }),
    ctx.client
      .from('loan_payments')
      .select('*')
      .eq('user_id', ctx.userId)
      .order('payment_date', { ascending: false })
      .order('created_at', { ascending: false }),
  ]);

  if (loansRes.error) {
    throw new Error(loansRes.error.message);
  }
  if (paymentsRes.error) {
    throw new Error(paymentsRes.error.message);
  }

  const paymentsByLoan = new Map<string, LoanPayment[]>();
  if (paymentsRes.data) {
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
}

export function registerLoanTools(
  server: McpServer,
  db: FinancesSupabaseManager,
): void {
  server.tool(
    'list_loans',
    'Lista os empréstimos cadastrados com resumo calculado em tempo real (dias em atraso, multa acumulada, juros do ciclo, valor de renovação e quitação total).',
    {
      status: z
        .enum(['ALL', 'ACTIVE', 'PAID_OFF'])
        .default('ALL')
        .describe('Filtro por status do empréstimo.'),
      referenceDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data de referência para cálculo de juros/atraso (YYYY-MM-DD). Padrão: hoje.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ status, referenceDate, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const refDate = referenceDate || getTodayISO();
        let loans = await fetchUserLoans(ctx);

        if (status !== 'ALL') {
          loans = loans.filter((l) => l.status === status);
        }

        const enriched = loans.map((loan) => ({
          ...loan,
          calculated: calculateLoanSummary(loan, refDate),
        }));

        const totalActivePrincipal = roundMoney(
          enriched
            .filter((l) => l.status === 'ACTIVE')
            .reduce((sum, l) => sum + l.currentPrincipal, 0),
        );

        return okResponse({
          referenceDate: refDate,
          count: enriched.length,
          totalActivePrincipal,
          loans: enriched,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'create_loan',
    'Cria um novo empréstimo concedido (ciclo inicial de 30 dias) com opção de lançar automaticamente a saída no fluxo de caixa.',
    {
      borrowerName: z.string().min(1).describe('Nome do tomador/devedor.'),
      originalPrincipal: z.number().positive().describe('Valor principal emprestado.'),
      interestRate: z.number().min(0).describe('Taxa de juros (%) a cada 30 dias.'),
      lateFeeType: z
        .enum(['FIXED', 'PERCENTAGE'])
        .default('FIXED')
        .describe('Tipo de multa diária por atraso: FIXED (R$/dia) ou PERCENTAGE (%/dia).'),
      lateFeeValue: z.number().min(0).default(0).describe('Valor da multa diária.'),
      startDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data de concessão (YYYY-MM-DD). Padrão: hoje.'),
      contactId: z.string().uuid().optional().describe('ID do contato vinculado.'),
      bankerId: z.string().uuid().optional().describe('ID do banqueiro vinculado.'),
      bankerName: z.string().optional().describe('Nome do banqueiro.'),
      notes: z.string().optional().describe('Observações.'),
      postToCashFlow: z
        .boolean()
        .default(false)
        .describe('Se true, cria automaticamente uma despesa paga na conta informada.'),
      accountId: z
        .string()
        .uuid()
        .optional()
        .describe('ID da conta bancária (obrigatório se postToCashFlow=true).'),
      categoryId: z.string().uuid().optional().describe('Categoria para o lançamento no fluxo de caixa.'),
      paymentMethodId: z.string().uuid().optional().describe('Forma de pagamento para o fluxo de caixa.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async (args) => {
      try {
        if (args.postToCashFlow && !args.accountId) {
          return errorResponse(
            'Informe accountId quando postToCashFlow=true.',
            'VALIDATION_ERROR',
          );
        }

        const ctx = await db.getContext(args.userId);
        const startDate = args.startDate || getTodayISO();
        const dueDate = addDaysISO(startDate, 30);
        const principal = roundMoney(args.originalPrincipal);
        let createdTransactionId: string | null = null;

        if (args.postToCashFlow && args.accountId) {
          const txId = crypto.randomUUID();
          const { error: txErr } = await ctx.client.from('transactions').insert([
            {
              id: txId,
              user_id: ctx.userId,
              description: `Empréstimo concedido - ${args.borrowerName.trim()}`,
              amount: principal,
              date: startDate,
              payment_date: startDate,
              type: 'EXPENSE',
              status: 'PAID',
              account_id: args.accountId,
              category_id: args.categoryId || null,
              payment_method_id: args.paymentMethodId || null,
              contact_id: args.contactId || null,
              is_recurring: false,
              observation: `Capital emprestado: ${formatCurrencyBRL(principal)} | Juros: ${args.interestRate}% / 30 dias | 1º vencimento: ${dueDate}${args.notes ? ` | ${args.notes}` : ''}`,
            },
          ]);
          if (txErr) return errorResponse(txErr.message, 'SUPABASE_ERROR');
          createdTransactionId = txId;
        }

        const { data, error } = await ctx.client
          .from('loans')
          .insert([
            {
              user_id: ctx.userId,
              contact_id: args.contactId || null,
              banker_id: args.bankerId || null,
              banker_name: args.bankerName?.trim() || null,
              account_id: args.accountId || null,
              borrower_name: args.borrowerName.trim(),
              original_principal: principal,
              current_principal: principal,
              cycle_principal: principal,
              interest_rate: args.interestRate,
              late_fee_type: args.lateFeeType,
              late_fee_value: args.lateFeeValue,
              start_date: startDate,
              due_date: dueDate,
              renewals_count: 0,
              status: 'ACTIVE',
              notes: args.notes?.trim() || null,
              created_transaction_id: createdTransactionId,
            },
          ])
          .select()
          .single();

        if (error) {
          if (createdTransactionId) {
            await ctx.client
              .from('transactions')
              .delete()
              .eq('id', createdTransactionId)
              .eq('user_id', ctx.userId);
          }
          return errorResponse(error.message, 'SUPABASE_ERROR');
        }
        return okResponse(
          data,
          `Empréstimo para "${args.borrowerName.trim()}" criado com 1º vencimento em ${dueDate}.`,
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'simulate_loan_payment',
    'Simula um pagamento de empréstimo (sem gravar no banco) para mostrar encargos, juros, amortização e novo saldo/vencimento antes de confirmar.',
    {
      loanId: z.string().uuid().describe('ID do empréstimo.'),
      paymentType: z
        .enum([
          'INTEREST_ONLY',
          'INTEREST_AND_AMORTIZATION',
          'EARLY_AMORTIZATION',
          'FULL_SETTLEMENT',
        ])
        .describe('Modalidade do pagamento.'),
      paymentDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data do pagamento (YYYY-MM-DD). Padrão: hoje.'),
      amount: z
        .number()
        .min(0)
        .default(0)
        .describe('Valor pago (obrigatório para INTEREST_AND_AMORTIZATION e EARLY_AMORTIZATION).'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ loanId, paymentType, paymentDate, amount, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const loans = await fetchUserLoans(ctx);
        const loan = loans.find((l) => l.id === loanId);
        if (!loan) {
          return errorResponse('Empréstimo não encontrado.', 'NOT_FOUND');
        }

        const sim = simulateLoanPayment(
          loan,
          paymentType,
          paymentDate || getTodayISO(),
          amount,
        );

        return okResponse({
          borrowerName: loan.borrowerName,
          simulation: sim,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'register_loan_payment',
    'Registra um pagamento de empréstimo (renovação de juros, amortização ou quitação total), atualiza o saldo/vencimento do empréstimo e opcionalmente lança a entrada no fluxo de caixa.',
    {
      loanId: z.string().uuid().describe('ID do empréstimo.'),
      paymentType: z
        .enum([
          'INTEREST_ONLY',
          'INTEREST_AND_AMORTIZATION',
          'EARLY_AMORTIZATION',
          'FULL_SETTLEMENT',
        ])
        .describe('Modalidade do pagamento.'),
      paymentDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data do pagamento (YYYY-MM-DD). Padrão: hoje.'),
      amount: z
        .number()
        .min(0)
        .default(0)
        .describe('Valor pago (obrigatório para INTEREST_AND_AMORTIZATION e EARLY_AMORTIZATION).'),
      notes: z.string().optional().describe('Observações do pagamento.'),
      postToCashFlow: z
        .boolean()
        .default(false)
        .describe('Se true, lança receita paga automaticamente na conta informada.'),
      accountId: z
        .string()
        .uuid()
        .optional()
        .describe('ID da conta bancária (obrigatório se postToCashFlow=true).'),
      categoryId: z.string().uuid().optional().describe('Categoria da receita no fluxo de caixa.'),
      paymentMethodId: z.string().uuid().optional().describe('Forma de pagamento.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async (args) => {
      try {
        if (args.postToCashFlow && !args.accountId) {
          return errorResponse(
            'Informe accountId quando postToCashFlow=true.',
            'VALIDATION_ERROR',
          );
        }

        const ctx = await db.getContext(args.userId);
        const loans = await fetchUserLoans(ctx);
        const loan = loans.find((l) => l.id === args.loanId);
        if (!loan) {
          return errorResponse('Empréstimo não encontrado.', 'NOT_FOUND');
        }

        const sim = simulateLoanPayment(
          loan,
          args.paymentType,
          args.paymentDate || getTodayISO(),
          args.amount,
        );

        if (!sim.valid) {
          return errorResponse(
            sim.error || 'Simulação de pagamento inválida.',
            'VALIDATION_ERROR',
          );
        }

        let transactionId: string | null = null;
        if (args.postToCashFlow && args.accountId) {
          const breakdownParts: string[] = [];
          if (sim.lateFeePaid > 0)
            breakdownParts.push(`Encargos: ${formatCurrencyBRL(sim.lateFeePaid)}`);
          if (sim.interestPaid > 0)
            breakdownParts.push(`Juros: ${formatCurrencyBRL(sim.interestPaid)}`);
          if (sim.principalAmortized > 0)
            breakdownParts.push(
              `Amortização: ${formatCurrencyBRL(sim.principalAmortized)}`,
            );

          const txId = crypto.randomUUID();
          const { error: txErr } = await ctx.client.from('transactions').insert([
            {
              id: txId,
              user_id: ctx.userId,
              description: `${LOAN_PAYMENT_TYPE_LABELS[sim.paymentType]} - ${loan.borrowerName}`,
              amount: sim.totalPaid,
              date: sim.paymentDate,
              payment_date: sim.paymentDate,
              type: 'INCOME',
              status: 'PAID',
              account_id: args.accountId,
              category_id: args.categoryId || null,
              payment_method_id: args.paymentMethodId || null,
              contact_id: loan.contactId || null,
              is_recurring: false,
              observation: `${breakdownParts.join(' | ')} | Saldo após: ${formatCurrencyBRL(sim.principalAfter)}${args.notes ? ` | ${args.notes}` : ''}`,
            },
          ]);
          if (txErr) return errorResponse(txErr.message, 'SUPABASE_ERROR');
          transactionId = txId;
        }

        const { data: insertedPayment, error: payErr } = await ctx.client
          .from('loan_payments')
          .insert([
            {
              loan_id: loan.id,
              user_id: ctx.userId,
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
              account_id: args.accountId || null,
              transaction_id: transactionId,
              notes: args.notes?.trim() || null,
            },
          ])
          .select('id')
          .single();

        if (payErr || !insertedPayment) {
          if (transactionId) {
            await ctx.client
              .from('transactions')
              .delete()
              .eq('id', transactionId)
              .eq('user_id', ctx.userId);
          }
          return errorResponse(
            payErr?.message || 'Erro ao registrar pagamento do empréstimo.',
            'SUPABASE_ERROR',
          );
        }

        const { error: updErr } = await ctx.client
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
          .eq('id', loan.id)
          .eq('user_id', ctx.userId);

        if (updErr) {
          await ctx.client
            .from('loan_payments')
            .delete()
            .eq('id', insertedPayment.id)
            .eq('user_id', ctx.userId);
          if (transactionId) {
            await ctx.client
              .from('transactions')
              .delete()
              .eq('id', transactionId)
              .eq('user_id', ctx.userId);
          }
          return errorResponse(updErr.message, 'SUPABASE_ERROR');
        }

        return okResponse(
          { loanId: loan.id, transactionId, simulation: sim },
          `Pagamento registrado com sucesso (${LOAN_PAYMENT_TYPE_LABELS[sim.paymentType]}).`,
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'delete_loan',
    'Exclui um empréstimo e seu histórico de pagamentos. Operação destrutiva: exige confirm: true.',
    {
      loanId: z.string().uuid().describe('ID do empréstimo a excluir.'),
      confirm: z
        .boolean()
        .default(false)
        .describe('Deve ser true para confirmar a exclusão.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ loanId, confirm, userId }) => {
      const guard = requireDestructiveConfirmation(
        confirm,
        `exclusão do empréstimo ${loanId}`,
      );
      if (guard) return guard;

      try {
        const ctx = await db.getContext(userId);
        const { data: deletedRows, error } = await ctx.client
          .from('loans')
          .delete()
          .eq('id', loanId)
          .eq('user_id', ctx.userId)
          .select('id');

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        if (!deletedRows || deletedRows.length === 0) {
          return errorResponse('Empréstimo não encontrado.', 'NOT_FOUND');
        }
        return okResponse({ deletedId: loanId }, 'Empréstimo excluído com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );
}
