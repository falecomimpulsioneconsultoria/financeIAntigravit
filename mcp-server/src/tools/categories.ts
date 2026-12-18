import crypto from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { FinancesSupabaseManager } from '../supabase.js';
import { DRE_CATEGORIES } from '../types.js';
import {
  errorResponse,
  okResponse,
  requireDestructiveConfirmation,
} from '../utils.js';

const dreCategoryEnum = z.enum(
  DRE_CATEGORIES as unknown as [string, ...string[]],
);

export function registerCategoryTools(
  server: McpServer,
  db: FinancesSupabaseManager,
): void {
  server.tool(
    'list_categories',
    'Lista todas as categorias e subcategorias do usuário, incluindo mapeamento de DRE e limite mensal de orçamento (budgetLimit).',
    {
      type: z
        .enum(['INCOME', 'EXPENSE', 'TRANSFER'])
        .optional()
        .describe('Filtra por tipo de categoria.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ type, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        let query = ctx.client
          .from('categories')
          .select('*')
          .eq('user_id', ctx.userId)
          .order('name', { ascending: true });

        if (type) query = query.eq('type', type);

        const { data, error } = await query;
        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');

        const categories = (data || []).map((c: any) => ({
          id: c.id,
          name: c.name,
          type: c.type,
          color: c.color,
          parentId: c.parent_id ?? null,
          dreCategory: c.dre_category ?? null,
          budgetLimit: c.budget_limit != null ? Number(c.budget_limit) : null,
        }));

        return okResponse({ count: categories.length, categories });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'create_category',
    'Cria uma nova categoria ou subcategoria financeira, com suporte a mapeamento DRE e meta/limite mensal.',
    {
      name: z.string().min(1).describe('Nome da categoria.'),
      type: z
        .enum(['INCOME', 'EXPENSE', 'TRANSFER'])
        .describe('Tipo: INCOME (Receita), EXPENSE (Despesa) ou TRANSFER.'),
      color: z.string().default('#6366f1').describe('Cor hexadecimal da categoria.'),
      parentId: z
        .string()
        .uuid()
        .optional()
        .describe('ID da categoria pai caso seja uma subcategoria.'),
      dreCategory: dreCategoryEnum
        .optional()
        .describe('Classificação DRE opcional.'),
      budgetLimit: z
        .number()
        .min(0)
        .optional()
        .describe('Limite/meta mensal de gasto ou receita para alertas.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ name, type, color, parentId, dreCategory, budgetLimit, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const id = crypto.randomUUID();
        const { data, error } = await ctx.client
          .from('categories')
          .insert([
            {
              id,
              user_id: ctx.userId,
              name: name.trim(),
              type,
              color,
              parent_id: parentId ?? null,
              dre_category: dreCategory ?? null,
              budget_limit: budgetLimit ?? 0,
            },
          ])
          .select()
          .single();

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        return okResponse(data, `Categoria "${name.trim()}" criada com sucesso.`);
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'update_category',
    'Atualiza nome, cor, categoria pai, classificação DRE ou limite mensal de orçamento de uma categoria.',
    {
      id: z.string().uuid().describe('ID da categoria.'),
      name: z.string().min(1).optional().describe('Novo nome.'),
      type: z.enum(['INCOME', 'EXPENSE', 'TRANSFER']).optional().describe('Novo tipo.'),
      color: z.string().optional().describe('Nova cor hexadecimal.'),
      parentId: z
        .string()
        .uuid()
        .nullable()
        .optional()
        .describe('Novo parentId (ou null para tornar raiz).'),
      dreCategory: dreCategoryEnum
        .nullable()
        .optional()
        .describe('Nova classificação DRE (ou null).'),
      budgetLimit: z
        .number()
        .min(0)
        .nullable()
        .optional()
        .describe('Novo limite mensal.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ id, name, type, color, parentId, dreCategory, budgetLimit, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const updatePayload: Record<string, unknown> = {};
        if (name !== undefined) updatePayload.name = name.trim();
        if (type !== undefined) updatePayload.type = type;
        if (color !== undefined) updatePayload.color = color;
        if (parentId !== undefined) updatePayload.parent_id = parentId;
        if (dreCategory !== undefined) updatePayload.dre_category = dreCategory;
        if (budgetLimit !== undefined) updatePayload.budget_limit = budgetLimit;

        if (Object.keys(updatePayload).length === 0) {
          return errorResponse(
            'Informe ao menos um campo para atualizar.',
            'VALIDATION_ERROR',
          );
        }

        const { data, error } = await ctx.client
          .from('categories')
          .update(updatePayload)
          .eq('id', id)
          .eq('user_id', ctx.userId)
          .select()
          .single();

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        return okResponse(data, 'Categoria atualizada com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'delete_category',
    'Exclui uma categoria. Operação destrutiva: exige confirm: true.',
    {
      id: z.string().uuid().describe('ID da categoria a excluir.'),
      confirm: z
        .boolean()
        .default(false)
        .describe('Deve ser true para confirmar a exclusão.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ id, confirm, userId }) => {
      const guard = requireDestructiveConfirmation(
        confirm,
        `exclusão da categoria ${id}`,
      );
      if (guard) return guard;

      try {
        const ctx = await db.getContext(userId);
        const { data: deletedRows, error } = await ctx.client
          .from('categories')
          .delete()
          .eq('id', id)
          .eq('user_id', ctx.userId)
          .select('id');

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        if (!deletedRows || deletedRows.length === 0) {
          return errorResponse('Categoria não encontrada.', 'NOT_FOUND');
        }
        return okResponse({ deletedId: id }, 'Categoria excluída com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );
}
