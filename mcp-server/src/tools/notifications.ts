import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { FinancesSupabaseManager, SupabaseContext } from '../supabase.js';
import {
  addDaysISO,
  calculateLoanSummary,
  diffDaysISO,
  getTodayISO,
  roundMoney,
} from '../loanCalculator.js';
import { calculateCardSummary } from '../creditCardCalculator.js';
import type {
  CreditCard,
  CreditCardBrand,
  CreditCardInvoicePayment,
} from '../types.js';
import { fetchUserLoans } from './loans.js';
import { fetchAllUserTransactions, mapDbTransactionToDomain } from './transactions.js';
import { errorResponse, okResponse } from '../utils.js';

export interface AlertItem {
  id: string;
  category:
    | 'OVERDUE_EXPENSE'
    | 'OVERDUE_INCOME'
    | 'UPCOMING_EXPENSE'
    | 'UPCOMING_INCOME'
    | 'OVERDUE_LOAN'
    | 'UPCOMING_LOAN'
    | 'OVERDUE_CARD_INVOICE'
    | 'UPCOMING_CARD_INVOICE'
    | 'BUDGET_ALERT'
    | 'NEGATIVE_BALANCE';
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  title: string;
  message: string;
  amount: number;
  dueDate?: string;
  entityId: string;
}

