import React, { useState, useMemo, useEffect, useRef } from "react";
import {
  Transaction,
  Account,
  Category,
  TransactionType,
  TransactionStatus,
  PaymentMethod,
  Contact,
  CreditCard,
  Asset,
} from "../types";
import { MonthSelector } from "./ui/MonthSelector";
import { Button } from "./ui/Button";
import { BankIcon } from "./ui/BankIcon";
import { CardBrandIcon } from "./ui/CardBrandIcon";
import { exportTransactionsToPdf } from "../services/pdfExportService";
import {
  getLocalTodayISO,
  getMonthRangeISO,
  normalizeISODate,
} from "../services/dateUtils";

interface TransactionListProps {
  transactions: Transaction[];
  accounts: Account[];
  categories: Category[];
  contacts?: Contact[];
  creditCards?: CreditCard[];
  assets?: Asset[];
  onDelete: (id: string, force?: boolean) => void;
  onEdit: (transaction: Transaction) => void;
  onToggleStatus: (id: string) => void;
  onSettleTransaction: (
    id: string,
    amount: number,
    date: string,
    description: string,
    accountId: string,
    paymentMethodId?: string,
    tags?: string[],
    observation?: string,
    file?: File
  ) => void;
  paymentMethods: PaymentMethod[];
  availableTags: string[];
  initialDateRange?: { start: string; end: string };
  initialHighlightedId?: string;
}


const TransactionRow: React.FC<{
  tx: Transaction;
  isChild?: boolean;
  index?: number;
  accounts: Account[];
  categories: Category[];
  categoryCodeMap: Map<string, string>;
  childrenMap: Map<string, Transaction[]>;
  expandedParents: Set<string>;
  onToggleExpand: (id: string) => void;
  onDelete: (id: string) => void;
  onEdit: (t: Transaction) => void;
  onSettle: (t: Transaction, balance: number) => void;
  onToggleStatus: (id: string) => void;
  highlightedId?: string;
  visibleColumns: Record<string, boolean>;
  contacts?: Contact[];
  creditCards?: CreditCard[];
  assets?: Asset[];
}> = ({
  tx,
  isChild = false,
  index = 0,
  accounts,
  categories,
  categoryCodeMap,
  childrenMap,
  expandedParents,
  onToggleExpand,
  onDelete,
  onEdit,
  onSettle,
  onToggleStatus,
  highlightedId,
  visibleColumns,
  contacts = [],
  creditCards = [],
  assets = [],
}) => {
  const account = tx.accountId ? accounts.find((a) => a.id === tx.accountId) : undefined;
  const creditCard = tx.creditCardId ? creditCards.find((c) => c.id === tx.creditCardId) : undefined;
  const linkedAsset = tx.assetId ? assets.find((a) => a.id === tx.assetId) : undefined;
  const category = categories.find((c) => c.id === tx.categoryId);
  const contact = contacts.find((c) => c.id === tx.contactId);
  const catCode = category ? categoryCodeMap.get(category.id) : "";

  const rawDate = normalizeISODate(
    isChild && tx.paymentDate ? tx.paymentDate : tx.date
  );
  const dateObj = new Date((rawDate || getLocalTodayISO()) + "T00:00:00");
  const formattedDate = dateObj.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  });

  const children = !isChild ? childrenMap.get(tx.id) || [] : [];
  const hasChildren = children.length > 0;
  const isExpanded = expandedParents.has(tx.id);

  const totalRealized = children.reduce(
    (sum, c) => sum + (c.status === "PAID" ? c.amount : 0),
    0
  );
  const isFullyPaid = tx.status === "PAID";
  const effectiveRealized = hasChildren ? totalRealized : (isFullyPaid ? tx.amount : 0);
  const balance = Math.max(0, tx.amount - effectiveRealized);

  const isOverdue =
    !isFullyPaid &&
    normalizeISODate(tx.date) < getLocalTodayISO() &&
    !isChild;
  const isPartial = !isFullyPaid && totalRealized > 0 && !isChild;

  const formatBRL = (val: number) =>
    `R$ ${val.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`;

  const typeColor =
    tx.type === "INCOME"
      ? "text-emerald-600"
      : tx.type === "EXPENSE"
      ? "text-rose-600"
      : "text-blue-600";
  const typeLabel =
    tx.type === "INCOME"
      ? "Receita"
      : tx.type === "EXPENSE"
      ? "Despesa"
      : "Transf.";

  return (
    <React.Fragment>
      <tr
        id={`tx-${tx.id}`}
        className={`group transition-colors border-b border-gray-100 cursor-pointer ${
            tx.id === highlightedId ? "bg-yellow-50 border-l-4 border-yellow-400" :
          isChild
            ? "bg-blue-50/30"
            : isExpanded
            ? "bg-blue-50/80 shadow-sm"
            : "bg-white hover:bg-gray-50/50"
        }`}
        onClick={() => onEdit(tx)}
      >
        {/* DATA */}
        {visibleColumns.vencimento && (
        <td
          className={`px-4 py-2 whitespace-nowrap align-middle text-center w-20 ${
            isChild
              ? "border-l-4 border-blue-300"
              : isExpanded
              ? "border-l-[6px] border-blue-800"
              : ""
          }`}
        >
          <span
            className={`text-sm ${isChild ? "text-gray-400" : "text-gray-700"}`}
          >
            {formattedDate}
          </span>
        </td>
        )}

        {/* TIPO */}
        {visibleColumns.tipo && (
        <td className="px-4 py-2 align-middle whitespace-nowrap text-center">
          <span
            className={`text-[10px] font-semibold uppercase ${typeColor} inline-flex items-center justify-center w-8 h-8 rounded-full bg-opacity-10 ${
              tx.type === "INCOME"
                ? "bg-emerald-100"
                : tx.type === "EXPENSE"
                ? "bg-rose-100"
                : "bg-blue-100"
            }`}
            title={typeLabel}
          >
            {tx.type === "INCOME" ? (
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
            ) : tx.type === "EXPENSE" ? (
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
                  d="M13 17h8m0 0V9m0 8l-8-8-4 4-6-6"
                />
              </svg>
            ) : (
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
                  d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
                />
              </svg>
            )}
          </span>
        </td>
        )}

        {/* CATEGORIA */}
        {visibleColumns.categoria && (
        <td className="px-4 py-2 align-middle whitespace-nowrap">
          {!isChild && category ? (
            <span className="text-xs text-gray-600">{category.name}</span>
          ) : isChild ? (
            <span className="text-xs text-blue-600 italic pl-4 font-bold">
              ↳ {tx.type === "INCOME" ? "Recebimento" : "Pagamento"} parcial
            </span>
          ) : (
            <span className="text-gray-300">-</span>
          )}
        </td>
        )}

        {/* PESSOA */}
        {visibleColumns.pessoa && (
        <td className="px-4 py-2 align-middle">
          <div className="flex flex-col">
            <span className="text-[11px] font-medium text-gray-700 truncate max-w-[150px]">
              {contact ? contact.fantasyName : <span className="text-gray-300">-</span>}
            </span>
            {contact && contact.cpfCnpj && (
              <span className="text-[9px] text-gray-400">
                {contact.cpfCnpj}
              </span>
            )}
          </div>
        </td>
        )}

        {/* DESCRIÇÃO */}
        {visibleColumns.descricao && (
        <td className="px-4 py-2 align-middle">
          <div className="flex items-center flex-wrap gap-1.5">
            <span
              className={`text-sm ${
                isChild ? "text-gray-600 italic font-medium" : "text-gray-700"
              } truncate max-w-[220px]`}
            >
              {tx.description}
              {tx.isRecurring && (
                <span className="ml-1 text-[10px] text-gray-400 font-medium">
                  {tx.recurringType === "FIXED"
                    ? "(Fixo)"
                    : `(${tx.installmentCurrent}/${tx.installmentTotal})`}
                </span>
              )}
            </span>
            {!isChild && tx.creditCardId && (
              <span
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200 whitespace-nowrap"
                title={creditCard ? `Cartão: ${creditCard.name}` : "Cartão de Crédito"}
              >
                <svg className="w-3 h-3 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z"
                  />
                </svg>
                {creditCard ? creditCard.name : "Cartão"}
              </span>
            )}
            {!isChild && tx.cardPurchaseFormat && (
              <span
                className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-semibold border whitespace-nowrap ${
                  tx.cardPurchaseFormat === "FULL"
                    ? "bg-sky-50 text-sky-700 border-sky-200"
                    : tx.cardPurchaseFormat === "THIRD_PARTY"
                    ? "bg-amber-50 text-amber-700 border-amber-200"
                    : "bg-teal-50 text-teal-700 border-teal-200"
                }`}
              >
                {tx.cardPurchaseFormat === "FULL"
                  ? "Integral"
                  : tx.cardPurchaseFormat === "THIRD_PARTY"
                  ? "Terceiros"
                  : "Mista"}
              </span>
            )}
            {!isChild && tx.isThirdPartyReimbursement && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
                Reembolso Terceiro
              </span>
            )}
            {!isChild && tx.isCardInvoicePayment && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 whitespace-nowrap">
                Pagto. Fatura
              </span>
            )}
            {!isChild && tx.assetId && (
              <span
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-teal-50 text-teal-700 border border-teal-200 whitespace-nowrap"
                title={`Patrimônio vinculado: ${linkedAsset ? linkedAsset.name : "Patrimônio"}`}
              >
                <svg className="w-3 h-3 text-teal-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"
                  />
                </svg>
                <span className="truncate max-w-[130px]">
                  {linkedAsset ? linkedAsset.name : "Patrimônio"}
                </span>
              </span>
            )}
            {!isChild && hasChildren && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleExpand(tx.id);
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold transition-all active:scale-95 shadow-sm border ${
                  isExpanded
                    ? "bg-blue-600 text-white border-blue-600 shadow-blue-200"
                    : "bg-white text-blue-600 border-blue-100 hover:bg-blue-50"
                }`}
              >
                <span>{children.length}</span>
                <svg
                  className={`w-3.5 h-3.5 transition-transform duration-300 ${
                    isExpanded ? "rotate-180" : ""
                  }`}
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={3}
                    d="M19 9l-7 7-7-7"
                  />
                </svg>
              </button>
            )}
          </div>
        </td>
        )}

        {/* CONTA */}
        {visibleColumns.conta && (
        <td className="px-4 py-2 align-middle whitespace-nowrap">
          {account ? (
            <span
              className="inline-flex items-center gap-1.5 text-xs text-gray-600 font-medium"
              title={account.name}
            >
              <BankIcon account={account} size="xs" />
              <span className="uppercase truncate max-w-[140px]">
                {account.name}
              </span>
            </span>
          ) : creditCard ? (
            <span
              className="inline-flex items-center gap-1.5 text-xs text-slate-600 font-medium"
              title={`Cartão de Crédito: ${creditCard.name}`}
            >
              <CardBrandIcon
                brand={creditCard.brand}
                size="xs"
                variant="badge"
                showLabelFallback={false}
              />
              <span className="truncate max-w-[140px]">
                {creditCard.name}
                {creditCard.lastFourDigits ? ` •••• ${creditCard.lastFourDigits}` : ""}
              </span>
            </span>
          ) : tx.creditCardId ? (
            <span className="text-xs text-slate-500">Cartão</span>
          ) : (
            <span className="text-gray-300">-</span>
          )}
        </td>
        )}

        {/* VALORES */}
        {visibleColumns.previsto && (
        <td className="px-4 py-2 text-right align-middle whitespace-nowrap">
          {!isChild ? (
            <span className={`text-sm font-semibold ${typeColor}`}>
              {formatBRL(tx.amount)}
            </span>
          ) : (
            <span className="text-gray-300">-</span>
          )}
        </td>
        )}
        {visibleColumns.realizado && (
        <td className="px-4 py-2 text-right align-middle whitespace-nowrap">
          <span className="text-sm text-gray-600">
            {isChild ? formatBRL(tx.amount) : formatBRL(effectiveRealized)}
          </span>
        </td>
        )}
        {visibleColumns.saldo && (
        <td className="px-4 py-2 text-right align-middle whitespace-nowrap">
          {!isChild ? (
            <span
              className={`text-sm ${
                isPartial ? "text-amber-600" : "text-gray-700"
              }`}
            >
              {formatBRL(balance)}
            </span>
          ) : (
            <span className="text-gray-300">-</span>
          )}
        </td>
        )}

        {/* STATUS */}
        {visibleColumns.status && (
        <td className="px-4 py-2 align-middle text-center whitespace-nowrap">
          <div className="flex justify-center">
            <span
              className={`flex items-center justify-center w-7 h-7 rounded-full transition-all ${
                isFullyPaid
                  ? "bg-emerald-100 text-emerald-600"
                  : isPartial
                  ? "bg-amber-100 text-amber-600"
                  : isOverdue
                  ? "bg-rose-100 text-rose-600"
                  : "bg-gray-100 text-gray-400"
              }`}
              title={
                isFullyPaid
                  ? "Liquidado"
                  : isPartial
                  ? "Parcialmente Pago"
                  : isOverdue
                  ? "Atrasado"
                  : "Pendente"
              }
            >
              {isFullyPaid ? (
                <svg
                  className="w-4 h-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2.5}
                    d="M5 13l4 4L19 7"
                  />
                </svg>
              ) : isPartial ? (
                <svg
                  className="w-4 h-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2.5}
                    d="M20 12h-8V4a8 8 0 10 0 16 8 8 0 000-16z"
                  />
                </svg>
              ) : isOverdue ? (
                <svg
                  className="w-4 h-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2.5}
                    d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              ) : (
                <svg
                  className="w-4 h-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2.5}
                    d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              )}
            </span>
          </div>
        </td>
        )}

        {/* AÇÕES */}
        {visibleColumns.acoes && (
        <td className="px-4 py-2 text-right align-middle whitespace-nowrap">
          <div className="inline-flex items-center gap-1">
            {!isFullyPaid && !isChild && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSettle(tx, balance);
                }}
                className="p-1.5 text-emerald-500 hover:bg-emerald-50 rounded-lg transition-colors"
                title={balance < tx.amount ? "Registrar Pagamento Parcial" : "Efetivar Pagamento"}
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
                    d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              </button>
            )}
            {!isFullyPaid && isChild && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleStatus(tx.id);
                }}
                className="p-1.5 text-emerald-500 hover:bg-emerald-50 rounded-lg transition-colors"
                title="Marcar como Pago"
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
                    d="M5 13l4 4L19 7"
                  />
                </svg>
              </button>
            )}
            {isFullyPaid && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleStatus(tx.id);
                }}
                className="p-1.5 text-gray-400 hover:text-amber-500 hover:bg-amber-50 rounded-lg transition-colors"
                title="Marcar como Pendente"
              >
                <svg
                  className="w-4 h-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEdit(tx);
              }}
              className="p-1.5 text-amber-500 hover:bg-amber-50 rounded-lg transition-colors"
              title="Editar"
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
              onClick={(e) => {
                e.stopPropagation();
                onDelete(tx.id);
              }}
              className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition-colors"
              title="Excluir"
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
        </td>
        )}
      </tr>
      {isExpanded &&
        children.map((child, idx) => (
          <TransactionRow
            key={child.id}
            tx={child}
            isChild={true}
            index={idx}
            accounts={accounts}
            categories={categories}
            contacts={contacts}
            creditCards={creditCards}
            assets={assets}
            categoryCodeMap={categoryCodeMap}
            childrenMap={childrenMap}
            expandedParents={expandedParents}
            onToggleExpand={onToggleExpand}
            onDelete={onDelete}
            onEdit={onEdit}
            onSettle={onSettle}
            onToggleStatus={onToggleStatus}
            visibleColumns={visibleColumns}
          />
        ))}
    </React.Fragment>
  );
};

