import React, { useMemo, useState } from 'react';
import {
  Account,
  Asset,
  AssetCalculatedSummary,
  AssetCategory,
  AssetCustomPaymentInput,
  AssetDebtStatus,
  AssetInstallmentPlanInput,
  AssetLiquidity,
  Category,
  Contact,
  CreateAssetPayload,
  PaymentMethod,
  Transaction,
} from '../../types';
import {
  ASSET_CATEGORY_CONFIG,
  ASSET_DEBT_STATUS_CONFIG,
  ASSET_LIQUIDITY_CONFIG,
  calculatePortfolioSummary,
  formatAssetCurrency,
  formatAssetDateBR,
} from '../../services/assetCalculator';
import { AssetCategoryIcon, AssetFormModal } from './AssetFormModal';
import { AssetDetailModal } from './AssetDetailModal';
import { AssetFuturePaymentsModal } from './AssetFuturePaymentsModal';
import { AssetReportView } from './AssetReportView';

export interface AssetManagerProps {
  assets: Asset[];
  transactions: Transaction[];
  accounts: Account[];
  categories: Category[];
  paymentMethods: PaymentMethod[];
  contacts: Contact[];
  currency?: string;
  onCreateAsset: (payload: CreateAssetPayload) => Promise<void>;
  onUpdateAsset: (asset: Asset) => Promise<void>;
  onDeleteAsset: (asset: Asset, deletePendingTransactions: boolean) => Promise<void>;
  onRecordValuation: (
    assetId: string,
    marketValue: number,
    valuationDate: string,
    notes?: string,
  ) => Promise<void>;
  onAddFuturePayments: (
    asset: Asset,
    installmentPlan?: AssetInstallmentPlanInput,
    customPayments?: AssetCustomPaymentInput[],
  ) => Promise<void>;
  onNavigateToTransactions: (
    start: string,
    end: string,
    highlightId?: string,
  ) => void;
  onOpenReport?: () => void;
}

type AssetTab = 'PORTFOLIO' | 'REPORT';
type CategoryFilter = 'ALL' | AssetCategory;
type LiquidityFilter = 'ALL' | AssetLiquidity;
type StatusFilter = 'ALL' | AssetDebtStatus;

const ALL_CATEGORIES = Object.keys(ASSET_CATEGORY_CONFIG) as AssetCategory[];

