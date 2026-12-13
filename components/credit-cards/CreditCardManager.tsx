import React, { useEffect, useMemo, useState } from 'react';
import {
  Account,
  CardPurchaseFormat,
  Category,
  Contact,
  CreditCard,
  CreditCardCalculatedSummary,
  CreditCardInvoicePayment,
  CreditCardInvoiceStatus,
  CreditCardInvoiceSummary,
  PayCreditCardInvoicePayload,
  Transaction,
  TransactionSplit,
} from '../../types';
import {
  addMonthsYM,
  calculateCardSummary,
  computeClosingAndDueForInvoiceMonth,
  formatInvoiceMonth,
  getTodayISO,
  parseInvoiceMonth,
  roundMoney,
} from '../../services/creditCardCalculator';
import {
  CreditCardFormModal,
  formatCardCurrency,
  formatCardDateBR,
  formatInvoiceMonthLabel,
  formatInvoiceMonthShort,
  getBrandLabel,
} from './CreditCardFormModal';
import { CreditCardInvoicePayModal } from './CreditCardInvoicePayModal';
import { CardBrandIcon } from '../ui/CardBrandIcon';

interface CreditCardManagerProps {
  creditCards: CreditCard[];
  transactions: Transaction[];
  invoicePayments: CreditCardInvoicePayment[];
  transactionSplits?: TransactionSplit[];
  accounts: Account[];
  categories: Category[];
  contacts: Contact[];
  currency?: string;
  onCreateCard: (
    data: Omit<CreditCard, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
  ) => Promise<void>;
  onUpdateCard: (card: CreditCard) => Promise<void>;
  onDeleteCard: (card: CreditCard) => void;
  onPayInvoice: (payload: PayCreditCardInvoicePayload) => Promise<void>;
  onDeleteInvoicePayment: (payment: CreditCardInvoicePayment) => void;
  onNewCardPurchase?: (cardId: string) => void;
}

const INVOICE_STATUS_CONFIG: Record<
  CreditCardInvoiceStatus,
  { label: string; badgeClass: string; pillDotClass: string }
> = {
  OPEN: {
    label: 'Aberta',
    badgeClass: 'bg-blue-100 text-blue-700 border-blue-200',
    pillDotClass: 'bg-blue-500',
  },
  CLOSED: {
    label: 'Fechada',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
    pillDotClass: 'bg-amber-500',
  },
  PARTIAL: {
    label: 'Parcial',
    badgeClass: 'bg-sky-100 text-sky-800 border-sky-200',
    pillDotClass: 'bg-sky-500',
  },
  PAID: {
    label: 'Paga',
    badgeClass: 'bg-emerald-100 text-emerald-700 border-emerald-200',
    pillDotClass: 'bg-emerald-500',
  },
  OVERDUE: {
    label: 'Vencida',
    badgeClass: 'bg-red-100 text-red-700 border-red-200',
    pillDotClass: 'bg-red-500',
  },
};

const FORMAT_CONFIG: Record<
  CardPurchaseFormat,
  { label: string; badgeClass: string }
