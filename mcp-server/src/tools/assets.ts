import crypto from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { FinancesSupabaseManager, SupabaseContext } from '../supabase.js';
import {
  ASSET_CATEGORIES,
  ASSET_LIQUIDITIES,
  ASSET_PAYMENT_KINDS,
  type Account,
  type Asset,
  type AssetCategory,
  type AssetCustomPaymentInput,
  type AssetInstallmentPlanInput,
  type AssetLiquidity,
  type AssetPaymentKind,
  type AssetStatus,
  type AssetValuation,
  type BankAccountType,
} from '../types.js';
import {
  ASSET_CATEGORY_CONFIG,
  buildInstallmentSchedulePreview,
  calculateAssetSummary,
  calculatePortfolioSummary,
} from '../assetCalculator.js';
import { getTodayISO, roundMoney } from '../loanCalculator.js';
import { fetchAllUserTransactions, mapDbTransactionToDomain } from './transactions.js';
import {
  errorResponse,
  okResponse,
  requireDestructiveConfirmation,
} from '../utils.js';

const assetCategoryEnum = z.enum(
  ASSET_CATEGORIES as unknown as [string, ...string[]],
);
const assetLiquidityEnum = z.enum(
  ASSET_LIQUIDITIES as unknown as [string, ...string[]],
);
const assetPaymentKindEnum = z.enum(
  ASSET_PAYMENT_KINDS as unknown as [string, ...string[]],
);

const installmentPlanSchema = z.object({
  installmentsCount: z
    .number()
    .int()
    .min(1)
    .max(480)
    .describe('Quantidade de parcelas.'),
  inputMode: z
    .enum(['PER_INSTALLMENT', 'TOTAL_AMOUNT'])
    .describe('PER_INSTALLMENT (valor por parcela) ou TOTAL_AMOUNT (valor total dividido).'),
  amount: z.number().positive().describe('Valor base (parcela ou total, conforme inputMode).'),
  firstDueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .describe('Data de vencimento da 1ª parcela (YYYY-MM-DD).'),
  accountId: z.string().uuid().optional().describe('Conta bancária vinculada.'),
  categoryId: z.string().uuid().optional().describe('Categoria da despesa.'),
  paymentMethodId: z.string().uuid().optional().describe('Forma de pagamento.'),
  contactId: z.string().uuid().optional().describe('Contato/credor/instituição.'),
  descriptionPrefix: z.string().optional().describe('Prefixo da descrição das parcelas.'),
});

const customPaymentSchema = z.object({
  description: z.string().min(1).describe('Descrição do pagamento (ex: Entrada, Balão anual).'),
  amount: z.number().positive().describe('Valor do pagamento em reais.'),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .describe('Data de vencimento/pagamento (YYYY-MM-DD).'),
  paymentKind: assetPaymentKindEnum.describe(
    'Tipo: INSTALLMENT, DOWN_PAYMENT, BALLOON ou CONTRIBUTION.',
  ),
  accountId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  paymentMethodId: z.string().uuid().optional(),
  contactId: z.string().uuid().optional(),
  status: z.enum(['PENDING', 'PAID']).default('PENDING'),
});

function mapAssetRow(a: any, valuations: AssetValuation[] = []): Asset {
  return {
    id: a.id,
    userId: a.user_id,
    name: a.name,
    category: (a.category as AssetCategory) || 'RIGHTS_OTHER',
    subcategory: a.subcategory ?? undefined,
    liquidity: (a.liquidity as AssetLiquidity) || 'LOW',
    status: (a.status as AssetStatus) || 'ACTIVE',
    acquisitionDate: a.acquisition_date ?? undefined,
    acquisitionValue:
      a.acquisition_value !== null && a.acquisition_value !== undefined
        ? Number(a.acquisition_value)
        : undefined,
    marketValue: Number(a.market_value || 0),
    lastValuationDate: a.last_valuation_date ?? undefined,
    isPaidOff: Boolean(a.is_paid_off),
    financingLabel: a.financing_label ?? undefined,
    institution: a.institution ?? undefined,
    locationOrIdentifier: a.location_or_identifier ?? undefined,
    color: a.color || '#2563EB',
    notes: a.notes ?? undefined,
    soldDate: a.sold_date ?? undefined,
    soldValue:
      a.sold_value !== null && a.sold_value !== undefined
        ? Number(a.sold_value)
        : undefined,
    createdAt: a.created_at,
    updatedAt: a.updated_at ?? undefined,
    valuations,
  };
}