export const AssetManager: React.FC<AssetManagerProps> = ({
  assets,
  transactions,
  accounts,
  categories,
  paymentMethods,
  contacts,
  currency = 'BRL',
  onCreateAsset,
  onUpdateAsset,
  onDeleteAsset,
  onRecordValuation,
  onAddFuturePayments,
  onNavigateToTransactions,
  onOpenReport,
}) => {
  const [activeTab, setActiveTab] = useState<AssetTab>('PORTFOLIO');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [liquidityFilter, setLiquidityFilter] = useState<LiquidityFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<Asset | null>(null);

  const [detailAssetId, setDetailAssetId] = useState<string | null>(null);
  const [detailInitialShowValuation, setDetailInitialShowValuation] = useState(false);

  const [futurePaymentsAsset, setFuturePaymentsAsset] = useState<Asset | null>(null);

  const [deletingAsset, setDeletingAsset] = useState<Asset | null>(null);
  const [deletePendingTransactions, setDeletePendingTransactions] = useState(true);
  const [deletingInProgress, setDeletingInProgress] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const portfolio = useMemo(
    () =>
      calculatePortfolioSummary(assets, transactions, accounts, {
        includeBankAccounts: false,
      }),
    [assets, transactions, accounts],
  );

  const summaryByAssetId = useMemo(() => {
    const map = new Map<string, AssetCalculatedSummary>();
    for (const item of portfolio.assetSummaries) {
      map.set(item.asset.id, item.summary);
    }
    return map;
  }, [portfolio.assetSummaries]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return portfolio.assetSummaries
      .filter(({ asset, summary }) => {
        if (categoryFilter !== 'ALL' && asset.category !== categoryFilter) {
          return false;
        }
        if (liquidityFilter !== 'ALL' && asset.liquidity !== liquidityFilter) {
          return false;
        }
        if (statusFilter !== 'ALL' && summary.effectiveStatus !== statusFilter) {
          return false;
        }
        if (!q) return true;
        return (
          asset.name.toLowerCase().includes(q) ||
          (asset.subcategory || '').toLowerCase().includes(q) ||
          (asset.institution || '').toLowerCase().includes(q) ||
          (asset.locationOrIdentifier || '').toLowerCase().includes(q) ||
          (asset.financingLabel || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.asset.status !== b.asset.status) {
          return a.asset.status === 'ACTIVE' ? -1 : 1;
        }
        return b.summary.marketValue - a.summary.marketValue;
      });
  }, [
    portfolio.assetSummaries,
    search,
    categoryFilter,
    liquidityFilter,
    statusFilter,
  ]);

  const hasActiveFilters =
    search.trim() !== '' ||
    categoryFilter !== 'ALL' ||
    liquidityFilter !== 'ALL' ||
    statusFilter !== 'ALL';

  const clearFilters = () => {
    setSearch('');
    setCategoryFilter('ALL');
    setLiquidityFilter('ALL');
    setStatusFilter('ALL');
  };

  const detailEntry = useMemo(
    () =>
      portfolio.assetSummaries.find((item) => item.asset.id === detailAssetId) || null,
    [portfolio.assetSummaries, detailAssetId],
  );

  const futurePaymentsSummary = useMemo(
    () =>
      futurePaymentsAsset
        ? summaryByAssetId.get(futurePaymentsAsset.id) || null
        : null,
    [futurePaymentsAsset, summaryByAssetId],
  );

  const deletingSummary = useMemo(
    () => (deletingAsset ? summaryByAssetId.get(deletingAsset.id) || null : null),
    [deletingAsset, summaryByAssetId],
  );

  const deletingPendingCount = useMemo(() => {
    if (!deletingSummary) return 0;
    return deletingSummary.installments.filter(
      (i) => i.transaction.status === 'PENDING' && i.paidAmount <= 0.01,
    ).length;
  }, [deletingSummary]);

  const handleOpenCreate = () => {
    setEditingAsset(null);
    setIsFormOpen(true);
  };

  const handleOpenEdit = (asset: Asset) => {
    setEditingAsset(asset);
    setIsFormOpen(true);
  };

  const handleOpenDetail = (asset: Asset, openValuationForm = false) => {
    setDetailInitialShowValuation(openValuationForm);
    setDetailAssetId(asset.id);
  };

  const handleOpenDelete = (asset: Asset) => {
    setDeletingAsset(asset);
    setDeletePendingTransactions(true);
    setDeleteError(null);
    setDeletingInProgress(false);
  };

  const handleConfirmDelete = async () => {
    if (!deletingAsset) return;
    setDeletingInProgress(true);
    setDeleteError(null);
    try {
      await onDeleteAsset(deletingAsset, deletePendingTransactions);
      if (detailAssetId === deletingAsset.id) {
        setDetailAssetId(null);
      }
      setDeletingAsset(null);
    } catch (err: any) {
      setDeleteError(err?.message || 'Erro ao excluir patrimônio.');
    } finally {
      setDeletingInProgress(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight">
            Patrimônio
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Controle de imóveis, veículos, investimentos, bens, saldo devedor e evolução do
            patrimônio líquido.
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          {/* Alternador Carteira Patrimonial | Relatório de Patrimônio */}
          <div className="inline-flex rounded-xl bg-gray-100 p-1 gap-1 border border-gray-200/80">
            <button
              type="button"
              onClick={() => setActiveTab('PORTFOLIO')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-all ${
                activeTab === 'PORTFOLIO'
                  ? 'bg-white text-gray-900 shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              Carteira Patrimonial
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('REPORT')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-all ${
                activeTab === 'REPORT'
                  ? 'bg-white text-gray-900 shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              Relatório de Patrimônio
            </button>
          </div>

          {onOpenReport && (
            <button
              type="button"
              onClick={onOpenReport}
              title="Abrir nos Relatórios Gerais"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-gray-600 bg-white border border-gray-200 hover:bg-gray-50 transition-colors"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
                />
              </svg>
              Relatórios Gerais
            </button>
          )}

          <button
            type="button"
            onClick={handleOpenCreate}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-sm transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 4v16m8-8H4"
              />
            </svg>
            Novo Patrimônio
          </button>
        </div>
      </div>

      {activeTab === 'REPORT' ? (
        <AssetReportView
          assets={assets}
          transactions={transactions}
          accounts={accounts}
          currency={currency}
          onOpenAsset={(asset) => handleOpenDetail(asset, false)}
          onNavigateToAssets={() => setActiveTab('PORTFOLIO')}
        />
      ) : (
        <>
          {/* 4 Cards KPI */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                Patrimônio Bruto (Valor de Mercado)
              </p>
              <p className="text-2xl font-bold text-gray-900 mt-2">
                {formatAssetCurrency(portfolio.totalGrossAssets, currency)}
              </p>
              <p className="text-xs text-gray-400 mt-1">
                {portfolio.activeAssetsCount}{' '}
                {portfolio.activeAssetsCount === 1 ? 'bem ativo' : 'bens ativos'}
                {portfolio.soldAssetsCount > 0
                  ? ` · ${portfolio.soldAssetsCount} vendido(s)`
                  : ''}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                Saldo Devedor
              </p>
              <p
                className={`text-2xl font-bold mt-2 ${
                  portfolio.totalOverdueDebt > 0
                    ? 'text-rose-600'
                    : portfolio.totalOutstandingDebt > 0
                      ? 'text-amber-600'
                      : 'text-emerald-700'
                }`}
              >
                {formatAssetCurrency(portfolio.totalOutstandingDebt, currency)}
              </p>
              <p className="text-xs text-gray-400 mt-1">
                {portfolio.totalOverdueDebt > 0
                  ? `${formatAssetCurrency(portfolio.totalOverdueDebt, currency)} em atraso`
                  : portfolio.totalOutstandingDebt > 0
                    ? 'Parcelas em aberto dos bens ativos'
                    : 'Nenhuma dívida vinculada'}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-emerald-100 shadow-sm">
              <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">
                Patrimônio Líquido
              </p>
              <p
                className={`text-2xl font-bold mt-2 ${
                  portfolio.totalNetEquity >= 0 ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                {formatAssetCurrency(portfolio.totalNetEquity, currency)}
              </p>
              <p className="text-xs text-gray-400 mt-1">
                {portfolio.overallPaidOffRatio.toFixed(0)}% quitado sobre o valor bruto
              </p>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                Situação dos Bens
              </p>
              <div className="mt-2.5 flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {portfolio.paidOffAssetsCount} Quitado
                  {portfolio.paidOffAssetsCount === 1 ? '' : 's'}
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-sky-50 text-sky-700 border border-sky-200">
                  {portfolio.financingAssetsCount} Financiado
                  {portfolio.financingAssetsCount === 1 ? '' : 's'}
                </span>
                {portfolio.overdueAssetsCount > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">
                    {portfolio.overdueAssetsCount} Em atraso
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-400 mt-2">
                Distribuição dos bens ativos na carteira
              </p>
            </div>
          </div>

          {/* Barra de Filtros */}
          {assets.length > 0 && (
            <div className="bg-white rounded-2xl p-4 border border-gray-100 shadow-sm space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
                  <div className="relative flex-1 max-w-md">
                    <svg
                      className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                      />
                    </svg>
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Buscar por nome, instituição ou identificador..."
                      className="w-full pl-10 pr-4 py-2 text-sm border border-gray-200 rounded-xl focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                    />
                  </div>

                  <select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value as CategoryFilter)}
                    aria-label="Filtrar por categoria"
                    className="border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-700 bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                  >
                    <option value="ALL">Todas as categorias</option>
                    {ALL_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {ASSET_CATEGORY_CONFIG[cat].label}
                      </option>
                    ))}
                  </select>

                  <select
                    value={liquidityFilter}
                    onChange={(e) => setLiquidityFilter(e.target.value as LiquidityFilter)}
                    aria-label="Filtrar por liquidez"
                    className="border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-700 bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                  >
                    <option value="ALL">Todas as liquidezes</option>
                    <option value="HIGH">{ASSET_LIQUIDITY_CONFIG.HIGH.label}</option>
                    <option value="MEDIUM">{ASSET_LIQUIDITY_CONFIG.MEDIUM.label}</option>
                    <option value="LOW">{ASSET_LIQUIDITY_CONFIG.LOW.label}</option>
                  </select>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {(
                    [
                      { id: 'ALL', label: 'Todos' },
                      { id: 'PAID_OFF', label: 'Quitados' },
                      { id: 'FINANCING', label: 'Financiados' },
                      { id: 'OVERDUE', label: 'Em Atraso' },
                      { id: 'SOLD', label: 'Vendidos' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setStatusFilter(f.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                        statusFilter === f.id
                          ? 'bg-blue-600 text-white'
                          : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-blue-600 hover:bg-blue-50 transition-colors"
                    >
                      Limpar
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Conteúdo: Estado vazio ou Grade de Cards */}
          {assets.length === 0 ? (
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-12 text-center max-w-2xl mx-auto space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-teal-50 text-teal-700 border border-teal-100 flex items-center justify-center mx-auto">
                <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.8}
                    d="M3 10.5L12 3l9 7.5M5 9.5V20a1 1 0 001 1h4v-5a2 2 0 014 0v5h4a1 1 0 001-1V9.5"
                  />
                </svg>
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-gray-900">
                  Construa e acompanhe seu patrimônio em um só lugar
                </h2>
                <p className="text-sm text-gray-500">
                  Cadastre imóveis, veículos, investimentos, participações e bens. Para bens
                  financiados ou parcelados, gere as parcelas diretamente em Lançamentos e
                  acompanhe o patrimônio líquido evoluir a cada baixa.
                </p>
              </div>
              <button
                type="button"
                onClick={handleOpenCreate}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-sm transition-colors"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 4v16m8-8H4"
                  />
                </svg>
                Cadastrar Primeiro Patrimônio
              </button>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-10 text-center space-y-3">
              <p className="text-base font-semibold text-gray-800">
                Nenhum patrimônio encontrado com os filtros selecionados
              </p>
              <p className="text-sm text-gray-500">
                Tente ajustar a busca ou limpar os filtros ativos.
              </p>
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-semibold transition-colors"
              >
                Limpar filtros
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {filteredItems.map(({ asset, summary }) => {
                const catMeta = ASSET_CATEGORY_CONFIG[asset.category];
                const liqMeta = ASSET_LIQUIDITY_CONFIG[asset.liquidity];
                const statusMeta = ASSET_DEBT_STATUS_CONFIG[summary.effectiveStatus];
                const accentColor = asset.color || catMeta.defaultColor;
                const nextInst = summary.nextDueInstallment;

                return (
                  <div
                    key={asset.id}
                    className={`bg-white rounded-2xl border shadow-sm overflow-hidden flex flex-col justify-between transition-all hover:shadow-md ${
                      asset.status === 'SOLD'
                        ? 'border-amber-200/80 opacity-90'
                        : summary.effectiveStatus === 'OVERDUE'
                          ? 'border-rose-200'
                          : 'border-gray-100'
                    }`}
                  >
                    {/* Barra colorida da categoria */}
                    <div className="h-1.5 w-full" style={{ backgroundColor: accentColor }} />

                    <div className="p-5 space-y-4 flex-1">
                      {/* Cabeçalho do Card */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className="w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0 shadow-sm"
                            style={{ backgroundColor: accentColor }}
                          >
                            <AssetCategoryIcon category={asset.category} className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => handleOpenDetail(asset, false)}
                              className="text-left group"
                            >
                              <h3 className="text-base font-bold text-gray-900 group-hover:text-blue-600 transition-colors truncate">
                                {asset.name}
                              </h3>
                            </button>
                            <p className="text-xs text-gray-500 truncate mt-0.5">
                              {[asset.subcategory, asset.institution, asset.locationOrIdentifier]
                                .filter(Boolean)
                                .join(' · ') || catMeta.label}
                            </p>
                          </div>
                        </div>

                        <span
                          className={`px-2.5 py-0.5 text-[11px] font-bold rounded-full border shrink-0 ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                      </div>

                      {/* Badges Categoria + Liquidez */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                          {catMeta.shortLabel}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${liqMeta.badgeClass}`}
                        >
                          {liqMeta.label}
                        </span>
                        {summary.appreciationPercent !== undefined && (
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                              summary.appreciationPercent >= 0
                                ? 'bg-teal-50 text-teal-700 border-teal-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            {summary.appreciationPercent >= 0 ? '+' : ''}
                            {summary.appreciationPercent.toFixed(1)}% vs aquis.
                          </span>
                        )}
                      </div>

                      {/* Valores Principais */}
                      <div className="grid grid-cols-3 gap-2.5 p-3 rounded-xl bg-gray-50/90 border border-gray-100">
                        <div>
                          <span className="text-[10px] font-semibold text-gray-500 uppercase block">
                            Mercado
                          </span>
                          <span className="text-sm font-bold text-gray-900">
                            {formatAssetCurrency(summary.marketValue, currency)}
                          </span>
                        </div>

                        <div>
                          <span className="text-[10px] font-semibold text-gray-500 uppercase block">
                            Saldo Devedor
                          </span>
                          <span
                            className={`text-sm font-bold ${
                              summary.outstandingDebt > 0
                                ? 'text-rose-600'
                                : 'text-gray-400'
                            }`}
                          >
                            {formatAssetCurrency(summary.outstandingDebt, currency)}
                          </span>
                        </div>

                        <div>
                          <span className="text-[10px] font-semibold text-gray-500 uppercase block">
                            Líquido
                          </span>
                          <span
                            className={`text-sm font-bold ${
                              summary.netEquity >= 0 ? 'text-emerald-700' : 'text-rose-600'
                            }`}
                          >
                            {formatAssetCurrency(summary.netEquity, currency)}
                          </span>
                        </div>
                      </div>

                      {/* Progresso das Parcelas (quando houver parcelas) */}
                      {summary.totalInstallmentsCount > 0 && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-gray-600">
                              Parcelas pagas: {summary.paidInstallmentsCount}/
                              {summary.totalInstallmentsCount}
                            </span>
                            <span className="font-bold text-gray-800">
                              {summary.paidOffPercent.toFixed(0)}%
                            </span>
                          </div>
                          <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${
                                summary.overdueInstallmentsCount > 0
                                  ? 'bg-rose-500'
                                  : 'bg-emerald-500'
                              }`}
                              style={{ width: `${summary.paidOffPercent}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {/* Próxima Parcela */}
                      {nextInst && (
                        <div
                          className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                            nextInst.isOverdue
                              ? 'bg-rose-50/70 border-rose-200 text-rose-900'
                              : 'bg-sky-50/60 border-sky-200 text-sky-900'
                          }`}
                        >
                          <div className="min-w-0">
                            <span className="text-[10px] font-bold uppercase block opacity-80">
                              {nextInst.isOverdue
                                ? `Parcela vencida (${nextInst.daysOverdue}d)`
                                : 'Próxima parcela'}
                            </span>
                            <span className="font-semibold truncate block">
                              {formatAssetDateBR(nextInst.transaction.date)} ·{' '}
                              {nextInst.transaction.description}
                            </span>
                          </div>
                          <span className="font-bold shrink-0">
                            {formatAssetCurrency(nextInst.remainingAmount, currency)}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Ações do Card */}
                    <div className="px-5 py-3 bg-gray-50/70 border-t border-gray-100 flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleOpenDetail(asset, false)}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-colors"
                        >
                          Detalhes
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenDetail(asset, true)}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 transition-colors"
                        >
                          Atualizar Valor
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleOpenEdit(asset)}
                          className="p-1.5 rounded-lg text-gray-500 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                          title="Editar patrimônio"
                          aria-label="Editar patrimônio"
                        >
                          <svg
                            className="w-4 h-4"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2}
                              d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                            />
                          </svg>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenDelete(asset)}
                          className="p-1.5 rounded-lg text-gray-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                          title="Excluir patrimônio"
                          aria-label="Excluir patrimônio"
                        >
                          <svg
                            className="w-4 h-4"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2}
                              d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                            />
                          </svg>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Modal de Cadastro / Edição */}
      <AssetFormModal
        isOpen={isFormOpen}
        initialAsset={editingAsset}
        accounts={accounts}
        categories={categories}
        paymentMethods={paymentMethods}
        contacts={contacts}
        currency={currency}
        onClose={() => {
          setIsFormOpen(false);
          setEditingAsset(null);
        }}
        onCreate={onCreateAsset}
        onUpdate={onUpdateAsset}
        onOpenAddFuturePayments={(asset) => setFuturePaymentsAsset(asset)}
      />

      {/* Modal de Detalhes / Avaliações / Parcelas */}
      <AssetDetailModal
        isOpen={Boolean(detailEntry)}
        asset={detailEntry?.asset || null}
        summary={detailEntry?.summary || null}
        accounts={accounts}
        categories={categories}
        currency={currency}
        initialShowValuationForm={detailInitialShowValuation}
        onClose={() => {
          setDetailAssetId(null);
          setDetailInitialShowValuation(false);
        }}
        onRecordValuation={onRecordValuation}
        onOpenAddPayments={(asset) => setFuturePaymentsAsset(asset)}
        onEditAsset={(asset) => handleOpenEdit(asset)}
        onDeleteAsset={(asset) => handleOpenDelete(asset)}
        onNavigateToTransactions={onNavigateToTransactions}
      />

      {/* Modal de Adicionar Pagamentos Futuros */}
      <AssetFuturePaymentsModal
        isOpen={Boolean(futurePaymentsAsset)}
        asset={futurePaymentsAsset}
        existingOutstandingDebt={futurePaymentsSummary?.outstandingDebt || 0}
        accounts={accounts}
        categories={categories}
        paymentMethods={paymentMethods}
        contacts={contacts}
        currency={currency}
        onClose={() => setFuturePaymentsAsset(null)}
        onSubmit={onAddFuturePayments}
      />

      {/* Modal de Confirmação de Exclusão */}
      {deletingAsset && (
        <div className="fixed inset-0 z-[220] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md border border-gray-100 overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                  />
                </svg>
              </div>
              <div>
                <h3 className="text-base font-bold text-gray-900">
                  Excluir Patrimônio
                </h3>
                <p className="text-xs text-gray-500">Esta ação não pode ser desfeita</p>
              </div>
            </div>

            <div className="p-6 space-y-4">
              {deleteError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                  {deleteError}
                </div>
              )}

              <p className="text-sm text-gray-700 leading-relaxed">
                Tem certeza que deseja excluir{' '}
                <strong className="text-gray-900">{deletingAsset.name}</strong> (avaliado
                em{' '}
                <strong>
                  {formatAssetCurrency(deletingAsset.marketValue, currency)}
                </strong>
                )? O histórico de avaliações deste bem também será removido.
              </p>

              <label className="flex items-start gap-3 p-3.5 rounded-xl bg-gray-50 border border-gray-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deletePendingTransactions}
                  onChange={(e) => setDeletePendingTransactions(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-gray-300 text-rose-600 focus:ring-rose-500"
                />
                <div className="text-xs space-y-1">
                  <span className="font-semibold text-gray-900 block">
                    Excluir também os pagamentos futuros pendentes em Lançamentos
                    {deletingPendingCount > 0
                      ? ` (${deletingPendingCount} pendente${deletingPendingCount === 1 ? '' : 's'})`
                      : ''}
                  </span>
                  <span className="text-gray-500 block leading-relaxed">
                    Parcelas já pagas ou com baixa parcial são mantidas integralmente no
                    seu histórico bancário e nos saldos das contas.
                  </span>
                </div>
              </label>
            </div>

            <div className="px-6 py-4 bg-gray-50 border-t border-gray-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeletingAsset(null)}
                disabled={deletingInProgress}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-gray-700 bg-white border border-gray-200 hover:bg-gray-100 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deletingInProgress}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60 transition-colors"
              >
                {deletingInProgress ? 'Excluindo...' : 'Excluir Patrimônio'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
