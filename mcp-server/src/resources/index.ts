import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { FinancesSupabaseManager } from '../supabase.js';
import { calculateLoanSummary, getTodayISO, roundMoney } from '../loanCalculator.js';
import { fetchUserLoans } from '../tools/loans.js';
import {
  buildFinancialSummary,
  buildNotificationsReport,
} from '../tools/notifications.js';

export function registerResources(
  server: McpServer,
  db: FinancesSupabaseManager,
): void {
  server.resource(
    'financial-overview',
    'finances://overview',
    {
      description:
        'Visão geral consolidada: resumo financeiro, saldos e contagem de alertas ativos.',
      mimeType: 'application/json',
    },
    async () => {
      const ctx = await db.getContext();
      const [summary, alerts] = await Promise.all([
        buildFinancialSummary(ctx),
        buildNotificationsReport(ctx, 7),
      ]);
      return {
        contents: [
          {
            uri: 'finances://overview',
            mimeType: 'application/json',
            text: JSON.stringify(
              {
                generatedAt: new Date().toISOString(),
                summary,
                alertsSummary: alerts.counts,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.resource(
    'accounts-list',
    'finances://accounts',
    {
      description: 'Lista de todas as contas bancárias e saldos atuais.',
      mimeType: 'application/json',
    },
    async () => {
      const ctx = await db.getContext();
      const { data, error } = await ctx.client
        .from('accounts')
        .select('id, name, balance, initial_balance, type, color')
        .eq('user_id', ctx.userId)
        .order('name', { ascending: true });

      if (error) throw new Error(error.message);

      const accounts = (data || []).map((a: any) => ({
        id: a.id,
        name: a.name,
        balance: roundMoney(Number(a.balance || 0)),
        type: a.type || 'CHECKING',
        color: a.color,
      }));

      return {
        contents: [
          {
            uri: 'finances://accounts',
            mimeType: 'application/json',
            text: JSON.stringify(
              {
                totalBalance: roundMoney(accounts.reduce((s, a) => s + a.balance, 0)),
                accounts,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.resource(
    'categories-list',
    'finances://categories',
    {
      description: 'Plano de categorias, subcategorias, DRE e limites mensais.',
      mimeType: 'application/json',
    },
    async () => {
      const ctx = await db.getContext();
      const { data, error } = await ctx.client
        .from('categories')
        .select('id, name, type, color, parent_id, dre_category, budget_limit')
        .eq('user_id', ctx.userId)
        .order('name', { ascending: true });

      if (error) throw new Error(error.message);

      return {
        contents: [
          {
            uri: 'finances://categories',
            mimeType: 'application/json',
            text: JSON.stringify(data || [], null, 2),
          },
        ],
      };
    },
  );

  server.resource(
    'active-alerts',
    'finances://alerts',
    {
      description:
        'Notificações e alertas críticos (contas vencidas, próximos vencimentos, empréstimos atrasados e orçamentos).',
      mimeType: 'application/json',
    },
    async () => {
      const ctx = await db.getContext();
      const report = await buildNotificationsReport(ctx, 7);
      return {
        contents: [
          {
            uri: 'finances://alerts',
            mimeType: 'application/json',
            text: JSON.stringify(report, null, 2),
          },
        ],
      };
    },
  );

  server.resource(
    'active-loans',
    'finances://loans/active',
    {
      description:
        'Carteira de empréstimos ativos com cálculo de juros, multa diária, renovação e quitação.',
      mimeType: 'application/json',
    },
    async () => {
      const ctx = await db.getContext();
      const today = getTodayISO();
      const loans = (await fetchUserLoans(ctx))
        .filter((l) => l.status === 'ACTIVE')
        .map((l) => ({
          ...l,
          calculated: calculateLoanSummary(l, today),
        }));

      return {
        contents: [
          {
            uri: 'finances://loans/active',
            mimeType: 'application/json',
            text: JSON.stringify({ referenceDate: today, loans }, null, 2),
          },
        ],
      };
    },
  );
}