export async function buildNotificationsReport(
  ctx: SupabaseContext,
  daysAhead = 7,
  referenceDate = getTodayISO(),
) {
  const futureLimit = addDaysISO(referenceDate, daysAhead);
  const currentMonthPrefix = referenceDate.slice(0, 7);

  const [accountsRes, categoriesRes, transactions, loans, cardsRes, cardPaysRes] =
    await Promise.all([
      ctx.client.from('accounts').select('*').eq('user_id', ctx.userId),
      ctx.client.from('categories').select('*').eq('user_id', ctx.userId),
      fetchAllUserTransactions(ctx),
      fetchUserLoans(ctx),
      ctx.client.from('credit_cards').select('*').eq('user_id', ctx.userId),
      ctx.client
        .from('credit_card_invoice_payments')
        .select('*')
        .eq('user_id', ctx.userId),
    ]);

  if (accountsRes.error) throw new Error(accountsRes.error.message);
  if (categoriesRes.error) throw new Error(categoriesRes.error.message);
  if (cardsRes.error) throw new Error(cardsRes.error.message);
  if (cardPaysRes.error) throw new Error(cardPaysRes.error.message);

  const alerts: AlertItem[] = [];

  for (const acc of accountsRes.data || []) {
    const balance = roundMoney(Number((acc as any).balance || 0));
    if (balance < 0) {
      alerts.push({
        id: `neg-${acc.id}`,
        category: 'NEGATIVE_BALANCE',
        severity: 'CRITICAL',
        title: `Saldo negativo: ${acc.name}`,
        message: `A conta "${acc.name}" está com saldo negativo de R$ ${balance.toFixed(2)}.`,
        amount: balance,
        entityId: acc.id,
      });
    }
  }

  for (const t of transactions as any[]) {
    if (t.status !== 'PENDING') continue;
    if (t.parent_id || t.is_card_invoice_payment) continue;
    if (t.type === 'EXPENSE' && Boolean(t.credit_card_id)) continue;
    const txDate = String(t.date).split('T')[0];
    const amount = roundMoney(Number(t.amount || 0));

    if (txDate < referenceDate) {
      const daysLate = diffDaysISO(txDate, referenceDate);
      const isExpense = t.type === 'EXPENSE';
      alerts.push({
        id: `tx-overdue-${t.id}`,
        category: isExpense ? 'OVERDUE_EXPENSE' : 'OVERDUE_INCOME',
        severity: 'CRITICAL',
        title: `${isExpense ? 'Despesa vencida' : 'Receita em atraso'}: ${t.description}`,
        message: `Vencida há ${daysLate} dia(s) (${txDate}).`,
        amount,
        dueDate: txDate,
        entityId: t.id,
      });
    } else if (txDate <= futureLimit) {
      const daysLeft = diffDaysISO(referenceDate, txDate);
      const isExpense = t.type === 'EXPENSE';
      alerts.push({
        id: `tx-upcoming-${t.id}`,
        category: isExpense ? 'UPCOMING_EXPENSE' : 'UPCOMING_INCOME',
        severity: daysLeft <= 2 ? 'WARNING' : 'INFO',
        title: `${isExpense ? 'Conta a pagar' : 'Conta a receber'}: ${t.description}`,
        message:
          daysLeft === 0
            ? `Vence hoje (${txDate}).`
            : `Vence em ${daysLeft} dia(s) (${txDate}).`,
        amount,
        dueDate: txDate,
        entityId: t.id,
      });
    }
  }

  for (const loan of loans) {
    if (loan.status !== 'ACTIVE') continue;
    const summary = calculateLoanSummary(loan, referenceDate);
    if (summary.isOverdue) {
      alerts.push({
        id: `loan-overdue-${loan.id}`,
        category: 'OVERDUE_LOAN',
        severity: 'CRITICAL',
        title: `Empréstimo vencido: ${loan.borrowerName}`,
        message: `Atrasado há ${summary.daysOverdue} dia(s). Renovação: R$ ${summary.renewalAmount.toFixed(2)} | Quitação: R$ ${summary.totalPayoffAmount.toFixed(2)}.`,
        amount: summary.renewalAmount,
        dueDate: loan.dueDate,
        entityId: loan.id,
      });
    } else if (summary.isDueToday || summary.daysUntilDue <= daysAhead) {
      alerts.push({
        id: `loan-upcoming-${loan.id}`,
        category: 'UPCOMING_LOAN',
        severity: summary.isDueToday || summary.daysUntilDue <= 2 ? 'WARNING' : 'INFO',
        title: `Vencimento de empréstimo: ${loan.borrowerName}`,
        message: summary.isDueToday
          ? `Vence hoje (${loan.dueDate}). Renovação: R$ ${summary.renewalAmount.toFixed(2)}.`
          : `Vence em ${summary.daysUntilDue} dia(s) (${loan.dueDate}). Renovação: R$ ${summary.renewalAmount.toFixed(2)}.`,
        amount: summary.renewalAmount,
        dueDate: loan.dueDate,
        entityId: loan.id,
      });
    }
  }

  const domainTransactions = transactions.map(mapDbTransactionToDomain);
  const cardInvoicePayments: CreditCardInvoicePayment[] = (
    cardPaysRes.data || []
  ).map((p: any) => ({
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
  }));

  for (const cardRow of (cardsRes.data || []) as any[]) {
    if (cardRow.is_active === false) continue;
    const card: CreditCard = {
      id: cardRow.id,
      userId: cardRow.user_id,
      name: cardRow.name,
      brand: (cardRow.brand as CreditCardBrand) || 'VISA',
      lastFourDigits: cardRow.last_four_digits ?? undefined,
      creditLimit: roundMoney(Number(cardRow.credit_limit || 0)),
      closingDay: Number(cardRow.closing_day),
      dueDay: Number(cardRow.due_day),
      color: cardRow.color || '#0F172A',
      defaultPaymentAccountId: cardRow.default_payment_account_id ?? undefined,
      isActive: cardRow.is_active ?? true,
      notes: cardRow.notes ?? undefined,
      createdAt: cardRow.created_at,
      updatedAt: cardRow.updated_at ?? undefined,
    };

    const cardSummary = calculateCardSummary(
      card,
      domainTransactions,
      cardInvoicePayments,
      referenceDate,
    );

    for (const inv of cardSummary.invoices) {
      if (inv.remainingAmount <= 0.01) continue;
      if (inv.status === 'OVERDUE') {
        const daysLate = diffDaysISO(inv.dueDate, referenceDate);
        alerts.push({
          id: `cc-overdue-${card.id}-${inv.invoiceMonth}`,
          category: 'OVERDUE_CARD_INVOICE',
          severity: 'CRITICAL',
          title: `Fatura vencida: ${card.name} (${inv.invoiceMonth})`,
          message: `Fatura vencida há ${daysLate} dia(s) (${inv.dueDate}). Saldo restante: R$ ${inv.remainingAmount.toFixed(2)}.`,
          amount: inv.remainingAmount,
          dueDate: inv.dueDate,
          entityId: card.id,
        });
      } else if (inv.dueDate >= referenceDate && inv.dueDate <= futureLimit) {
        const daysLeft = diffDaysISO(referenceDate, inv.dueDate);
        alerts.push({
          id: `cc-upcoming-${card.id}-${inv.invoiceMonth}`,
          category: 'UPCOMING_CARD_INVOICE',
          severity: daysLeft <= 2 ? 'WARNING' : 'INFO',
          title: `Fatura a vencer: ${card.name} (${inv.invoiceMonth})`,
          message:
            daysLeft === 0
              ? `Fatura vence hoje (${inv.dueDate}). Valor em aberto: R$ ${inv.remainingAmount.toFixed(2)}.`
              : `Fatura vence em ${daysLeft} dia(s) (${inv.dueDate}). Valor em aberto: R$ ${inv.remainingAmount.toFixed(2)}.`,
          amount: inv.remainingAmount,
          dueDate: inv.dueDate,
          entityId: card.id,
        });
      }
    }
  }

  const monthExpenseByCat = new Map<string, number>();
  for (const t of transactions as any[]) {
    if (t.parent_id || t.is_card_invoice_payment) continue;
    if (t.type !== 'EXPENSE' || !t.category_id) continue;
    if (!String(t.date).startsWith(currentMonthPrefix)) continue;
    monthExpenseByCat.set(
      t.category_id,
      roundMoney((monthExpenseByCat.get(t.category_id) || 0) + Number(t.amount || 0)),
    );
  }

  for (const cat of (categoriesRes.data || []) as any[]) {
    const limit = Number(cat.budget_limit || 0);
    if (cat.type !== 'EXPENSE' || limit <= 0) continue;
    const spent = monthExpenseByCat.get(cat.id) || 0;
    const pct = roundMoney((spent / limit) * 100);
    if (pct >= 80) {
      alerts.push({
        id: `budget-${cat.id}`,
        category: 'BUDGET_ALERT',
        severity: pct >= 100 ? 'CRITICAL' : 'WARNING',
        title: `Orçamento ${pct >= 100 ? 'estourado' : 'próximo do limite'}: ${cat.name}`,
        message: `Gasto no mês ${currentMonthPrefix}: R$ ${spent.toFixed(2)} de R$ ${limit.toFixed(2)} (${pct}%).`,
        amount: spent,
        entityId: cat.id,
      });
    }
  }

  const severityRank = { CRITICAL: 0, WARNING: 1, INFO: 2 };
  alerts.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);

  return {
    referenceDate,
    daysAhead,
    counts: {
      total: alerts.length,
      critical: alerts.filter((a) => a.severity === 'CRITICAL').length,
      warning: alerts.filter((a) => a.severity === 'WARNING').length,
      info: alerts.filter((a) => a.severity === 'INFO').length,
    },
    alerts,
  };
}

