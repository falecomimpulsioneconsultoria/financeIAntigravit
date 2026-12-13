import React, { useEffect, useState } from 'react';
import { NumericFormat } from 'react-number-format';
import {
  Account,
  Asset,
  AssetCategory,
  AssetLiquidity,
  AssetStatus,
  Category,
  Contact,
  CreateAssetPayload,
  PaymentMethod,
} from '../../types';
import {
  ASSET_CATEGORY_CONFIG,
  ASSET_LIQUIDITY_CONFIG,
  formatAssetCurrency,
  roundMoney,
} from '../../services/assetCalculator';
import {
  AssetPaymentScheduleEditor,
  AssetPaymentScheduleValue,
  buildPayloadsFromScheduleValue,
  createInitialScheduleValue,
  getTodayISODate,
} from './AssetFuturePaymentsModal';

export interface AssetColorOption {
  name: string;
  hex: string;
}

export const ASSET_COLOR_OPTIONS: AssetColorOption[] = [
  { name: 'Teal Escuro', hex: '#0F766E' },
  { name: 'Teal', hex: '#0D9488' },
  { name: 'Esmeralda', hex: '#059669' },
  { name: 'Azul Royal', hex: '#2563EB' },
  { name: 'Azul Sky', hex: '#0284C7' },
  { name: 'Azul Marinho', hex: '#1E3A8A' },
  { name: 'Âmbar', hex: '#D97706' },
  { name: 'Rose', hex: '#E11D48' },
  { name: 'Slate', hex: '#475569' },
  { name: 'Obsidian', hex: '#0F172A' },
];

export const AssetCategoryIcon: React.FC<{
  category: AssetCategory;
  className?: string;
}> = ({ category, className = 'w-5 h-5' }) => {
  switch (category) {
    case 'REAL_ESTATE':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.8}
            d="M3 10.5L12 3l9 7.5M5 9.5V20a1 1 0 001 1h4v-5a2 2 0 014 0v5h4a1 1 0 001-1V9.5"
          />
        </svg>
      );
    case 'VEHICLE':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.8}
            d="M5 13l1.5-4.5A2 2 0 018.4 7h7.2a2 2 0 011.9 1.5L19 13m-14 0h14m-14 0v4a1 1 0 001 1h1a1 1 0 001-1v-1h8v1a1 1 0 001 1h1a1 1 0 001-1v-4M7.5 15.5h.01M16.5 15.5h.01"
          />
        </svg>
      );
    case 'INVESTMENT':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.8}
            d="M3 17l6-6 4 4 8-8m0 0h-5m5 0v5"
          />
        </svg>
      );
    case 'CRYPTO_CURRENCY':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.8}
            d="M12 8c-2.21 0-4 .895-4 2s1.79 2 4 2 4 .895 4 2-1.79 2-4 2m0-6V6m0 10v2m9-6a9 9 0 11-18 0 9 9 0 0118 0z"
          />
        </svg>
      );
    case 'BUSINESS_EQUITY':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.8}
            d="M3 21h18M5 21V7a2 2 0 012-2h4a2 2 0 012 2v14m0-10h4a2 2 0 012 2v10M8 9h2m-2 4h2m5 0h2"
          />
        </svg>
      );
    case 'EQUIPMENT_GOODS':
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.8}
            d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"
          />
        </svg>
      );
    case 'RIGHTS_OTHER':
    default:
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.8}
            d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
          />
        </svg>
      );
  }
};

export interface AssetFormModalProps {
  isOpen: boolean;
  initialAsset?: Asset | null;
  accounts: Account[];
  categories: Category[];
  paymentMethods: PaymentMethod[];
  contacts: Contact[];
  currency?: string;
  onClose: () => void;
  onCreate: (payload: CreateAssetPayload) => Promise<void>;
  onUpdate: (asset: Asset) => Promise<void>;
  onOpenAddFuturePayments?: (asset: Asset) => void;
}

const ALL_CATEGORIES = Object.keys(ASSET_CATEGORY_CONFIG) as AssetCategory[];
const ALL_LIQUIDITIES: AssetLiquidity[] = ['HIGH', 'MEDIUM', 'LOW'];