> = {
  FULL: {
    label: 'Integral',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  THIRD_PARTY: {
    label: 'Terceiros',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
  },
  MIXED: {
    label: 'Mista',
    badgeClass: 'bg-sky-100 text-sky-800 border-sky-200',
  },
};

export const CreditCardManager: React.FC<CreditCardManagerProps> = ({
  creditCards,
  transactions,
  invoicePayments,
  transactionSplits = [],
  accounts,
  categories,
  contacts,
  currency = 'BRL',
  onCreateCard,
  onUpdateCard,
  onDeleteCard,
  onPayInvoice,
  onDeleteInvoicePayment,
  onNewCardPurchase,
}) => {
  const todayISO = getTodayISO();

  const sortedCards = useMemo(() => {
    return [...creditCards].sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [creditCards]);

  const [selectedCardId, setSelectedCardId] = useState<string>('');
  const [selectedInvoiceMonth, setSelectedInvoiceMonth] = useState<string>('');
  const [isCardModalOpen, setIsCardModalOpen] = useState(false);
  const [editingCard, setEditingCard] = useState<CreditCard | null>(null);
  const [isPayModalOpen, setIsPayModalOpen] = useState(false);

  const accountById = useMemo(() => {
    const map = new Map<string, Account>();
    for (const acc of accounts) map.set(acc.id, acc);
    return map;
  }, [accounts]);

  const categoryById = useMemo(() => {
    const map = new Map<string, Category>();
    for (const cat of categories) map.set(cat.id, cat);
    return map;
  }, [categories]);

  const contactById = useMemo(() => {
    const map = new Map<string, Contact>();
    for (const contact of contacts) map.set(contact.id, contact);
    return map;
  }, [contacts]);

  // Previsões de reembolso vinculadas por sourceCardTransactionId (considerando baixas parciais via parentId)
  const reimbursementsBySourceId = useMemo(() => {
    const paidChildrenSum = new Map<string, number>();
    for (const tx of transactions) {
      if (tx.parentId && tx.status === 'PAID') {
        paidChildrenSum.set(
          tx.parentId,
          roundMoney((paidChildrenSum.get(tx.parentId) || 0) + Number(tx.amount || 0)),
        );
      }
    }

    const map = new Map<
      string,
      {
        id: string;
        contactId?: string;
        contactName: string;
        amount: number;
        paidAmount: number;
        statusLabel: string;
        statusClass: string;
      }[]
    >();

    for (const tx of transactions) {
      if (tx.parentId || !tx.sourceCardTransactionId || !tx.isThirdPartyReimbursement) {
        continue;
      }

      const totalAmt = roundMoney(Number(tx.amount || 0));
      const paidAmt =
        tx.status === 'PAID'
          ? totalAmt
          : Math.min(totalAmt, paidChildrenSum.get(tx.id) || 0);
      const pendingAmt = roundMoney(Math.max(0, totalAmt - paidAmt));

      let statusLabel = 'Pendente';
      let statusClass = 'bg-amber-50 text-amber-700 border-amber-200';

      if (pendingAmt <= 0.01) {
        statusLabel = 'Recebido';
        statusClass = 'bg-emerald-50 text-emerald-700 border-emerald-200';
      } else if (paidAmt > 0) {
        statusLabel = 'Parcial';
        statusClass = 'bg-sky-50 text-sky-700 border-sky-200';
      } else if (tx.date < todayISO) {
        statusLabel = 'Vencido';
        statusClass = 'bg-red-50 text-red-700 border-red-200';
      }

      const contactName =
        (tx.contactId ? contactById.get(tx.contactId)?.fantasyName : undefined) ||
        'Terceiro';

      const list = map.get(tx.sourceCardTransactionId) || [];
      list.push({
        id: tx.id,
        contactId: tx.contactId,
        contactName,
        amount: totalAmt,
        paidAmount: paidAmt,
        statusLabel,
        statusClass,
      });
      map.set(tx.sourceCardTransactionId, list);
    }

    return map;
  }, [transactions, contactById, todayISO]);

  const splitsBySourceId = useMemo(() => {
    const map = new Map<string, TransactionSplit[]>();
    for (const split of transactionSplits) {
      const list = map.get(split.sourceTransactionId) || [];
      list.push(split);
      map.set(split.sourceTransactionId, list);
    }
    return map;
  }, [transactionSplits]);

  const summariesByCardId = useMemo(() => {
    const map = new Map<string, CreditCardCalculatedSummary>();
    for (const card of sortedCards) {
      map.set(
        card.id,
        calculateCardSummary(card, transactions, invoicePayments, todayISO),
      );
    }
    return map;
  }, [sortedCards, transactions, invoicePayments, todayISO]);

  // Garante cartão selecionado válido
  useEffect(() => {
    if (sortedCards.length === 0) {
      if (selectedCardId) setSelectedCardId('');
      return;
    }
    const stillExists = sortedCards.some((c) => c.id === selectedCardId);
    if (!stillExists) {
      setSelectedCardId(sortedCards[0].id);
    }
  }, [sortedCards, selectedCardId]);

  const selectedCard = useMemo(
    () => sortedCards.find((c) => c.id === selectedCardId) || null,
    [sortedCards, selectedCardId],
  );

  const selectedCardSummary = useMemo(
    () => (selectedCard ? summariesByCardId.get(selectedCard.id) || null : null),
    [selectedCard, summariesByCardId],
  );

  // Sincroniza mês da fatura ao trocar de cartão
  useEffect(() => {
    if (!selectedCardSummary) {
      setSelectedInvoiceMonth('');
      return;
    }
    setSelectedInvoiceMonth(selectedCardSummary.currentInvoiceMonth);
  }, [selectedCardId, selectedCardSummary?.currentInvoiceMonth]);

  // Fatura do mês selecionado (ou placeholder zerado para meses sem lançamentos)
  const activeInvoice: CreditCardInvoiceSummary | null = useMemo(() => {
    if (!selectedCard || !selectedCardSummary) return null;
    const targetMonth =
      selectedInvoiceMonth || selectedCardSummary.currentInvoiceMonth;
    const found = selectedCardSummary.invoices.find(
      (inv) => inv.invoiceMonth === targetMonth,
    );
    if (found) return found;

    const schedule = computeClosingAndDueForInvoiceMonth(
      targetMonth,
      selectedCard.closingDay,
      selectedCard.dueDay,
    );
    const status: CreditCardInvoiceStatus =
      todayISO >= schedule.closingDate ? 'CLOSED' : 'OPEN';

    return {
      creditCardId: selectedCard.id,
      invoiceMonth: targetMonth,
      closingDate: schedule.closingDate,
      dueDate: schedule.dueDate,
      totalAmount: 0,
      ownerAmount: 0,
      thirdPartyAmount: 0,
      paidAmount: 0,
      remainingAmount: 0,
      status,
      itemsCount: 0,
      transactions: [],
      payments: [],
    };
  }, [selectedCard, selectedCardSummary, selectedInvoiceMonth, todayISO]);

  // KPIs consolidados no topo
  const kpis = useMemo(() => {
    let totalLimit = 0;
    let totalUsed = 0;
    let activeCount = 0;
    let inactiveCount = 0;
    let openInvoicesTotal = 0;
    let openInvoicesOwner = 0;
    let openInvoicesThirdParty = 0;
    let openInvoicesCount = 0;

    for (const card of sortedCards) {
      const summary = summariesByCardId.get(card.id);
      if (card.isActive) {
        activeCount += 1;
        totalLimit += Number(card.creditLimit || 0);
      } else {
        inactiveCount += 1;
      }

      if (summary) {
        totalUsed += summary.usedLimit;

        for (const inv of summary.invoices) {
          if (inv.remainingAmount > 0.01) {
            openInvoicesCount += 1;
            openInvoicesTotal += inv.remainingAmount;

            if (inv.totalAmount > 0) {
              const ratio = inv.remainingAmount / inv.totalAmount;
              const tpPart = roundMoney(inv.thirdPartyAmount * ratio);
              const ownPart = roundMoney(Math.max(0, inv.remainingAmount - tpPart));
              openInvoicesThirdParty += tpPart;
              openInvoicesOwner += ownPart;
            }
          }
        }
      }
    }

    const normalizedTotalLimit = roundMoney(totalLimit);
    const normalizedTotalUsed = roundMoney(totalUsed);
    const availableLimit = roundMoney(normalizedTotalLimit - normalizedTotalUsed);
    const usagePercent =
      normalizedTotalLimit > 0
        ? roundMoney((normalizedTotalUsed / normalizedTotalLimit) * 100)
        : 0;

    return {
      activeCount,
      inactiveCount,
      totalLimit: normalizedTotalLimit,
      totalUsed: normalizedTotalUsed,
      availableLimit,
      usagePercent,
      openInvoicesTotal: roundMoney(openInvoicesTotal),
      openInvoicesOwner: roundMoney(openInvoicesOwner),
      openInvoicesThirdParty: roundMoney(openInvoicesThirdParty),
      openInvoicesCount,
    };
  }, [sortedCards, summariesByCardId]);

  const handleOpenCreateModal = () => {
    setEditingCard(null);
    setIsCardModalOpen(true);
  };

  const handleOpenEditModal = (card: CreditCard) => {
    setEditingCard(card);
    setIsCardModalOpen(true);
  };

  const handleSaveCardForm = async (
    data: Omit<CreditCard, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
  ) => {
    if (editingCard) {
      await onUpdateCard({
        ...editingCard,
        ...data,
      });
    } else {
      await onCreateCard(data);
    }
  };

  const handleNavigateMonth = (delta: number) => {
    const baseMonth =
      selectedInvoiceMonth || selectedCardSummary?.currentInvoiceMonth;
    if (!baseMonth) return;
    const { year, month } = parseInvoiceMonth(baseMonth);
    const next = addMonthsYM(year, month, delta);
    setSelectedInvoiceMonth(formatInvoiceMonth(next.year, next.month));
  };

  const getUsageBarColor = (percent: number): string => {
    if (percent >= 90) return 'bg-red-500';
    if (percent >= 70) return 'bg-amber-500';
    return 'bg-emerald-500';
  };

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight">
            Cartões de Crédito & Faturas
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Controle limites, datas de fechamento, faturas mensais e compras compartilhadas com terceiros.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenCreateModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-sm transition-colors"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Novo Cartão
        </button>
      </div>

      {/* KPIs Consolidados */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
            Limite Total
          </p>
          <p className="text-2xl font-bold text-gray-900 mt-2">
            {formatCardCurrency(kpis.totalLimit, currency)}
          </p>
          <p className="text-xs text-gray-400 mt-1">
            {kpis.activeCount} {kpis.activeCount === 1 ? 'cartão ativo' : 'cartões ativos'}
            {kpis.inactiveCount > 0 ? ` · ${kpis.inactiveCount} inativo(s)` : ''}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
              Limite Utilizado
            </p>
            <span className="text-xs font-bold text-gray-700">
              {kpis.usagePercent.toFixed(1)}%
            </span>
          </div>
          <p className="text-2xl font-bold text-gray-900 mt-2">
            {formatCardCurrency(kpis.totalUsed, currency)}
          </p>
          <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden mt-2.5">
            <div
              className={`h-full rounded-full transition-all ${getUsageBarColor(kpis.usagePercent)}`}
              style={{ width: `${Math.min(100, Math.max(0, kpis.usagePercent))}%` }}
            />
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
            Limite Disponível
          </p>
          <p
            className={`text-2xl font-bold mt-2 ${
              kpis.availableLimit < 0 ? 'text-red-600' : 'text-emerald-600'
            }`}
          >
            {formatCardCurrency(kpis.availableLimit, currency)}
          </p>
          <p className="text-xs text-gray-400 mt-1">
            Livre para novas compras
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
            Faturas em Aberto
          </p>
          <p className="text-2xl font-bold text-blue-600 mt-2">
            {formatCardCurrency(kpis.openInvoicesTotal, currency)}
          </p>
          <div className="flex items-center justify-between text-[11px] mt-1.5 gap-2">
            <span className="text-gray-600 font-medium truncate">
              Sua Parte: <strong>{formatCardCurrency(kpis.openInvoicesOwner, currency)}</strong>
            </span>
            <span className="text-amber-700 font-medium truncate">
              Terceiros: <strong>{formatCardCurrency(kpis.openInvoicesThirdParty, currency)}</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Lista / Grid de Cartões */}
      {sortedCards.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z"
              />
            </svg>
          </div>
          <p className="text-base font-bold text-gray-800">
            Nenhum cartão de crédito cadastrado
          </p>
          <p className="text-sm text-gray-500 max-w-md mx-auto">
            Cadastre seus cartões para acompanhar faturas automáticas, melhor dia de compra,
            parcelamentos e rateios com terceiros.
          </p>
          <button
            type="button"
            onClick={handleOpenCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-sm transition-colors"
          >
            Cadastrar Primeiro Cartão
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {sortedCards.map((card) => {
              const summary = summariesByCardId.get(card.id);
              const isSelected = card.id === selectedCardId;
              const currentInv = summary?.currentInvoice;
              const currentStatusCfg = currentInv
                ? INVOICE_STATUS_CONFIG[currentInv.status]
                : INVOICE_STATUS_CONFIG.OPEN;
              const usagePct = summary?.usagePercent ?? 0;

              return (
                <div
                  key={card.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedCardId(card.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedCardId(card.id);
                    }
                  }}
                  className={`text-left bg-white rounded-2xl border transition-all cursor-pointer overflow-hidden flex flex-col ${
                    isSelected
                      ? 'border-blue-500 ring-2 ring-blue-100 shadow-md'
                      : 'border-gray-100 shadow-sm hover:border-gray-300 hover:shadow'
                  } ${!card.isActive ? 'opacity-80' : ''}`}
                >
                  {/* Face estilizada do cartão */}
                  <div
                    className="relative p-4 text-white overflow-hidden"
                    style={{
                      background: `linear-gradient(135deg, ${card.color} 0%, ${card.color}dd 65%, #020617 100%)`,
                    }}
                  >
                    <div className="absolute -right-6 -top-6 w-24 h-24 rounded-full bg-white/10 pointer-events-none" />
                    <div className="relative flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-base font-bold truncate">{card.name}</p>
                        <p className="font-mono text-xs text-white/80 tracking-widest mt-0.5">
                          •••• {card.lastFourDigits || '••••'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {!card.isActive && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-red-500/85 text-white">
                            Inativo
                          </span>
                        )}
                        <CardBrandIcon brand={card.brand} size="md" variant="badge" />
                      </div>
                    </div>

                    <div className="relative flex items-center justify-between text-[11px] text-white/80 mt-4 pt-2.5 border-t border-white/15">
                      <span>Fecha dia {String(card.closingDay).padStart(2, '0')}</span>
                      <span>Vence dia {String(card.dueDay).padStart(2, '0')}</span>
                      <span className="font-semibold text-emerald-200">
                        Melhor dia: {String(summary?.bestPurchaseDay ?? card.closingDay).padStart(2, '0')}
                      </span>
                    </div>
                  </div>

                  {/* Corpo do Card */}
                  <div className="p-4 space-y-3.5 flex-1 flex flex-col justify-between">
                    <div className="space-y-3">
                      {/* Utilização de limite */}
                      <div>
                        <div className="flex items-center justify-between text-xs mb-1.5">
                          <span className="text-gray-500 font-medium">
                            Utilizado:{' '}
                            <strong className="text-gray-900">
                              {formatCardCurrency(summary?.usedLimit ?? 0, currency)}
                            </strong>
                          </span>
                          <span className="font-bold text-gray-700">
                            {usagePct.toFixed(0)}%
                          </span>
                        </div>
                        <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${getUsageBarColor(usagePct)}`}
                            style={{
                              width: `${Math.min(100, Math.max(0, usagePct))}%`,
                            }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-gray-400 mt-1">
                          <span>
                            Disp.:{' '}
                            <strong
                              className={
                                (summary?.availableLimit ?? 0) < 0
                                  ? 'text-red-600'
                                  : 'text-emerald-600'
                              }
                            >
                              {formatCardCurrency(summary?.availableLimit ?? card.creditLimit, currency)}
                            </strong>
                          </span>
                          <span>
                            Limite: {formatCardCurrency(card.creditLimit, currency)}
                          </span>
                        </div>
                      </div>

                      {/* Fatura Atual */}
                      <div className="flex items-center justify-between p-2.5 rounded-xl bg-gray-50 border border-gray-100">
                        <div>
                          <p className="text-[11px] text-gray-500 font-medium">
                            Fatura atual (
                            {currentInv
                              ? formatInvoiceMonthShort(currentInv.invoiceMonth)
                              : '-'}
                            )
                          </p>
                          <p className="text-base font-bold text-gray-900">
                            {formatCardCurrency(currentInv?.totalAmount ?? 0, currency)}
                          </p>
                        </div>
                        <span
                          className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold border ${currentStatusCfg.badgeClass}`}
                        >
                          {currentStatusCfg.label}
                        </span>
                      </div>
                    </div>

                    {/* Botões do cartão */}
                    <div
                      className="flex items-center justify-between gap-2 pt-2 border-t border-gray-100"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={!onNewCardPurchase || !card.isActive}
                        onClick={() => onNewCardPurchase?.(card.id)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:bg-gray-100 disabled:text-gray-400 text-white transition-colors"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                        Lançar Compra
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenEditModal(card)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 transition-colors"
                      >
                        Editar
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteCard(card)}
                        className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                        title="Excluir cartão"
                        aria-label={`Excluir cartão ${card.name}`}
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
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

          {/* Painel de Faturas do Cartão Selecionado */}
          {selectedCard && selectedCardSummary && activeInvoice && (
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
              {/* Barra Superior do Painel de Faturas */}
              <div className="p-5 border-b border-gray-100 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <span
                      className="w-3.5 h-10 rounded-full shrink-0"
                      style={{ backgroundColor: selectedCard.color }}
                    />
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <CardBrandIcon brand={selectedCard.brand} size="sm" variant="badge" />
                        <h2 className="text-lg font-bold text-gray-900">
                          Faturas · {selectedCard.name}
                        </h2>
                        <span
                          className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                            INVOICE_STATUS_CONFIG[activeInvoice.status].badgeClass
                          }`}
                        >
                          {INVOICE_STATUS_CONFIG[activeInvoice.status].label}
                        </span>
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5">
                        Fechamento: <strong>{formatCardDateBR(activeInvoice.closingDate)}</strong> ·{' '}
                        Vencimento: <strong>{formatCardDateBR(activeInvoice.dueDate)}</strong>
                        {selectedCard.notes ? ` · ${selectedCard.notes}` : ''}
                      </p>
                    </div>
                  </div>

                  {/* Navegador Mensal */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="inline-flex items-center bg-gray-100 rounded-xl p-1">
                      <button
                        type="button"
                        onClick={() => handleNavigateMonth(-1)}
                        className="p-2 rounded-lg text-gray-600 hover:bg-white hover:text-gray-900 transition-colors"
                        aria-label="Mês anterior"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                        </svg>
                      </button>
                      <span className="px-3 text-sm font-bold text-gray-800 min-w-[165px] text-center">
                        {formatInvoiceMonthLabel(activeInvoice.invoiceMonth)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleNavigateMonth(1)}
                        className="p-2 rounded-lg text-gray-600 hover:bg-white hover:text-gray-900 transition-colors"
                        aria-label="Próximo mês"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                        </svg>
                      </button>
                    </div>

                    {activeInvoice.remainingAmount > 0 && (
                      <button
                        type="button"
                        onClick={() => setIsPayModalOpen(true)}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold shadow-sm transition-colors"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                        </svg>
                        Pagar Fatura
                      </button>
                    )}
                  </div>
                </div>

                {/* Pílulas das faturas existentes */}
                {selectedCardSummary.invoices.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {selectedCardSummary.invoices.map((inv) => {
                      const isCurrentPill = inv.invoiceMonth === activeInvoice.invoiceMonth;
                      const statusCfg = INVOICE_STATUS_CONFIG[inv.status];
                      return (
                        <button
                          key={inv.invoiceMonth}
                          type="button"
                          onClick={() => setSelectedInvoiceMonth(inv.invoiceMonth)}
                          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold whitespace-nowrap transition-all ${
                            isCurrentPill
                              ? 'border-blue-500 bg-blue-50 text-blue-900 ring-2 ring-blue-100'
                              : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                          }`}
                        >
                          <span className={`w-2 h-2 rounded-full ${statusCfg.pillDotClass}`} />
                          <span>{formatInvoiceMonthShort(inv.invoiceMonth)}</span>
                          <span className="text-gray-400">·</span>
                          <span>{formatCardCurrency(inv.totalAmount, currency)}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold border ${statusCfg.badgeClass}`}
                          >
                            {statusCfg.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Resumo da fatura do mês selecionado */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-1">
                  <div className="rounded-xl bg-gray-50 border border-gray-100 p-3">
                    <p className="text-[11px] font-semibold text-gray-500 uppercase">
                      Total da Fatura
                    </p>
                    <p className="text-lg font-bold text-gray-900 mt-1">
                      {formatCardCurrency(activeInvoice.totalAmount, currency)}
                    </p>
                    <p className="text-[11px] text-gray-400">
                      {activeInvoice.itemsCount}{' '}
                      {activeInvoice.itemsCount === 1 ? 'lançamento' : 'lançamentos'}
                    </p>
                  </div>

                  <div className="rounded-xl bg-blue-50/60 border border-blue-100 p-3">
                    <p className="text-[11px] font-semibold text-blue-700 uppercase">
                      Sua Parte (Dono)
                    </p>
                    <p className="text-lg font-bold text-blue-900 mt-1">
                      {formatCardCurrency(activeInvoice.ownerAmount, currency)}
                    </p>
                    <p className="text-[11px] text-blue-700/75">Custo próprio</p>
                  </div>

                  <div className="rounded-xl bg-amber-50/70 border border-amber-100 p-3">
                    <p className="text-[11px] font-semibold text-amber-800 uppercase">
                      Parte Terceiros
                    </p>
                    <p className="text-lg font-bold text-amber-900 mt-1">
                      {formatCardCurrency(activeInvoice.thirdPartyAmount, currency)}
                    </p>
                    <p className="text-[11px] text-amber-700/80">A receber / rateio</p>
                  </div>

                  <div className="rounded-xl bg-emerald-50/60 border border-emerald-100 p-3">
                    <p className="text-[11px] font-semibold text-emerald-700 uppercase">
                      Já Pago
                    </p>
                    <p className="text-lg font-bold text-emerald-700 mt-1">
                      {formatCardCurrency(activeInvoice.paidAmount, currency)}
                    </p>
                    <p className="text-[11px] text-emerald-700/75">
                      {activeInvoice.payments.length}{' '}
                      {activeInvoice.payments.length === 1 ? 'pagamento' : 'pagamentos'}
                    </p>
                  </div>

                  <div className="col-span-2 sm:col-span-1 rounded-xl bg-slate-900 text-white p-3">
                    <p className="text-[11px] font-semibold text-slate-300 uppercase">
                      Restante a Pagar
                    </p>
                    <p className="text-lg font-bold mt-1">
                      {formatCardCurrency(activeInvoice.remainingAmount, currency)}
                    </p>
                    <p className="text-[11px] text-slate-300">
                      Vence {formatCardDateBR(activeInvoice.dueDate)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Pagamentos efetuados naquela fatura */}
              {activeInvoice.payments.length > 0 && (
                <div className="px-5 py-4 bg-emerald-50/40 border-b border-gray-100 space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-600">
                    Pagamentos Registrados nesta Fatura
                  </h3>
                  <div className="divide-y divide-gray-200/70 bg-white rounded-xl border border-gray-200/80 overflow-hidden">
                    {activeInvoice.payments.map((payment) => {
                      const accountName = payment.accountId
                        ? accountById.get(payment.accountId)?.name || 'Conta removida'
                        : 'Sem conta informada';
                      return (
                        <div
                          key={payment.id}
                          className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm"
                        >
                          <div className="flex items-center gap-3 flex-wrap">
                            <span className="inline-flex px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-xs font-bold">
                              {formatCardDateBR(payment.paymentDate)}
                            </span>
                            <span className="font-semibold text-gray-800">{accountName}</span>
                            {payment.notes && (
                              <span className="text-xs text-gray-500">· {payment.notes}</span>
                            )}
                          </div>
                          <div className="flex items-center justify-between sm:justify-end gap-3">
                            <span className="font-bold text-emerald-700">
                              {formatCardCurrency(payment.amount, currency)}
                            </span>
                            <button
                              type="button"
                              onClick={() => onDeleteInvoicePayment(payment)}
                              className="px-2.5 py-1 rounded-lg text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 border border-red-200/80 transition-colors"
                            >
                              Estornar
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Tabela de compras da fatura */}
              {activeInvoice.transactions.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <p className="text-sm font-semibold text-gray-700">
                    Nenhuma compra lançada na fatura de{' '}
                    {formatInvoiceMonthLabel(activeInvoice.invoiceMonth)}
                  </p>
                  <p className="text-xs text-gray-400">
                    Navegue entre os meses acima ou lance uma nova compra neste cartão.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-gray-50/80 border-b border-gray-100 text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                        <th className="py-3.5 px-4">Data da Compra</th>
                        <th className="py-3.5 px-4">Descrição</th>
                        <th className="py-3.5 px-4 text-center">Parcela</th>
                        <th className="py-3.5 px-4">Categoria</th>
                        <th className="py-3.5 px-4">Formato & Terceiros</th>
                        <th className="py-3.5 px-4 text-right">Valor Total</th>
                        <th className="py-3.5 px-4 text-right">Sua Parte</th>
                        <th className="py-3.5 px-4 text-right">Parte Terceiros</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-sm">
                      {activeInvoice.transactions.map((tx) => {
                        const category = tx.categoryId
                          ? categoryById.get(tx.categoryId)
                          : undefined;
                        const format: CardPurchaseFormat =
                          tx.cardPurchaseFormat || 'FULL';
                        const formatCfg = FORMAT_CONFIG[format] || FORMAT_CONFIG.FULL;

                        const ownerAmt =
                          typeof tx.ownerAmount === 'number'
                            ? tx.ownerAmount
                            : format === 'THIRD_PARTY'
                              ? 0
                              : Number(tx.amount || 0);
                        const thirdPartyAmt = Number(tx.thirdPartyAmount || 0);

                        const reimbursements =
                          reimbursementsBySourceId.get(tx.id) || [];
                        const fallbackSplits =
                          reimbursements.length === 0
                            ? splitsBySourceId.get(tx.id) || []
                            : [];

                        const isFixedCardTx =
                          tx.isRecurring && tx.recurringType === 'FIXED';
                        const installmentLabel = isFixedCardTx
                          ? 'Fixa / Assinatura'
                          : tx.installmentCurrent && tx.installmentTotal
                          ? `${tx.installmentCurrent}/${tx.installmentTotal}`
                          : '1/1';

                        return (
                          <tr key={tx.id} className="hover:bg-gray-50/60 transition-colors">
                            <td className="py-3.5 px-4 whitespace-nowrap text-gray-700 font-medium">
                              {formatCardDateBR(tx.purchaseDate || tx.date)}
                            </td>

                            <td className="py-3.5 px-4 min-w-[200px]">
                              <p className="font-semibold text-gray-900">
                                {tx.description}
                              </p>
                              {tx.observation && (
                                <p className="text-xs text-gray-400 truncate max-w-xs">
                                  {tx.observation}
                                </p>
                              )}
                            </td>

                            <td className="py-3.5 px-4 text-center whitespace-nowrap">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded-md text-xs font-semibold ${
                                  isFixedCardTx
                                    ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                    : 'bg-gray-100 text-gray-700'
                                }`}
                              >
                                {installmentLabel}
                              </span>
                            </td>

                            <td className="py-3.5 px-4 whitespace-nowrap">
                              {category ? (
                                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-700">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: category.color || '#64748B' }}
                                  />
                                  {category.name}
                                </span>
                              ) : (
                                <span className="text-xs text-gray-400">Sem categoria</span>
                              )}
                            </td>

                            <td className="py-3.5 px-4 min-w-[210px]">
                              <div className="space-y-1.5">
                                <span
                                  className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold border ${formatCfg.badgeClass}`}
                                >
                                  {formatCfg.label}
                                </span>

                                {reimbursements.length > 0 && (
                                  <div className="flex flex-col gap-1">
                                    {reimbursements.map((r) => (
                                      <div
                                        key={r.id}
                                        className="flex items-center gap-1.5 text-[11px] flex-wrap"
                                      >
                                        <span className="font-semibold text-gray-700">
                                          {r.contactName}
                                        </span>
                                        <span className="text-gray-400">
                                          ({formatCardCurrency(r.amount, currency)})
                                        </span>
                                        <span
                                          className={`px-1.5 py-0.2 rounded border text-[10px] font-bold ${r.statusClass}`}
                                        >
                                          {r.statusLabel}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {reimbursements.length === 0 && fallbackSplits.length > 0 && (
                                  <div className="flex flex-col gap-1">
                                    {fallbackSplits.map((sp) => (
                                      <div
                                        key={sp.id}
                                        className="flex items-center gap-1.5 text-[11px] flex-wrap"
                                      >
                                        <span className="font-semibold text-gray-700">
                                          {contactById.get(sp.contactId)?.fantasyName || 'Terceiro'}
                                        </span>
                                        <span className="text-gray-400">
                                          ({formatCardCurrency(sp.amount, currency)})
                                        </span>
                                        <span className="px-1.5 py-0.2 rounded border text-[10px] font-bold bg-amber-50 text-amber-700 border-amber-200">
                                          Previsto
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </td>

                            <td className="py-3.5 px-4 text-right whitespace-nowrap font-bold text-gray-900">
                              {formatCardCurrency(tx.amount, currency)}
                            </td>

                            <td className="py-3.5 px-4 text-right whitespace-nowrap font-semibold text-blue-700">
                              {formatCardCurrency(ownerAmt, currency)}
                            </td>

                            <td className="py-3.5 px-4 text-right whitespace-nowrap font-semibold text-amber-700">
                              {thirdPartyAmt > 0
                                ? formatCardCurrency(thirdPartyAmt, currency)
                                : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Modais */}
      <CreditCardFormModal
        isOpen={isCardModalOpen}
        onClose={() => {
          setIsCardModalOpen(false);
          setEditingCard(null);
        }}
        onSubmit={handleSaveCardForm}
        initialData={editingCard}
        accounts={accounts}
        currency={currency}
      />

      <CreditCardInvoicePayModal
        isOpen={isPayModalOpen}
        onClose={() => setIsPayModalOpen(false)}
        card={selectedCard}
        invoice={activeInvoice}
        accounts={accounts}
        currency={currency}
        onSubmit={onPayInvoice}
      />
    </div>
  );
};