export const TransactionList: React.FC<TransactionListProps> = ({
  transactions,
  accounts,
  categories,
  contacts = [],
  creditCards = [],
  assets = [],
  onDelete,
  onEdit,
  onSettleTransaction,
  onToggleStatus,
  paymentMethods,
  availableTags,
  initialDateRange,
  initialHighlightedId
}) => {
  // Inicializar datas com o primeiro e último dia do mês atual
  const [startDate, setStartDate] = useState(() => {
    if (initialDateRange) return initialDateRange.start;
    const d = new Date();
    return getMonthRangeISO(d.getFullYear(), d.getMonth()).start;
  });
  const [endDate, setEndDate] = useState(() => {
    if (initialDateRange) return initialDateRange.end;
    const d = new Date();
    return getMonthRangeISO(d.getFullYear(), d.getMonth()).end;
  });

  // Update effect in case props change while mounted or re-mounted
  useEffect(() => {
    if (initialDateRange) {
        setStartDate(initialDateRange.start);
        setEndDate(initialDateRange.end);
    }
  }, [initialDateRange]);

  // Scroll effect
  useEffect(() => {
      if (!initialHighlightedId) return;
      const timer = window.setTimeout(() => {
          const el = document.getElementById(`tx-${initialHighlightedId}`);
          if (el) {
              el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
      }, 800);
      return () => window.clearTimeout(timer);
  }, [initialHighlightedId, startDate]);

  const [filterType, setFilterType] = useState<
    "ALL" | "INCOME" | "EXPENSE" | "TRANSFER"
  >("ALL");
  const [filterStatus, setFilterStatus] = useState<
    "ALL" | "PAID" | "PENDING" | "PARTIAL"
  >("ALL");
  const [filterCategory, setFilterCategory] = useState<string>("ALL");
  const [filterAccount, setFilterAccount] = useState<string>("ALL");
  const [filterTag, setFilterTag] = useState<string>("ALL");
  const [filterContact, setFilterContact] = useState<string>("ALL");
  const [filterAsset, setFilterAsset] = useState<string>("ALL");
  const [onlyFixedExpenses, setOnlyFixedExpenses] = useState(false);
  const [categorySearch, setCategorySearch] = useState("");
  const [ignoreDate, setIgnoreDate] = useState(false);
  const [showCustomRange, setShowCustomRange] = useState(false);
  const [isOpenType, setIsOpenType] = useState(false);
  const [isOpenStatus, setIsOpenStatus] = useState(false);
  const [isOpenCategory, setIsOpenCategory] = useState(false);
  const [isOpenAccount, setIsOpenAccount] = useState(false);
  const [isOpenTag, setIsOpenTag] = useState(false);

  // Efeito para fechar dropdowns ao clicar fora
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (typeRef.current && !typeRef.current.contains(event.target as Node)) {
        setIsOpenType(false);
      }
      if (
        statusRef.current &&
        !statusRef.current.contains(event.target as Node)
      ) {
        setIsOpenStatus(false);
      }
      if (
        categoryRef.current &&
        !categoryRef.current.contains(event.target as Node)
      ) {
        setIsOpenCategory(false);
        setCategorySearch("");
      }
      if (
        accountRef.current &&
        !accountRef.current.contains(event.target as Node)
      ) {
        setIsOpenAccount(false);
      }
      if (
        tagRef.current &&
        !tagRef.current.contains(event.target as Node)
      ) {
        setIsOpenTag(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleMonthChange = (newDate: Date) => {
    const { start, end } = getMonthRangeISO(
      newDate.getFullYear(),
      newDate.getMonth()
    );
    setStartDate(start);
    setEndDate(end);
  };

  const [searchQuery, setSearchQuery] = useState("");
  const [expandedParents, setExpandedParents] = useState<Set<string>>(
    new Set()
  );
  const [settleModalOpen, setSettleModalOpen] = useState(false);
  const [transactionToSettle, setTransactionToSettle] =
    useState<Transaction | null>(null);
  const [selectedDate, setSelectedDate] = useState(new Date());

  const [visibleColumns, setVisibleColumns] = useState({
    vencimento: true,
    tipo: true,
    categoria: true,
    pessoa: true,
    descricao: true,
    conta: true,
    previsto: true,
    realizado: true,
    saldo: true,
    status: true,
    acoes: true,
  });
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const columnMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (columnMenuRef.current && !columnMenuRef.current.contains(event.target as Node)) {
        setShowColumnMenu(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const typeRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const categoryRef = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const tagRef = useRef<HTMLDivElement>(null);

  const [settleAmount, setSettleAmount] = useState("");
  const [settleDate, setSettleDate] = useState(() => getLocalTodayISO());
  const [settleDescription, setSettleDescription] = useState("");
  const [settleAccountId, setSettleAccountId] = useState("");
  const [settlePaymentMethodId, setSettlePaymentMethodId] = useState("");
  const [settleTags, setSettleTags] = useState<string[]>([]);
  const [settleTagInput, setSettleTagInput] = useState("");
  const [settleObservation, setSettleObservation] = useState("");
  const [settleFile, setSettleFile] = useState<File | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  // ... (rest of simple states)

  const toggleExpand = (id: string) => {
    const newSet = new Set(expandedParents);
    if (newSet.has(id)) newSet.delete(id);
    else newSet.add(id);
    setExpandedParents(newSet);
  };

  const categoryCodeMap = useMemo(() => {
    const map = new Map<string, string>();
    const buildCodes = (parentId: string | undefined, prefix: string) => {
      categories
        .filter((c) => c.parentId === parentId)
        .forEach((c, i) => {
          const code = prefix ? `${prefix}.${i + 1}` : `${i + 1}`;
          map.set(c.id, code);
          buildCodes(c.id, code);
        });
    };
    buildCodes(undefined, "");
    return map;
  }, [categories]);

  // Filtragem principal
  const { roots, childrenMap, summary, fixedExpensesCount } = useMemo(() => {
    const allRoots = transactions.filter((t) => !t.parentId);
    const allChildren = transactions.filter((t) => t.parentId);
    const childrenMap = new Map<string, Transaction[]>();

    allChildren.forEach((c) => {
      const list = childrenMap.get(c.parentId!) || [];
      list.push(c);
      childrenMap.set(c.parentId!, list);
    });

    const isFixedExpense = (t: Transaction) =>
      t.type === "EXPENSE" && t.isRecurring && t.recurringType === "FIXED";

    const matchesBaseFilters = (t: Transaction) => {
      // Filtro de Data
      if (!ignoreDate && (t.date < startDate || t.date > endDate)) return false;

      // Filtro de Tipo (Dropdown)
      if (filterType !== "ALL" && t.type !== filterType) return false;

      // Filtro de Status
      if (filterStatus !== "ALL") {
        const children = childrenMap.get(t.id) || [];
        const totalRealized = children.reduce(
          (sum, c) => sum + (c.status === "PAID" ? c.amount : 0),
          0
        );
        const isPartial = t.status !== "PAID" && totalRealized > 0;

        if (filterStatus === "PAID" && t.status !== "PAID") return false;
        if (filterStatus === "PENDING" && (t.status === "PAID" || isPartial))
          return false;
        if (filterStatus === "PARTIAL" && !isPartial) return false;
      }

      // Filtro de Categoria
      if (filterCategory !== "ALL" && t.categoryId !== filterCategory)
        return false;

      // Filtro de Conta
      if (filterAccount !== "ALL" && t.accountId !== filterAccount)
        return false;

      // Filtro de Tag
      if (filterTag !== "ALL" && (!t.tags || !t.tags.includes(filterTag)))
        return false;

      // Filtro de Pessoa / Fornecedor
      if (filterContact !== "ALL" && t.contactId !== filterContact)
        return false;

      // Filtro de Patrimônio
      if (filterAsset === "ONLY_LINKED" && !t.assetId)
        return false;
      if (filterAsset !== "ALL" && filterAsset !== "ONLY_LINKED" && t.assetId !== filterAsset)
        return false;

      // Busca Texto
      if (
        searchQuery &&
        !t.description.toLowerCase().includes(searchQuery.toLowerCase())
      )
        return false;

      return true;
    };

    const fixedExpensesCount = allRoots.filter(
      (t) => matchesBaseFilters(t) && isFixedExpense(t)
    ).length;

    const filteredRoots = allRoots.filter((t) => {
      if (!matchesBaseFilters(t)) return false;
      if (onlyFixedExpenses && !isFixedExpense(t)) return false;
      return true;
    });

    const summary = filteredRoots.reduce(
      (acc, t) => {
        const children = childrenMap.get(t.id) || [];
        const realized = children.reduce(
          (sum, c) => sum + (c.status === "PAID" ? c.amount : 0),
          0
        );
        const actualRealized = t.status === "PAID" ? t.amount : realized;
        const remaining = Math.max(0, t.amount - actualRealized);
        if (t.type === "INCOME") {
          acc.incomeRealized += actualRealized;
          acc.incomePending += remaining;
        } else if (t.type === "EXPENSE" && !t.isCardInvoicePayment) {
          acc.expenseRealized += actualRealized;
          acc.expensePending += remaining;
        }
        return acc;
      },
      {
        incomeRealized: 0,
        incomePending: 0,
        expenseRealized: 0,
        expensePending: 0,
      }
    );

    return {
      roots: filteredRoots.sort((a, b) => b.date.localeCompare(a.date)),
      childrenMap,
      summary,
      fixedExpensesCount,
    };
  }, [
    transactions,
    startDate,
    endDate,
    filterType,
    filterStatus,
    filterCategory,
    filterAccount,
    filterTag,
    filterContact,
    filterAsset,
    onlyFixedExpenses,
    ignoreDate,
    searchQuery,
  ]);

  const hasActiveFilters =
    filterType !== "ALL" ||
    filterStatus !== "ALL" ||
    filterCategory !== "ALL" ||
    filterAccount !== "ALL" ||
    filterTag !== "ALL" ||
    filterContact !== "ALL" ||
    filterAsset !== "ALL" ||
    onlyFixedExpenses ||
    ignoreDate ||
    searchQuery.trim() !== "";

  const handleClearFilters = () => {
    setFilterType("ALL");
    setFilterStatus("ALL");
    setFilterCategory("ALL");
    setFilterAccount("ALL");
    setFilterTag("ALL");
    setFilterContact("ALL");
    setFilterAsset("ALL");
    setOnlyFixedExpenses(false);
    setIgnoreDate(false);
    setSearchQuery("");
  };

  const handleExportPdf = () => {
    if (roots.length === 0 || isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      exportTransactionsToPdf({
        transactions: roots,
        childrenMap,
        accounts,
        categories,
        contacts,
        creditCards,
        summary,
        filters: {
          startDate,
          endDate,
          ignoreDate,
          filterType,
          filterStatus,
          filterCategory,
          filterAccount,
          filterTag,
          filterContact,
          onlyFixedExpenses,
          searchQuery,
        },
        visibleColumns,
      });
    } catch (error) {
      console.error("Erro ao exportar PDF de lançamentos:", error);
    } finally {
      setIsExportingPdf(false);
    }
  };


  return (
    <div className="h-full flex flex-col bg-gray-50/30">
      <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-gray-100 bg-white">
        <div>
          <h2 className="text-xl font-bold text-gray-800">Lançamentos</h2>
          <p className="text-xs text-gray-400 font-medium mt-0.5">
            Gerencie suas movimentações financeiras
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Navegador de Mês — sempre visível */}
          {!ignoreDate && (
            <div className="flex items-center bg-white border border-gray-200 rounded-lg shadow-sm h-[38px]">
              <button
                onClick={() => {
                  if (showCustomRange) {
                    setShowCustomRange(false);
                    handleMonthChange(new Date(startDate + "T00:00:00"));
                  } else {
                    const current = new Date(startDate + "T00:00:00");
                    current.setDate(1);
                    current.setMonth(current.getMonth() - 1);
                    handleMonthChange(current);
                  }
                }}
                className="px-2 h-full hover:bg-gray-50 text-gray-400 hover:text-blue-600 rounded-l-lg transition-all"
                title={showCustomRange ? "Voltar para seleção mensal" : "Mês Anterior"}
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" />
                </svg>
              </button>
              {showCustomRange ? (
                <div className="flex items-center gap-2 px-3">
                  <span className="text-[9px] font-black text-blue-500 uppercase">De</span>
                  <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)}
                    className="bg-transparent border-none p-0 text-[11px] font-bold text-gray-700 outline-none focus:ring-0 w-[95px]" />
                  <span className="w-px h-4 bg-gray-200" />
                  <span className="text-[9px] font-black text-blue-500 uppercase">Até</span>
                  <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)}
                    className="bg-transparent border-none p-0 text-[11px] font-bold text-gray-700 outline-none focus:ring-0 w-[95px]" />
                </div>
              ) : (
                <button
                  onClick={() => setShowCustomRange(true)}
                  className="px-4 text-sm font-bold text-gray-700 capitalize hover:text-blue-600 transition-colors min-w-[150px] text-center"
                  title="Clique para intervalo personalizado"
                >
                  {new Date(startDate + "T00:00:00").toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}
                </button>
              )}
              <button
                onClick={() => {
                  if (showCustomRange) {
                    setShowCustomRange(false);
                    handleMonthChange(new Date(startDate + "T00:00:00"));
                  } else {
                    const current = new Date(startDate + "T00:00:00");
                    current.setDate(1);
                    current.setMonth(current.getMonth() + 1);
                    handleMonthChange(current);
                  }
                }}
                className="px-2 h-full hover:bg-gray-50 text-gray-400 hover:text-blue-600 rounded-r-lg transition-all"
                title={showCustomRange ? "Voltar para seleção mensal" : "Próximo Mês"}
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setOnlyFixedExpenses((prev) => !prev)}
            aria-pressed={onlyFixedExpenses}
            title="Filtrar somente despesas fixas recorrentes"
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium transition-all h-[38px] border ${
              onlyFixedExpenses
                ? "bg-rose-50 text-rose-700 border-rose-300 shadow-sm ring-2 ring-rose-500/15"
                : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50 hover:border-gray-300"
            }`}
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
              />
            </svg>
            <span>Despesas Fixas</span>
            <span
              className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold ${
                onlyFixedExpenses
                  ? "bg-rose-600 text-white"
                  : "bg-gray-100 text-gray-600"
              }`}
            >
              {fixedExpensesCount}
            </span>
          </button>

          <button
            onClick={() => setShowFilters(!showFilters)}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all h-[38px] ${
              showFilters
                ? "bg-blue-50 text-blue-600"
                : "bg-gray-100 text-gray-600 hover:bg-gray-200"
            }`}
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1-.293.707l-6.414 6.414a1 1-.293.707V17l-4 4v-6.586a1 1-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
            </svg>
            Filtros
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={roots.length === 0 || isExportingPdf}
            title={
              roots.length === 0
                ? "Nenhum lançamento para exportar"
                : "Exportar lançamentos filtrados em PDF"
            }
            aria-label="Exportar lançamentos em PDF"
            className="flex items-center gap-2 px-3.5 py-2 bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 hover:border-gray-300 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg text-sm font-medium transition-all shadow-sm active:scale-95 h-[38px]"
          >
            <svg className="w-4 h-4 text-rose-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
              />
            </svg>
            <span>{isExportingPdf ? "Gerando..." : "Exportar PDF"}</span>
          </button>
          <button
            onClick={() => document.dispatchEvent(new CustomEvent("open-new-transaction"))}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-bold hover:bg-blue-700 transition-all shadow-md shadow-blue-500/20 active:scale-95 h-[38px]"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            Novo Lançamento
          </button>
          {/* Colunas */}
          <div className="relative" ref={columnMenuRef}>
            <button
              onClick={() => setShowColumnMenu(!showColumnMenu)}
              className="h-[38px] px-3 flex items-center justify-center bg-white border border-gray-200 hover:bg-gray-50 rounded-lg transition-all shadow-sm text-gray-500"
              title="Colunas Visíveis"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7m0 10a2 2 0 002 2h2a2 2 0 002-2V7a2 2 0 00-2-2h-2a2 2 0 00-2 2" />
              </svg>
            </button>

            {showColumnMenu && (
              <div className="absolute right-0 top-[45px] w-56 bg-white rounded-xl shadow-xl border border-gray-100 z-50 p-2 py-3 max-h-[400px] overflow-y-auto">
                <h4 className="text-xs font-bold text-gray-500 uppercase px-3 mb-2">Colunas</h4>
                {[
                  { id: "vencimento", label: "Vencimento" },
                  { id: "tipo", label: "Tipo" },
                  { id: "categoria", label: "Categoria" },
                  { id: "pessoa", label: "Pessoa / Forn." },
                  { id: "descricao", label: "Descrição" },
                  { id: "conta", label: "Conta" },
                  { id: "previsto", label: "Previsto" },
                  { id: "realizado", label: "Realizado" },
                  { id: "saldo", label: "Saldo" },
                  { id: "status", label: "Status" },
                  { id: "acoes", label: "Ações" }
                ].map(col => (
                  <label key={col.id} className="flex items-center px-3 py-2 hover:bg-gray-50 rounded-lg cursor-pointer">
                    <input
                      type="checkbox"
                      checked={visibleColumns[col.id as keyof typeof visibleColumns]}
                      onChange={(e) => setVisibleColumns(prev => ({ ...prev, [col.id]: e.target.checked }))}
                      className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
                    />
                    <span className="ml-3 text-sm font-medium text-gray-700">{col.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-hidden flex flex-col p-4 md:p-6 space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
          {[
            {
              label: "Receitas Realizadas",
              val: summary.incomeRealized,
              icon: "M12 4v16m8-8H4",
              color: "text-emerald-600",
              bg: "bg-emerald-50",
            },
            {
              label: "Receitas Pendentes",
              val: summary.incomePending,
              icon: "M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z",
              color: "text-emerald-400",
              bg: "bg-emerald-50/50",
            },
            {
              label: "Despesas Realizadas",
              val: summary.expenseRealized,
              icon: "M13 17h8m0 0v-8m0 8l-8-8-4 4-6-6",
              color: "text-rose-600",
              bg: "bg-rose-50",
            },
            {
              label: "Despesas Pendentes",
              val: summary.expensePending,
              icon: "M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z",
              color: "text-rose-400",
              bg: "bg-rose-50/50",
            },
            {
              label: "Saldo Realizado",
              val: summary.incomeRealized - summary.expenseRealized,
              icon: "M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
              color: "text-blue-600",
              bg: "bg-blue-50",
            },
            {
              label: "Saldo Projetado",
              val:
                summary.incomeRealized +
                summary.incomePending -
                (summary.expenseRealized + summary.expensePending),
              icon: "M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z",
              color: "text-indigo-600",
              bg: "bg-indigo-50",
            },
          ].map((item, i) => (
            <div
              key={i}
              className="bg-white p-3 rounded-xl shadow-sm border border-gray-100 flex flex-col justify-between"
            >
              <div className="flex justify-between items-start mb-2">
                <span className={`p-1.5 rounded-lg ${item.bg} ${item.color}`}>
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
                      d={item.icon}
                    />
                  </svg>
                </span>
              </div>
              <div>
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                  {item.label}
                </p>
                <h3 className={`text-sm font-bold ${item.color} truncate`}>
                  R${" "}
                  {item.val.toLocaleString("pt-BR", {
                    minimumFractionDigits: 2,
                  })}
                </h3>
              </div>
            </div>
          ))}
        </div>

        {/* TABELA COM SCROLL */}
        <div className="flex-1 bg-white rounded-2xl shadow-xl shadow-gray-200/50 border border-gray-100/50 overflow-hidden flex flex-col">
          {/* ÁREA DE FILTROS EXPANSÍVEL */}
          <div
            className={`shrink-0 transition-all duration-300 ease-in-out border-b border-gray-100 bg-gradient-to-r from-blue-50/50 to-white ${
              showFilters
                ? "max-h-96 opacity-100 py-4 px-6"
                : "max-h-0 opacity-0 overflow-hidden py-0 px-6 border-none"
            }`}
          >
            <div className="flex flex-col lg:flex-row justify-between gap-4 items-start lg:items-center">
              <div className="flex items-center gap-3 flex-wrap flex-1">
                {/* Grupo de Filtros */}
                <div className="flex items-center gap-2 flex-wrap">
                  {/* Dropdown de Tipo Customizado */}
                  <div className="relative" ref={typeRef}>
                    <button
                      onClick={() => {
                        setIsOpenType(!isOpenType);
                        setIsOpenStatus(false);
                        setIsOpenCategory(false);
                        setIsOpenAccount(false);
                        setIsOpenTag(false);
                      }}
                      className="h-[42px] flex items-center justify-between gap-3 px-4 bg-white border border-gray-200 text-gray-700 text-[10px] font-bold rounded-xl hover:bg-gray-50 transition-all shadow-sm min-w-[155px] outline-none focus:ring-2 focus:ring-blue-500/20"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`flex items-center justify-center w-5 h-5 rounded-lg ${
                            filterType === "INCOME"
                              ? "bg-emerald-100 text-emerald-600"
                              : filterType === "EXPENSE"
                              ? "bg-rose-100 text-rose-600"
                              : filterType === "TRANSFER"
                              ? "bg-blue-100 text-blue-600"
                              : "bg-gray-100 text-gray-400"
                          }`}
                        >
                          {filterType === "INCOME" ? (
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
                            </svg>
                          ) : filterType === "EXPENSE" ? (
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M20 12H4" />
                            </svg>
                          ) : filterType === "TRANSFER" ? (
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                            </svg>
                          ) : (
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M4 6h16M4 12h16M4 18h16" />
                            </svg>
                          )}
                        </span>
                        <span className="uppercase tracking-wide">
                          {filterType === "ALL" ? "Todos os Tipos" : filterType === "INCOME" ? "Receitas" : filterType === "EXPENSE" ? "Despesas" : "Transf."}
                        </span>
                      </div>
                      <svg className={`w-3 h-3 text-gray-400 transition-transform ${isOpenType ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>

                    {isOpenType && (
                      <div className="absolute top-full mt-2 left-0 w-full bg-white border border-gray-100 rounded-2xl shadow-2xl p-2 z-[110] animate-in fade-in slide-in-from-top-2 duration-200 min-w-[180px]">
                        {[
                          { id: "ALL", label: "Todos os Tipos", icon: "M4 6h16M4 12h16M4 18h16" },
                          { id: "INCOME", label: "Receitas", icon: "M12 4v16m8-8H4", color: "emerald" },
                          { id: "EXPENSE", label: "Despesas", icon: "M20 12H4", color: "rose" },
                          { id: "TRANSFER", label: "Transferências", icon: "M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4", color: "blue" },
                        ].map((opt) => (
                          <button
                            key={opt.id}
                            onClick={() => {
                              setFilterType(opt.id as any);
                              setIsOpenType(false);
                            }}
                            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[10px] font-bold transition-all uppercase tracking-wide text-left ${
                              filterType === opt.id ? "bg-blue-50 text-blue-600" : "text-gray-600 hover:bg-gray-50"
                            }`}
                          >
                            <span
                              className={`flex items-center justify-center w-5 h-5 rounded-lg ${
                                opt.id === "INCOME"
                                  ? "bg-emerald-100 text-emerald-600"
                                  : opt.id === "EXPENSE"
                                  ? "bg-rose-100 text-rose-600"
                                  : opt.id === "TRANSFER"
                                  ? "bg-blue-100 text-blue-600"
                                  : "bg-gray-100 text-gray-400"
                              }`}
                            >
                              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d={opt.icon} />
                              </svg>
                            </span>
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Dropdown de Categoria Customizado */}
                  <div className="relative" ref={categoryRef}>
                    <button
                      onClick={() => {
                        setIsOpenCategory(!isOpenCategory);
                        setIsOpenType(false);
                        setIsOpenStatus(false);
                        setIsOpenAccount(false);
                        setIsOpenTag(false);
                      }}
                      className="h-[42px] flex items-center justify-between gap-3 px-4 bg-white border border-gray-200 text-gray-700 text-[10px] font-bold rounded-xl hover:bg-gray-50 transition-all shadow-sm min-w-[165px] outline-none focus:ring-2 focus:ring-blue-500/20"
                    >
                      <div className="flex items-center gap-2">
                        <span className={`flex items-center justify-center w-5 h-5 rounded-lg ${filterCategory === "ALL" ? "bg-gray-100 text-gray-400" : "bg-indigo-100 text-indigo-600"}`}>
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                          </svg>
                        </span>
                        <span className="uppercase tracking-wide truncate max-w-[100px]">
                          {filterCategory === "ALL" ? "Categorias" : categories.find(c => c.id === filterCategory)?.name || "Categoria"}
                        </span>
                      </div>
                      <svg className={`w-3 h-3 text-gray-400 transition-transform ${isOpenCategory ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>

                    {isOpenCategory && (
                      <div className="absolute top-full mt-2 left-0 w-full min-w-[240px] bg-white border border-gray-100 rounded-2xl shadow-2xl p-2 z-[110] animate-in fade-in slide-in-from-top-2 duration-200">
                        {/* Campo de Busca Interno */}
                        <div className="px-2 pb-2 mb-2 border-b border-gray-50">
                          <div className="relative">
                            <input
                              autoFocus
                              type="text"
                              value={categorySearch}
                              onChange={(e) => setCategorySearch(e.target.value)}
                              placeholder="Buscar categoria..."
                              className="w-full h-9 pl-8 pr-3 text-[10px] font-bold bg-gray-50 border-none rounded-lg focus:ring-1 focus:ring-blue-400 outline-none"
                            />
                            <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                            </svg>
                          </div>
                        </div>

                        <div className="max-h-[300px] overflow-y-auto custom-scrollbar space-y-0.5">
                          <button
                            onClick={() => {
                              setFilterCategory("ALL");
                              setIsOpenCategory(false);
                              setCategorySearch("");
                            }}
                            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[10px] font-bold transition-all uppercase tracking-wide text-left ${
                              filterCategory === "ALL" ? "bg-blue-50 text-blue-600" : "text-gray-600 hover:bg-gray-50"
                            }`}
                          >
                            <span className="flex items-center justify-center w-5 h-5 rounded-lg bg-gray-100 text-gray-400">
                              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M4 6h16M4 12h16M4 18h16" />
                              </svg>
                            </span>
                            Todas as Categorias
                          </button>
                          
                          {categories
                            .filter(cat => {
                              const searchLower = categorySearch.toLowerCase();
                              const code = categoryCodeMap.get(cat.id) || "";
                              return cat.name.toLowerCase().includes(searchLower) || code.includes(searchLower);
                            })
                            .sort((a, b) => a.name.localeCompare(b.name))
                            .map((cat) => {
                              const code = categoryCodeMap.get(cat.id);
                              return (
                                <button
                                  key={cat.id}
                                  onClick={() => {
                                    setFilterCategory(cat.id);
                                    setIsOpenCategory(false);
                                    setCategorySearch("");
                                  }}
                                  className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-[10px] font-bold transition-all uppercase tracking-wide text-left ${
                                    filterCategory === cat.id ? "bg-blue-50 text-blue-600" : "text-gray-600 hover:bg-gray-50"
                                  }`}
                                >
                                  <div className="flex items-center gap-3">
                                    <span className={`flex items-center justify-center w-5 h-5 rounded-lg ${
                                      cat.type === "INCOME" ? "bg-emerald-100 text-emerald-600" : 
                                      cat.type === "EXPENSE" ? "bg-rose-100 text-rose-600" : 
                                      "bg-blue-100 text-blue-600"
                                    }`}>
                                      {cat.type === "INCOME" ? (
                                        <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M12 4v16m8-8H4" />
                                        </svg>
                                      ) : cat.type === "EXPENSE" ? (
                                        <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M20 12H4" />
                                        </svg>
                                      ) : (
                                        <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                                        </svg>
                                      )}
                                    </span>
                                    <span>{cat.name}</span>
                                  </div>
                                  <span className="text-[9px] opacity-40 font-mono tracking-tighter">
                                    {code}
                                  </span>
                                </button>
                              );
                            })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Dropdown de Status Customizado */}
                  <div className="relative" ref={statusRef}>
                    <button
                      onClick={() => {
                        setIsOpenStatus(!isOpenStatus);
                        setIsOpenType(false);
                        setIsOpenCategory(false);
                        setIsOpenAccount(false);
                        setIsOpenTag(false);
                      }}
                      className="h-[42px] flex items-center justify-between gap-3 px-4 bg-white border border-gray-200 text-gray-700 text-[10px] font-bold rounded-xl hover:bg-gray-50 transition-all shadow-sm min-w-[155px] outline-none focus:ring-2 focus:ring-blue-500/20"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`flex items-center justify-center w-5 h-5 rounded-lg ${
                            filterStatus === "PAID"
                              ? "bg-emerald-100 text-emerald-600"
                              : filterStatus === "PARTIAL"
                              ? "bg-amber-100 text-amber-600"
                              : filterStatus === "PENDING"
                              ? "bg-gray-100 text-gray-400"
                              : "bg-blue-50 text-blue-500"
                          }`}
                        >
                          {filterStatus === "PAID" ? (
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                            </svg>
                          ) : filterStatus === "PARTIAL" ? (
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M20 12h-8V4a8 8 0 10 0 16 8 8 0 000-16z" />
                            </svg>
                          ) : filterStatus === "PENDING" ? (
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                          ) : (
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M4 6h16M4 12h16M4 18h16" />
                            </svg>
                          )}
                        </span>
                        <span className="uppercase tracking-wide">
                          {filterStatus === "ALL" ? "Status" : filterStatus === "PAID" ? "Liquidados" : filterStatus === "PARTIAL" ? "Parciais" : "Pendentes"}
                        </span>
                      </div>
                      <svg className={`w-3 h-3 text-gray-400 transition-transform ${isOpenStatus ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>

                    {isOpenStatus && (
                      <div className="absolute top-full mt-2 left-0 w-full min-w-[170px] bg-white border border-gray-100 rounded-2xl shadow-2xl p-2 z-[110] animate-in fade-in slide-in-from-top-2 duration-200">
                        {[
                          { id: "ALL", label: "Todos os Status", color: "blue" },
                          { id: "PAID", label: "Liquidados", icon: "M5 13l4 4L19 7" },
                          { id: "PARTIAL", label: "Parciais", icon: "M20 12h-8V4a8 8 0 10 0 16 8 8 0 000-16z" },
                          { id: "PENDING", label: "Pendentes", icon: "M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" },
                        ].map((opt) => (
                          <button
                            key={opt.id}
                            onClick={() => {
                              setFilterStatus(opt.id as any);
                              setIsOpenStatus(false);
                            }}
                            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[10px] font-bold transition-all uppercase tracking-wide text-left ${
                              filterStatus === opt.id ? "bg-blue-50 text-blue-600" : "text-gray-600 hover:bg-gray-50"
                            }`}
                          >
                            <span
                              className={`flex items-center justify-center w-5 h-5 rounded-lg ${
                                opt.id === "PAID"
                                  ? "bg-emerald-100 text-emerald-600"
                                  : opt.id === "PARTIAL"
                                  ? "bg-amber-100 text-amber-600"
                                  : opt.id === "PENDING"
                                  ? "bg-gray-100 text-gray-400"
                                  : "bg-blue-50 text-blue-500"
                              }`}
                            >
                              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  strokeWidth={2.5}
                                  d={opt.icon || "M4 6h16M4 12h16M4 18h16"}
                                />
                              </svg>
                            </span>
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Dropdown de Conta */}
                  <div className="relative" ref={accountRef}>
                    <button
                      onClick={() => {
                        setIsOpenAccount(!isOpenAccount);
                        setIsOpenType(false);
                        setIsOpenCategory(false);
                        setIsOpenStatus(false);
                        setIsOpenTag(false);
                      }}
                      className={`h-[42px] flex items-center justify-between gap-3 px-4 bg-white border ${filterAccount !== "ALL" ? "border-indigo-200 text-indigo-700" : "border-gray-200 text-gray-700"} text-[10px] font-bold rounded-xl hover:bg-gray-50 transition-all shadow-sm min-w-[155px] outline-none focus:ring-2 focus:ring-blue-500/20`}
                    >
                      <div className="flex items-center gap-2">
                        <span className={`flex items-center justify-center w-5 h-5 rounded-lg ${filterAccount === "ALL" ? "bg-gray-100 text-gray-400" : "bg-indigo-100 text-indigo-600"}`}>
                          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
                          </svg>
                        </span>
                        <span className="uppercase tracking-wide truncate max-w-[80px]">
                          {filterAccount === "ALL" ? "Contas" : accounts.find(a => a.id === filterAccount)?.name || "Conta"}
                        </span>
                      </div>
                      <svg className={`w-3 h-3 text-gray-400 transition-transform ${isOpenAccount ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>

                    {isOpenAccount && (
                      <div className="absolute top-full mt-2 left-0 w-full min-w-[200px] bg-white border border-gray-100 rounded-2xl shadow-2xl p-2 z-[110] animate-in fade-in slide-in-from-top-2 duration-200">
                        <div className="max-h-[300px] overflow-y-auto custom-scrollbar space-y-0.5">
                          <button
                            onClick={() => {
                              setFilterAccount("ALL");
                              setIsOpenAccount(false);
                            }}
                            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[10px] font-bold transition-all uppercase tracking-wide text-left ${
                              filterAccount === "ALL" ? "bg-blue-50 text-blue-600" : "text-gray-600 hover:bg-gray-50"
                            }`}
                          >
                            Todas as Contas
                          </button>
                          
                          {accounts.map(acc => (
                            <button
                              key={acc.id}
                              onClick={() => {
                                setFilterAccount(acc.id);
                                setIsOpenAccount(false);
                              }}
                              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[10px] font-bold transition-all uppercase tracking-wide text-left ${
                                filterAccount === acc.id ? "bg-blue-50 text-blue-600" : "text-gray-600 hover:bg-gray-50"
                              }`}
                            >
                              <span className="truncate">{acc.name}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Dropdown de Tag */}
                  <div className="relative" ref={tagRef}>
                    <button
                      onClick={() => {
                        setIsOpenTag(!isOpenTag);
                        setIsOpenType(false);
                        setIsOpenCategory(false);
                        setIsOpenStatus(false);
                        setIsOpenAccount(false);
                      }}
                      className={`h-[42px] flex items-center justify-between gap-3 px-4 bg-white border ${filterTag !== "ALL" ? "border-indigo-200 text-indigo-700" : "border-gray-200 text-gray-700"} text-[10px] font-bold rounded-xl hover:bg-gray-50 transition-all shadow-sm min-w-[155px] outline-none focus:ring-2 focus:ring-blue-500/20`}
                    >
                      <div className="flex items-center gap-2">
                        <span className={`flex items-center justify-center w-5 h-5 rounded-lg ${filterTag === "ALL" ? "bg-gray-100 text-gray-400" : "bg-indigo-100 text-indigo-600"}`}>
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                          </svg>
                        </span>
                        <span className="uppercase tracking-wide truncate max-w-[80px]">
                          {filterTag === "ALL" ? "Tags" : filterTag}
                        </span>
                      </div>
                      <svg className={`w-3 h-3 text-gray-400 transition-transform ${isOpenTag ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>

                    {isOpenTag && (
                      <div className="absolute top-full mt-2 left-0 w-full min-w-[200px] bg-white border border-gray-100 rounded-2xl shadow-2xl p-2 z-[110] animate-in fade-in slide-in-from-top-2 duration-200">
                        <div className="max-h-[300px] overflow-y-auto custom-scrollbar space-y-0.5">
                          <button
                            onClick={() => {
                              setFilterTag("ALL");
                              setIsOpenTag(false);
                            }}
                            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[10px] font-bold transition-all uppercase tracking-wide text-left ${
                              filterTag === "ALL" ? "bg-blue-50 text-blue-600" : "text-gray-600 hover:bg-gray-50"
                            }`}
                          >
                            Todas as Tags
                          </button>
                          
                          {availableTags.map(tag => (
                            <button
                              key={tag}
                              onClick={() => {
                                setFilterTag(tag);
                                setIsOpenTag(false);
                              }}
                              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[10px] font-bold transition-all uppercase tracking-wide text-left ${
                                filterTag === tag ? "bg-blue-50 text-blue-600" : "text-gray-600 hover:bg-gray-50"
                              }`}
                            >
                              <span className="truncate">#{tag}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* FILTRO PESSOA / FORNECEDOR */}
                  {contacts.length > 0 && (
                    <select
                      value={filterContact}
                      onChange={(e) => setFilterContact(e.target.value)}
                      className={`h-[42px] px-3 rounded-xl text-[10px] font-bold border shadow-sm uppercase tracking-wide outline-none focus:ring-2 focus:ring-blue-500/20 ${
                        filterContact !== "ALL"
                          ? "border-blue-200 text-blue-700 bg-blue-50"
                          : "border-gray-200 text-gray-700 bg-white"
                      }`}
                    >
                      <option value="ALL">Pessoa / Fornecedor</option>
                      {contacts
                        .filter((c) => c.isActive)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.fantasyName}
                          </option>
                        ))}
                    </select>
                  )}

                  {/* FILTRO PATRIMÔNIO */}
                  {assets.length > 0 && (
                    <select
                      value={filterAsset}
                      onChange={(e) => setFilterAsset(e.target.value)}
                      aria-label="Filtrar por patrimônio"
                      className={`h-[42px] px-3 rounded-xl text-[10px] font-bold border shadow-sm uppercase tracking-wide outline-none focus:ring-2 focus:ring-teal-500/20 ${
                        filterAsset !== "ALL"
                          ? "border-teal-200 text-teal-700 bg-teal-50"
                          : "border-gray-200 text-gray-700 bg-white"
                      }`}
                    >
                      <option value="ALL">Patrimônio</option>
                      <option value="ONLY_LINKED">Somente Patrimônio</option>
                      {assets.map((asset) => (
                        <option key={asset.id} value={asset.id}>
                          {asset.name}
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    onClick={() => setIgnoreDate(!ignoreDate)}
                    className={`h-[42px] flex items-center gap-2 px-4 rounded-xl text-[10px] font-bold transition-all border shadow-sm uppercase tracking-wide whitespace-nowrap ${
                      ignoreDate
                        ? "bg-blue-600 text-white border-blue-600 shadow-blue-200"
                        : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                    }`}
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
                        d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
                      />
                    </svg>
                    {ignoreDate ? "Ver Período" : "Ver Tudo"}
                  </button>

                  <button
                    type="button"
                    onClick={() => setOnlyFixedExpenses(!onlyFixedExpenses)}
                    aria-pressed={onlyFixedExpenses}
                    className={`h-[42px] flex items-center gap-2 px-4 rounded-xl text-[10px] font-bold transition-all border shadow-sm uppercase tracking-wide whitespace-nowrap ${
                      onlyFixedExpenses
                        ? "bg-rose-600 text-white border-rose-600 shadow-rose-200"
                        : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                    }`}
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
                        d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                      />
                    </svg>
                    <span>Despesas Fixas</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[9px] font-extrabold ${
                        onlyFixedExpenses
                          ? "bg-white/20 text-white"
                          : "bg-gray-100 text-gray-500"
                      }`}
                    >
                      {fixedExpensesCount}
                    </span>
                  </button>

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={handleClearFilters}
                      className="h-[42px] flex items-center gap-1.5 px-3.5 rounded-xl text-[10px] font-bold transition-all border border-gray-200 bg-white text-gray-500 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 uppercase tracking-wide whitespace-nowrap shadow-sm"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                      Limpar Filtros
                    </button>
                  )}
                </div>
              </div>

              {/* Busca */}
              <div className="relative w-full lg:w-72 group">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 group-focus-within:text-blue-600 transition-colors">
                  <svg
                    className="w-4 h-4"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2.5}
                      d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                    />
                  </svg>
                </span>
                <input
                  type="text"
                  placeholder="Buscar por descrição..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-[42px] pl-10 pr-4 bg-white border border-gray-200 rounded-xl text-xs w-full focus:ring-4 focus:ring-blue-500/5 focus:border-blue-400 outline-none transition-all shadow-sm"
                />
              </div>
            </div>
          </div>

          {/* TABELA COM SCROLL */}
          <div className="flex-1 overflow-y-auto min-h-0">
            <table className="w-full text-left text-sm text-gray-600">
              <thead className="bg-gray-50 text-[9px] font-bold text-gray-400 uppercase tracking-[0.2em] border-b border-gray-100 sticky top-0 z-10">
                <tr className="border-b border-gray-100 bg-gray-50 backdrop-blur-sm">
                  {visibleColumns.vencimento && <th className="px-4 py-2 text-center w-20">Vencimento</th>}
                  {visibleColumns.tipo && <th className="px-4 py-2 text-center">Tipo</th>}
                  {visibleColumns.categoria && <th className="px-4 py-2 text-left">Categoria</th>}
                  {visibleColumns.pessoa && <th className="px-4 py-2 text-left">Pessoa / Fornecedor</th>}
                  {visibleColumns.descricao && <th className="px-4 py-2 text-left">Descrição</th>}
                  {visibleColumns.conta && <th className="px-4 py-2 text-left">Conta</th>}
                  {visibleColumns.previsto && <th className="px-4 py-2 text-right">Previsto</th>}
                  {visibleColumns.realizado && <th className="px-4 py-2 text-right">Realizado</th>}
                  {visibleColumns.saldo && <th className="px-4 py-2 text-right">Saldo</th>}
                  {visibleColumns.status && <th className="px-4 py-2 text-center">Status</th>}
                  {visibleColumns.acoes && <th className="px-4 py-2 text-right">Ações</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {roots.length === 0 ? (
                  <tr>
                    <td
                      colSpan={Object.values(visibleColumns).filter(Boolean).length}
                      className="text-center py-32 text-gray-400 font-medium italic"
                    >
                      Nenhum lançamento no período.
                    </td>
                  </tr>
                ) : (
                  roots.map((r) => (
                    <TransactionRow
                      key={r.id}
                      tx={r}
                      accounts={accounts}
                      categories={categories}
                      contacts={contacts}
                      creditCards={creditCards}
                      assets={assets}
                      categoryCodeMap={categoryCodeMap}
                      childrenMap={childrenMap}
                      expandedParents={expandedParents}
                      onToggleExpand={toggleExpand}
                      onDelete={onDelete}
                      onEdit={onEdit}
                      onToggleStatus={onToggleStatus}
                      onSettle={(t, b) => {
                        setTransactionToSettle(t);
                        setSettleAmount(b.toFixed(2));
                        setSettleDescription(`Baixa: ${t.description}`);
                        setSettleDate(getLocalTodayISO());
                        setSettleAccountId(t.accountId || accounts[0]?.id || "");
                        setSettlePaymentMethodId(t.paymentMethodId || "");
                        setSettleTags(t.tags || []);
                        setSettleObservation(t.observation || "");
                        setSettleFile(null);
                        setSettleModalOpen(true);
                      }}
                      highlightedId={initialHighlightedId}
                      visibleColumns={visibleColumns}
                    />
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {settleModalOpen && transactionToSettle && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in overflow-y-auto">
            <div className="bg-white rounded-3xl p-8 w-full max-w-2xl shadow-2xl animate-scale-in my-8">
              <div className="flex justify-between items-start mb-6">
                <div>
                  <h3 className="text-2xl font-bold text-gray-800">
                    Confirmar Efetivação
                  </h3>
                  <p className="text-xs text-blue-600 font-bold uppercase tracking-widest mt-1">
                    Registro de movimento de caixa
                  </p>
                </div>
                <button
                  onClick={() => setSettleModalOpen(false)}
                  className="p-2 hover:bg-gray-100 rounded-full transition-colors"
                >
                  <svg
                    className="w-6 h-6 text-gray-400"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M6 18L18 6M6 6l12 12"
                    />
                  </svg>
                </button>
              </div>

              {/* Summary bar showing total, paid, and remaining */}
              {(() => {
                const children = transactions.filter(t => t.parentId === transactionToSettle.id);
                const totalPaid = children.reduce((sum, c) => sum + (c.status === "PAID" ? c.amount : 0), 0);
                const remaining = Math.max(0, transactionToSettle.amount - totalPaid);
                const paidPercent = transactionToSettle.amount > 0 ? Math.min(100, (totalPaid / transactionToSettle.amount) * 100) : 0;
                const formatBRL = (val: number) => `R$ ${val.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`;

                return (
                  <div className="mb-6 p-4 bg-gradient-to-r from-gray-50 to-blue-50/50 rounded-2xl border border-gray-100">
                    <div className="flex items-center justify-between text-xs mb-3">
                      <span className="font-bold text-gray-500 uppercase tracking-wider">Resumo do Lançamento</span>
                      <span className="text-[10px] font-bold text-gray-400">{transactionToSettle.description}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-3 mb-3">
                      <div className="text-center">
                        <p className="text-[9px] font-bold text-gray-400 uppercase tracking-wider">Total Previsto</p>
                        <p className="text-sm font-bold text-gray-700">{formatBRL(transactionToSettle.amount)}</p>
                      </div>
                      <div className="text-center">
                        <p className="text-[9px] font-bold text-emerald-500 uppercase tracking-wider">Já Pago</p>
                        <p className="text-sm font-bold text-emerald-600">{formatBRL(totalPaid)}</p>
                      </div>
                      <div className="text-center">
                        <p className="text-[9px] font-bold text-amber-500 uppercase tracking-wider">Saldo Restante</p>
                        <p className="text-sm font-bold text-amber-600">{formatBRL(remaining)}</p>
                      </div>
                    </div>
                    {totalPaid > 0 && (
                      <div className="w-full bg-gray-200 rounded-full h-2 overflow-hidden">
                        <div
                          className="bg-emerald-500 h-2 rounded-full transition-all duration-500"
                          style={{ width: `${paidPercent}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })()}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const amount = parseFloat(settleAmount);
                  if (!amount || amount <= 0) return;
                  onSettleTransaction(
                    transactionToSettle.id,
                    amount,
                    settleDate,
                    settleDescription,
                    settleAccountId,
                    settlePaymentMethodId || undefined,
                    settleTags,
                    settleObservation,
                    settleFile || undefined
                  );
                  setSettleModalOpen(false);
                  setExpandedParents(
                    new Set([...expandedParents, transactionToSettle.id])
                  );
                }}
                className="space-y-6"
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-4">
                    <div>
                      <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">
                        Descrição da Baixa
                      </label>
                      <input
                        type="text"
                        required
                        value={settleDescription}
                        onChange={(e) => setSettleDescription(e.target.value)}
                        className="w-full p-3 bg-gray-50 border border-gray-100 rounded-xl focus:ring-4 focus:ring-blue-500/10 outline-none font-semibold text-gray-700 shadow-inner"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">
                          Data
                        </label>
                        <input
                          type="date"
                          required
                          value={settleDate}
                          onChange={(e) => setSettleDate(e.target.value)}
                          className="w-full p-3 bg-gray-50 border border-gray-100 rounded-xl focus:ring-4 focus:ring-blue-500/10 outline-none text-xs font-bold shadow-inner"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">
                          Valor
                        </label>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-xs">
                            R$
                          </span>
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            required
                            value={settleAmount}
                            onChange={(e) => setSettleAmount(e.target.value)}
                            className="w-full pl-9 pr-3 py-3 bg-gray-50 border border-gray-100 rounded-xl focus:ring-4 focus:ring-blue-500/10 outline-none font-bold text-gray-700 shadow-inner"
                          />
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">
                        Conta de Destino
                      </label>
                      <select
                        required
                        value={settleAccountId}
                        onChange={(e) => setSettleAccountId(e.target.value)}
                        className="w-full p-3 bg-gray-50 border border-gray-100 rounded-xl focus:ring-4 focus:ring-blue-500/10 outline-none font-semibold text-gray-700 shadow-inner appearance-none bg-no-repeat bg-[right_1rem_center] bg-[length:1em_1em]"
                        style={{
                          backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%239ca3af'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' stroke-width='2' d='M19 9l-7 7-7-7'/%3E%3C/svg%3E")`,
                        }}
                      >
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">
                        Forma de Pagamento
                      </label>
                      <select
                        value={settlePaymentMethodId}
                        onChange={(e) =>
                          setSettlePaymentMethodId(e.target.value)
                        }
                        className="w-full p-3 bg-gray-50 border border-gray-100 rounded-xl focus:ring-4 focus:ring-blue-500/10 outline-none font-semibold text-gray-700 shadow-inner appearance-none bg-no-repeat bg-[right_1rem_center] bg-[length:1em_1em]"
                        style={{
                          backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%239ca3af'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' stroke-width='2' d='M19 9l-7 7-7-7'/%3E%3C/svg%3E")`,
                        }}
                      >
                        <option value="">Selecione...</option>
                        {paymentMethods.map((pm) => (
                          <option key={pm.id} value={pm.id}>
                            {pm.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">
                        Observações
                      </label>
                      <textarea
                        value={settleObservation}
                        onChange={(e) => setSettleObservation(e.target.value)}
                        rows={3}
                        className="w-full p-3 bg-gray-50 border border-gray-100 rounded-xl focus:ring-4 focus:ring-blue-500/10 outline-none font-medium text-gray-700 shadow-inner resize-none placeholder-gray-300 text-sm"
                        placeholder="Opcional..."
                      />
                    </div>

                    <div className="relative">
                      <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">
                        Tags
                      </label>
                      <div className="min-h-[46px] w-full px-2 py-1.5 bg-gray-50 border border-gray-100 rounded-xl focus-within:ring-4 focus-within:ring-blue-500/10 transition-all flex flex-wrap items-center gap-2 shadow-inner">
                        {settleTags.map((tag) => (
                          <span
                            key={tag}
                            className="px-2 py-1 bg-white text-blue-600 text-[10px] rounded-lg flex items-center gap-1 font-bold border border-blue-100 shadow-sm"
                          >
                            #{tag}
                            <button
                              type="button"
                              onClick={() =>
                                setSettleTags(
                                  settleTags.filter((t) => t !== tag)
                                )
                              }
                              className="text-gray-400 hover:text-red-500 ml-1"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                        <input
                          type="text"
                          value={settleTagInput}
                          onChange={(e) => setSettleTagInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === ",") {
                              e.preventDefault();
                              const val = settleTagInput.trim();
                              if (val && !settleTags.includes(val))
                                setSettleTags([...settleTags, val]);
                              setSettleTagInput("");
                            } else if (
                              e.key === "Backspace" &&
                              !settleTagInput &&
                              settleTags.length > 0
                            ) {
                              setSettleTags(settleTags.slice(0, -1));
                            }
                          }}
                          placeholder={
                            settleTags.length === 0 ? "Adicionar tag..." : ""
                          }
                          className="flex-1 bg-transparent outline-none min-w-[80px] placeholder-gray-400 text-sm h-7"
                        />
                      </div>
                      {settleTagInput.trim().length > 0 && (
                        <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl z-[110] max-h-32 overflow-y-auto">
                          {availableTags
                            .filter(
                              (t) =>
                                t
                                  .toLowerCase()
                                  .includes(settleTagInput.toLowerCase()) &&
                                !settleTags.includes(t)
                            )
                            .map((suggestion) => (
                              <button
                                key={suggestion}
                                type="button"
                                onClick={() => {
                                  setSettleTags([...settleTags, suggestion]);
                                  setSettleTagInput("");
                                }}
                                className="w-full text-left px-4 py-2 text-xs hover:bg-gray-50 text-gray-700 font-bold transition-colors"
                              >
                                #{suggestion}
                              </button>
                            ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">
                        Comprovante
                      </label>
                      <label className="cursor-pointer flex flex-col items-center justify-center p-4 bg-white border-2 border-dashed border-gray-200 rounded-xl hover:bg-gray-50 hover:border-blue-400 transition-all group overflow-hidden relative min-h-[80px]">
                        {settleFile ? (
                          <div className="flex items-center gap-3 w-full">
                            <div className="w-10 h-10 bg-blue-50 rounded-lg flex items-center justify-center text-blue-500 shrink-0">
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
                                  d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                                />
                              </svg>
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-bold text-gray-700 truncate">
                                {settleFile.name}
                              </p>
                              <p className="text-[10px] text-gray-400">
                                {(settleFile.size / 1024).toFixed(0)}KB
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                setSettleFile(null);
                              }}
                              className="p-1 text-gray-400 hover:text-red-500"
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
                                  d="M6 18L18 6M6 6l12 12"
                                />
                              </svg>
                            </button>
                          </div>
                        ) : (
                          <div className="text-center">
                            <svg
                              className="w-6 h-6 text-gray-300 mx-auto mb-1 group-hover:text-blue-400"
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"
                              />
                            </svg>
                            <span className="text-[10px] font-bold text-gray-400 group-hover:text-gray-600">
                              Anexar Comprovante
                            </span>
                          </div>
                        )}
                        <input
                          type="file"
                          className="hidden"
                          onChange={(e) =>
                            setSettleFile(
                              e.target.files ? e.target.files[0] : null
                            )
                          }
                        />
                      </label>
                    </div>
                  </div>
                </div>

                <div className="pt-6 flex gap-4">
                  <button
                    type="button"
                    onClick={() => setSettleModalOpen(false)}
                    className="flex-1 py-4 text-xs font-bold text-gray-400 hover:text-gray-600 transition-colors uppercase tracking-widest border border-transparent hover:bg-gray-50 rounded-2xl"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="flex-[2] py-4 bg-emerald-500 hover:bg-emerald-600 text-white rounded-2xl shadow-xl shadow-emerald-500/20 text-xs font-black transition-all uppercase tracking-widest flex items-center justify-center gap-2"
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
                        d="M5 13l4 4L19 7"
                      />
                    </svg>
                    Confirmar Efetivação
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
