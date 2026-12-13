import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { NumericFormat } from 'react-number-format';
import {
  Account,
  Contact,
  ContactBalanceItem,
  ContactBalanceSummary,
  CreditCard,
  PaymentMethod,
} from '../../types';
import {
  getTodayISO,
  parseInvoiceMonth,
  roundMoney,
} from '../../services/creditCardCalculator';

export interface ContactBalanceModalProps {
  isOpen: boolean;
  onClose: () => void;
  contact: Contact | null;
  balanceSummary: ContactBalanceSummary | null;
  creditCards: CreditCard[];
  accounts: Account[];
  paymentMethods: PaymentMethod[];
  onSettleTransaction?: (
    id: string,
    amount: number,
    date: string,
    description: string,
    accountId: string,
    paymentMethodId?: string,
  ) => Promise<void> | void;
}

type ModalItemFilter = 'ALL' | 'OPEN' | 'CARD' | 'PAID';

const formatCurrency = (value: number): string =>
  new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value || 0);

const formatDateBR = (dateStr?: string): string => {
  if (!dateStr) return '—';
  const parts = dateStr.split('T')[0].split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

const formatInvoiceMonthBR = (invoiceMonth?: string): string => {
  if (!invoiceMonth) return '';
  const { year, month } = parseInvoiceMonth(invoiceMonth);
  return `${String(month).padStart(2, '0')}/${year}`;
};

const getStatusBadge = (
  item: ContactBalanceItem,
): { label: string; className: string } => {
  if (item.pendingAmount <= 0.01 || item.transaction.status === 'PAID') {
    return {
      label: 'Pago',
      className: 'bg-emerald-100 text-emerald-700 border-emerald-200',
    };
  }
  if (item.isOverdue) {
    return {
      label: 'Atrasado',
      className: 'bg-rose-100 text-rose-700 border-rose-200',
    };
  }
  if (item.paidAmount > 0) {
    return {
      label: 'Parcial',
      className: 'bg-amber-100 text-amber-800 border-amber-200',
    };
  }
  return {
    label: 'Pendente',
    className: 'bg-slate-100 text-slate-700 border-slate-200',
  };
};

export function ContactBalanceModal({
  isOpen,
  onClose,
  contact,
  balanceSummary,
  creditCards = [],
  accounts = [],
  paymentMethods = [],
  onSettleTransaction,
}: ContactBalanceModalProps) {
  const [filterTab, setFilterTab] = useState<ModalItemFilter>('ALL');
  const [settlingTxId, setSettlingTxId] = useState<string | null>(null);
  const [settleAccountId, setSettleAccountId] = useState('');
  const [settlePaymentMethodId, setSettlePaymentMethodId] = useState('');
  const [settleDate, setSettleDate] = useState(getTodayISO());
  const [settleAmount, setSettleAmount] = useState<number | undefined>(undefined);
  const [settleDescription, setSettleDescription] = useState('');
  const [settleError, setSettleError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setFilterTab('ALL');
      setSettlingTxId(null);
      setSettleError(null);
      setIsSubmitting(false);
    }
  }, [isOpen, contact?.id]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  const cardById = useMemo(() => {
    const map = new Map<string, CreditCard>();
    for (const card of creditCards) {
      map.set(card.id, card);
    }
    return map;
  }, [creditCards]);

  const items = balanceSummary?.items || [];

  const counts = useMemo(() => {
    let open = 0;
    let card = 0;
    let paid = 0;
    for (const item of items) {
      if (item.pendingAmount > 0.01) open += 1;
      else paid += 1;
      if (item.isCardThirdParty || Boolean(item.transaction.creditCardId)) {
        card += 1;
      }
    }
    return { all: items.length, open, card, paid };
  }, [items]);

  const filteredItems = useMemo(() => {
    if (filterTab === 'OPEN') {
      return items.filter((item) => item.pendingAmount > 0.01);
    }
    if (filterTab === 'CARD') {
      return items.filter(
        (item) => item.isCardThirdParty || Boolean(item.transaction.creditCardId),
      );
    }
    if (filterTab === 'PAID') {
      return items.filter((item) => item.pendingAmount <= 0.01);
    }
    return items;
  }, [items, filterTab]);

  if (!isOpen || !contact) return null;

  const summary: ContactBalanceSummary = balanceSummary || {
    contactId: contact.id,
    contactName: contact.fantasyName,
    cardThirdPartyPending: 0,
    cardThirdPartyPaid: 0,
    otherReceivablePending: 0,
    totalPendingToReceive: 0,
    totalReceived: 0,
    totalPayablePending: 0,
    netBalance: 0,
    overduePendingAmount: 0,
    pendingCount: 0,
    items: [],
  };

  const openInlineSettle = (item: ContactBalanceItem) => {
    const tx = item.transaction;
    setSettlingTxId(tx.id);
    setSettleAccountId(tx.accountId || accounts[0]?.id || '');
    setSettlePaymentMethodId(tx.paymentMethodId || '');
    setSettleDate(getTodayISO());
    setSettleAmount(roundMoney(item.pendingAmount));
    setSettleDescription(`Baixa: ${tx.description}`);
    setSettleError(null);
  };

  const cancelInlineSettle = () => {
    if (isSubmitting) return;
    setSettlingTxId(null);
    setSettleError(null);
  };

  const handleConfirmSettle = async (
    e: React.FormEvent,
    item: ContactBalanceItem,
  ) => {
    e.preventDefault();
    if (!onSettleTransaction) return;

    const amount = roundMoney(Number(settleAmount || 0));
    if (!settleAccountId) {
      setSettleError('Selecione a conta bancária de entrada.');
      return;
    }
    if (!settleDate) {
      setSettleError('Informe a data do recebimento.');
      return;
    }
    if (amount <= 0) {
      setSettleError('Informe um valor de recebimento maior que zero.');
      return;
    }
    if (amount > roundMoney(item.pendingAmount) + 0.01) {
      setSettleError(
        `O valor não pode ser maior que o saldo restante (${formatCurrency(item.pendingAmount)}).`,
      );
      return;
    }

    setSettleError(null);
    setIsSubmitting(true);
    try {
      await onSettleTransaction(
        item.transaction.id,
        amount,
        settleDate,
        settleDescription.trim() || `Baixa: ${item.transaction.description}`,
        settleAccountId,
        settlePaymentMethodId || undefined,
      );
      setSettlingTxId(null);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível registrar o recebimento.';
      setSettleError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[400] flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
        onClick={() => {
          if (!isSubmitting) onClose();
        }}
      />

      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col border border-gray-100 overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between gap-4 bg-white shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white text-sm font-bold shrink-0">
              {contact.fantasyName.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-gray-900 truncate">
                  {contact.fantasyName}
                </h2>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-100">
                  Extrato Financeiro
                </span>
              </div>
              <p className="text-xs text-gray-500 truncate mt-0.5">
                {[
                  contact.legalName,
                  contact.cpfCnpj,
                  contact.phone || contact.mobile || contact.whatsapp,
                  contact.email,
                ]
                  .filter(Boolean)
                  .join(' • ') || 'Acompanhamento de recebíveis, rateios de cartão e pagamentos'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-xl transition-colors shrink-0 disabled:opacity-50"
            aria-label="Fechar"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 bg-gray-50/40">
          {/* Overdue Alert */}
          {summary.overduePendingAmount > 0 && (
            <div className="flex items-start gap-3 p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-900">
              <div className="w-8 h-8 rounded-lg bg-rose-100 flex items-center justify-center shrink-0 mt-0.5">
                <svg className="w-4 h-4 text-rose-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86l-7.5 13A1 1 0 003.66 18h16.68a1 1 0 00.87-1.5l-7.5-13a1 1 0 00-1.74 0z" />
                </svg>
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-rose-800">
                  Pendência em atraso: {formatCurrency(summary.overduePendingAmount)}
                </p>
                <p className="text-xs text-rose-700 mt-0.5">
                  Existem lançamentos vencidos aguardando recebimento deste contato.
                </p>
              </div>
            </div>
          )}

          {/* Top Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white rounded-2xl p-4 border border-gray-100 shadow-sm">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                A Receber (Total)
              </p>
              <p
                className={`text-2xl font-bold mt-1.5 ${
                  summary.overduePendingAmount > 0
                    ? 'text-rose-600'
                    : summary.totalPendingToReceive > 0
                    ? 'text-amber-700'
                    : 'text-gray-900'
                }`}
              >
                {formatCurrency(summary.totalPendingToReceive)}
              </p>
              <p className="text-xs text-gray-400 mt-1">
                {summary.otherReceivablePending > 0
                  ? `Outros a receber: ${formatCurrency(summary.otherReceivablePending)}`
                  : `${summary.pendingCount} ${summary.pendingCount === 1 ? 'pendência em aberto' : 'pendências em aberto'}`}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-gray-100 shadow-sm">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                Cartão (Terceiros) em Aberto
              </p>
              <p
                className={`text-2xl font-bold mt-1.5 ${
                  summary.cardThirdPartyPending > 0 ? 'text-blue-700' : 'text-gray-900'
                }`}
              >
                {formatCurrency(summary.cardThirdPartyPending)}
              </p>
              <p className="text-xs text-gray-400 mt-1">
                Já recebido no cartão: {formatCurrency(summary.cardThirdPartyPaid)}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-gray-100 shadow-sm">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                Já Recebido
              </p>
              <p className="text-2xl font-bold text-emerald-600 mt-1.5">
                {formatCurrency(summary.totalReceived)}
              </p>
              <p className="text-xs text-gray-400 mt-1">
                Total liquidado até o momento
              </p>
            </div>
          </div>

          {summary.totalPayablePending > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-white border border-gray-200 text-xs text-gray-600">
              <span>
                Despesas a pagar para este contato:{' '}
                <strong className="text-rose-600">
                  {formatCurrency(summary.totalPayablePending)}
                </strong>
              </span>
              <span>
                Saldo líquido (A Receber − A Pagar):{' '}
                <strong
                  className={
                    summary.netBalance >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }
                >
                  {formatCurrency(summary.netBalance)}
                </strong>
              </span>
            </div>
          )}

          {/* Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'ALL', label: `Todos (${counts.all})` },
                  { id: 'OPEN', label: `Em Aberto (${counts.open})` },
                  { id: 'CARD', label: `Cartão (${counts.card})` },
                  { id: 'PAID', label: `Pagos (${counts.paid})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors border ${
                    filterTab === tab.id
                      ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                      : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Transactions List */}
          {filteredItems.length === 0 ? (
            <div className="bg-white rounded-2xl border border-gray-100 p-10 text-center">
              <p className="text-sm font-medium text-gray-500">
                {items.length === 0
                  ? 'Nenhum lançamento vinculado a este contato.'
                  : 'Nenhum lançamento encontrado neste filtro.'}
              </p>
              <p className="text-xs text-gray-400 mt-1">
                Compras de cartão rateadas ou receitas/despesas vinculadas aparecerão aqui.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredItems.map((item) => {
                const tx = item.transaction;
                const card = tx.creditCardId
                  ? cardById.get(tx.creditCardId)
                  : undefined;
                const isCardOrigin =
                  item.isCardThirdParty || Boolean(tx.creditCardId);
                const invoiceLabel = formatInvoiceMonthBR(tx.cardInvoiceMonth);
                const hasInstallment =
                  Boolean(tx.installmentCurrent) &&
                  Boolean(tx.installmentTotal) &&
                  (tx.installmentTotal || 0) > 1;
                const installmentLabel = hasInstallment
                  ? `Parcela ${tx.installmentCurrent}/${tx.installmentTotal}`
                  : tx.isRecurring && tx.recurringType === 'FIXED'
                  ? 'Recorrente (Fixo)'
                  : '';
                const statusBadge = getStatusBadge(item);
                const canSettle =
                  tx.type === 'INCOME' &&
                  item.pendingAmount > 0.01 &&
                  Boolean(onSettleTransaction);
                const isInlineOpen = settlingTxId === tx.id;

                return (
                  <div
                    key={tx.id}
                    className={`rounded-2xl border p-4 transition-colors ${
                      isInlineOpen
                        ? 'bg-white border-blue-300 shadow-md'
                        : item.isOverdue
                        ? 'bg-white border-rose-200 shadow-sm'
                        : 'bg-white border-gray-100 shadow-sm'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      {/* Left Info */}
                      <div className="min-w-0 space-y-1.5 flex-1">
                        <div className="flex items-center flex-wrap gap-1.5">
                          {/* Origin Badge */}
                          {isCardOrigin ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                              <svg className="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
                              </svg>
                              Cartão de Crédito{card ? `: ${card.name}` : ''}
                              {invoiceLabel ? ` • Fatura ${invoiceLabel}` : ''}
                              {installmentLabel ? ` • ${installmentLabel}` : ''}
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-gray-100 text-gray-700 border border-gray-200">
                              Lançamento comum
                              {installmentLabel ? ` • ${installmentLabel}` : ''}
                            </span>
                          )}

                          {/* Type Badge */}
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                              tx.type === 'INCOME'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            {tx.type === 'INCOME' ? 'Receita' : 'Despesa'}
                          </span>

                          {/* Status Badge */}
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${statusBadge.className}`}
                          >
                            {statusBadge.label}
                          </span>
                        </div>

                        <p className="text-sm font-semibold text-gray-900 break-words">
                          {tx.description}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
                          <span>
                            Vencimento:{' '}
                            <strong className="text-gray-700">
                              {formatDateBR(tx.date)}
                            </strong>
                          </span>
                          {tx.purchaseDate && (
                            <span>Compra: {formatDateBR(tx.purchaseDate)}</span>
                          )}
                          {tx.status === 'PAID' && tx.paymentDate && (
                            <span>
                              {tx.type === 'INCOME' ? 'Recebido em:' : 'Pago em:'}{' '}
                              <strong className="text-emerald-700">
                                {formatDateBR(tx.paymentDate)}
                              </strong>
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Right Values + Action */}
                      <div className="flex flex-wrap sm:flex-nowrap items-center justify-between lg:justify-end gap-4 shrink-0">
                        <div className="grid grid-cols-3 gap-4 text-right">
                          <div>
                            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                              Valor Total
                            </p>
                            <p className="text-sm font-semibold text-gray-800">
                              {formatCurrency(item.originalAmount)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                              {tx.type === 'INCOME' ? 'Já Recebido' : 'Já Pago'}
                            </p>
                            <p className="text-sm font-semibold text-emerald-600">
                              {formatCurrency(item.paidAmount)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                              Restante
                            </p>
                            <p
                              className={`text-sm font-bold ${
                                item.pendingAmount > 0.01
                                  ? item.isOverdue
                                    ? 'text-rose-600'
                                    : 'text-amber-700'
                                  : 'text-gray-400'
                              }`}
                            >
                              {formatCurrency(item.pendingAmount)}
                            </p>
                          </div>
                        </div>

                        {canSettle && !isInlineOpen && (
                          <button
                            type="button"
                            onClick={() => openInlineSettle(item)}
                            className="px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors shadow-sm whitespace-nowrap"
                          >
                            Receber / Dar Baixa
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Inline Settle Form */}
                    {isInlineOpen && (
                      <form
                        onSubmit={(e) => handleConfirmSettle(e, item)}
                        className="mt-4 pt-4 border-t border-gray-100 bg-slate-50/80 rounded-xl p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                            Registrar Recebimento
                          </p>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setSettleAmount(roundMoney(item.pendingAmount))
                              }
                              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white border border-gray-200 text-gray-700 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-700 transition-colors"
                            >
                              Valor Total ({formatCurrency(item.pendingAmount)})
                            </button>
                            {item.pendingAmount > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setSettleAmount(
                                    roundMoney(item.pendingAmount / 2),
                                  )
                                }
                                className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white border border-gray-200 text-gray-700 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-700 transition-colors"
                              >
                                50% ({formatCurrency(roundMoney(item.pendingAmount / 2))})
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                          <div>
                            <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                              Conta Bancária de Entrada *
                            </label>
                            <select
                              required
                              value={settleAccountId}
                              onChange={(e) => setSettleAccountId(e.target.value)}
                              className="w-full px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs text-gray-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                            >
                              <option value="">Selecione a conta...</option>
                              {accounts.map((acc) => (
                                <option key={acc.id} value={acc.id}>
                                  {acc.name}
                                </option>
                              ))}
                            </select>
                            {accounts.length === 0 && (
                              <p className="text-[11px] text-amber-700 mt-1">
                                Cadastre uma conta bancária para dar baixa.
                              </p>
                            )}
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                              Data do Recebimento *
                            </label>
                            <input
                              type="date"
                              required
                              value={settleDate}
                              onChange={(e) => setSettleDate(e.target.value)}
                              className="w-full px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs text-gray-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                              Valor Recebido (R$) *
                            </label>
                            <div className="relative">
                              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-gray-400">
                                R$
                              </span>
                              <NumericFormat
                                required
                                value={settleAmount ?? ''}
                                onValueChange={(values) =>
                                  setSettleAmount(values.floatValue)
                                }
                                thousandSeparator="."
                                decimalSeparator=","
                                decimalScale={2}
                                fixedDecimalScale
                                allowNegative={false}
                                className="w-full pl-8 pr-3 py-2 bg-white border border-gray-200 rounded-xl text-xs font-semibold text-gray-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                              Forma de Pagamento
                            </label>
                            <select
                              value={settlePaymentMethodId}
                              onChange={(e) =>
                                setSettlePaymentMethodId(e.target.value)
                              }
                              className="w-full px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs text-gray-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                            >
                              <option value="">Padrão / Não informado</option>
                              {paymentMethods.map((pm) => (
                                <option key={pm.id} value={pm.id}>
                                  {pm.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                            Descrição da Baixa
                          </label>
                          <input
                            type="text"
                            value={settleDescription}
                            onChange={(e) => setSettleDescription(e.target.value)}
                            placeholder={`Baixa: ${tx.description}`}
                            className="w-full px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs text-gray-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                          />
                        </div>

                        {settleError && (
                          <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
                            {settleError}
                          </div>
                        )}

                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={cancelInlineSettle}
                            disabled={isSubmitting}
                            className="px-3.5 py-2 rounded-xl text-xs font-medium text-gray-600 hover:bg-gray-200/60 transition-colors disabled:opacity-50"
                          >
                            Cancelar
                          </button>
                          <button
                            type="submit"
                            disabled={isSubmitting || accounts.length === 0}
                            className="px-4 py-2 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors shadow-sm disabled:opacity-50"
                          >
                            {isSubmitting
                              ? 'Registrando...'
                              : 'Confirmar Recebimento'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-gray-100 bg-white flex items-center justify-between gap-4 shrink-0">
          <p className="text-xs text-gray-400">
            Exibindo {filteredItems.length} de {items.length}{' '}
            {items.length === 1 ? 'lançamento' : 'lançamentos'}
          </p>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 transition-colors disabled:opacity-50"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
