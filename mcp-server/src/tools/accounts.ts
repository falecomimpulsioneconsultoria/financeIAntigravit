import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { FinancesSupabaseManager } from '../supabase.js';
import {
  errorResponse,
  okResponse,
  requireDestructiveConfirmation,
} from '../utils.js';
import { roundMoney } from '../loanCalculator.js';
import { BANK_ICON_IDS } from '../types.js';

const BANK_ICON_HELP = `ID opcional do ícone do banco brasileiro (${BANK_ICON_IDS.join(', ')}).`;

export function registerAccountTools(
  server: McpServer,
  db: FinancesSupabaseManager,
): void {
  server.tool(
    'list_accounts',
    'Lista todas as contas bancárias, investimentos e carteiras do usuário com saldo atual e saldo consolidado total.',
    {
      userId: z
        .string()
        .uuid()
        .optional()
        .describe('Opcional. Apenas para modo service_role.'),
    },
    async ({ userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const { data, error } = await ctx.client
          .from('accounts')
          .select('*')
          .eq('user_id', ctx.userId)
          .order('name', { ascending: true });

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');

        const accounts = (data || []).map((acc: any) => ({
          id: acc.id,
          name: acc.name,
          balance: roundMoney(Number(acc.balance || 0)),
          initialBalance: roundMoney(Number(acc.initial_balance || 0)),
          color: acc.color,
          type: acc.type || 'CHECKING',
          icon: acc.icon ?? null,
        }));

        const totalBalance = roundMoney(
          accounts.reduce((sum, a) => sum + a.balance, 0),
        );

        return okResponse({ count: accounts.length, totalBalance, accounts });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'create_account',
    'Cria uma nova conta bancária, conta de investimento ou carteira em dinheiro.',
    {
      name: z.string().min(1).describe('Nome da conta (ex: Nubank, Itaú PJ, Caixa).'),
      initialBalance: z
        .number()
        .default(0)
        .describe('Saldo inicial da conta em reais.'),
      type: z
        .enum(['CHECKING', 'INVESTMENT', 'CASH'])
        .default('CHECKING')
        .describe('Tipo da conta: CHECKING (Corrente), INVESTMENT (Investimento) ou CASH (Dinheiro).'),
      color: z
        .string()
        .default('#3b82f6')
        .describe('Cor hexadecimal da conta (ex: #3b82f6).'),
      icon: z.string().nullable().optional().describe(BANK_ICON_HELP),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ name, initialBalance, type, color, icon, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const balance = roundMoney(initialBalance);
        const { data, error } = await ctx.client
          .from('accounts')
          .insert([
            {
              user_id: ctx.userId,
              name: name.trim(),
              balance,
              initial_balance: balance,
              color,
              type,
              icon: icon ? icon.trim().toLowerCase() : null,
            },
          ])
          .select()
          .single();

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        return okResponse(data, `Conta "${name.trim()}" criada com sucesso.`);
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'update_account',
    'Atualiza nome, cor, tipo ou ícone de banco de uma conta bancária existente. O saldo é recalculado automaticamente por gatilho do banco com base nos lançamentos.',
    {
      id: z.string().uuid().describe('ID da conta a atualizar.'),
      name: z.string().min(1).optional().describe('Novo nome da conta.'),
      color: z.string().optional().describe('Nova cor hexadecimal.'),
      type: z
        .enum(['CHECKING', 'INVESTMENT', 'CASH'])
        .optional()
        .describe('Novo tipo da conta.'),
      icon: z.string().nullable().optional().describe(BANK_ICON_HELP),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ id, name, color, type, icon, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const updatePayload: Record<string, unknown> = {};
        if (name !== undefined) updatePayload.name = name.trim();
        if (color !== undefined) updatePayload.color = color;
        if (type !== undefined) updatePayload.type = type;
        if (icon !== undefined) updatePayload.icon = icon ? icon.trim().toLowerCase() : null;

        if (Object.keys(updatePayload).length === 0) {
          return errorResponse(
            'Informe ao menos um campo para atualizar (name, color, type ou icon).',
            'VALIDATION_ERROR',
          );
        }

        const { data, error } = await ctx.client
          .from('accounts')
          .update(updatePayload)
          .eq('id', id)
          .eq('user_id', ctx.userId)
          .select()
          .single();

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        return okResponse(data, 'Conta atualizada com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'delete_account',
    'Exclui uma conta bancária. Operação destrutiva: exige confirm: true.',
    {
      id: z.string().uuid().describe('ID da conta a excluir.'),
      confirm: z
        .boolean()
        .default(false)
        .describe('Deve ser true para confirmar a exclusão definitiva.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ id, confirm, userId }) => {
      const guard = requireDestructiveConfirmation(
        confirm,
        `exclusão da conta bancária ${id}`,
      );
      if (guard) return guard;

      try {
        const ctx = await db.getContext(userId);
        const { data: deletedRows, error } = await ctx.client
          .from('accounts')
          .delete()
          .eq('id', id)
          .eq('user_id', ctx.userId)
          .select('id');

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        if (!deletedRows || deletedRows.length === 0) {
          return errorResponse('Conta não encontrada.', 'NOT_FOUND');
        }
        return okResponse({ deletedId: id }, 'Conta excluída com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );
}