export async function fetchUserAssets(ctx: SupabaseContext): Promise<Asset[]> {
  const [assetsRes, valuationsRes] = await Promise.all([
    ctx.client
      .from('assets')
      .select('*')
      .eq('user_id', ctx.userId)
      .order('created_at', { ascending: false }),
    ctx.client
      .from('asset_valuations')
      .select('*')
      .eq('user_id', ctx.userId)
      .order('valuation_date', { ascending: false })
      .order('created_at', { ascending: false }),
  ]);

  if (assetsRes.error) {
    throw new Error(assetsRes.error.message);
  }
  if (valuationsRes.error) {
    throw new Error(valuationsRes.error.message);
  }

  const valuationsByAsset = new Map<string, AssetValuation[]>();
  if (valuationsRes.data) {
    for (const v of valuationsRes.data as any[]) {
      const mapped: AssetValuation = {
        id: v.id,
        assetId: v.asset_id,
        userId: v.user_id,
        valuationDate: v.valuation_date,
        marketValue: Number(v.market_value || 0),
        notes: v.notes ?? undefined,
        createdAt: v.created_at,
      };
      const list = valuationsByAsset.get(mapped.assetId) || [];
      list.push(mapped);
      valuationsByAsset.set(mapped.assetId, list);
    }
  }

  return (assetsRes.data || []).map((a: any) =>
    mapAssetRow(a, valuationsByAsset.get(a.id) || []),
  );
}

export async function syncAssetPaidOffStatus(
  ctx: SupabaseContext,
  assetId: string,
): Promise<boolean | null> {
  const { data: rootRows, error: rootErr } = await ctx.client
    .from('transactions')
    .select('id, amount, status')
    .eq('user_id', ctx.userId)
    .eq('asset_id', assetId)
    .is('parent_id', null);

  if (rootErr) throw new Error(rootErr.message);
  if (!rootRows || rootRows.length === 0) {
    return null;
  }

  const rootIds = rootRows.map((r: any) => r.id);
  const { data: childRows, error: childErr } = await ctx.client
    .from('transactions')
    .select('parent_id, amount, status')
    .eq('user_id', ctx.userId)
    .in('parent_id', rootIds);

  if (childErr) throw new Error(childErr.message);

  const childrenByParent = new Map<string, any[]>();
  for (const c of childRows || []) {
    const list = childrenByParent.get((c as any).parent_id) || [];
    list.push(c);
    childrenByParent.set((c as any).parent_id, list);
  }

  let totalRemaining = 0;
  for (const root of rootRows as any[]) {
    const planned = roundMoney(Number(root.amount || 0));
    const children = childrenByParent.get(root.id) || [];
    const paid =
      children.length > 0
        ? roundMoney(
            children
              .filter((c) => c.status === 'PAID')
              .reduce((acc, c) => acc + Number(c.amount || 0), 0),
          )
        : root.status === 'PAID'
          ? planned
          : 0;
    totalRemaining = roundMoney(totalRemaining + Math.max(0, planned - paid));
  }

  const isPaidOff = totalRemaining <= 0.01;
  const { error: updErr } = await ctx.client
    .from('assets')
    .update({
      is_paid_off: isPaidOff,
      updated_at: new Date().toISOString(),
    })
    .eq('id', assetId)
    .eq('user_id', ctx.userId);

  if (updErr) throw new Error(updErr.message);

  return isPaidOff;
}

