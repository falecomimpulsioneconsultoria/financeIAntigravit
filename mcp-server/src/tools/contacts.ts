import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { FinancesSupabaseManager, SupabaseContext } from '../supabase.js';
import { CONTACT_LABELS, type Contact } from '../types.js';
import { calculateContactBalances } from '../creditCardCalculator.js';
import { getTodayISO, roundMoney } from '../loanCalculator.js';
import { fetchAllUserTransactions, mapDbTransactionToDomain } from './transactions.js';
import {
  errorResponse,
  okResponse,
  requireDestructiveConfirmation,
} from '../utils.js';

const contactLabelEnum = z.enum(
  CONTACT_LABELS as unknown as [string, ...string[]],
);

async function checkContactDuplicate(
  ctx: SupabaseContext,
  fields: { cpfCnpj?: string | null; email?: string | null; phone?: string | null },
  excludeId?: string,
): Promise<string | null> {
  if (fields.cpfCnpj?.trim()) {
    const cleaned = fields.cpfCnpj.replace(/\D/g, '');
    if (cleaned) {
      let cpfQuery = ctx.client
        .from('contacts')
        .select('id, cpf_cnpj')
        .eq('user_id', ctx.userId)
        .not('cpf_cnpj', 'is', null);

      if (excludeId) cpfQuery = cpfQuery.neq('id', excludeId);

      const { data: cpfRows, error: cpfErr } = await cpfQuery;
      if (cpfErr) throw new Error(cpfErr.message);
      const hasCpfDup = (cpfRows || []).some(
        (row: any) => String(row.cpf_cnpj || '').replace(/\D/g, '') === cleaned,
      );
      if (hasCpfDup) return 'CPF/CNPJ';
    }
  }

  const checks: Array<{ field: string; column: string; value: string }> = [];

  if (fields.email?.trim()) {
    checks.push({
      field: 'E-mail',
      column: 'email',
      value: fields.email.trim().toLowerCase(),
    });
  }
  if (fields.phone?.trim()) {
    checks.push({
      field: 'Telefone',
      column: 'phone',
      value: fields.phone.trim(),
    });
  }

  for (const check of checks) {
    let query = ctx.client
      .from('contacts')
      .select('id')
      .eq('user_id', ctx.userId)
      .eq(check.column, check.value);

    if (excludeId) query = query.neq('id', excludeId);

    const { data, error } = await query.limit(1);
    if (error) throw new Error(error.message);
    if (data && data.length > 0) return check.field;
  }

  return null;
}

function mapContact(c: any) {
  return {
    id: c.id,
    userId: c.user_id,
    fantasyName: c.fantasy_name,
    legalName: c.legal_name ?? null,
    personType: c.person_type ?? 'FISICA',
    cpfCnpj: c.cpf_cnpj ?? null,
    email: c.email ?? null,
    phone: c.phone ?? null,
    whatsapp: c.whatsapp ?? null,
    mobile: c.mobile ?? null,
    labels: c.labels ?? [],
    bankerId: c.banker_id ?? null,
    isActive: c.is_active ?? true,
    createdAt: c.created_at,
  };
}

function mapContactDomain(c: any): Contact {
  return {
    id: c.id,
    userId: c.user_id,
    fantasyName: c.fantasy_name,
    legalName: c.legal_name ?? undefined,
    personType: c.person_type ?? 'FISICA',
    cpfCnpj: c.cpf_cnpj ?? undefined,
    email: c.email ?? undefined,
    phone: c.phone ?? undefined,
    whatsapp: c.whatsapp ?? undefined,
    mobile: c.mobile ?? undefined,
    labels: c.labels ?? [],
    bankerId: c.banker_id ?? undefined,
    isActive: c.is_active ?? true,
    createdAt: c.created_at,
  };
}

export async function buildContactBalancesReport(
  ctx: SupabaseContext,
  options?: {
    contactId?: string;
    onlyWithPending?: boolean;
    includeItems?: boolean;
    referenceDate?: string;
  },
) {
  const refDate = options?.referenceDate || getTodayISO();
  const [contactsRes, rawTransactions] = await Promise.all([
    (() => {
      let q = ctx.client
        .from('contacts')
        .select('*')
        .eq('user_id', ctx.userId)
        .order('fantasy_name', { ascending: true });
      if (options?.contactId) q = q.eq('id', options.contactId);
      return q;
    })(),
    fetchAllUserTransactions(ctx, { onlyWithContact: true }),
  ]);

  if (contactsRes.error) throw new Error(contactsRes.error.message);

  const contacts = (contactsRes.data || []).map(mapContactDomain);
  const transactions = rawTransactions.map(mapDbTransactionToDomain);
  const balanceMap = calculateContactBalances(contacts, transactions, refDate);

  const includeItems =
    options?.includeItems ?? Boolean(options?.contactId);

  let summaries = Array.from(balanceMap.values());
  if (options?.onlyWithPending) {
    summaries = summaries.filter(
      (s) =>
        s.totalPendingToReceive > 0.01 ||
        s.totalPayablePending > 0.01 ||
        s.pendingCount > 0,
    );
  }

  const formatted = summaries.map((s) => {
    if (includeItems) return s;
    const { items: _omit, ...rest } = s;
    return rest;
  });

  const totalToReceive = roundMoney(
    formatted.reduce((acc, s) => acc + s.totalPendingToReceive, 0),
  );
  const totalToPay = roundMoney(
    formatted.reduce((acc, s) => acc + s.totalPayablePending, 0),
  );

  return {
    referenceDate: refDate,
    count: formatted.length,
    totals: {
      totalPendingToReceive: totalToReceive,
      totalPayablePending: totalToPay,
      netBalance: roundMoney(totalToReceive - totalToPay),
      overduePendingAmount: roundMoney(
        formatted.reduce((acc, s) => acc + s.overduePendingAmount, 0),
      ),
    },
    contacts: formatted,
  };
}

