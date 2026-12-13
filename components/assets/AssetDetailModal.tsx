import React, { useEffect, useMemo, useState } from 'react';
import { NumericFormat } from 'react-number-format';
import {
  Account,
  Asset,
  AssetCalculatedSummary,
  AssetInstallmentItem,
  Category,
} from '../../types';
import {
  ASSET_CATEGORY_CONFIG,
  ASSET_DEBT_STATUS_CONFIG,
  ASSET_LIQUIDITY_CONFIG,
  ASSET_PAYMENT_KIND_LABELS,
  formatAssetCurrency,
  formatAssetDateBR,
  roundMoney,
} from '../../services/assetCalculator';
import { AssetCategoryIcon } from './AssetFormModal';
import { getTodayISODate } from './AssetFuturePaymentsModal';

export interface AssetDetailModalProps {
  isOpen: boolean;
  asset: Asset | null;
  summary: AssetCalculatedSummary | null;
  accounts: Account[];
  categories: Category[];
  currency?: string;
  initialShowValuationForm?: boolean;
  onClose: () => void;
  onRecordValuation: (
    assetId: string,
    marketValue: number,
    valuationDate: string,
    notes?: string,
  ) => Promise<void>;
  onOpenAddPayments: (asset: Asset) => void;
  onEditAsset: (asset: Asset) => void;
  onDeleteAsset: (asset: Asset) => void;
  onNavigateToTransactions: (
    start: string,
    end: string,
    highlightId?: string,
  ) => void;
}

type InstallmentFilter = 'ALL' | 'PENDING' | 'PAID' | 'OVERDUE';

const INSTALLMENT_STATUS_BADGE: Record<
  AssetInstallmentItem['status'],
  { label: string; className: string }