export function buildAssetTransactionRows(
  userId: string,
  assetId: string,
  assetName: string,
  installmentPlan?: AssetInstallmentPlanInput,
  customPayments?: AssetCustomPaymentInput[],
): any[] {
  const rows: any[] = [];

  if (
    installmentPlan &&
    installmentPlan.installmentsCount > 0 &&
    installmentPlan.amount > 0
  ) {
    const schedule = buildInstallmentSchedulePreview(assetName, installmentPlan);
    const groupId = schedule.length > 1 ? crypto.randomUUID() : null;

    for (const item of schedule) {
      rows.push({
        id: crypto.randomUUID(),
        user_id: userId,
        description: item.description,
        amount: item.amount,
        date: item.dueDate,
        payment_date: null,
        type: 'EXPENSE',
        status: 'PENDING',
        category_id: installmentPlan.categoryId || null,
        account_id: installmentPlan.accountId || null,
        to_account_id: null,
        payment_method_id: installmentPlan.paymentMethodId || null,
        observation: null,
        tags: ['Patrimônio'],
        receipt_url: null,
        group_id: groupId,
        is_recurring: schedule.length > 1,
        recurring_type: schedule.length > 1 ? 'INSTALLMENT' : null,
        installment_current: schedule.length > 1 ? item.installmentCurrent : null,
        installment_total: schedule.length > 1 ? item.installmentTotal : null,
        parent_id: null,
        contact_id: installmentPlan.contactId || null,
        asset_id: assetId,
        asset_payment_kind: 'INSTALLMENT' as AssetPaymentKind,
      });
    }
  }

  if (customPayments && customPayments.length > 0) {
    for (const cp of customPayments) {
      const amount = roundMoney(cp.amount);
      if (amount <= 0 || !cp.dueDate) continue;
      const status = cp.status === 'PAID' ? 'PAID' : 'PENDING';
      rows.push({
        id: crypto.randomUUID(),
        user_id: userId,
        description: cp.description.trim() || assetName,
        amount,
        date: cp.dueDate,
        payment_date: status === 'PAID' ? cp.dueDate : null,
        type: 'EXPENSE',
        status,
        category_id: cp.categoryId || null,
        account_id: cp.accountId || null,
        to_account_id: null,
        payment_method_id: cp.paymentMethodId || null,
        observation: null,
        tags: ['Patrimônio'],
        receipt_url: null,
        group_id: null,
        is_recurring: false,
        recurring_type: null,
        installment_current: null,
        installment_total: null,
        parent_id: null,
        contact_id: cp.contactId || null,
        asset_id: assetId,
        asset_payment_kind: cp.paymentKind,
      });
    }
  }

  return rows;
}

