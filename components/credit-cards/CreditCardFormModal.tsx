import React, { useEffect, useMemo, useState } from 'react';
import { NumericFormat } from 'react-number-format';
import { Account, CreditCard, CreditCardBrand } from '../../types';
import { getBestPurchaseDay, roundMoney } from '../../services/creditCardCalculator';
import { CardBrandIcon } from '../ui/CardBrandIcon';

export interface CreditCardColorOption {
  name: string;
  hex: string;
}

export const CARD_COLOR_OPTIONS: CreditCardColorOption[] = [
  { name: 'Obsidian', hex: '#0F172A' },
  { name: 'Azul Marinho', hex: '#1E3A8A' },
  { name: 'Safira', hex: '#0369A1' },
  { name: 'Esmeralda', hex: '#065F46' },
  { name: 'Teal', hex: '#0F766E' },
  { name: 'Grafite', hex: '#334155' },
  { name: 'Âmbar', hex: '#B45309' },
  { name: 'Rubi', hex: '#991B1B' },
  { name: 'Carmim', hex: '#BE123C' },
  { name: 'Carbono', hex: '#111827' },
];

export const BRAND_OPTIONS: { value: CreditCardBrand; label: string }[] = [
  { value: 'VISA', label: 'Visa' },
  { value: 'MASTERCARD', label: 'Mastercard' },
  { value: 'ELO', label: 'Elo' },
  { value: 'AMEX', label: 'American Express' },
  { value: 'HIPERCARD', label: 'Hipercard' },
  { value: 'OTHER', label: 'Outra' },
];

export const formatCardCurrency = (value: number, currency = 'BRL'): string => {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency,
  }).format(value || 0);
};

export const formatCardDateBR = (dateStr?: string): string => {
  if (!dateStr) return '-';
  const parts = dateStr.split('T')[0].split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

export const formatInvoiceMonthLabel = (invoiceMonth: string): string => {
  const [yStr, mStr] = (invoiceMonth || '').split('-');
  const monthIdx = (Number(mStr) || 1) - 1;
  const monthName = MONTH_NAMES_PT[monthIdx] || mStr;
  return `${monthName} de ${yStr}`;
};

export const formatInvoiceMonthShort = (invoiceMonth: string): string => {
  const [yStr, mStr] = (invoiceMonth || '').split('-');
  return `${mStr}/${yStr}`;
};

export const getBrandLabel = (brand: CreditCardBrand): string => {
  return BRAND_OPTIONS.find((b) => b.value === brand)?.label || brand;
};

interface CreditCardFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (
    data: Omit<CreditCard, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
  ) => Promise<void>;
  initialData?: CreditCard | null;
  accounts: Account[];
  currency?: string;
}