export async function buildFinancialSummary(
  ctx: SupabaseContext,
  startDate?: string,
  endDate?: string,
) {
  const [accountsRes, transactions] = await Promise.all([
    ctx.client.from('accounts').select('id, name, balance, type').eq('user_id', ctx.userId),
    fetchAllUserTransactions(ctx, { startDate, endDate }),
  ]);

  if (accountsRes.error) throw new Error(accountsRes.error.message);

  const accounts = accountsRes.data || [];
  const totalBalance = roundMoney(
    accounts.reduce((s, a: any) => s + Number(a.balance || 0), 0),
  );

  let paidIncome = 0;
  let paidExpense = 0;
  let pendingIncome = 0;
  let pendingExpense = 0;

  for (const t of transactions as any[]) {
    if (t.parent_id || t.is_card_invoice_payment) continue;
    const amt = Number(t.amount || 0);
    if (t.type === 'INCOME') {
      if (t.status === 'PAID') paidIncome += amt;
      else pendingIncome += amt;
    } else if (t.type === 'EXPENSE') {
      if (t.status === 'PAID') paidExpense += amt;
      else pendingExpense += amt;
    }
  }

  const isHistoricalPeriod = Boolean(endDate && endDate < getTodayISO());

  return {
    period: { startDate: startDate || 'ALL', endDate: endDate || 'ALL' },
    isHistoricalPeriod,
    totalBalance,
    accountsCount: accounts.length,
    transactionsCount: transactions.length,
    realized: {
      income: roundMoney(paidIncome),
      expense: roundMoney(paidExpense),
      net: roundMoney(paidIncome - paidExpense),
    },
    pending: {
      income: roundMoney(pendingIncome),
      expense: roundMoney(pendingExpense),
      net: roundMoney(pendingIncome - pendingExpense),
    },
    projectedBalance: isHistoricalPeriod
      ? null
      : roundMoney(totalBalance + pendingIncome - pendingExpense),
    ...(isHistoricalPeriod
      ? {
          projectedBalanceNote:
            'Projeção indisponível para períodos históricos encerrados (endDate anterior à data atual).',
        }
      : {}),
  };
}

export function registerNotificationAndSummaryTools(
  server: McpServer,
  db: FinancesSupabaseManager,
): void {
  server.tool(
    'get_notifications_and_alerts',
    'Retorna todas as notificações e alertas financeiros ativos: contas vencidas, vencimentos próximos, faturas de cartão vencidas ou a vencer, empréstimos em atraso ou a vencer, limites de orçamento atingidos e saldos negativos.',
    {
      daysAhead: z
        .number()
        .int()
        .min(1)
        .max(90)
        .default(7)
        .describe('Janela em dias futuros para alertas de vencimentos próximos (padrão: 7).'),
      referenceDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data de referência (YYYY-MM-DD). Padrão: hoje.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ daysAhead, referenceDate, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const report = await buildNotificationsReport(
          ctx,
          daysAhead,
          referenceDate || getTodayISO(),
        );
        return okResponse(report);
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'get_financial_summary',
    'Retorna o resumo financeiro consolidado: saldo total em contas, receitas/despesas realizadas, pendentes e saldo projetado.',
    {
      startDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data inicial do período (YYYY-MM-DD).'),
      endDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data final do período (YYYY-MM-DD).'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ startDate, endDate, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const summary = await buildFinancialSummary(ctx, startDate, endDate);
        return okResponse(summary);
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'get_auth_status',
    'Verifica o status de conexão e autenticação do servidor MCP com o Supabase (modo ativo e usuário conectado, sem expor credenciais).',
    {
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ userId }) => {
      try {
        const ctx = await db.getContext(userId);
        return okResponse({
          connected: true,
          authMode: ctx.authMode,
          userId: ctx.userId,
          userEmail: ctx.userEmail || null,
        });
      } catch (err) {
        return errorResponse(err, 'AUTH_ERROR');
      }
    },
  );
}