export function registerAssetTools(
  server: McpServer,
  db: FinancesSupabaseManager,
): void {
  server.tool(
    'list_assets',
    'Lista os bens e ativos patrimoniais (imóveis, veículos, investimentos, participações, etc.) com cálculo de valorização, dívida vinculada, patrimônio líquido e status de quitação.',
    {
      status: z
        .enum(['ALL', 'ACTIVE', 'SOLD'])
        .default('ALL')
        .describe('Filtra por status do bem: ALL, ACTIVE ou SOLD.'),
      category: assetCategoryEnum.optional().describe('Filtra por categoria patrimonial.'),
      liquidity: assetLiquidityEnum.optional().describe('Filtra por liquidez (HIGH, MEDIUM, LOW).'),
      search: z
        .string()
        .optional()
        .describe('Busca textual por nome, subcategoria, instituição ou identificador.'),
      includeInstallments: z
        .boolean()
        .default(false)
        .describe('Se true, inclui o cronograma detalhado de parcelas de cada bem.'),
      referenceDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data de referência (YYYY-MM-DD). Padrão: hoje.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({
      status,
      category,
      liquidity,
      search,
      includeInstallments,
      referenceDate,
      userId,
    }) => {
      try {
        const ctx = await db.getContext(userId);
        const refDate = referenceDate || getTodayISO();

        const [allAssets, rawTransactions] = await Promise.all([
          fetchUserAssets(ctx),
          fetchAllUserTransactions(ctx),
        ]);

        const transactions = rawTransactions.map(mapDbTransactionToDomain);

        let filtered = allAssets;
        if (status !== 'ALL') {
          filtered = filtered.filter((a) => a.status === status);
        }
        if (category) {
          filtered = filtered.filter((a) => a.category === category);
        }
        if (liquidity) {
          filtered = filtered.filter((a) => a.liquidity === liquidity);
        }
        if (search?.trim()) {
          const term = search.trim().toLowerCase();
          filtered = filtered.filter(
            (a) =>
              a.name.toLowerCase().includes(term) ||
              a.subcategory?.toLowerCase().includes(term) ||
              a.institution?.toLowerCase().includes(term) ||
              a.locationOrIdentifier?.toLowerCase().includes(term),
          );
        }

        const enriched = filtered.map((asset) => {
          const calc = calculateAssetSummary(asset, transactions, refDate);
          const { installments, ...summaryWithoutInstallments } = calc;
          return {
            ...asset,
            calculated: includeInstallments ? calc : summaryWithoutInstallments,
          };
        });

        const totalMarketValue = roundMoney(
          enriched
            .filter((a) => a.status === 'ACTIVE')
            .reduce((sum, a) => sum + a.calculated.marketValue, 0),
        );
        const totalOutstandingDebt = roundMoney(
          enriched
            .filter((a) => a.status === 'ACTIVE')
            .reduce((sum, a) => sum + a.calculated.outstandingDebt, 0),
        );

        return okResponse({
          referenceDate: refDate,
          count: enriched.length,
          totals: {
            marketValue: totalMarketValue,
            outstandingDebt: totalOutstandingDebt,
            netEquity: roundMoney(totalMarketValue - totalOutstandingDebt),
          },
          assets: enriched,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'get_wealth_summary',
    'Gera o relatório patrimonial consolidado: bens ativos, saldo bancário, patrimônio bruto/líquido, valorização, distribuição por categoria e liquidez e cronograma mensal de dívidas (12 meses).',
    {
      includeBankAccounts: z
        .boolean()
        .default(true)
        .describe('Se true, soma o saldo atual das contas bancárias ao patrimônio bruto/líquido.'),
      referenceDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data de referência (YYYY-MM-DD). Padrão: hoje.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ includeBankAccounts, referenceDate, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const refDate = referenceDate || getTodayISO();

        const [assets, rawTransactions, accRes] = await Promise.all([
          fetchUserAssets(ctx),
          fetchAllUserTransactions(ctx),
          ctx.client
            .from('accounts')
            .select('id, name, balance, color, type, icon')
            .eq('user_id', ctx.userId),
        ]);

        if (accRes.error) return errorResponse(accRes.error.message, 'SUPABASE_ERROR');

        const transactions = rawTransactions.map(mapDbTransactionToDomain);
        const accounts: Account[] = (accRes.data || []).map((a: any) => ({
          id: a.id,
          name: a.name,
          balance: roundMoney(Number(a.balance || 0)),
          color: a.color,
          type: (a.type as BankAccountType) || 'CHECKING',
          icon: a.icon ?? undefined,
        }));

        const portfolio = calculatePortfolioSummary(assets, transactions, accounts, {
          includeBankAccounts,
          referenceDateISO: refDate,
        });

        const compactAssetSummaries = portfolio.assetSummaries.map(
          ({ asset, summary }) => {
            const { installments: _omit, ...restSummary } = summary;
            return {
              id: asset.id,
              name: asset.name,
              category: asset.category,
              liquidity: asset.liquidity,
              status: asset.status,
              ...restSummary,
            };
          },
        );

        return okResponse({
          referenceDate: refDate,
          includeBankAccounts,
          ...portfolio,
          assetSummaries: compactAssetSummaries,
        });
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'create_asset',
    'Cadastra um novo bem/ativo patrimonial com avaliação inicial automática e geração opcional de parcelas de financiamento e/ou pagamentos customizados (entrada, balão, aporte) no fluxo de caixa.',
    {
      name: z.string().min(1).describe('Nome do bem (ex: Apartamento Centro, Corolla 2024, CDB XP).'),
      category: assetCategoryEnum.describe(
        'Categoria: REAL_ESTATE, VEHICLE, INVESTMENT, CRYPTO_CURRENCY, BUSINESS_EQUITY, EQUIPMENT_GOODS ou RIGHTS_OTHER.',
      ),
      subcategory: z.string().optional().describe('Subcategoria ou detalhamento.'),
      liquidity: assetLiquidityEnum
        .optional()
        .describe('Liquidez: HIGH, MEDIUM ou LOW (padrão derivado da categoria).'),
      status: z.enum(['ACTIVE', 'SOLD']).default('ACTIVE').describe('Status inicial.'),
      acquisitionDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data de aquisição (YYYY-MM-DD).'),
      acquisitionValue: z.number().min(0).optional().describe('Valor de aquisição.'),
      marketValue: z.number().min(0).describe('Valor de mercado atual em reais.'),
      lastValuationDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data da avaliação atual (YYYY-MM-DD).'),
      isPaidOff: z
        .boolean()
        .default(true)
        .describe('Indica se o bem está quitado (forçado para false se houver parcelas pendentes).'),
      financingLabel: z.string().optional().describe('Descrição do financiamento/consórcio.'),
      institution: z.string().optional().describe('Instituição financeira, corretora ou cartório.'),
      locationOrIdentifier: z
        .string()
        .optional()
        .describe('Endereço, placa, matrícula ou ticker.'),
      color: z.string().optional().describe('Cor hexadecimal.'),
      notes: z.string().optional().describe('Observações gerais.'),
      installmentPlan: installmentPlanSchema
        .optional()
        .describe('Plano opcional de parcelas mensais futuras a gerar no fluxo de caixa.'),
      customPayments: z
        .array(customPaymentSchema)
        .optional()
        .describe('Lista opcional de pagamentos específicos (entrada, balão, aporte).'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async (args) => {
      try {
        const ctx = await db.getContext(args.userId);
        const category = args.category as AssetCategory;
        const meta = ASSET_CATEGORY_CONFIG[category];
        const todayISO = getTodayISO();
        const lastValuationDate =
          args.lastValuationDate || args.acquisitionDate || todayISO;
        const marketValue = roundMoney(args.marketValue);
        const acquisitionValue =
          args.acquisitionValue !== undefined
            ? roundMoney(args.acquisitionValue)
            : null;
        const color = args.color || meta?.defaultColor || '#2563EB';
        const liquidity = (args.liquidity as AssetLiquidity | undefined) || meta?.defaultLiquidity || 'LOW';

        const assetId = crypto.randomUUID();
        const transactionRows = buildAssetTransactionRows(
          ctx.userId,
          assetId,
          args.name.trim(),
          args.installmentPlan as AssetInstallmentPlanInput | undefined,
          args.customPayments as AssetCustomPaymentInput[] | undefined,
        );
        const hasPendingTransactions = transactionRows.some(
          (r) => r.status === 'PENDING',
        );
        const effectiveIsPaidOff = hasPendingTransactions
          ? false
          : Boolean(args.isPaidOff);

        const { data: assetRow, error: assetErr } = await ctx.client
          .from('assets')
          .insert([
            {
              id: assetId,
              user_id: ctx.userId,
              name: args.name.trim(),
              category,
              subcategory: args.subcategory?.trim() || null,
              liquidity,
              status: args.status,
              acquisition_date: args.acquisitionDate || null,
              acquisition_value: acquisitionValue,
              market_value: marketValue,
              last_valuation_date: lastValuationDate,
              is_paid_off: effectiveIsPaidOff,
              financing_label: args.financingLabel?.trim() || null,
              institution: args.institution?.trim() || null,
              location_or_identifier: args.locationOrIdentifier?.trim() || null,
              color,
              notes: args.notes?.trim() || null,
            },
          ])
          .select()
          .single();

        if (assetErr || !assetRow) {
          return errorResponse(assetErr?.message || 'Erro ao criar bem.', 'SUPABASE_ERROR');
        }

        const { data: valRow, error: valErr } = await ctx.client
          .from('asset_valuations')
          .insert([
            {
              asset_id: assetRow.id,
              user_id: ctx.userId,
              valuation_date: lastValuationDate,
              market_value: marketValue,
              notes: 'Avaliação inicial',
            },
          ])
          .select()
          .single();

        if (valErr) {
          await ctx.client
            .from('assets')
            .delete()
            .eq('id', assetRow.id)
            .eq('user_id', ctx.userId);
          return errorResponse(valErr.message, 'SUPABASE_ERROR');
        }

        if (transactionRows.length > 0) {
          const { error: txErr } = await ctx.client
            .from('transactions')
            .insert(transactionRows);
          if (txErr) {
            await ctx.client
              .from('assets')
              .delete()
              .eq('id', assetRow.id)
              .eq('user_id', ctx.userId);
            return errorResponse(txErr.message, 'SUPABASE_ERROR');
          }
        }

        const valuations: AssetValuation[] = valRow
          ? [
              {
                id: valRow.id,
                assetId: valRow.asset_id,
                userId: valRow.user_id,
                valuationDate: valRow.valuation_date,
                marketValue: Number(valRow.market_value || 0),
                notes: valRow.notes ?? undefined,
                createdAt: valRow.created_at,
              },
            ]
          : [];

        return okResponse(
          {
            asset: mapAssetRow(assetRow, valuations),
            createdTransactionsCount: transactionRows.length,
          },
          `Bem "${args.name.trim()}" cadastrado com sucesso.`,
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'update_asset',
    'Atualiza dados cadastrais, liquidez, valor de mercado ou registra a venda (status=SOLD) de um bem patrimonial.',
    {
      id: z.string().uuid().describe('ID do bem patrimonial.'),
      name: z.string().min(1).optional(),
      category: assetCategoryEnum.optional(),
      subcategory: z.string().nullable().optional(),
      liquidity: assetLiquidityEnum.optional(),
      status: z.enum(['ACTIVE', 'SOLD']).optional(),
      acquisitionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      acquisitionValue: z.number().min(0).nullable().optional(),
      marketValue: z.number().min(0).optional(),
      lastValuationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      isPaidOff: z.boolean().optional(),
      financingLabel: z.string().nullable().optional(),
      institution: z.string().nullable().optional(),
      locationOrIdentifier: z.string().nullable().optional(),
      color: z.string().optional(),
      notes: z.string().nullable().optional(),
      soldDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      soldValue: z.number().min(0).nullable().optional(),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async (args) => {
      try {
        const ctx = await db.getContext(args.userId);
        const payload: Record<string, unknown> = {};

        if (args.name !== undefined) payload.name = args.name.trim();
        if (args.category !== undefined) payload.category = args.category;
        if (args.subcategory !== undefined)
          payload.subcategory = args.subcategory ? args.subcategory.trim() : null;
        if (args.liquidity !== undefined) payload.liquidity = args.liquidity;
        if (args.status !== undefined) payload.status = args.status;
        if (args.acquisitionDate !== undefined)
          payload.acquisition_date = args.acquisitionDate;
        if (args.acquisitionValue !== undefined)
          payload.acquisition_value =
            args.acquisitionValue !== null ? roundMoney(args.acquisitionValue) : null;
        if (args.marketValue !== undefined)
          payload.market_value = roundMoney(args.marketValue);
        if (args.lastValuationDate !== undefined)
          payload.last_valuation_date = args.lastValuationDate;
        if (args.isPaidOff !== undefined) payload.is_paid_off = args.isPaidOff;
        if (args.financingLabel !== undefined)
          payload.financing_label = args.financingLabel
            ? args.financingLabel.trim()
            : null;
        if (args.institution !== undefined)
          payload.institution = args.institution ? args.institution.trim() : null;
        if (args.locationOrIdentifier !== undefined)
          payload.location_or_identifier = args.locationOrIdentifier
            ? args.locationOrIdentifier.trim()
            : null;
        if (args.color !== undefined) payload.color = args.color;
        if (args.notes !== undefined)
          payload.notes = args.notes ? args.notes.trim() : null;

        if (args.status === 'ACTIVE') {
          payload.sold_date = null;
          payload.sold_value = null;
        } else {
          if (args.soldDate !== undefined) payload.sold_date = args.soldDate;
          if (args.soldValue !== undefined)
            payload.sold_value =
              args.soldValue !== null ? roundMoney(args.soldValue) : null;
        }

        if (Object.keys(payload).length === 0) {
          return errorResponse(
            'Informe ao menos um campo para atualizar.',
            'VALIDATION_ERROR',
          );
        }

        payload.updated_at = new Date().toISOString();

        const { data, error } = await ctx.client
          .from('assets')
          .update(payload)
          .eq('id', args.id)
          .eq('user_id', ctx.userId)
          .select()
          .single();

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        return okResponse(mapAssetRow(data), 'Bem atualizado com sucesso.');
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'record_asset_valuation',
    'Registra uma nova avaliação de valor de mercado no histórico do bem e atualiza seu valor atual.',
    {
      assetId: z.string().uuid().describe('ID do bem patrimonial.'),
      marketValue: z.number().min(0).describe('Novo valor de mercado em reais.'),
      valuationDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional()
        .describe('Data da avaliação (YYYY-MM-DD). Padrão: hoje.'),
      notes: z.string().optional().describe('Observação da avaliação (ex: Tabela FIPE, avaliação imobiliária).'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ assetId, marketValue, valuationDate, notes, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const normalizedValue = roundMoney(marketValue);
        const dateStr = valuationDate || getTodayISO();

        const { data: existing, error: findErr } = await ctx.client
          .from('assets')
          .select('id, name')
          .eq('id', assetId)
          .eq('user_id', ctx.userId)
          .maybeSingle();

        if (findErr) return errorResponse(findErr.message, 'SUPABASE_ERROR');
        if (!existing) return errorResponse('Bem patrimonial não encontrado.', 'NOT_FOUND');

        const { data: valRow, error: valErr } = await ctx.client
          .from('asset_valuations')
          .insert([
            {
              asset_id: assetId,
              user_id: ctx.userId,
              valuation_date: dateStr,
              market_value: normalizedValue,
              notes: notes?.trim() || null,
            },
          ])
          .select()
          .single();

        if (valErr) return errorResponse(valErr.message, 'SUPABASE_ERROR');

        const { error: assetErr } = await ctx.client
          .from('assets')
          .update({
            market_value: normalizedValue,
            last_valuation_date: dateStr,
            updated_at: new Date().toISOString(),
          })
          .eq('id', assetId)
          .eq('user_id', ctx.userId);

        if (assetErr) {
          await ctx.client
            .from('asset_valuations')
            .delete()
            .eq('id', valRow.id)
            .eq('user_id', ctx.userId);
          return errorResponse(assetErr.message, 'SUPABASE_ERROR');
        }

        return okResponse(
          {
            assetId,
            assetName: (existing as any).name,
            valuation: valRow,
          },
          `Avaliação de ${(existing as any).name} registrada com sucesso.`,
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'add_asset_future_payments',
    'Adiciona parcelas de financiamento ou pagamentos futuros customizados (entrada, balão, aporte) vinculados a um bem e sincroniza seu status de quitação.',
    {
      assetId: z.string().uuid().describe('ID do bem patrimonial.'),
      installmentPlan: installmentPlanSchema.optional(),
      customPayments: z.array(customPaymentSchema).optional(),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ assetId, installmentPlan, customPayments, userId }) => {
      try {
        const ctx = await db.getContext(userId);
        const { data: assetRow, error: findErr } = await ctx.client
          .from('assets')
          .select('id, name')
          .eq('id', assetId)
          .eq('user_id', ctx.userId)
          .maybeSingle();

        if (findErr) return errorResponse(findErr.message, 'SUPABASE_ERROR');
        if (!assetRow) return errorResponse('Bem patrimonial não encontrado.', 'NOT_FOUND');

        const rows = buildAssetTransactionRows(
          ctx.userId,
          assetId,
          (assetRow as any).name,
          installmentPlan as AssetInstallmentPlanInput | undefined,
          customPayments as AssetCustomPaymentInput[] | undefined,
        );

        if (rows.length === 0) {
          return errorResponse(
            'Informe installmentPlan ou ao menos um item em customPayments.',
            'VALIDATION_ERROR',
          );
        }

        const { error: txErr } = await ctx.client.from('transactions').insert(rows);
        if (txErr) return errorResponse(txErr.message, 'SUPABASE_ERROR');

        const isPaidOff = await syncAssetPaidOffStatus(ctx, assetId);

        return okResponse(
          {
            assetId,
            createdCount: rows.length,
            isPaidOff,
          },
          `${rows.length} lançamento(s) vinculado(s) ao bem "${(assetRow as any).name}".`,
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.tool(
    'delete_asset',
    'Exclui um bem patrimonial e seu histórico de avaliações, com opção de remover parcelas futuras pendentes sem baixas. Operação destrutiva: exige confirm: true.',
    {
      assetId: z.string().uuid().describe('ID do bem patrimonial a excluir.'),
      deletePendingTransactions: z
        .boolean()
        .default(false)
        .describe('Se true, exclui também lançamentos pendentes do bem que não possuam baixas parciais pagas.'),
      confirm: z
        .boolean()
        .default(false)
        .describe('Deve ser true para confirmar a exclusão.'),
      userId: z.string().uuid().optional().describe('Opcional (apenas service_role).'),
    },
    async ({ assetId, deletePendingTransactions, confirm, userId }) => {
      const guard = requireDestructiveConfirmation(
        confirm,
        `exclusão do bem patrimonial ${assetId}`,
      );
      if (guard) return guard;

      try {
        const ctx = await db.getContext(userId);
        const { data: existingAsset, error: findErr } = await ctx.client
          .from('assets')
          .select('id')
          .eq('id', assetId)
          .eq('user_id', ctx.userId)
          .maybeSingle();

        if (findErr) return errorResponse(findErr.message, 'SUPABASE_ERROR');
        if (!existingAsset) {
          return errorResponse('Bem patrimonial não encontrado.', 'NOT_FOUND');
        }

        let deletedPendingCount = 0;

        if (deletePendingTransactions) {
          const { data: pendingRoots, error: fetchErr } = await ctx.client
            .from('transactions')
            .select('id')
            .eq('user_id', ctx.userId)
            .eq('asset_id', assetId)
            .eq('status', 'PENDING')
            .is('parent_id', null);

          if (fetchErr) return errorResponse(fetchErr.message, 'SUPABASE_ERROR');

          const pendingIds = (pendingRoots || []).map((r: any) => r.id);
          if (pendingIds.length > 0) {
            const { data: paidChildren, error: childErr } = await ctx.client
              .from('transactions')
              .select('parent_id')
              .eq('user_id', ctx.userId)
              .eq('status', 'PAID')
              .in('parent_id', pendingIds);

            if (childErr) return errorResponse(childErr.message, 'SUPABASE_ERROR');

            const parentsWithPaidChildren = new Set(
              (paidChildren || []).map((c: any) => c.parent_id),
            );
            const deletableIds = pendingIds.filter(
              (id: string) => !parentsWithPaidChildren.has(id),
            );

            if (deletableIds.length > 0) {
              const { error: delTxErr } = await ctx.client
                .from('transactions')
                .delete()
                .in('id', deletableIds)
                .eq('user_id', ctx.userId);

              if (delTxErr) return errorResponse(delTxErr.message, 'SUPABASE_ERROR');
              deletedPendingCount = deletableIds.length;
            }
          }
        }

        const { data: deletedRows, error } = await ctx.client
          .from('assets')
          .delete()
          .eq('id', assetId)
          .eq('user_id', ctx.userId)
          .select('id');

        if (error) return errorResponse(error.message, 'SUPABASE_ERROR');
        if (!deletedRows || deletedRows.length === 0) {
          return errorResponse('Bem patrimonial não encontrado.', 'NOT_FOUND');
        }

        return okResponse(
          { deletedId: assetId, deletedPendingTransactions: deletedPendingCount },
          'Bem patrimonial excluído com sucesso.',
        );
      } catch (err) {
        return errorResponse(err);
      }
    },
  );
}