export const CreditCardFormModal: React.FC<CreditCardFormModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  initialData,
  accounts,
  currency = 'BRL',
}) => {
  const [name, setName] = useState('');
  const [brand, setBrand] = useState<CreditCardBrand>('VISA');
  const [lastFourDigits, setLastFourDigits] = useState('');
  const [creditLimit, setCreditLimit] = useState<number>(0);
  const [closingDay, setClosingDay] = useState<number>(10);
  const [dueDay, setDueDay] = useState<number>(17);
  const [defaultPaymentAccountId, setDefaultPaymentAccountId] = useState<string>('');
  const [color, setColor] = useState<string>(CARD_COLOR_OPTIONS[0].hex);
  const [isActive, setIsActive] = useState<boolean>(true);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isEditing = Boolean(initialData);

  useEffect(() => {
    if (!isOpen) return;

    if (initialData) {
      setName(initialData.name || '');
      setBrand(initialData.brand || 'VISA');
      setLastFourDigits(initialData.lastFourDigits || '');
      setCreditLimit(Number(initialData.creditLimit || 0));
      setClosingDay(Number(initialData.closingDay || 10));
      setDueDay(Number(initialData.dueDay || 17));
      setDefaultPaymentAccountId(initialData.defaultPaymentAccountId || '');
      setColor(initialData.color || CARD_COLOR_OPTIONS[0].hex);
      setIsActive(initialData.isActive ?? true);
      setNotes(initialData.notes || '');
    } else {
      setName('');
      setBrand('VISA');
      setLastFourDigits('');
      setCreditLimit(0);
      setClosingDay(10);
      setDueDay(17);
      setDefaultPaymentAccountId(accounts[0]?.id || '');
      setColor(CARD_COLOR_OPTIONS[0].hex);
      setIsActive(true);
      setNotes('');
    }
    setError(null);
    setSubmitting(false);
  }, [isOpen, initialData, accounts]);

  const bestPurchaseDay = useMemo(
    () => getBestPurchaseDay(closingDay),
    [closingDay],
  );

  if (!isOpen) return null;

  const handleDayChange = (
    rawValue: string,
    setter: React.Dispatch<React.SetStateAction<number>>,
  ) => {
    const parsed = parseInt(rawValue, 10);
    if (Number.isNaN(parsed)) {
      setter(1);
      return;
    }
    setter(Math.min(31, Math.max(1, parsed)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Informe o nome do cartão.');
      return;
    }

    const sanitizedDigits = lastFourDigits.replace(/\D/g, '').slice(0, 4);
    if (sanitizedDigits && sanitizedDigits.length < 4) {
      setError('Os últimos dígitos devem conter 4 números (ou deixe em branco).');
      return;
    }

    const normalizedLimit = roundMoney(creditLimit);
    if (normalizedLimit <= 0) {
      setError('Informe um limite total maior que zero.');
      return;
    }

    if (closingDay < 1 || closingDay > 31 || dueDay < 1 || dueDay > 31) {
      setError('Os dias de fechamento e vencimento devem estar entre 1 e 31.');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit({
        name: trimmedName,
        brand,
        lastFourDigits: sanitizedDigits || undefined,
        creditLimit: normalizedLimit,
        closingDay: Math.trunc(closingDay),
        dueDay: Math.trunc(dueDay),
        color: color || CARD_COLOR_OPTIONS[0].hex,
        defaultPaymentAccountId: defaultPaymentAccountId || undefined,
        isActive,
        notes: notes.trim() || undefined,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Erro ao salvar cartão de crédito.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto border border-gray-100">
        {/* Cabeçalho */}
        <div className="sticky top-0 z-10 bg-white px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-gray-900">
              {isEditing ? 'Editar Cartão de Crédito' : 'Novo Cartão de Crédito'}
            </h2>
            <p className="text-xs text-gray-500">
              Configure limite, datas de fechamento/vencimento e conta padrão para pagamento
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-xl transition-colors"
            aria-label="Fechar"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm font-medium">
              {error}
            </div>
          )}

          {/* Preview ao vivo do Cartão */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
            <div
              className="md:col-span-7 relative rounded-2xl p-5 text-white shadow-lg overflow-hidden flex flex-col justify-between min-h-[168px]"
              style={{
                background: `linear-gradient(135deg, ${color} 0%, ${color}dd 65%, #020617 100%)`,
              }}
            >
              <div className="absolute -right-8 -top-8 w-36 h-36 rounded-full bg-white/10 pointer-events-none" />
              <div className="absolute -left-10 -bottom-10 w-32 h-32 rounded-full bg-white/5 pointer-events-none" />

              <div className="relative flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-wider text-white/70 font-semibold">
                    Pré-visualização do cartão
                  </p>
                  <p className="text-base font-bold truncate mt-0.5">
                    {name.trim() || 'Meu Cartão'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!isActive && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-red-500/80 text-white">
                      Inativo
                    </span>
                  )}
                  <CardBrandIcon brand={brand} size="md" variant="badge" />
                </div>
              </div>

              <div className="relative flex items-center gap-3 my-3">
                {/* Chip EMV estilizado */}
                <div className="w-9 h-7 rounded-md bg-amber-300/90 border border-amber-100/60 flex items-center justify-center shadow-inner">
                  <div className="w-5 h-4 border border-amber-700/40 rounded-sm grid grid-cols-2 gap-px p-0.5">
                    <span className="bg-amber-700/25 rounded-[1px]" />
                    <span className="bg-amber-700/25 rounded-[1px]" />
                  </div>
                </div>
                <p className="font-mono text-sm tracking-[0.2em] text-white/90">
                  •••• •••• •••• {lastFourDigits ? lastFourDigits.padStart(4, '•') : '••••'}
                </p>
              </div>

              <div className="relative flex items-end justify-between text-xs border-t border-white/15 pt-2.5">
                <div>
                  <span className="text-white/65 block text-[10px] uppercase">Limite Total</span>
                  <span className="font-bold text-sm">
                    {formatCardCurrency(creditLimit || 0, currency)}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-white/65 block text-[10px] uppercase">
                    Fecha / Vence
                  </span>
                  <span className="font-semibold">
                    Dia {String(closingDay).padStart(2, '0')} / Dia {String(dueDay).padStart(2, '0')}
                  </span>
                </div>
              </div>
            </div>

            {/* Indicação automática do melhor dia de compra */}
            <div className="md:col-span-5 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-col justify-between">
              <div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  Melhor dia de compra
                </div>
                <p className="text-3xl font-extrabold text-emerald-700 mt-3">
                  Dia {String(bestPurchaseDay).padStart(2, '0')}
                </p>
                <p className="text-xs text-emerald-900/80 mt-1.5 leading-relaxed">
                  Compras realizadas a partir do dia <strong>{bestPurchaseDay}</strong> entram
                  somente na fatura do próximo ciclo, dando mais prazo até o vencimento.
                </p>
              </div>
              <p className="text-[11px] text-emerald-700 font-medium mt-3 pt-2.5 border-t border-emerald-200/80">
                Calculado automaticamente pelo fechamento (dia {closingDay}).
              </p>
            </div>
          </div>

          {/* Campos principais */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Nome do Cartão *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Nubank Ultravioleta, Itaú Black, Inter Gold..."
                className="w-full px-3.5 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Bandeira *
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {BRAND_OPTIONS.map((opt) => {
                  const isSelected = brand === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setBrand(opt.value)}
                      className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-left transition-all ${
                        isSelected
                          ? 'bg-blue-50 border-blue-500 text-blue-800 ring-1 ring-blue-500 shadow-sm'
                          : 'bg-gray-50 border-gray-200 text-gray-700 hover:bg-white hover:border-gray-300'
                      }`}
                    >
                      <CardBrandIcon
                        brand={opt.value}
                        size="sm"
                        variant="badge"
                        showLabelFallback={false}
                      />
                      <span className="text-xs font-semibold truncate">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Últimos 4 dígitos (opcional)
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={lastFourDigits}
                onChange={(e) =>
                  setLastFourDigits(e.target.value.replace(/\D/g, '').slice(0, 4))
                }
                placeholder="Ex.: 4829"
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Limite Total *
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-gray-500">
                  R$
                </span>
                <NumericFormat
                  required
                  value={creditLimit === 0 ? '' : creditLimit}
                  onValueChange={(values) => setCreditLimit(values.floatValue ?? 0)}
                  thousandSeparator="."
                  decimalSeparator=","
                  decimalScale={2}
                  fixedDecimalScale
                  allowNegative={false}
                  placeholder="0,00"
                  className="w-full pl-10 pr-4 py-2.5 text-sm font-semibold text-gray-900 bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Conta Padrão para Pagamento
              </label>
              <select
                value={defaultPaymentAccountId}
                onChange={(e) => setDefaultPaymentAccountId(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
              >
                <option value="">Selecionar ao pagar a fatura</option>
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({formatCardCurrency(acc.balance, currency)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Dia de Fechamento (1 a 31) *
              </label>
              <input
                type="number"
                min={1}
                max={31}
                required
                value={closingDay}
                onChange={(e) => handleDayChange(e.target.value, setClosingDay)}
                className="w-full px-3.5 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Dia de Vencimento (1 a 31) *
              </label>
              <input
                type="number"
                min={1}
                max={31}
                required
                value={dueDay}
                onChange={(e) => handleDayChange(e.target.value, setDueDay)}
                className="w-full px-3.5 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
              />
            </div>
          </div>

          {/* Paleta de Cores */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-2">
              Cor do Cartão
            </label>
            <div className="flex items-center gap-2.5 flex-wrap">
              {CARD_COLOR_OPTIONS.map((opt) => {
                const selected = color.toLowerCase() === opt.hex.toLowerCase();
                return (
                  <button
                    key={opt.hex}
                    type="button"
                    onClick={() => setColor(opt.hex)}
                    title={opt.name}
                    aria-label={`Cor ${opt.name}`}
                    className={`w-8 h-8 rounded-full transition-all flex items-center justify-center ${
                      selected
                        ? 'ring-2 ring-offset-2 ring-blue-600 scale-110'
                        : 'hover:scale-105 opacity-90 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: opt.hex }}
                  >
                    {selected && (
                      <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </button>
                );
              })}

              <label
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-600 hover:bg-gray-50 cursor-pointer"
                title="Escolher cor personalizada"
              >
                <input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="w-4 h-4 rounded border-0 bg-transparent cursor-pointer p-0"
                />
                Personalizada
              </label>
            </div>
          </div>

          {/* Status Ativo (na edição) */}
          {isEditing && (
            <div className="flex items-center justify-between p-3.5 rounded-xl border border-gray-200 bg-gray-50/70">
              <div>
                <p className="text-sm font-semibold text-gray-900">Cartão Ativo</p>
                <p className="text-xs text-gray-500">
                  Cartões inativos não ficam disponíveis para novas compras, mas mantêm histórico de faturas.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isActive}
                onClick={() => setIsActive((prev) => !prev)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  isActive ? 'bg-emerald-600' : 'bg-gray-300'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                    isActive ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          )}

          {/* Observações */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              Observações (opcional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Anotações sobre anuidade, programa de pontos ou cartões adicionais..."
              className="w-full px-3.5 py-2 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none resize-none transition-all"
            />
          </div>

          {/* Rodapé */}
          <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100">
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
              className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 shadow-sm transition-colors"
            >
              {submitting
                ? 'Salvando...'
                : isEditing
                  ? 'Salvar Alterações'
                  : 'Cadastrar Cartão'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
