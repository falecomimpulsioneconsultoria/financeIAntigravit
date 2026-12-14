import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { FinancesSupabaseManager } from '../supabase.js';
import { calculateLoanSummary, getTodayISO, roundMoney } from '../loanCalculator.js';
import { calculateCardSummary } from '../creditCardCalculator.js';
import { calculatePortfolioSummary } from '../assetCalculator.js';
import type { Account, BankAccountType } from '../types.js';
import { fetchUserLoans } from '../tools/loans.js';
import { fetchUserAssets } from '../tools/assets.js';
import { fetchUserCreditCardsData } from '../tools/creditCards.js';
import { buildContactBalancesReport } from '../tools/contacts.js';
import { mapDbTransactionToDomain } from '../tools/transactions.js';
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
      const today = getTodayISO();
      const [summary, alerts, ccData, assets, accountsRes] = await Promise.all([
        buildFinancialSummary(ctx),
        buildNotificationsReport(ctx, 7, today),
        fetchUserCreditCardsData(ctx),
        fetchUserAssets(ctx),
        ctx.client
          .from('accounts')
          .select('id, name, balance, color, type, icon')
          .eq('user_id', ctx.userId),
      ]);

      if (accountsRes.error) throw new Error(accountsRes.error.message);

      const accounts: Account[] = (accountsRes.data || []).map((a: any) => ({
        id: a.id,
        name: a.name,
        balance: roundMoney(Number(a.balance || 0)),
        color: a.color,
        type: (a.type as BankAccountType) || 'CHECKING',
        icon: a.icon ?? undefined,
      }));

      const activeCards = ccData.cards.filter((c) => c.isActive);
      const cardSummaries = activeCards.map((c) =>
        calculateCardSummary(c, ccData.transactions, ccData.invoicePayments, today),
      );
      const totalCreditLimit = roundMoney(
        cardSummaries.reduce((s, c) => s + c.creditLimit, 0),
      );
      const totalUsedLimit = roundMoney(
        cardSummaries.reduce((s, c) => s + c.usedLimit, 0),
      );

      const portfolio = calculatePortfolioSummary(
        assets,
        ccData.transactions,
        accounts,
        { includeBankAccounts: true, referenceDateISO: today },
      );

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
                creditCardsSummary: {
                  activeCardsCount: activeCards.length,
                  totalCreditLimit,
                  totalUsedLimit,
                  totalAvailableLimit: roundMoney(totalCreditLimit - totalUsedLimit),
                },
                patrimonySummary: {
                  activeAssetsCount: portfolio.activeAssetsCount,
                  totalGrossAssets: portfolio.totalGrossAssets,
                  totalOutstandingDebt: portfolio.totalOutstandingDebt,
                  totalNetEquity: portfolio.totalNetEquity,
                },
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
        .select('id, name, balance, initial_balance, type, color, icon')
        .eq('user_id', ctx.userId)
        .order('name', { ascending: true });

      if (error) throw new Error(error.message);

      const accounts = (data || []).map((a: any) => ({
        id: a.id,
        name: a.name,
        balance: roundMoney(Number(a.balance || 0)),
        type: a.type || 'CHECKING',
        color: a.color,
        icon: a.icon ?? null,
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

  server.resource(
    'credit-cards-list',
    'finances://credit-cards',
    {
      description:
        'Cartões de crédito ativos com limite utilizado/disponível, melhor dia de compra, fatura atual e próxima fatura.',
      mimeType: 'application/json',
    },
    async () => {
      const ctx = await db.getContext();
      const today = getTodayISO();
      const { cards, invoicePayments, transactions } =
        await fetchUserCreditCardsData(ctx);

      const creditCards = cards
        .filter((c) => c.isActive)
        .map((card) => {
          const summary = calculateCardSummary(
            card,
            transactions,
            invoicePayments,
            today,
          );
          const currentInv = summary.currentInvoice
            ? (({ transactions: _t, ...rest }) => rest)(summary.currentInvoice)
            : null;
          const nextInv = summary.nextInvoice
            ? (({ transactions: _t, ...rest }) => rest)(summary.nextInvoice)
            : null;
          return {
            ...card,
            calculated: {
              creditLimit: summary.creditLimit,
              usedLimit: summary.usedLimit,
              availableLimit: summary.availableLimit,
              usagePercent: summary.usagePercent,
              bestPurchaseDay: summary.bestPurchaseDay,
              currentInvoiceMonth: summary.currentInvoiceMonth,
              currentInvoice: currentInv,
              nextInvoice: nextInv,
            },
          };
        });

      return {
        contents: [
          {
            uri: 'finances://credit-cards',
            mimeType: 'application/json',
            text: JSON.stringify({ referenceDate: today, creditCards }, null, 2),
          },
        ],
      };
    },
  );

  server.resource(
    'assets-portfolio',
    'finances://assets',
    {
      description:
        'Portfólio patrimonial consolidado: bens ativos, valor de mercado, dívidas vinculadas, distribuição por categoria/liquidez e patrimônio líquido.',
      mimeType: 'application/json',
    },
    async () => {
      const ctx = await db.getContext();
      const today = getTodayISO();
      const [assets, txRes, accRes] = await Promise.all([
        fetchUserAssets(ctx),
        ctx.client.from('transactions').select('*').eq('user_id', ctx.userId),
        ctx.client
          .from('accounts')
          .select('id, name, balance, color, type, icon')
          .eq('user_id', ctx.userId),
      ]);

      if (txRes.error) throw new Error(txRes.error.message);
      if (accRes.error) throw new Error(accRes.error.message);

      const transactions = (txRes.data || []).map(mapDbTransactionToDomain);
      const accounts: Account[] = (accRes.data || []).map((a: any) => ({
        id: a.id,
        name: a.name,
        balance: roundMoney(Number(a.balance || 0)),
        color: a.color,
        type: (a.type as BankAccountType) || 'CHECKING',
        icon: a.icon ?? undefined,
      }));

      const portfolio = calculatePortfolioSummary(assets, transactions, accounts, {
        includeBankAccounts: true,
        referenceDateISO: today,
      });

      const compactPortfolio = {
        ...portfolio,
        assetSummaries: portfolio.assetSummaries.map(({ asset, summary }) => {
          const { installments: _omit, ...restSummary } = summary;
          return {
            id: asset.id,
            name: asset.name,
            category: asset.category,
            liquidity: asset.liquidity,
            status: asset.status,
            ...restSummary,
          };
        }),
      };

      return {
        contents: [
          {
            uri: 'finances://assets',
            mimeType: 'application/json',
            text: JSON.stringify(
              { referenceDate: today, portfolio: compactPortfolio },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.resource(
    'contacts-balances',
    'finances://contacts/balances',
    {
      description:
        'Contatos com saldos pendentes a receber ou a pagar (incluindo reembolsos de cartão de crédito de terceiros).',
      mimeType: 'application/json',
    },
    async () => {
      const ctx = await db.getContext();
      const report = await buildContactBalancesReport(ctx, {
        onlyWithPending: true,
        includeItems: false,
      });
      return {
        contents: [
          {
            uri: 'finances://contacts/balances',
            mimeType: 'application/json',
            text: JSON.stringify(report, null, 2),
          },
        ],
      };
    },
  );
}
