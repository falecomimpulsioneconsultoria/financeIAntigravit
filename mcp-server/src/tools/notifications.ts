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
import { fetchUserLoans } from './loans.js';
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

  const [accountsRes, categoriesRes, txRes, loans] = await Promise.all([
    ctx.client.from('accounts').select('*').eq('user_id', ctx.userId),
    ctx.client.from('categories').select('*').eq('user_id', ctx.userId),
    ctx.client.from('transactions').select('*').eq('user_id', ctx.userId),
    fetchUserLoans(ctx),
  ]);

  if (accountsRes.error) throw new Error(accountsRes.error.message);
  if (categoriesRes.error) throw new Error(categoriesRes.error.message);
  if (txRes.error) throw new Error(txRes.error.message);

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

  const transactions = txRes.data || [];
  for (const t of transactions as any[]) {
    if (t.status !== 'PENDING') continue;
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

  const monthExpenseByCat = new Map<string, number>();
  for (const t of transactions as any[]) {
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
  const [accountsRes, txRes] = await Promise.all([
    ctx.client.from('accounts').select('id, name, balance, type').eq('user_id', ctx.userId),
    (() => {
      let q = ctx.client.from('transactions').select('*').eq('user_id', ctx.userId);
      if (startDate) q = q.gte('date', startDate);
      if (endDate) q = q.lte('date', endDate);
      return q;
    })(),
  ]);

  if (accountsRes.error) throw new Error(accountsRes.error.message);
  if (txRes.error) throw new Error(txRes.error.message);

  const accounts = accountsRes.data || [];
  const totalBalance = roundMoney(
    accounts.reduce((s, a: any) => s + Number(a.balance || 0), 0),
  );

  let paidIncome = 0;
  let paidExpense = 0;
  let pendingIncome = 0;
  let pendingExpense = 0;

  for (const t of (txRes.data || []) as any[]) {
    const amt = Number(t.amount || 0);
    if (t.type === 'INCOME') {
      if (t.status === 'PAID') paidIncome += amt;
      else pendingIncome += amt;
    } else if (t.type === 'EXPENSE') {
      if (t.status === 'PAID') paidExpense += amt;
      else pendingExpense += amt;
    }
  }

  return {
    period: { startDate: startDate || 'ALL', endDate: endDate || 'ALL' },
    totalBalance,
    accountsCount: accounts.length,
    transactionsCount: (txRes.data || []).length,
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
    projectedBalance: roundMoney(totalBalance + pendingIncome - pendingExpense),
  };
}

export function registerNotificationAndSummaryTools(
  server: McpServer,
  db: FinancesSupabaseManager,
): void {
  server.tool(
    'get_notifications_and_alerts',
    'Retorna todas as notificações e alertas financeiros ativos: contas vencidas, vencimentos próximos, empréstimos em atraso ou a vencer, limites de orçamento atingidos e saldos negativos.',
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
