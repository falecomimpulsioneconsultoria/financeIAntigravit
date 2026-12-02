import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export function registerPrompts(server: McpServer): void {
  server.prompt(
    'daily_briefing',
    'Gera um briefing financeiro diário com saldos, alertas críticos, contas a vencer e empréstimos.',
    {
      daysAhead: z
        .string()
        .optional()
        .describe('Quantidade de dias futuros para analisar vencimentos (padrão: 7).'),
    },
    async ({ daysAhead }) => {
      const days = Number(daysAhead || 7);
      return {
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: [
                `Faça um briefing financeiro diário completo em Português BR considerando os próximos ${days} dias.`,
                '1. Consulte `get_financial_summary` e `list_accounts` para mostrar o saldo atual e projetado.',
                `2. Consulte \`get_notifications_and_alerts\` (daysAhead=${days}) para destacar itens CRÍTICOS (vencidos, saldos negativos, orçamentos estourados) e próximos vencimentos.`,
                '3. Liste ações prioritárias para hoje de forma clara e objetiva.',
              ].join('\n'),
            },
          },
        ],
      };
    },
  );

  server.prompt(
    'cashflow_audit',
    'Audita o fluxo de caixa de um período específico, identificando maiores gastos, pendências e riscos.',
    {
      startDate: z.string().describe('Data inicial (YYYY-MM-DD).'),
      endDate: z.string().describe('Data final (YYYY-MM-DD).'),
    },
    async ({ startDate, endDate }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Realize uma auditoria financeira do período de ${startDate} até ${endDate} em Português BR.`,
              'Use `get_financial_summary`, `list_transactions` e `list_categories`.',
              'Apresente: receitas vs despesas (realizadas e pendentes), maiores categorias de saída, eventuais lançamentos sem categoria ou vencidos e recomendações práticas.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.prompt(
    'loan_collection_report',
    'Gera relatório de cobrança de empréstimos ativos com valores atualizados de renovação e quitação.',
    {},
    async () => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              'Consulte `list_loans` (status=ACTIVE) e monte um relatório gerencial de cobrança em Português BR.',
              'Separe em: (1) Empréstimos em atraso (com dias de atraso, multa acumulada, valor de renovação e quitação), (2) Vencendo nos próximos 7 dias e (3) Em dia.',
              'Inclua o total de capital alocado e o total previsto de juros no ciclo atual.',
            ].join('\n'),
          },
        },
      ],
    }),
  );
}
