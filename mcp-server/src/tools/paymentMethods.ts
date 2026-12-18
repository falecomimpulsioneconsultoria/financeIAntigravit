import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { FinancesSupabaseManager } from '../supabase.js';
import {
  errorResponse,
  okResponse,
  requireDestructiveConfirmation,
} from '../utils.js';

export function registerPaymentMethodTools(
  server: McpServer,
  db: FinancesSupabaseManager,
): void {
  server.tool(
    'list_payment_methods',
    'Lista todas as formas de pagamento cadastradas (ex: PIX, Cartão de Crédito, Boleto, Dinheiro).',
    {
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const { data, error } = await ctx.client
          .from('payment_methods')
          .select('id, name')
          .eq('user_id', ctx.userId)
          .order('name', { ascending: true });

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        return okResponse({ count: (data || []).length, paymentMethods: data || [] });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'create_payment_method',
    'Cadastra uma nova forma de pagamento.',
    {
      name: z.string().min(1).describe('Nome da forma de pagamento (ex: PIX, TED, Cartão Corp).'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ name, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const { data, error } = await ctx.client
          .from('payment_methods')
          .insert([{ user_id: ctx.userId, name: name.trim() }])
          .select('id, name')
          .single();

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        return okResponse(data, `Forma de pagamento "${name.trim()}" criada com sucesso.`);
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'delete_payment_method',
    'Exclui uma forma de pagamento. Operação destrutiva: exige confirm: true.',
    {
      id: z.string().uuid().describe('ID da forma de pagamento.'),
      confirm: z
        .boolean()
        .default(false)
        .describe('Deve ser true para confirmar a exclusão.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ id, confirm, userId }) => {
      const guard = requireDestructiveConfirmation(
        confirm,
        `exclusão da forma de pagamento ${id}`,
      );
      if (guard) return guard;

      try {
        const ctx = await db.getContext(userId);
        const { data: deletedRows, error } = await ctx.client
          .from('payment_methods')
          .delete()
          .eq('id', id)
          .eq('user_id', ctx.userId)
          .select('id');

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        if (!deletedRows || deletedRows.length === 0) {
          return errorResponse('Forma de pagamento não encontrada.', 'NOT_FOUND');
        }
        return okResponse({ deletedId: id }, 'Forma de pagamento excluída com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );
}
