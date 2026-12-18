import React, { useEffect, useMemo, useRef, useState } from 'react';
import { NumericFormat } from 'react-number-format';
import {
  Account,
  CreditCard,
  CreditCardInvoiceSummary,
  PayCreditCardInvoicePayload,
} from '../../types';
import { getTodayISO, roundMoney } from '../../services/creditCardCalculator';
import {
  formatCardCurrency,
  formatCardDateBR,
  formatInvoiceMonthLabel,
} from './CreditCardFormModal';

interface CreditCardInvoicePayModalProps {
  isOpen: boolean;
  onClose: () => void;
  card: CreditCard | null;
  invoice: CreditCardInvoiceSummary | null;
  accounts: Account[];
  currency?: string;
  onSubmit: (payload: PayCreditCardInvoicePayload) => Promise<void>;
}

type AmountMode = 'FULL' | 'CUSTOM';

export const CreditCardInvoicePayModal: React.FC<CreditCardInvoicePayModalProps> = ({
  isOpen,
  onClose,
  card,
  invoice,
  accounts,
  currency = 'BRL',
  onSubmit,
}) => {
  const [accountId, setAccountId] = useState('');
  const [paymentDate, setPaymentDate] = useState(getTodayISO());
  const [amount, setAmount] = useState<number>(0);
  const [amountMode, setAmountMode] = useState<AmountMode>('FULL');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const focusTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen || !card || !invoice) return;

    const preferredAccount =
      card.defaultPaymentAccountId &&
      accounts.some((a) => a.id === card.defaultPaymentAccountId)
        ? card.defaultPaymentAccountId
        : accounts[0]?.id || '';

    setAccountId(preferredAccount);
    setPaymentDate(getTodayISO());
    setAmount(roundMoney(invoice.remainingAmount));
    setAmountMode('FULL');
    setNotes('');
    setError(null);
    setSubmitting(false);
  }, [isOpen, card, invoice, accounts]);

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === accountId),
    [accounts, accountId],
  );

  if (!isOpen || !card || !invoice) return null;

  const normalizedAmount = roundMoney(amount);
  const limitToRelease = roundMoney(
    Math.min(Math.max(0, normalizedAmount), invoice.remainingAmount),
  );
  const remainingAfterPayment = roundMoney(
    Math.max(0, invoice.remainingAmount - normalizedAmount),
  );
  const accountInsufficient =
    selectedAccount !== undefined && normalizedAmount > selectedAccount.balance;

  const handleSelectFullRemaining = () => {
    setAmountMode('FULL');
    setAmount(roundMoney(invoice.remainingAmount));
  };

  const handleSelectCustomAmount = () => {
    setAmountMode('CUSTOM');
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
    }
    focusTimerRef.current = window.setTimeout(() => {
      amountInputRef.current?.focus();
    }, 30);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!accountId) {
      setError('Selecione a conta bancária pagadora.');
      return;
    }
    if (!paymentDate) {
      setError('Informe a data do pagamento.');
      return;
    }
    if (normalizedAmount <= 0) {
      setError('Informe um valor de pagamento maior que zero.');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit({
        creditCardId: card.id,
        invoiceMonth: invoice.invoiceMonth,
        amount: normalizedAmount,
        paymentDate,
        accountId,
        notes: notes.trim() || undefined,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Erro ao registrar pagamento da fatura.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl max-h-[92vh] overflow-y-auto border border-gray-100">
        {/* Cabeçalho */}
        <div className="sticky top-0 z-10 bg-white px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-gray-900">Pagar Fatura do Cartão</h2>
            <p className="text-xs text-gray-500">
              <span className="font-semibold text-gray-800">{card.name}</span> ·{' '}
              {formatInvoiceMonthLabel(invoice.invoiceMonth)} · Vencimento{' '}
              {formatCardDateBR(invoice.dueDate)}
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

          {/* Resumo da Fatura */}
          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Resumo da Fatura
              </span>
              <span className="text-xs font-semibold text-slate-600">
                Fechamento: {formatCardDateBR(invoice.closingDate)}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="bg-white rounded-xl p-2.5 border border-slate-200/60">
                <p className="text-[11px] text-gray-500">Total da Fatura</p>
                <p className="text-sm font-bold text-gray-900 mt-0.5">
                  {formatCardCurrency(invoice.totalAmount, currency)}
                </p>
              </div>
              <div className="bg-white rounded-xl p-2.5 border border-slate-200/60">
                <p className="text-[11px] text-gray-500">Sua Parte</p>
                <p className="text-sm font-bold text-blue-700 mt-0.5">
                  {formatCardCurrency(invoice.ownerAmount, currency)}
                </p>
              </div>
              <div className="bg-white rounded-xl p-2.5 border border-slate-200/60">
                <p className="text-[11px] text-gray-500">Parte Terceiros</p>
                <p className="text-sm font-bold text-amber-700 mt-0.5">
                  {formatCardCurrency(invoice.thirdPartyAmount, currency)}
                </p>
              </div>
              <div className="bg-white rounded-xl p-2.5 border border-slate-200/60">
                <p className="text-[11px] text-gray-500">Já Pago</p>
                <p className="text-sm font-bold text-emerald-700 mt-0.5">
                  {formatCardCurrency(invoice.paidAmount, currency)}
                </p>
              </div>
              <div className="col-span-1 sm:col-span-2 bg-blue-50/70 rounded-xl p-2.5 border border-blue-200/70 flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-semibold text-blue-700">Restante a Pagar</p>
                  <p className="text-base font-extrabold text-blue-900 mt-0.5">
                    {formatCardCurrency(invoice.remainingAmount, currency)}
                  </p>
                </div>
                <span className="text-[11px] font-semibold text-blue-700 bg-white px-2.5 py-1 rounded-lg border border-blue-100">
                  {invoice.itemsCount} {invoice.itemsCount === 1 ? 'compra' : 'compras'}
                </span>
              </div>
            </div>
          </div>

          {/* Conta pagadora e Data */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Conta Bancária Pagadora *
              </label>
              <select
                required
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
              >
                <option value="">Selecione a conta...</option>
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({formatCardCurrency(acc.balance, currency)})
                  </option>
                ))}
              </select>
              {accounts.length === 0 && (
                <p className="text-xs text-red-600 mt-1">
                  Cadastre uma conta bancária antes de registrar o pagamento.
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Data do Pagamento *
              </label>
              <input
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
              />
            </div>
          </div>

          {/* Atalhos + Valor a Pagar */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="text-xs font-semibold text-gray-700">
                Valor a Pagar *
              </label>
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSelectFullRemaining}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    amountMode === 'FULL'
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  Valor Total Restante
                </button>
                <button
                  type="button"
                  onClick={handleSelectCustomAmount}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    amountMode === 'CUSTOM'
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  Outro Valor
                </button>
              </div>
            </div>

            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-gray-500">
                R$
              </span>
              <NumericFormat
                getInputRef={(el: HTMLInputElement) => {
                  amountInputRef.current = el;
                }}
                required
                value={amount === 0 ? '' : amount}
                onValueChange={(values) => {
                  const next = values.floatValue ?? 0;
                  setAmount(next);
                  setAmountMode(
                    Math.abs(roundMoney(next) - roundMoney(invoice.remainingAmount)) < 0.01
                      ? 'FULL'
                      : 'CUSTOM',
                  );
                }}
                thousandSeparator="."
                decimalSeparator=","
                decimalScale={2}
                fixedDecimalScale
                allowNegative={false}
                placeholder="0,00"
                className="w-full pl-10 pr-4 py-2.5 text-base font-bold text-gray-900 bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
              />
            </div>

            {accountInsufficient && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                Atenção: o saldo atual da conta <strong>{selectedAccount?.name}</strong> (
                {formatCardCurrency(selectedAccount?.balance || 0, currency)}) é menor que o
                valor informado.
              </p>
            )}
          </div>

          {/* Preview do limite que será liberado */}
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                Liberação de Limite Prevista
              </p>
              <p className="text-xl font-extrabold text-emerald-800 mt-0.5">
                + {formatCardCurrency(limitToRelease, currency)}
              </p>
              <p className="text-xs text-emerald-700/90 mt-0.5">
                {remainingAfterPayment <= 0.01
                  ? 'Esta fatura será quitada integralmente e seus itens passarão para Pago.'
                  : `Pagamento parcial: ainda restará ${formatCardCurrency(remainingAfterPayment, currency)} nesta fatura.`}
              </p>
            </div>
            {selectedAccount && (
              <div className="text-left sm:text-right shrink-0 bg-white/80 rounded-xl px-3 py-2 border border-emerald-200/70">
                <p className="text-[11px] text-gray-500">Saldo após pagamento</p>
                <p
                  className={`text-sm font-bold ${
                    selectedAccount.balance - normalizedAmount < 0
                      ? 'text-red-600'
                      : 'text-gray-900'
                  }`}
                >
                  {formatCardCurrency(selectedAccount.balance - normalizedAmount, currency)}
                </p>
              </div>
            )}
          </div>

          {/* Observações */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              Observações (opcional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex.: Pagamento integral via débito automático / PIX..."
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
              disabled={submitting || accounts.length === 0 || normalizedAmount <= 0}
              className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 shadow-sm transition-colors"
            >
              {submitting ? 'Confirmando...' : 'Confirmar Pagamento'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