export function registerContactTools(
  server: McpServer,
  db: FinancesSupabaseManager,
): void {
  server.tool(
    'list_contacts',
    'Lista pessoas e empresas cadastradas (Clientes, Fornecedores, Banqueiros, Colaboradores, etc.) com filtros opcionais.',
    {
      search: z
        .string()
        .optional()
        .describe('Busca por nome fantasia, razão social, CPF/CNPJ ou e-mail.'),
      label: contactLabelEnum
        .optional()
        .describe('Filtra por marcador/rótulo (ex: Cliente, Fornecedor, Banqueiro).'),
      personType: z
        .enum(['FISICA', 'JURIDICA'])
        .optional()
        .describe('Filtra por Pessoa Física ou Jurídica.'),
      onlyActive: z
        .boolean()
        .optional()
        .describe('Se true, retorna apenas contatos ativos.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ search, label, personType, onlyActive, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        let query = ctx.client
          .from('contacts')
          .select('*')
          .eq('user_id', ctx.userId)
          .order('fantasy_name', { ascending: true });

        if (personType) query = query.eq('person_type', personType);
        if (onlyActive) query = query.eq('is_active', true);
        if (label) query = query.contains('labels', [label]);

        const { data, error } = await query;
        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');

        let contacts = (data || []).map(mapContact);
        if (search?.trim()) {
          const term = search.trim().toLowerCase();
          contacts = contacts.filter(
            (c) =>
              c.fantasyName?.toLowerCase().includes(term) ||
              c.legalName?.toLowerCase().includes(term) ||
              c.cpfCnpj?.toLowerCase().includes(term) ||
              c.email?.toLowerCase().includes(term),
          );
        }

        return okResponse({ count: contacts.length, contacts });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'create_contact',
    'Cadastra um novo contato (Cliente, Fornecedor, Banqueiro, etc.) validando duplicidade de CPF/CNPJ, e-mail e telefone.',
    {
      fantasyName: z.string().min(1).describe('Nome fantasia ou nome completo.'),
      legalName: z.string().optional().describe('Razão social (para PJ).'),
      personType: z
        .enum(['FISICA', 'JURIDICA'])
        .default('FISICA')
        .describe('Tipo de pessoa.'),
      cpfCnpj: z.string().optional().describe('CPF ou CNPJ.'),
      email: z.string().email().optional().describe('E-mail do contato.'),
      phone: z.string().optional().describe('Telefone fixo.'),
      whatsapp: z.string().optional().describe('Número de WhatsApp.'),
      mobile: z.string().optional().describe('Celular.'),
      labels: z
        .array(contactLabelEnum)
        .default(['Cliente'])
        .describe('Marcadores do contato (ex: ["Cliente"], ["Fornecedor"], ["Banqueiro"]).'),
      bankerId: z
        .string()
        .uuid()
        .optional()
        .describe('ID do contato Banqueiro vinculado, se houver.'),
      isActive: z.boolean().default(true).describe('Se o contato está ativo.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async (args) => {
      try {
        const ctx = await db.getContext(args.userId);
        const duplicate = await checkContactDuplicate(ctx, {
          cpfCnpj: args.cpfCnpj,
          email: args.email,
          phone: args.phone,
        });
        if (duplicate) {
          return errorResponse(
            `Já existe um contato cadastrado com o mesmo ${duplicate}.`,
            'DUPLICATE_CONTACT',
          );
        }

        const { data, error } = await ctx.client
          .from('contacts')
          .insert([
            {
              user_id: ctx.userId,
              fantasy_name: args.fantasyName.trim(),
              legal_name: args.legalName?.trim() || null,
              person_type: args.personType,
              cpf_cnpj: args.cpfCnpj?.trim() || null,
              email: args.email ? args.email.trim().toLowerCase() : null,
              phone: args.phone?.trim() || null,
              whatsapp: args.whatsapp?.trim() || null,
              mobile: args.mobile?.trim() || null,
              labels: args.labels,
              banker_id: args.bankerId || null,
              is_active: args.isActive,
            },
          ])
          .select()
          .single();

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        return okResponse(
          mapContact(data),
          `Contato "${args.fantasyName.trim()}" criado com sucesso.`,
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'update_contact',
    'Atualiza os dados de um contato existente, mantendo a validação contra duplicidade.',
    {
      id: z.string().uuid().describe('ID do contato.'),
      fantasyName: z.string().min(1).optional().describe('Nome fantasia ou nome completo.'),
      legalName: z.string().nullable().optional().describe('Razão social.'),
      personType: z.enum(['FISICA', 'JURIDICA']).optional().describe('Tipo de pessoa.'),
      cpfCnpj: z.string().nullable().optional().describe('CPF ou CNPJ.'),
      email: z.string().email().nullable().optional().describe('E-mail.'),
      phone: z.string().nullable().optional().describe('Telefone.'),
      whatsapp: z.string().nullable().optional().describe('WhatsApp.'),
      mobile: z.string().nullable().optional().describe('Celular.'),
      labels: z.array(contactLabelEnum).optional().describe('Lista de marcadores.'),
      bankerId: z.string().uuid().nullable().optional().describe('ID do Banqueiro vinculado.'),
      isActive: z.boolean().optional().describe('Status ativo/inativo.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async (args) => {
      try {
        const ctx = await db.getContext(args.userId);
        const duplicate = await checkContactDuplicate(
          ctx,
          { cpfCnpj: args.cpfCnpj, email: args.email, phone: args.phone },
          args.id,
        );
        if (duplicate) {
          return errorResponse(
            `Já existe outro contato com o mesmo ${duplicate}.`,
            'DUPLICATE_CONTACT',
          );
        }

        const updatePayload: Record<string, unknown> = {};
        if (args.fantasyName !== undefined)
          updatePayload.fantasy_name = args.fantasyName.trim();
        if (args.legalName !== undefined)
          updatePayload.legal_name = args.legalName ? args.legalName.trim() : null;
        if (args.personType !== undefined)
          updatePayload.person_type = args.personType;
        if (args.cpfCnpj !== undefined)
          updatePayload.cpf_cnpj = args.cpfCnpj ? args.cpfCnpj.trim() : null;
        if (args.email !== undefined)
          updatePayload.email = args.email ? args.email.trim().toLowerCase() : null;
        if (args.phone !== undefined)
          updatePayload.phone = args.phone ? args.phone.trim() : null;
        if (args.whatsapp !== undefined)
          updatePayload.whatsapp = args.whatsapp ? args.whatsapp.trim() : null;
        if (args.mobile !== undefined)
          updatePayload.mobile = args.mobile ? args.mobile.trim() : null;
        if (args.labels !== undefined) updatePayload.labels = args.labels;
        if (args.bankerId !== undefined) updatePayload.banker_id = args.bankerId;
        if (args.isActive !== undefined) updatePayload.is_active = args.isActive;

        if (Object.keys(updatePayload).length === 0) {
          return errorResponse(
            'Informe ao menos um campo para atualizar.',
            'VALIDATION_ERROR',
          );
        }

        const { data, error } = await ctx.client
          .from('contacts')
          .update(updatePayload)
          .eq('id', args.id)
          .eq('user_id', ctx.userId)
          .select()
          .single();

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        return okResponse(mapContact(data), 'Contato atualizado com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'delete_contact',
    'Exclui um contato. Operação destrutiva: exige confirm: true.',
    {
      id: z.string().uuid().describe('ID do contato a excluir.'),
      confirm: z
        .boolean()
        .default(false)
        .describe('Deve ser true para confirmar a exclusão.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ id, confirm, userId }) => {
      const guard = requireDestructiveConfirmation(
        confirm,
        `exclusão do contato ${id}`,
      );
      if (guard) return guard;

      try {
        const ctx = await db.getContext(userId);
        const { data: deletedRows, error } = await ctx.client
          .from('contacts')
          .delete()
          .eq('id', id)
          .eq('user_id', ctx.userId)
          .select('id');

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        if (!deletedRows || deletedRows.length === 0) {
          return errorResponse('Contato não encontrado.', 'NOT_FOUND');
        }
        return okResponse({ deletedId: id }, 'Contato excluído com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'get_contact_balances',
    'Consulta o saldo financeiro por pessoa/contato: reembolsos pendentes de cartão de terceiros, outros valores a receber, contas a pagar, valores em atraso e saldo líquido.',
    {
      contactId: z
        .string()
        .uuid()
        .optional()
        .describe('ID de um contato específico (opcional).'),
      onlyWithPending: z
        .boolean()
        .default(false)
        .describe('Se true, lista apenas contatos com pendências a receber ou a pagar.'),
      includeItems: z
        .boolean()
        .optional()
        .describe('Se true, inclui os lançamentos detalhados de cada contato (padrão: true quando contactId informado, false na listagem geral).'),
      referenceDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data de referência (YYYY-MM-DD). Padrão: hoje.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ contactId, onlyWithPending, includeItems, referenceDate, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const report = await buildContactBalancesReport(ctx, {
          contactId,
          onlyWithPending,
          includeItems,
          referenceDate,
        });
        return okResponse(report);
      } catch (err) {
        return errorResponse(err);
      }
    },
  );
}