export const AssetFormModal: React.FC<AssetFormModalProps> = ({
  isOpen,
  initialAsset,
  accounts,
  categories,
  paymentMethods,
  contacts,
  currency = 'BRL',
  onClose,
  onCreate,
  onUpdate,
  onOpenAddFuturePayments,
}) => {
  const isEditing = Boolean(initialAsset);

  const [name, setName] = useState('');
  const [category, setCategory] = useState<AssetCategory>('REAL_ESTATE');
  const [subcategory, setSubcategory] = useState('');
  const [liquidity, setLiquidity] = useState<AssetLiquidity>('LOW');
  const [color, setColor] = useState<string>(ASSET_CATEGORY_CONFIG.REAL_ESTATE.defaultColor);
  const [institution, setInstitution] = useState('');
  const [locationOrIdentifier, setLocationOrIdentifier] = useState('');

  const [marketValue, setMarketValue] = useState<number | undefined>(undefined);
  const [lastValuationDate, setLastValuationDate] = useState(getTodayISODate());
  const [acquisitionValue, setAcquisitionValue] = useState<number | undefined>(undefined);
  const [acquisitionDate, setAcquisitionDate] = useState('');
  const [status, setStatus] = useState<AssetStatus>('ACTIVE');
  const [soldDate, setSoldDate] = useState('');
  const [soldValue, setSoldValue] = useState<number | undefined>(undefined);
  const [notes, setNotes] = useState('');

  const [isPaidOff, setIsPaidOff] = useState(true);
  const [financingLabel, setFinancingLabel] = useState('');
  const [scheduleValue, setScheduleValue] = useState<AssetPaymentScheduleValue>(() =>
    createInitialScheduleValue(accounts, '', true),
  );

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    if (initialAsset) {
      setName(initialAsset.name || '');
      setCategory(initialAsset.category || 'RIGHTS_OTHER');
      setSubcategory(initialAsset.subcategory || '');
      setLiquidity(initialAsset.liquidity || 'LOW');
      setColor(
        initialAsset.color ||
          ASSET_CATEGORY_CONFIG[initialAsset.category || 'RIGHTS_OTHER'].defaultColor,
      );
      setInstitution(initialAsset.institution || '');
      setLocationOrIdentifier(initialAsset.locationOrIdentifier || '');
      setMarketValue(initialAsset.marketValue);
      setLastValuationDate(initialAsset.lastValuationDate || getTodayISODate());
      setAcquisitionValue(initialAsset.acquisitionValue);
      setAcquisitionDate(initialAsset.acquisitionDate || '');
      setStatus(initialAsset.status || 'ACTIVE');
      setSoldDate(initialAsset.soldDate || '');
      setSoldValue(initialAsset.soldValue);
      setNotes(initialAsset.notes || '');
      setIsPaidOff(initialAsset.isPaidOff ?? true);
      setFinancingLabel(initialAsset.financingLabel || '');
    } else {
      const defaultCat: AssetCategory = 'REAL_ESTATE';
      const meta = ASSET_CATEGORY_CONFIG[defaultCat];
      setName('');
      setCategory(defaultCat);
      setSubcategory('');
      setLiquidity(meta.defaultLiquidity);
      setColor(meta.defaultColor);
      setInstitution('');
      setLocationOrIdentifier('');
      setMarketValue(undefined);
      setLastValuationDate(getTodayISODate());
      setAcquisitionValue(undefined);
      setAcquisitionDate('');
      setStatus('ACTIVE');
      setSoldDate('');
      setSoldValue(undefined);
      setNotes('');
      setIsPaidOff(true);
      setFinancingLabel('');
      setScheduleValue(createInitialScheduleValue(accounts, '', true));
    }

    setError(null);
    setSubmitting(false);
  }, [isOpen, initialAsset, accounts]);

  if (!isOpen) return null;

  const handleSelectCategory = (nextCat: AssetCategory) => {
    const prevMeta = ASSET_CATEGORY_CONFIG[category];
    const nextMeta = ASSET_CATEGORY_CONFIG[nextCat];
    setCategory(nextCat);
    setLiquidity(nextMeta.defaultLiquidity);
    if (!isEditing || color.toLowerCase() === prevMeta.defaultColor.toLowerCase()) {
      setColor(nextMeta.defaultColor);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('Informe o nome do patrimônio.');
      return;
    }

    if (marketValue === undefined || !Number.isFinite(marketValue) || marketValue < 0) {
      setError('Informe o valor de mercado atual do patrimônio.');
      return;
    }

    if (!isEditing && marketValue <= 0 && status === 'ACTIVE') {
      setError('Informe um valor de mercado atual maior que zero.');
      return;
    }

    if (isEditing && status === 'SOLD' && soldValue !== undefined && soldValue < 0) {
      setError('O valor de venda não pode ser negativo.');
      return;
    }

    if (isEditing && initialAsset) {
      setSubmitting(true);
      try {
        await onUpdate({
          ...initialAsset,
          name: name.trim(),
          category,
          subcategory: subcategory.trim() || undefined,
          liquidity,
          status,
          acquisitionDate: acquisitionDate || undefined,
          acquisitionValue:
            acquisitionValue !== undefined ? roundMoney(acquisitionValue) : undefined,
          marketValue: roundMoney(marketValue),
          lastValuationDate: lastValuationDate || getTodayISODate(),
          isPaidOff,
          financingLabel: financingLabel.trim() || undefined,
          institution: institution.trim() || undefined,
          locationOrIdentifier: locationOrIdentifier.trim() || undefined,
          color,
          notes: notes.trim() || undefined,
          soldDate: status === 'SOLD' ? soldDate || undefined : undefined,
          soldValue:
            status === 'SOLD' && soldValue !== undefined
              ? roundMoney(soldValue)
              : undefined,
        });
        onClose();
      } catch (err: any) {
        setError(err?.message || 'Erro ao atualizar patrimônio.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Criação de novo patrimônio
    let installmentPlan = undefined;
    let customPayments = undefined;

    if (!isPaidOff) {
      const built = buildPayloadsFromScheduleValue(name.trim(), scheduleValue);
      if (built.error) {
        setError(built.error);
        return;
      }
      installmentPlan = built.installmentPlan;
      customPayments = built.customPayments;
    }

    setSubmitting(true);
    try {
      await onCreate({
        name: name.trim(),
        category,
        subcategory: subcategory.trim() || undefined,
        liquidity,
        status: 'ACTIVE',
        acquisitionDate: acquisitionDate || undefined,
        acquisitionValue:
          acquisitionValue !== undefined ? roundMoney(acquisitionValue) : undefined,
        marketValue: roundMoney(marketValue),
        lastValuationDate: lastValuationDate || getTodayISODate(),
        isPaidOff,
        financingLabel: !isPaidOff
          ? scheduleValue.financingLabel.trim() || undefined
          : undefined,
        institution: institution.trim() || undefined,
        locationOrIdentifier: locationOrIdentifier.trim() || undefined,
        color,
        notes: notes.trim() || undefined,
        installmentPlan,
        customPayments,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Erro ao cadastrar patrimônio.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] overflow-y-auto border border-gray-100">
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white px-6 py-4 border-b border-gray-100 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0 shadow-sm"
              style={{ backgroundColor: color }}
            >
              <AssetCategoryIcon category={category} className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-gray-900 truncate">
                {isEditing ? 'Editar Patrimônio' : 'Novo Patrimônio'}
              </h2>
              <p className="text-xs text-gray-500 truncate">
                {isEditing
                  ? 'Atualize identificação, avaliação, status e dados de financiamento'
                  : 'Cadastre bens, investimentos ou direitos e vincule pagamentos futuros'}
              </p>
            </div>
          </div>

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

        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm font-medium">
              {error}
            </div>
          )}

          {/* SEÇÃO 1 — IDENTIFICAÇÃO */}
          <div className="space-y-4">
            <div className="flex items-center gap-2 border-b border-gray-100 pb-2">
              <span className="w-6 h-6 rounded-lg bg-blue-50 text-blue-700 text-xs font-bold flex items-center justify-center">
                1
              </span>
              <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider">
                Identificação do Bem
              </h3>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Nome do Patrimônio *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: Apartamento Jardins, Honda Civic 2023, Tesouro Selic 2029"
                className="w-full px-3.5 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
              />
            </div>

            {/* Categoria em pills visuais com ícone */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-2">
                Categoria *
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                {ALL_CATEGORIES.map((catKey) => {
                  const meta = ASSET_CATEGORY_CONFIG[catKey];
                  const selected = category === catKey;
                  return (
                    <button
                      key={catKey}
                      type="button"
                      onClick={() => handleSelectCategory(catKey)}
                      className={`text-left p-2.5 rounded-xl border transition-all flex items-center gap-2.5 ${
                        selected
                          ? 'border-blue-500 bg-blue-50/70 ring-2 ring-blue-100'
                          : 'border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50'
                      }`}
                    >
                      <span
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-white shrink-0"
                        style={{ backgroundColor: meta.defaultColor }}
                      >
                        <AssetCategoryIcon category={catKey} className="w-4 h-4" />
                      </span>
                      <span className="text-xs font-bold text-gray-800 leading-tight">
                        {meta.shortLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-gray-500 mt-1.5">
                {ASSET_CATEGORY_CONFIG[category].description}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Subcategoria
                </label>
                <input
                  type="text"
                  value={subcategory}
                  onChange={(e) => setSubcategory(e.target.value)}
                  placeholder="Ex: Apartamento, CDB, Carro Sedan, Terreno"
                  className="w-full px-3.5 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Liquidez
                </label>
                <div className="grid grid-cols-3 gap-1.5 p-1 bg-gray-100 rounded-xl">
                  {ALL_LIQUIDITIES.map((liq) => {
                    const selected = liquidity === liq;
                    const shortName =
                      liq === 'HIGH' ? 'Alta' : liq === 'MEDIUM' ? 'Média' : 'Baixa';
                    return (
                      <button
                        key={liq}
                        type="button"
                        onClick={() => setLiquidity(liq)}
                        className={`py-2 px-2 rounded-lg text-xs font-semibold transition-all ${
                          selected
                            ? 'bg-white text-gray-900 shadow-sm'
                            : 'text-gray-600 hover:text-gray-900'
                        }`}
                      >
                        {shortName}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-gray-500 mt-1">
                  {ASSET_LIQUIDITY_CONFIG[liquidity].description}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Instituição / Custodiante
                </label>
                <input
                  type="text"
                  value={institution}
                  onChange={(e) => setInstitution(e.target.value)}
                  placeholder="Ex: XP Investimentos, Caixa, Cartório 2º Ofício"
                  className="w-full px-3.5 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Localização / Identificador
                </label>
                <input
                  type="text"
                  value={locationOrIdentifier}
                  onChange={(e) => setLocationOrIdentifier(e.target.value)}
                  placeholder="Ex: Placa ABC-1D23, Matrícula 48.120, Ticker"
                  className="w-full px-3.5 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
                />
              </div>
            </div>

            {/* Cor de Destaque */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-2">
                Cor de Destaque
              </label>
              <div className="flex items-center gap-2.5 flex-wrap">
                {ASSET_COLOR_OPTIONS.map((opt) => {
                  const selected = color.toLowerCase() === opt.hex.toLowerCase();
                  return (
                    <button
                      key={opt.hex}
                      type="button"
                      onClick={() => setColor(opt.hex)}
                      title={opt.name}
                      aria-label={`Cor ${opt.name}`}
                      className={`w-7 h-7 rounded-full transition-all flex items-center justify-center ${
                        selected
                          ? 'ring-2 ring-offset-2 ring-blue-600 scale-110'
                          : 'hover:scale-105 opacity-90 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: opt.hex }}
                    >
                      {selected && (
                        <svg
                          className="w-3.5 h-3.5 text-white"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={3}
                            d="M5 13l4 4L19 7"
                          />
                        </svg>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* SEÇÃO 2 — AVALIAÇÃO & AQUISIÇÃO */}
          <div className="space-y-4">
            <div className="flex items-center gap-2 border-b border-gray-100 pb-2">
              <span className="w-6 h-6 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-bold flex items-center justify-center">
                2
              </span>
              <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider">
                Avaliação &amp; Aquisição
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Valor de Mercado Atual *
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-gray-500">
                    R$
                  </span>
                  <NumericFormat
                    required
                    value={marketValue === undefined ? '' : marketValue}
                    onValueChange={(values) => setMarketValue(values.floatValue)}
                    thousandSeparator="."
                    decimalSeparator=","
                    decimalScale={2}
                    fixedDecimalScale
                    allowNegative={false}
                    placeholder="0,00"
                    className="w-full pl-10 pr-4 py-2.5 text-sm font-bold text-gray-900 bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Data da Avaliação
                </label>
                <input
                  type="date"
                  value={lastValuationDate}
                  onChange={(e) => setLastValuationDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Valor de Aquisição (Opcional)
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-gray-500">
                    R$
                  </span>
                  <NumericFormat
                    value={acquisitionValue === undefined ? '' : acquisitionValue}
                    onValueChange={(values) => setAcquisitionValue(values.floatValue)}
                    thousandSeparator="."
                    decimalSeparator=","
                    decimalScale={2}
                    fixedDecimalScale
                    allowNegative={false}
                    placeholder="0,00"
                    className="w-full pl-10 pr-4 py-2.5 text-sm font-semibold text-gray-800 bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Data de Aquisição (Opcional)
                </label>
                <input
                  type="date"
                  value={acquisitionDate}
                  onChange={(e) => setAcquisitionDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
                />
              </div>
            </div>

            {isEditing && (
              <div className="p-4 rounded-xl bg-gray-50 border border-gray-200 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700">
                      Status do Patrimônio
                    </label>
                    <p className="text-[11px] text-gray-500">
                      Marque como vendido caso o bem já tenha sido alienado ou resgatado
                    </p>
                  </div>
                  <div className="inline-flex rounded-xl bg-white border border-gray-200 p-1 gap-1">
                    <button
                      type="button"
                      onClick={() => setStatus('ACTIVE')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        status === 'ACTIVE'
                          ? 'bg-emerald-600 text-white'
                          : 'text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      Ativo
                    </button>
                    <button
                      type="button"
                      onClick={() => setStatus('SOLD')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        status === 'SOLD'
                          ? 'bg-amber-600 text-white'
                          : 'text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      Vendido
                    </button>
                  </div>
                </div>

                {status === 'SOLD' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-gray-200/80">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Data da Venda
                      </label>
                      <input
                        type="date"
                        value={soldDate}
                        onChange={(e) => setSoldDate(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-white border border-gray-200 rounded-xl focus:border-blue-500 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Valor da Venda
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-gray-500">
                          R$
                        </span>
                        <NumericFormat
                          value={soldValue === undefined ? '' : soldValue}
                          onValueChange={(values) => setSoldValue(values.floatValue)}
                          thousandSeparator="."
                          decimalSeparator=","
                          decimalScale={2}
                          fixedDecimalScale
                          allowNegative={false}
                          placeholder="0,00"
                          className="w-full pl-9 pr-3 py-2 text-sm font-semibold bg-white border border-gray-200 rounded-xl focus:border-blue-500 outline-none"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Observações
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Detalhes sobre documentação, garantia, rentabilidade, seguro..."
                className="w-full px-3.5 py-2 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all resize-none"
              />
            </div>
          </div>

          {/* SEÇÃO 3 — SITUAÇÃO FINANCEIRA */}
          <div className="space-y-4">
            <div className="flex items-center gap-2 border-b border-gray-100 pb-2">
              <span className="w-6 h-6 rounded-lg bg-teal-50 text-teal-700 text-xs font-bold flex items-center justify-center">
                3
              </span>
              <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider">
                Situação Financeira
              </h3>
            </div>

            {!isEditing ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setIsPaidOff(true)}
                    className={`text-left p-4 rounded-2xl border transition-all ${
                      isPaidOff
                        ? 'border-emerald-500 bg-emerald-50/70 ring-2 ring-emerald-100'
                        : 'border-gray-200 bg-white hover:border-gray-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-gray-900">
                        Quitado (sem saldo devedor)
                      </span>
                      <span
                        className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                          isPaidOff ? 'border-emerald-600' : 'border-gray-300'
                        }`}
                      >
                        {isPaidOff && (
                          <span className="w-2 h-2 rounded-full bg-emerald-600" />
                        )}
                      </span>
                    </div>
                    <p className="text-xs text-gray-500 mt-1">
                      Bem totalmente pago ou investimento sem parcelas a vencer.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsPaidOff(false)}
                    className={`text-left p-4 rounded-2xl border transition-all ${
                      !isPaidOff
                        ? 'border-blue-500 bg-blue-50/70 ring-2 ring-blue-100'
                        : 'border-gray-200 bg-white hover:border-gray-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-gray-900">
                        Não quitado (possui pagamentos futuros)
                      </span>
                      <span
                        className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                          !isPaidOff ? 'border-blue-600' : 'border-gray-300'
                        }`}
                      >
                        {!isPaidOff && (
                          <span className="w-2 h-2 rounded-full bg-blue-600" />
                        )}
                      </span>
                    </div>
                    <p className="text-xs text-gray-500 mt-1">
                      Financiamento, consórcio ou parcelamento com lançamentos futuros.
                    </p>
                  </button>
                </div>

                {!isPaidOff && (
                  <AssetPaymentScheduleEditor
                    showFinancingLabel
                    assetName={name.trim() || 'Novo Patrimônio'}
                    marketValue={marketValue || 0}
                    value={scheduleValue}
                    onChange={setScheduleValue}
                    accounts={accounts}
                    categories={categories}
                    paymentMethods={paymentMethods}
                    contacts={contacts}
                    currency={currency}
                  />
                )}
              </div>
            ) : (
              <div className="rounded-2xl border border-gray-200 bg-gray-50/80 p-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      Rótulo do Financiamento / Dívida
                    </label>
                    <input
                      type="text"
                      value={financingLabel}
                      onChange={(e) => setFinancingLabel(e.target.value)}
                      placeholder="Ex: Financiamento Caixa, Consórcio"
                      className="w-full px-3.5 py-2 text-sm bg-white border border-gray-200 rounded-xl focus:border-blue-500 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      Situação Base
                    </label>
                    <div className="grid grid-cols-2 gap-1.5 p-1 bg-white border border-gray-200 rounded-xl">
                      <button
                        type="button"
                        onClick={() => setIsPaidOff(true)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          isPaidOff
                            ? 'bg-emerald-600 text-white'
                            : 'text-gray-600 hover:bg-gray-100'
                        }`}
                      >
                        Quitado
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsPaidOff(false)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          !isPaidOff
                            ? 'bg-sky-600 text-white'
                            : 'text-gray-600 hover:bg-gray-100'
                        }`}
                      >
                        Financiado
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-3 border-t border-gray-200/80">
                  <p className="text-xs text-gray-600">
                    Para incluir novas parcelas, entradas ou reforços vinculados a este bem
                    (valor atual: <strong>{formatAssetCurrency(marketValue || 0, currency)}</strong>),
                    use o lançador de pagamentos futuros.
                  </p>
                  {initialAsset && onOpenAddFuturePayments && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAddFuturePayments(initialAsset);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors shrink-0"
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
                          d="M12 4v16m8-8H4"
                        />
                      </svg>
                      Adicionar Pagamentos Futuros
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Rodapé */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-100">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2.5 rounded-xl text-sm font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 transition-colors shadow-sm"
            >
              {submitting
                ? 'Salvando...'
                : isEditing
                  ? 'Salvar Alterações'
                  : 'Cadastrar Patrimônio'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