> = {
  PAID: {
    label: 'Pago',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  PARTIAL: {
    label: 'Parcial',
    className: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  PENDING: {
    label: 'Pendente',
    className: 'bg-amber-50 text-amber-700 border-amber-200',
  },
  OVERDUE: {
    label: 'Vencida',
    className: 'bg-rose-50 text-rose-700 border-rose-200',
  },
};

const getMonthBoundsFromISO = (
  isoDate: string,
): { monthStart: string; monthEnd: string } => {
  const clean = (isoDate || getTodayISODate()).split('T')[0];
  const [yStr, mStr] = clean.split('-');
  const year = Number(yStr) || new Date().getFullYear();
  const month = Math.min(12, Math.max(1, Number(mStr) || 1));
  const lastDay = new Date(year, month, 0).getDate();
  const monthPad = String(month).padStart(2, '0');
  const yearPad = String(year).padStart(4, '0');
  return {
    monthStart: `${yearPad}-${monthPad}-01`,
    monthEnd: `${yearPad}-${monthPad}-${String(lastDay).padStart(2, '0')}`,
  };
};

export const AssetDetailModal: React.FC<AssetDetailModalProps> = ({
  isOpen,
  asset,
  summary,
  accounts,
  categories,
  currency = 'BRL',
  initialShowValuationForm = false,
  onClose,
  onRecordValuation,
  onOpenAddPayments,
  onEditAsset,
  onDeleteAsset,
  onNavigateToTransactions,
}) => {
  const [installmentFilter, setInstallmentFilter] = useState<InstallmentFilter>('ALL');
  const [showValuationForm, setShowValuationForm] = useState(false);
  const [newMarketValue, setNewMarketValue] = useState<number | undefined>(undefined);
  const [valuationDate, setValuationDate] = useState(getTodayISODate());
  const [valuationNotes, setValuationNotes] = useState('');
  const [savingValuation, setSavingValuation] = useState(false);
  const [valuationError, setValuationError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !asset) return;
    setInstallmentFilter('ALL');
    setShowValuationForm(initialShowValuationForm);
    setNewMarketValue(asset.marketValue);
    setValuationDate(getTodayISODate());
    setValuationNotes('');
    setValuationError(null);
    setSavingValuation(false);
  }, [isOpen, asset?.id, initialShowValuationForm]);

  const accountNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of accounts) map.set(acc.id, acc.name);
    return map;
  }, [accounts]);

  const categoryNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of categories) map.set(cat.id, cat.name);
    return map;
  }, [categories]);

  const filteredInstallments = useMemo(() => {
    const list = summary?.installments || [];
    if (installmentFilter === 'PAID') {
      return list.filter((item) => item.status === 'PAID');
    }
    if (installmentFilter === 'OVERDUE') {
      return list.filter((item) => item.isOverdue);
    }
    if (installmentFilter === 'PENDING') {
      return list.filter((item) => item.remainingAmount > 0.01);
    }
    return list;
  }, [summary, installmentFilter]);

  const valuationHistory = useMemo(() => {
    const raw = [...(asset?.valuations || [])].sort((a, b) => {
      const dateCmp = a.valuationDate.localeCompare(b.valuationDate);
      if (dateCmp !== 0) return dateCmp;
      return a.createdAt.localeCompare(b.createdAt);
    });

    const withDelta = raw.map((val, idx) => {
      const prev = idx > 0 ? raw[idx - 1] : null;
      const diffAmount = prev
        ? roundMoney(val.marketValue - prev.marketValue)
        : undefined;
      const diffPercent =
        prev && prev.marketValue > 0
          ? roundMoney(((val.marketValue - prev.marketValue) / prev.marketValue) * 100)
          : undefined;
      return {
        ...val,
        diffAmount,
        diffPercent,
      };
    });

    return withDelta.reverse();
  }, [asset?.valuations]);

  if (!isOpen || !asset || !summary) return null;

  const catMeta = ASSET_CATEGORY_CONFIG[asset.category];
  const liqMeta = ASSET_LIQUIDITY_CONFIG[asset.liquidity];
  const statusMeta = ASSET_DEBT_STATUS_CONFIG[summary.effectiveStatus];
  const accentColor = asset.color || catMeta.defaultColor;

  const openCount = summary.installments.filter((i) => i.remainingAmount > 0.01).length;

  const handleSaveValuation = async (e: React.FormEvent) => {
    e.preventDefault();
    setValuationError(null);

    if (newMarketValue === undefined || !Number.isFinite(newMarketValue) || newMarketValue < 0) {
      setValuationError('Informe um valor de mercado válido.');
      return;
    }
    if (!valuationDate) {
      setValuationError('Informe a data da avaliação.');
      return;
    }

    setSavingValuation(true);
    try {
      await onRecordValuation(
        asset.id,
        roundMoney(newMarketValue),
        valuationDate,
        valuationNotes.trim() || undefined,
      );
      setShowValuationForm(false);
      setValuationNotes('');
    } catch (err: any) {
      setValuationError(err?.message || 'Erro ao registrar avaliação de mercado.');
    } finally {
      setSavingValuation(false);
    }
  };

  const handleSettleInTransactions = (item: AssetInstallmentItem) => {
    const { monthStart, monthEnd } = getMonthBoundsFromISO(item.transaction.date);
    onClose();
    onNavigateToTransactions(monthStart, monthEnd, item.transaction.id);
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92vh] overflow-y-auto border border-gray-100">
        {/* Cabeçalho */}
        <div className="sticky top-0 z-10 bg-white px-6 py-4 border-b border-gray-100 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              className="w-11 h-11 rounded-xl flex items-center justify-center text-white shrink-0 shadow-sm"
              style={{ backgroundColor: accentColor }}
            >
              <AssetCategoryIcon category={asset.category} className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-gray-900 truncate">
                  {asset.name}
                </h2>
                <span
                  className={`px-2.5 py-0.5 text-xs font-bold rounded-full border ${statusMeta.badgeClass}`}
                >
                  {statusMeta.label}
                </span>
                <span
                  className={`px-2.5 py-0.5 text-xs font-semibold rounded-full border ${liqMeta.badgeClass}`}
                >
                  {liqMeta.label}
                </span>
                <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                  {catMeta.label}
                </span>
              </div>
              <p className="text-xs text-gray-500 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                {asset.subcategory && <span>{asset.subcategory}</span>}
                {asset.institution && (
                  <span>
                    {asset.subcategory ? '· ' : ''}
                    {asset.institution}
                  </span>
                )}
                {asset.locationOrIdentifier && (
                  <span>
                    {asset.subcategory || asset.institution ? '· ' : ''}
                    {asset.locationOrIdentifier}
                  </span>
                )}
                {asset.financingLabel && (
                  <span className="text-sky-700 font-medium">
                    · {asset.financingLabel}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => {
                setNewMarketValue(asset.marketValue);
                setValuationDate(getTodayISODate());
                setValuationError(null);
                setShowValuationForm((prev) => !prev);
              }}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors"
            >
              Atualizar Valor de Mercado
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAddPayments(asset);
              }}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 transition-colors"
            >
              Adicionar Pagamentos
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onEditAsset(asset);
              }}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 transition-colors"
            >
              Editar
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onDeleteAsset(asset);
              }}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 transition-colors"
            >
              Excluir
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-xl transition-colors"
              aria-label="Fechar"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {/* 4 Mini-cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="p-4 rounded-xl border border-gray-200 bg-white">
              <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                Valor de Mercado
              </p>
              <p className="text-xl font-bold text-gray-900 mt-1">
                {formatAssetCurrency(summary.marketValue, currency)}
              </p>
              <p className="text-[11px] text-gray-400 mt-0.5">
                Última avaliação: {formatAssetDateBR(asset.lastValuationDate)}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-gray-200 bg-white">
              <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                Saldo Devedor
              </p>
              <p
                className={`text-xl font-bold mt-1 ${
                  summary.outstandingDebt > 0 ? 'text-rose-600' : 'text-emerald-700'
                }`}
              >
                {formatAssetCurrency(summary.outstandingDebt, currency)}
              </p>
              <p className="text-[11px] text-gray-400 mt-0.5">
                {summary.overdueAmount > 0
                  ? `${formatAssetCurrency(summary.overdueAmount, currency)} em atraso`
                  : openCount > 0
                    ? `${openCount} ${openCount === 1 ? 'parcela em aberto' : 'parcelas em aberto'}`
                    : 'Sem obrigações pendentes'}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/50">
              <p className="text-[11px] font-semibold text-emerald-800 uppercase tracking-wider">
                Patrimônio Líquido
              </p>
              <p
                className={`text-xl font-bold mt-1 ${
                  summary.netEquity >= 0 ? 'text-emerald-800' : 'text-rose-700'
                }`}
              >
                {formatAssetCurrency(summary.netEquity, currency)}
              </p>
              <p className="text-[11px] text-emerald-700/80 mt-0.5">
                Valor de mercado menos saldo devedor
              </p>
            </div>

            <div className="p-4 rounded-xl border border-gray-200 bg-white">
              <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                Valorização vs Aquisição
              </p>
              {summary.appreciationAmount !== undefined ? (
                <>
                  <p
                    className={`text-xl font-bold mt-1 ${
                      summary.appreciationAmount >= 0
                        ? 'text-teal-700'
                        : 'text-rose-600'
                    }`}
                  >
                    {summary.appreciationAmount >= 0 ? '+' : ''}
                    {formatAssetCurrency(summary.appreciationAmount, currency)}
                  </p>
                  <p className="text-[11px] text-gray-500 mt-0.5">
                    {summary.appreciationPercent !== undefined
                      ? `${summary.appreciationPercent >= 0 ? '+' : ''}${summary.appreciationPercent.toFixed(1)}% · `
                      : ''}
                    Aquisição: {formatAssetCurrency(summary.acquisitionValue || 0, currency)}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-base font-semibold text-gray-400 mt-1.5">
                    Não informada
                  </p>
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    {asset.acquisitionDate
                      ? `Adquirido em ${formatAssetDateBR(asset.acquisitionDate)}`
                      : 'Sem valor de aquisição cadastrado'}
                  </p>
                </>
              )}
            </div>
          </div>

          {/* Formulário Inline Expansível: Atualizar Valor de Mercado */}
          {showValuationForm && (
            <form
              onSubmit={handleSaveValuation}
              className="p-4 rounded-2xl border border-emerald-200 bg-emerald-50/50 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-emerald-950">
                    Registrar Nova Avaliação de Mercado
                  </h3>
                  <p className="text-xs text-emerald-800/80">
                    O histórico anterior é preservado para acompanhar a evolução patrimonial
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowValuationForm(false)}
                  className="text-xs font-semibold text-gray-600 hover:text-gray-900 px-2.5 py-1 rounded-lg hover:bg-white"
                >
                  Fechar
                </button>
              </div>

              {valuationError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                  {valuationError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-4">
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Novo Valor de Mercado *
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-gray-500">
                      R$
                    </span>
                    <NumericFormat
                      required
                      value={newMarketValue === undefined ? '' : newMarketValue}
                      onValueChange={(values) => setNewMarketValue(values.floatValue)}
                      thousandSeparator="."
                      decimalSeparator=","
                      decimalScale={2}
                      fixedDecimalScale
                      allowNegative={false}
                      placeholder="0,00"
                      className="w-full pl-9 pr-3 py-2 text-sm font-bold bg-white border border-gray-200 rounded-xl focus:border-emerald-500 outline-none"
                    />
                  </div>
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Data da Avaliação *
                  </label>
                  <input
                    type="date"
                    required
                    value={valuationDate}
                    onChange={(e) => setValuationDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-gray-200 rounded-xl focus:border-emerald-500 outline-none"
                  />
                </div>

                <div className="sm:col-span-5">
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Observação / Fonte (Opcional)
                  </label>
                  <input
                    type="text"
                    value={valuationNotes}
                    onChange={(e) => setValuationNotes(e.target.value)}
                    placeholder="Ex: Tabela FIPE, Avaliação imobiliária, Extrato corretora"
                    className="w-full px-3 py-2 text-sm bg-white border border-gray-200 rounded-xl focus:border-emerald-500 outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowValuationForm(false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold text-gray-700 bg-white border border-gray-200 hover:bg-gray-100"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingValuation}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60"
                >
                  {savingValuation ? 'Salvando...' : 'Salvar Avaliação'}
                </button>
              </div>
            </form>
          )}

          {/* Observações / Venda */}
          {(asset.notes || asset.status === 'SOLD') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {asset.status === 'SOLD' && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  <span className="font-bold uppercase block mb-1">
                    Registro de Venda / Alienação
                  </span>
                  Data: <strong>{formatAssetDateBR(asset.soldDate)}</strong>
                  {asset.soldValue !== undefined && (
                    <>
                      {' '}
                      · Valor da venda:{' '}
                      <strong>{formatAssetCurrency(asset.soldValue, currency)}</strong>
                    </>
                  )}
                </div>
              )}
              {asset.notes && (
                <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-200 text-xs text-gray-700">
                  <span className="font-semibold text-gray-500 uppercase block mb-1">
                    Observações
                  </span>
                  {asset.notes}
                </div>
              )}
            </div>
          )}

          {/* Seção: Pagamentos Vinculados / Parcelas */}
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-gray-900">
                  Pagamentos Vinculados / Parcelas ({summary.totalInstallmentsCount})
                </h3>
                <p className="text-xs text-gray-500">
                  Acompanhamento de parcelas mensais, entradas e pagamentos extras ligados a
                  este patrimônio
                </p>
              </div>

              <div className="inline-flex rounded-xl bg-gray-100 p-1 gap-1 flex-wrap">
                {(
                  [
                    {
                      id: 'ALL',
                      label: `Todas (${summary.totalInstallmentsCount})`,
                    },
                    { id: 'PENDING', label: `Pendentes (${openCount})` },
                    {
                      id: 'PAID',
                      label: `Pagas (${summary.paidInstallmentsCount})`,
                    },
                    {
                      id: 'OVERDUE',
                      label: `Vencidas (${summary.overdueInstallmentsCount})`,
                    },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setInstallmentFilter(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      installmentFilter === tab.id
                        ? 'bg-white text-gray-900 shadow-sm'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {summary.totalInstallmentsCount > 0 && (
              <div className="p-4 rounded-xl bg-gray-50 border border-gray-200/80 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-gray-600">
                    Progresso de Quitação das Parcelas
                  </span>
                  <span className="font-bold text-gray-900">
                    {summary.paidOffPercent.toFixed(0)}% pago ({summary.paidInstallmentsCount}
                    /{summary.totalInstallmentsCount} quitadas)
                  </span>
                </div>
                <div className="w-full h-2.5 bg-gray-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                    style={{ width: `${summary.paidOffPercent}%` }}
                  />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
                  <div>
                    <span className="text-gray-500 block">Programado</span>
                    <strong className="text-gray-900">
                      {formatAssetCurrency(summary.totalScheduled, currency)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-gray-500 block">Pago</span>
                    <strong className="text-emerald-700">
                      {formatAssetCurrency(summary.totalPaid, currency)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-gray-500 block">Saldo Devedor</span>
                    <strong className="text-rose-600">
                      {formatAssetCurrency(summary.outstandingDebt, currency)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-gray-500 block">Em Atraso</span>
                    <strong
                      className={
                        summary.overdueAmount > 0 ? 'text-rose-700' : 'text-gray-700'
                      }
                    >
                      {formatAssetCurrency(summary.overdueAmount, currency)}
                    </strong>
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900">
              <svg
                className="w-4 h-4 text-sky-600 shrink-0 mt-0.5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
              <span>
                Para dar baixa no pagamento, clique em{' '}
                <strong>&apos;Baixar em Lançamentos&apos;</strong> na parcela desejada. A
                baixa atualiza automaticamente o saldo devedor deste patrimônio.
              </span>
            </div>

            {filteredInstallments.length === 0 ? (
              <div className="p-8 rounded-2xl border border-dashed border-gray-200 text-center space-y-2">
                <p className="text-sm font-semibold text-gray-700">
                  {summary.totalInstallmentsCount === 0
                    ? 'Nenhum pagamento vinculado a este patrimônio'
                    : 'Nenhuma parcela encontrada neste filtro'}
                </p>
                {summary.totalInstallmentsCount === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAddPayments(asset);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-colors"
                  >
                    + Adicionar Pagamentos Futuros
                  </button>
                )}
              </div>
            ) : (
              <div className="border border-gray-200 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-gray-50 border-b border-gray-200 text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                        <th className="py-3 px-4">Descrição</th>
                        <th className="py-3 px-3">Tipo</th>
                        <th className="py-3 px-3 text-center">Vencimento</th>
                        <th className="py-3 px-3 text-right">Previsto</th>
                        <th className="py-3 px-3 text-right">Pago</th>
                        <th className="py-3 px-3 text-right">Restante</th>
                        <th className="py-3 px-3 text-center">Status</th>
                        <th className="py-3 px-4 text-right">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-xs">
                      {filteredInstallments.map((item) => {
                        const tx = item.transaction;
                        const badge = INSTALLMENT_STATUS_BADGE[item.status];
                        const kindLabel =
                          ASSET_PAYMENT_KIND_LABELS[tx.assetPaymentKind || 'INSTALLMENT'];
                        const accName = tx.accountId
                          ? accountNameById.get(tx.accountId)
                          : undefined;
                        const catName = tx.categoryId
                          ? categoryNameById.get(tx.categoryId)
                          : undefined;

                        return (
                          <tr key={tx.id} className="hover:bg-gray-50/70 transition-colors">
                            <td className="py-3 px-4">
                              <p className="font-semibold text-gray-900">
                                {tx.description}
                              </p>
                              {(accName || catName) && (
                                <p className="text-[11px] text-gray-400 mt-0.5">
                                  {[catName, accName].filter(Boolean).join(' · ')}
                                </p>
                              )}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap text-gray-600">
                              {kindLabel}
                            </td>
                            <td className="py-3 px-3 text-center whitespace-nowrap">
                              <span className="font-medium text-gray-800">
                                {formatAssetDateBR(tx.date)}
                              </span>
                              {item.isOverdue && (
                                <span className="block text-[10px] font-semibold text-rose-600">
                                  {item.daysOverdue}d em atraso
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right whitespace-nowrap font-medium text-gray-800">
                              {formatAssetCurrency(item.plannedAmount, currency)}
                            </td>
                            <td className="py-3 px-3 text-right whitespace-nowrap font-medium text-emerald-700">
                              {formatAssetCurrency(item.paidAmount, currency)}
                            </td>
                            <td className="py-3 px-3 text-right whitespace-nowrap font-bold text-gray-900">
                              {formatAssetCurrency(item.remainingAmount, currency)}
                            </td>
                            <td className="py-3 px-3 text-center whitespace-nowrap">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold border ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              {item.remainingAmount > 0.01 ? (
                                <button
                                  type="button"
                                  onClick={() => handleSettleInTransactions(item)}
                                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-colors"
                                >
                                  Baixar em Lançamentos
                                </button>
                              ) : (
                                <span className="text-[11px] text-gray-400">
                                  Quitada
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Seção: Histórico de Avaliações de Mercado */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-gray-900">
              Histórico de Avaliações de Mercado ({valuationHistory.length})
            </h3>

            {valuationHistory.length === 0 ? (
              <p className="text-xs text-gray-400">
                Nenhuma avaliação registrada além do valor atual.
              </p>
            ) : (
              <div className="border border-gray-200 rounded-2xl overflow-hidden">
                <div className="divide-y divide-gray-100">
                  {valuationHistory.map((val) => (
                    <div
                      key={val.id}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs bg-white hover:bg-gray-50/60"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-gray-900">
                            {formatAssetDateBR(val.valuationDate)}
                          </span>
                          {val.notes && (
                            <span className="text-gray-500 truncate">· {val.notes}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        {val.diffAmount !== undefined && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                              val.diffAmount >= 0
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            {val.diffAmount >= 0 ? '+' : ''}
                            {formatAssetCurrency(val.diffAmount, currency)}
                            {val.diffPercent !== undefined
                              ? ` (${val.diffPercent >= 0 ? '+' : ''}${val.diffPercent.toFixed(1)}%)`
                              : ''}
                          </span>
                        )}
                        <span className="text-sm font-bold text-gray-900">
                          {formatAssetCurrency(val.marketValue, currency)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
