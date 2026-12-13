import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  Account,
  Asset,
  AssetCategory,
  AssetDebtStatus,
  AssetLiquidity,
  Transaction,
} from '../../types';
import {
  ASSET_CATEGORY_CONFIG,
  ASSET_DEBT_STATUS_CONFIG,
  ASSET_LIQUIDITY_CONFIG,
  calculatePortfolioSummary,
  formatAssetCurrency,
  formatAssetDateBR,
  roundMoney,
} from '../../services/assetCalculator';
import { exportAssetsReportToPdf } from '../../services/pdfExportService';
import { Button } from '../ui/Button';

export interface AssetReportViewProps {
  assets: Asset[];
  transactions: Transaction[];
  accounts: Account[];
  userName?: string;
  currency?: string;
  onOpenAsset?: (asset: Asset) => void;
  onNavigateToAssets?: () => void;
}

interface CompositionRow {
  [key: string]: string | number | boolean | undefined;
  key: string;
  label: string;
  color: string;
  countLabel: string;
  marketValue: number;
  outstandingDebt: number;
  netEquity: number;
  sharePercent: number;
  isBankAccount?: boolean;
}

const BANK_ACCOUNTS_COLOR = '#0284C7';

export const AssetReportView: React.FC<AssetReportViewProps> = ({
  assets,
  transactions,
  accounts,
  userName,
  currency = 'BRL',
  onOpenAsset,
  onNavigateToAssets,
}) => {
  const [includeBankAccounts, setIncludeBankAccounts] = useState<boolean>(true);
  const [filterCategory, setFilterCategory] = useState<AssetCategory | 'ALL'>('ALL');
  const [filterLiquidity, setFilterLiquidity] = useState<AssetLiquidity | 'ALL'>('ALL');
  const [filterStatus, setFilterStatus] = useState<AssetDebtStatus | 'ALL'>('ALL');

  const portfolio = useMemo(
    () =>
      calculatePortfolioSummary(assets, transactions, accounts, {
        includeBankAccounts,
      }),
    [assets, transactions, accounts, includeBankAccounts],
  );

  const fmt = (value: number) => formatAssetCurrency(value, currency);

  const hasPositiveBankBalance =
    includeBankAccounts && portfolio.totalBankAccountsBalance > 0;

  const compositionTotal = useMemo(() => {
    const assetsGross = portfolio.byCategory.reduce(
      (sum, item) => sum + item.marketValue,
      0,
    );
    return roundMoney(
      assetsGross + (hasPositiveBankBalance ? portfolio.totalBankAccountsBalance : 0),
    );
  }, [portfolio.byCategory, hasPositiveBankBalance, portfolio.totalBankAccountsBalance]);

  const compositionRows = useMemo<CompositionRow[]>(() => {
    const rows: CompositionRow[] = portfolio.byCategory.map((cat) => ({
      key: cat.category,
      label: cat.label,
      color: cat.color,
      countLabel: String(cat.count),
      marketValue: cat.marketValue,
      outstandingDebt: cat.outstandingDebt,
      netEquity: cat.netEquity,
      sharePercent:
        compositionTotal > 0
          ? roundMoney((cat.marketValue / compositionTotal) * 100)
          : 0,
    }));

    if (hasPositiveBankBalance) {
      rows.push({
        key: 'BANK_ACCOUNTS',
        label: 'Contas Bancárias',
        color: BANK_ACCOUNTS_COLOR,
        countLabel: String(accounts.length),
        marketValue: portfolio.totalBankAccountsBalance,
        outstandingDebt: 0,
        netEquity: portfolio.totalBankAccountsBalance,
        sharePercent:
          compositionTotal > 0
            ? roundMoney(
                (portfolio.totalBankAccountsBalance / compositionTotal) * 100,
              )
            : 0,
        isBankAccount: true,
      });
    }

    return rows.sort((a, b) => b.marketValue - a.marketValue);
  }, [
    portfolio.byCategory,
    portfolio.totalBankAccountsBalance,
    hasPositiveBankBalance,
    compositionTotal,
    accounts.length,
  ]);

  const categoryComparisonData = useMemo(
    () =>
      portfolio.byCategory.map((cat) => ({
        name: ASSET_CATEGORY_CONFIG[cat.category]?.shortLabel || cat.label,
        fullLabel: cat.label,
        'Valor de Mercado': cat.marketValue,
        'Saldo Devedor': cat.outstandingDebt,
        'Patrimônio Líquido': cat.netEquity,
      })),
    [portfolio.byCategory],
  );

  const liquidityCards = useMemo(() => {
    const bankAmount = includeBankAccounts ? portfolio.totalBankAccountsBalance : 0;
    const baseTotal = roundMoney(
      portfolio.totalGrossAssets + (bankAmount > 0 ? bankAmount : 0),
    );

    return portfolio.byLiquidity.map((item) => {
      const isHigh = item.liquidity === 'HIGH';
      const combinedGross = isHigh
        ? roundMoney(item.marketValue + (bankAmount > 0 ? bankAmount : 0))
        : item.marketValue;
      const combinedNet = isHigh
        ? roundMoney(item.netEquity + bankAmount)
        : item.netEquity;
      const barShare =
        baseTotal > 0
          ? Math.max(0, Math.min(100, roundMoney((combinedGross / baseTotal) * 100)))
          : 0;

      return {
        ...item,
        meta: ASSET_LIQUIDITY_CONFIG[item.liquidity],
        bankAmount: isHigh ? bankAmount : 0,
        combinedGross,
        combinedNet,
        barShare,
      };
    });
  }, [
    portfolio.byLiquidity,
    portfolio.totalBankAccountsBalance,
    portfolio.totalGrossAssets,
    includeBankAccounts,
  ]);

  const hasScheduledPassives = useMemo(
    () =>
      portfolio.monthlySchedule.some(
        (m) => m.pendingAmount > 0 || m.overdueAmount > 0 || m.paidAmount > 0,
      ),
    [portfolio.monthlySchedule],
  );

  const filteredSummaries = useMemo(() => {
    return portfolio.assetSummaries
      .filter(({ asset, summary }) => {
        if (filterCategory !== 'ALL' && asset.category !== filterCategory) {
          return false;
        }
        if (filterLiquidity !== 'ALL' && asset.liquidity !== filterLiquidity) {
          return false;
        }
        if (filterStatus !== 'ALL' && summary.effectiveStatus !== filterStatus) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.asset.status !== b.asset.status) {
          return a.asset.status === 'ACTIVE' ? -1 : 1;
        }
        return b.summary.marketValue - a.summary.marketValue;
      });
  }, [
    portfolio.assetSummaries,
    filterCategory,
    filterLiquidity,
    filterStatus,
  ]);

  const shareDenominator = useMemo(() => {
    if (compositionTotal > 0) return compositionTotal;
    return portfolio.totalGrossAssets;
  }, [compositionTotal, portfolio.totalGrossAssets]);

  const tableTotals = useMemo(() => {
    const acquisition = roundMoney(
      filteredSummaries.reduce(
        (sum, { summary }) => sum + (summary.acquisitionValue || 0),
        0,
      ),
    );
    const marketValue = roundMoney(
      filteredSummaries.reduce((sum, { summary }) => sum + summary.marketValue, 0),
    );
    const outstandingDebt = roundMoney(
      filteredSummaries.reduce(
        (sum, { summary }) => sum + summary.outstandingDebt,
        0,
      ),
    );
    const netEquity = roundMoney(
      filteredSummaries.reduce((sum, { summary }) => sum + summary.netEquity, 0),
    );
    const sharePercent =
      shareDenominator > 0
        ? roundMoney(
            filteredSummaries.reduce(
              (sum, { asset, summary }) =>
                sum +
                (asset.status === 'ACTIVE'
                  ? (summary.marketValue / shareDenominator) * 100
                  : 0),
              0,
            ),
          )
        : 0;

    return {
      acquisition,
      marketValue,
      outstandingDebt,
      netEquity,
      sharePercent,
    };
  }, [filteredSummaries, shareDenominator]);

  const hasActiveFilters =
    filterCategory !== 'ALL' ||
    filterLiquidity !== 'ALL' ||
    filterStatus !== 'ALL';

  const handleClearFilters = () => {
    setFilterCategory('ALL');
    setFilterLiquidity('ALL');
    setFilterStatus('ALL');
  };

  const handleExportPdf = () => {
    exportAssetsReportToPdf({
      portfolio,
      items: filteredSummaries,
      userName,
      includeBankAccounts,
      currency,
      filterCategory,
      filterLiquidity,
      filterStatus,
    });
  };

  const isCompletelyEmpty =
    assets.length === 0 &&
    (!includeBankAccounts || portfolio.totalBankAccountsBalance <= 0);

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Barra de Topo */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 md:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200">
              <svg
                className="w-5 h-5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M3 10h18M5 6h14a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2zm4 8h2m4 0h2"
                />
              </svg>
            </span>
            <h2 className="text-xl md:text-2xl font-bold text-slate-900 tracking-tight">
              Relatório de Patrimônio
            </h2>
          </div>
          <p className="text-sm text-slate-500">
            Visão consolidada do que você possui em bens, investimentos e saldo em
            contas menos dívidas vinculadas
          </p>
        </div>

        <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3">
          {/* Toggle contas bancárias */}
          <label className="inline-flex items-center justify-between sm:justify-start gap-3 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer select-none hover:bg-slate-100/80 transition-colors">
            <span className="text-xs font-semibold text-slate-700">
              Incluir saldos em contas bancárias no patrimônio total
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={includeBankAccounts}
              onClick={() => setIncludeBankAccounts((prev) => !prev)}
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-1 ${
                includeBankAccounts ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                  includeBankAccounts ? 'translate-x-4' : 'translate-x-1'
                }`}
              />
            </button>
          </label>

          <div className="flex items-center gap-2.5">
            {onNavigateToAssets && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onNavigateToAssets}
                className="flex-1 sm:flex-none"
              >
                <svg
                  className="w-4 h-4 mr-1.5 text-slate-600"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 6v6m0 0v6m0-6h6m-6 0H6"
                  />
                </svg>
                Gerenciar Patrimônio
              </Button>
            )}

            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleExportPdf}
              disabled={isCompletelyEmpty}
              className="flex-1 sm:flex-none bg-slate-900 hover:bg-slate-800 shadow-slate-900/15 focus:ring-slate-700"
            >
              <svg
                className="w-4 h-4 mr-1.5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
                />
              </svg>
              Exportar PDF
            </Button>
          </div>
        </div>
      </div>

      {/* Estado Vazio */}
      {isCompletelyEmpty ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 md:p-14 text-center shadow-sm">
          <div className="mx-auto mb-4 h-14 w-14 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
            <svg
              className="w-7 h-7"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.8}
                d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"
              />
            </svg>
          </div>
          <h3 className="text-lg font-bold text-slate-900">
            Nenhum patrimônio registrado ainda
          </h3>
          <p className="text-sm text-slate-500 max-w-lg mx-auto mt-1.5">
            {assets.length === 0 && !includeBankAccounts && portfolio.totalBankAccountsBalance > 0
              ? 'Você desativou a inclusão de contas bancárias e ainda não possui bens cadastrados. Ative o toggle acima ou cadastre seu primeiro bem.'
              : 'Cadastre imóveis, veículos, investimentos ou outros bens para acompanhar seu patrimônio líquido, evolução de valor e passivos vinculados.'}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            {assets.length === 0 &&
              !includeBankAccounts &&
              portfolio.totalBankAccountsBalance > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setIncludeBankAccounts(true)}
                >
                  Incluir Saldos em Contas
                </Button>
              )}
            {onNavigateToAssets && (
              <Button
                type="button"
                variant="primary"
                onClick={onNavigateToAssets}
                className="bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20 focus:ring-emerald-500"
              >
                Gerenciar Patrimônio
              </Button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* 4 Cards KPI Executivos */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {/* 1) Patrimônio Líquido Total (Destaque Principal) */}
            <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-teal-950 text-white p-5 shadow-md border border-slate-800 flex flex-col justify-between">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    Patrimônio Líquido Total
                  </span>
                  <h3
                    className={`mt-2 text-2xl md:text-3xl font-extrabold tracking-tight ${
                      portfolio.totalNetEquity >= 0 ? 'text-white' : 'text-rose-300'
                    }`}
                  >
                    {fmt(portfolio.totalNetEquity)}
                  </h3>
                </div>
                <span className="p-2 rounded-xl bg-white/10 text-emerald-300">
                  <svg
                    className="w-5 h-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
                    />
                  </svg>
                </span>
              </div>
              <p className="mt-3 text-xs text-slate-300">
                Valor real após abater{' '}
                <span className="font-semibold text-white">
                  {fmt(portfolio.totalOutstandingDebt)}
                </span>{' '}
                em dívidas
              </p>
            </div>

            {/* 2) Patrimônio Bruto Total */}
            <div className="rounded-2xl bg-white p-5 border border-slate-200/80 shadow-sm flex flex-col justify-between">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Patrimônio Bruto Total
                  </span>
                  <h3 className="mt-2 text-2xl font-bold text-slate-900 tracking-tight">
                    {fmt(portfolio.totalGrossPatrimony)}
                  </h3>
                </div>
                <span className="p-2 rounded-xl bg-sky-50 text-sky-600 border border-sky-100">
                  <svg
                    className="w-5 h-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                </span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                <span>
                  Bens:{' '}
                  <strong className="text-slate-700">
                    {fmt(portfolio.totalGrossAssets)}
                  </strong>
                </span>
                {includeBankAccounts ? (
                  <span>
                    Contas:{' '}
                    <strong className="text-sky-700">
                      {fmt(portfolio.totalBankAccountsBalance)}
                    </strong>
                  </span>
                ) : (
                  <span className="text-slate-400">Contas não incluídas</span>
                )}
              </div>
            </div>

            {/* 3) Saldo Devedor Total */}
            <div className="rounded-2xl bg-white p-5 border border-slate-200/80 shadow-sm flex flex-col justify-between">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Saldo Devedor Total
                  </span>
                  <h3
                    className={`mt-2 text-2xl font-bold tracking-tight ${
                      portfolio.totalOutstandingDebt > 0
                        ? 'text-rose-600'
                        : 'text-slate-900'
                    }`}
                  >
                    {fmt(portfolio.totalOutstandingDebt)}
                  </h3>
                </div>
                <span
                  className={`p-2 rounded-xl border ${
                    portfolio.totalOverdueDebt > 0
                      ? 'bg-rose-50 text-rose-600 border-rose-200'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  <svg
                    className="w-5 h-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M9 14l6-6m-5.5.5h.01m4.99 5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 3.5 2 3.5-2 3.5 2z"
                    />
                  </svg>
                </span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                {portfolio.totalOverdueDebt > 0 ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-semibold">
                    Vencido: {fmt(portfolio.totalOverdueDebt)}
                  </span>
                ) : (
                  <span className="text-slate-500">
                    {portfolio.financingAssetsCount > 0
                      ? `${portfolio.financingAssetsCount} ${portfolio.financingAssetsCount === 1 ? 'bem financiado' : 'bens financiados'} em dia`
                      : 'Sem parcelas em atraso'}
                  </span>
                )}
              </div>
            </div>

            {/* 4) Índice de Quitação & Valorização */}
            <div className="rounded-2xl bg-white p-5 border border-slate-200/80 shadow-sm flex flex-col justify-between">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Quitação & Valorização
                  </span>
                  <div className="mt-2 flex items-baseline gap-2">
                    <h3 className="text-2xl font-bold text-emerald-700 tracking-tight">
                      {portfolio.overallPaidOffRatio.toFixed(1)}%
                    </h3>
                    <span className="text-xs font-medium text-slate-500">
                      quitado
                    </span>
                  </div>
                </div>
                <span className="p-2 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-100">
                  <svg
                    className="w-5 h-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6"
                    />
                  </svg>
                </span>
              </div>

              <div className="mt-3 space-y-2">
                <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.min(100, Math.max(0, portfolio.overallPaidOffRatio))}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">vs. Aquisição:</span>
                  {portfolio.totalAcquisitionValue > 0 ? (
                    <span
                      className={`font-semibold ${
                        portfolio.totalAppreciation >= 0
                          ? 'text-emerald-700'
                          : 'text-rose-600'
                      }`}
                    >
                      {portfolio.totalAppreciation >= 0 ? '+' : ''}
                      {fmt(portfolio.totalAppreciation)}
                      {portfolio.totalAppreciationPercent !== undefined &&
                        ` (${portfolio.totalAppreciationPercent >= 0 ? '+' : ''}${portfolio.totalAppreciationPercent.toFixed(1)}%)`}
                    </span>
                  ) : (
                    <span className="text-slate-400">Sem valor de compra</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Banner sutil se não houver bens cadastrados mas houver saldo em contas */}
          {assets.length === 0 && hasPositiveBankBalance && (
            <div className="rounded-xl bg-sky-50 border border-sky-200 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs sm:text-sm text-sky-900">
                Exibindo apenas os saldos das suas contas bancárias. Cadastre
                imóveis, veículos ou investimentos para visualizar a análise completa
                de bens e dívidas.
              </p>
              {onNavigateToAssets && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={onNavigateToAssets}
                  className="shrink-0 border-sky-300 text-sky-800 hover:bg-sky-100"
                >
                  Cadastrar Primeiro Bem
                </Button>
              )}
            </div>
          )}

          {/* Gráficos - Linha 1: Composição por Categoria + Comparativo Valor x Dívida x Líquido */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* 1) Composição por Categoria (PieChart Donut + Tabela Lateral) */}
            <div className="xl:col-span-6 bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 md:p-6 min-w-0">
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Composição por Categoria
                  </h3>
                  <p className="text-xs text-slate-500">
                    Distribuição do patrimônio bruto ativo
                  </p>
                </div>
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700">
                  {fmt(compositionTotal)}
                </span>
              </div>

              {compositionRows.length === 0 ? (
                <div className="h-64 flex items-center justify-center text-sm text-slate-400">
                  Sem valores positivos para compor o gráfico.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                  <div className="md:col-span-5 h-60 min-h-[240px] w-full min-w-0">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                      <PieChart>
                        <Pie
                          data={compositionRows}
                          dataKey="marketValue"
                          nameKey="label"
                          cx="50%"
                          cy="50%"
                          innerRadius={54}
                          outerRadius={82}
                          paddingAngle={2}
                        >
                          {compositionRows.map((entry) => (
                            <Cell key={entry.key} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(val: number) => fmt(Number(val))}
                          contentStyle={{
                            borderRadius: '10px',
                            borderColor: '#E2E8F0',
                            fontSize: '12px',
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="md:col-span-7 overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 text-left font-semibold">Categoria</th>
                          <th className="py-2 text-center font-semibold">Qtd</th>
                          <th className="py-2 text-right font-semibold">Mercado</th>
                          <th className="py-2 text-right font-semibold">Dívida</th>
                          <th className="py-2 text-right font-semibold">Líquido</th>
                          <th className="py-2 text-right font-semibold">%</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {compositionRows.map((row) => (
                          <tr key={row.key} className="hover:bg-slate-50/80">
                            <td className="py-2 pr-2">
                              <div className="flex items-center gap-2 font-medium text-slate-800">
                                <span
                                  className="h-2.5 w-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: row.color }}
                                />
                                <span className="truncate max-w-[130px]">
                                  {row.label}
                                </span>
                              </div>
                            </td>
                            <td className="py-2 text-center text-slate-500">
                              {row.countLabel}
                            </td>
                            <td className="py-2 text-right font-medium text-slate-800 whitespace-nowrap">
                              {fmt(row.marketValue)}
                            </td>
                            <td className="py-2 text-right text-rose-600 whitespace-nowrap">
                              {row.outstandingDebt > 0
                                ? fmt(row.outstandingDebt)
                                : '-'}
                            </td>
                            <td
                              className={`py-2 text-right font-semibold whitespace-nowrap ${
                                row.netEquity >= 0
                                  ? 'text-emerald-700'
                                  : 'text-rose-600'
                              }`}
                            >
                              {fmt(row.netEquity)}
                            </td>
                            <td className="py-2 text-right text-slate-600 font-semibold whitespace-nowrap">
                              {row.sharePercent.toFixed(1)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* 2) Valor de Mercado vs. Saldo Devedor vs. Patrimônio Líquido */}
            <div className="xl:col-span-6 bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 md:p-6 min-w-0">
              <div className="mb-4">
                <h3 className="text-base font-bold text-slate-900">
                  Valor de Mercado vs. Saldo Devedor vs. Patrimônio Líquido
                </h3>
                <p className="text-xs text-slate-500">
                  Comparativo por categoria de bens ativos
                </p>
              </div>

              {categoryComparisonData.length === 0 ? (
                <div className="h-64 flex items-center justify-center text-sm text-slate-400 text-center px-4">
                  Cadastre bens ou investimentos para comparar valor de mercado,
                  saldo devedor e patrimônio líquido por categoria.
                </div>
              ) : (
                <div className="h-64 min-h-[256px] w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                    <BarChart
                      data={categoryComparisonData}
                      margin={{ top: 8, right: 12, left: 4, bottom: 4 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="#E2E8F0"
                      />
                      <XAxis
                        dataKey="name"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: '#475569', fontSize: 11, fontWeight: 600 }}
                      />
                      <YAxis
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: '#64748B', fontSize: 11 }}
                        tickFormatter={(val: number) =>
                          Math.abs(val) >= 1000
                            ? `${(val / 1000).toFixed(0)}k`
                            : String(val)
                        }
                      />
                      <Tooltip
                        cursor={{ fill: '#F8FAFC' }}
                        formatter={(value: number) => fmt(Number(value))}
                        labelFormatter={(_label, payload) =>
                          payload?.[0]?.payload?.fullLabel || _label
                        }
                        contentStyle={{
                          borderRadius: '10px',
                          borderColor: '#E2E8F0',
                          fontSize: '12px',
                        }}
                      />
                      <Legend
                        iconType="circle"
                        wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }}
                      />
                      <Bar
                        dataKey="Valor de Mercado"
                        fill="#2563EB"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={24}
                      />
                      <Bar
                        dataKey="Saldo Devedor"
                        fill="#E11D48"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={24}
                      />
                      <Bar
                        dataKey="Patrimônio Líquido"
                        fill="#059669"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={24}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* Gráficos - Linha 2: Liquidez do Patrimônio + Cronograma de Passivos */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* 3) Liquidez do Patrimônio */}
            <div className="xl:col-span-5 bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 md:p-6 min-w-0 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2 mb-4">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Liquidez do Patrimônio
                    </h3>
                    <p className="text-xs text-slate-500">
                      Capacidade de conversão dos ativos em caixa
                    </p>
                  </div>
                  {includeBankAccounts && (
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200">
                      Contas em Alta Liquidez
                    </span>
                  )}
                </div>

                <div className="space-y-4">
                  {liquidityCards.map((liq) => {
                    const barColorClass =
                      liq.liquidity === 'HIGH'
                        ? 'bg-emerald-500'
                        : liq.liquidity === 'MEDIUM'
                          ? 'bg-sky-500'
                          : 'bg-slate-500';

                    return (
                      <div
                        key={liq.liquidity}
                        className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-2 py-0.5 text-[11px] font-bold rounded-full border ${liq.meta.badgeClass}`}
                            >
                              {liq.label}
                            </span>
                            <span className="text-xs text-slate-500">
                              {liq.count}{' '}
                              {liq.count === 1 ? 'bem' : 'bens'}
                              {liq.liquidity === 'HIGH' &&
                                includeBankAccounts &&
                                accounts.length > 0 &&
                                ` + ${accounts.length} ${accounts.length === 1 ? 'conta' : 'contas'}`}
                            </span>
                          </div>
                          <span className="text-sm font-bold text-slate-900">
                            {fmt(liq.combinedGross)}
                          </span>
                        </div>

                        <div className="h-2 w-full bg-slate-200/80 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${barColorClass}`}
                            style={{ width: `${liq.barShare}%` }}
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span>
                            {liq.barShare.toFixed(1)}% do patrimônio bruto
                            {liq.liquidity === 'HIGH' &&
                              includeBankAccounts &&
                              portfolio.totalBankAccountsBalance !== 0 &&
                              ` (Bens: ${fmt(liq.marketValue)} • Contas: ${fmt(liq.bankAmount)})`}
                          </span>
                          <span className="font-semibold text-slate-700">
                            Líquido: {fmt(liq.combinedNet)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 4) Cronograma de Passivos (Próximos 12 Meses) */}
            <div className="xl:col-span-7 bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 md:p-6 min-w-0">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Cronograma de Passivos (Próximos 12 Meses)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Parcelas vinculadas aos bens ativos a vencer e em atraso
                  </p>
                </div>
                {portfolio.totalOutstandingDebt > 0 && (
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200 self-start sm:self-auto">
                    Dívida Total: {fmt(portfolio.totalOutstandingDebt)}
                  </span>
                )}
              </div>

              {!hasScheduledPassives ? (
                <div className="h-64 flex flex-col items-center justify-center text-center px-4 text-slate-400">
                  <svg
                    className="w-9 h-9 mb-2 text-emerald-500/70"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={1.8}
                      d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                  <p className="text-sm font-medium text-slate-600">
                    Nenhuma parcela programada nos próximos 12 meses
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    Seus bens cadastrados estão quitados ou sem vencimentos futuros
                    neste horizonte.
                  </p>
                </div>
              ) : (
                <div className="h-64 min-h-[256px] w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                    <BarChart
                      data={portfolio.monthlySchedule}
                      margin={{ top: 8, right: 12, left: 4, bottom: 4 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="#E2E8F0"
                      />
                      <XAxis
                        dataKey="label"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: '#475569', fontSize: 11, fontWeight: 600 }}
                      />
                      <YAxis
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: '#64748B', fontSize: 11 }}
                        tickFormatter={(val: number) =>
                          Math.abs(val) >= 1000
                            ? `${(val / 1000).toFixed(0)}k`
                            : String(val)
                        }
                      />
                      <Tooltip
                        cursor={{ fill: '#F8FAFC' }}
                        formatter={(value: number, name: string) => [
                          fmt(Number(value)),
                          name,
                        ]}
                        contentStyle={{
                          borderRadius: '10px',
                          borderColor: '#E2E8F0',
                          fontSize: '12px',
                        }}
                      />
                      <Legend
                        iconType="circle"
                        wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }}
                      />
                      <Bar
                        dataKey="overdueAmount"
                        name="Vencidas"
                        stackId="debt"
                        fill="#E11D48"
                        radius={[0, 0, 0, 0]}
                        maxBarSize={28}
                      />
                      <Bar
                        dataKey="pendingAmount"
                        name="A Vencer"
                        stackId="debt"
                        fill="#D97706"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={28}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* Tabela Analítica Completa */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Detalhamento Analítico de Bens
                </h3>
                <p className="text-xs text-slate-500">
                  {filteredSummaries.length}{' '}
                  {filteredSummaries.length === 1
                    ? 'item encontrado'
                    : 'itens encontrados'}
                  {onOpenAsset
                    ? ' • Clique em uma linha para abrir os detalhes do bem'
                    : ''}
                </p>
              </div>

              {/* Filtros rápidos */}
              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  aria-label="Filtrar por categoria"
                  value={filterCategory}
                  onChange={(e) =>
                    setFilterCategory(e.target.value as AssetCategory | 'ALL')
                  }
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="ALL">Todas as Categorias</option>
                  {(Object.keys(ASSET_CATEGORY_CONFIG) as AssetCategory[]).map(
                    (cat) => (
                      <option key={cat} value={cat}>
                        {ASSET_CATEGORY_CONFIG[cat].label}
                      </option>
                    ),
                  )}
                </select>

                <select
                  aria-label="Filtrar por liquidez"
                  value={filterLiquidity}
                  onChange={(e) =>
                    setFilterLiquidity(e.target.value as AssetLiquidity | 'ALL')
                  }
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="ALL">Todas as Liquidezes</option>
                  {(['HIGH', 'MEDIUM', 'LOW'] as AssetLiquidity[]).map((liq) => (
                    <option key={liq} value={liq}>
                      {ASSET_LIQUIDITY_CONFIG[liq].label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filtrar por situação"
                  value={filterStatus}
                  onChange={(e) =>
                    setFilterStatus(e.target.value as AssetDebtStatus | 'ALL')
                  }
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="ALL">Todas as Situações</option>
                  {(
                    ['PAID_OFF', 'FINANCING', 'OVERDUE', 'SOLD'] as AssetDebtStatus[]
                  ).map((st) => (
                    <option key={st} value={st}>
                      {ASSET_DEBT_STATUS_CONFIG[st].label}
                    </option>
                  ))}
                </select>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                  >
                    Limpar filtros
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3 text-left">Patrimônio</th>
                    <th className="px-3 py-3 text-left">Categoria</th>
                    <th className="px-3 py-3 text-center">Liquidez</th>
                    <th className="px-3 py-3 text-right">Aquisição</th>
                    <th className="px-3 py-3 text-right">Valor de Mercado</th>
                    <th className="px-3 py-3 text-right">Saldo Devedor</th>
                    <th className="px-3 py-3 text-right">Patrimônio Líquido</th>
                    <th className="px-3 py-3 text-right">% do Total</th>
                    <th className="px-4 py-3 text-center">Situação</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {filteredSummaries.length === 0 ? (
                    <tr>
                      <td
                        colSpan={9}
                        className="px-4 py-10 text-center text-sm text-slate-400"
                      >
                        {assets.length === 0
                          ? 'Nenhum bem cadastrado até o momento.'
                          : 'Nenhum bem encontrado com os filtros selecionados.'}
                      </td>
                    </tr>
                  ) : (
                    filteredSummaries.map(({ asset, summary }) => {
                      const catMeta = ASSET_CATEGORY_CONFIG[asset.category];
                      const liqMeta = ASSET_LIQUIDITY_CONFIG[asset.liquidity];
                      const statusMeta =
                        ASSET_DEBT_STATUS_CONFIG[summary.effectiveStatus];
                      const sharePercent =
                        asset.status === 'ACTIVE' && shareDenominator > 0
                          ? roundMoney(
                              (summary.marketValue / shareDenominator) * 100,
                            )
                          : 0;
                      const subtitle = [asset.institution, asset.subcategory]
                        .filter(Boolean)
                        .join(' • ');

                      return (
                        <tr
                          key={asset.id}
                          onClick={() => onOpenAsset?.(asset)}
                          onKeyDown={(e) => {
                            if (
                              onOpenAsset &&
                              (e.key === 'Enter' || e.key === ' ')
                            ) {
                              e.preventDefault();
                              onOpenAsset(asset);
                            }
                          }}
                          tabIndex={onOpenAsset ? 0 : undefined}
                          className={`transition-colors ${
                            onOpenAsset
                              ? 'cursor-pointer hover:bg-slate-50 focus:bg-slate-50 focus:outline-none'
                              : 'hover:bg-slate-50/60'
                          } ${asset.status === 'SOLD' ? 'opacity-75' : ''}`}
                        >
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              <span
                                className="h-3 w-3 rounded-full shrink-0 border border-black/10"
                                style={{
                                  backgroundColor:
                                    asset.color || catMeta.defaultColor,
                                }}
                              />
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900 truncate max-w-[220px]">
                                  {asset.name}
                                </p>
                                {subtitle && (
                                  <p className="text-xs text-slate-500 truncate max-w-[220px]">
                                    {subtitle}
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>

                          <td className="px-3 py-3 text-xs font-medium text-slate-700 whitespace-nowrap">
                            {catMeta.label}
                          </td>

                          <td className="px-3 py-3 text-center whitespace-nowrap">
                            <span
                              className={`inline-flex px-2 py-0.5 text-[11px] font-semibold rounded-full border ${liqMeta.badgeClass}`}
                            >
                              {liqMeta.label.replace(' Liquidez', '')}
                            </span>
                          </td>

                          <td className="px-3 py-3 text-right whitespace-nowrap">
                            {summary.acquisitionValue !== undefined ? (
                              <div>
                                <p className="text-xs font-medium text-slate-700">
                                  {fmt(summary.acquisitionValue)}
                                </p>
                                {asset.acquisitionDate && (
                                  <p className="text-[11px] text-slate-400">
                                    {formatAssetDateBR(asset.acquisitionDate)}
                                  </p>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">-</span>
                            )}
                          </td>

                          <td className="px-3 py-3 text-right whitespace-nowrap">
                            <p className="font-semibold text-slate-900">
                              {fmt(summary.marketValue)}
                            </p>
                            {summary.appreciationPercent !== undefined && (
                              <p
                                className={`text-[11px] font-semibold ${
                                  summary.appreciationPercent >= 0
                                    ? 'text-emerald-600'
                                    : 'text-rose-600'
                                }`}
                              >
                                {summary.appreciationPercent >= 0 ? '+' : ''}
                                {summary.appreciationPercent.toFixed(1)}%
                              </p>
                            )}
                          </td>

                          <td className="px-3 py-3 text-right whitespace-nowrap">
                            <p
                              className={`font-semibold ${
                                summary.outstandingDebt > 0
                                  ? 'text-rose-600'
                                  : 'text-slate-500'
                              }`}
                            >
                              {fmt(summary.outstandingDebt)}
                            </p>
                            {summary.overdueAmount > 0 && (
                              <p className="text-[11px] font-semibold text-rose-600">
                                Atraso: {fmt(summary.overdueAmount)}
                              </p>
                            )}
                          </td>

                          <td className="px-3 py-3 text-right whitespace-nowrap">
                            <span
                              className={`font-bold ${
                                summary.netEquity >= 0
                                  ? 'text-emerald-700'
                                  : 'text-rose-600'
                              }`}
                            >
                              {fmt(summary.netEquity)}
                            </span>
                          </td>

                          <td className="px-3 py-3 text-right text-xs font-semibold text-slate-600 whitespace-nowrap">
                            {sharePercent.toFixed(1)}%
                          </td>

                          <td className="px-4 py-3 text-center whitespace-nowrap">
                            <div className="inline-flex flex-col items-center gap-0.5">
                              <span
                                className={`inline-flex px-2 py-0.5 text-[11px] font-semibold rounded-full border ${statusMeta.badgeClass}`}
                              >
                                {statusMeta.label}
                              </span>
                              {summary.totalInstallmentsCount > 0 && (
                                <span className="text-[11px] text-slate-500">
                                  {summary.paidInstallmentsCount}/
                                  {summary.totalInstallmentsCount} parcelas
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>

                {filteredSummaries.length > 0 && (
                  <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-bold text-slate-900">
                    <tr>
                      <td className="px-4 py-3 text-xs uppercase tracking-wider text-slate-600">
                        Totais ({filteredSummaries.length}{' '}
                        {filteredSummaries.length === 1 ? 'item' : 'itens'})
                      </td>
                      <td className="px-3 py-3" />
                      <td className="px-3 py-3" />
                      <td className="px-3 py-3 text-right whitespace-nowrap text-xs">
                        {fmt(tableTotals.acquisition)}
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        {fmt(tableTotals.marketValue)}
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap text-rose-600">
                        {fmt(tableTotals.outstandingDebt)}
                      </td>
                      <td
                        className={`px-3 py-3 text-right whitespace-nowrap ${
                          tableTotals.netEquity >= 0
                            ? 'text-emerald-700'
                            : 'text-rose-600'
                        }`}
                      >
                        {fmt(tableTotals.netEquity)}
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap text-xs text-slate-600">
                        {tableTotals.sharePercent.toFixed(1)}%
                      </td>
                      <td className="px-4 py-3" />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
