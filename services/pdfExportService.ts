import { jsPDF } from "jspdf";
import autoTable, { CellDef, Styles } from "jspdf-autotable";
import {
  Account,
  Asset,
  AssetCalculatedSummary,
  AssetCategory,
  AssetDebtStatus,
  AssetLiquidity,
  AssetPortfolioSummary,
  Category,
  Contact,
  CreditCard,
  Transaction,
} from "../types";
import {
  ASSET_CATEGORY_CONFIG,
  ASSET_DEBT_STATUS_CONFIG,
  ASSET_LIQUIDITY_CONFIG,
  roundMoney,
} from "./assetCalculator";
import { getLocalTodayISO, normalizeISODate } from "./dateUtils";

export interface TransactionExportSummary {
  incomeRealized: number;
  incomePending: number;
  expenseRealized: number;
  expensePending: number;
}

export interface TransactionExportFilters {
  startDate: string;
  endDate: string;
  ignoreDate: boolean;
  filterType: "ALL" | "INCOME" | "EXPENSE" | "TRANSFER";
  filterStatus: "ALL" | "PAID" | "PENDING" | "PARTIAL";
  filterCategory: string;
  filterAccount: string;
  filterTag: string;
  filterContact: string;
  onlyFixedExpenses?: boolean;
  searchQuery: string;
}

export interface TransactionVisibleColumns {
  vencimento: boolean;
  tipo: boolean;
  categoria: boolean;
  pessoa: boolean;
  descricao: boolean;
  conta: boolean;
  previsto: boolean;
  realizado: boolean;
  saldo: boolean;
  status: boolean;
  acoes?: boolean;
}

export interface ExportTransactionsPdfParams {
  transactions: Transaction[];
  childrenMap: Map<string, Transaction[]>;
  accounts: Account[];
  categories: Category[];
  contacts: Contact[];
  creditCards?: CreditCard[];
  summary: TransactionExportSummary;
  filters: TransactionExportFilters;
  visibleColumns: TransactionVisibleColumns;
}

type RgbColor = [number, number, number];

const COLORS = {
  ink: [15, 23, 42] as RgbColor,
  slate: [71, 85, 105] as RgbColor,
  muted: [148, 163, 184] as RgbColor,
  border: [226, 232, 240] as RgbColor,
  surface: [248, 250, 252] as RgbColor,
  white: [255, 255, 255] as RgbColor,
  headerBg: [15, 23, 42] as RgbColor,
  emerald: [5, 150, 105] as RgbColor,
  emeraldSoft: [52, 211, 153] as RgbColor,
  rose: [225, 29, 72] as RgbColor,
  roseSoft: [251, 113, 133] as RgbColor,
  amber: [217, 119, 6] as RgbColor,
  blue: [37, 99, 235] as RgbColor,
};

const formatCurrency = (value: number): string => {
  const safeValue = Number.isFinite(Number(value)) ? Number(value) : 0;
  return `R$ ${safeValue.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

const formatDateBr = (isoDate: string): string => {
  if (!isoDate) return "-";
  const clean = normalizeISODate(isoDate);
  const [year, month, day] = clean.split("-");
  if (!year || !month || !day) return isoDate;
  return `${day}/${month}/${year}`;
};

const getTransactionTypeLabel = (type: Transaction["type"]): string => {
  if (type === "INCOME") return "Receita";
  if (type === "EXPENSE") return "Despesa";
  return "Transf.";
};

const getTransactionTypeColor = (type: Transaction["type"]): RgbColor => {
  if (type === "INCOME") return COLORS.emerald;
  if (type === "EXPENSE") return COLORS.rose;
  return COLORS.blue;
};

const getTransactionFinancials = (
  tx: Transaction,
  childrenMap: Map<string, Transaction[]>
) => {
  const children = childrenMap.get(tx.id) || [];
  const hasChildren = children.length > 0;
  const totalRealized = children.reduce(
    (sum, child) => sum + (child.status === "PAID" ? child.amount : 0),
    0
  );
  const isFullyPaid = tx.status === "PAID";
  const realized = hasChildren ? totalRealized : isFullyPaid ? tx.amount : 0;
  const balance = Math.max(0, tx.amount - realized);
  const todayIso = getLocalTodayISO();
  const isPartial = !isFullyPaid && totalRealized > 0;
  const isOverdue = !isFullyPaid && normalizeISODate(tx.date) < todayIso;

  let statusLabel = "Pendente";
  let statusColor: RgbColor = COLORS.slate;

  if (isFullyPaid) {
    statusLabel = "Liquidado";
    statusColor = COLORS.emerald;
  } else if (isPartial) {
    statusLabel = "Parcial";
    statusColor = COLORS.amber;
  } else if (isOverdue) {
    statusLabel = "Atrasado";
    statusColor = COLORS.rose;
  }

  return { realized, balance, statusLabel, statusColor };
};

const buildActiveFiltersLabel = (
  filters: TransactionExportFilters,
  accounts: Account[],
  categories: Category[],
  contacts: Contact[]
): string => {
  const active: string[] = [];

  if (filters.filterType !== "ALL") {
    const typeMap = {
      INCOME: "Receitas",
      EXPENSE: "Despesas",
      TRANSFER: "Transferências",
    };
    active.push(`Tipo: ${typeMap[filters.filterType]}`);
  }

  if (filters.filterStatus !== "ALL") {
    const statusMap = {
      PAID: "Liquidados",
      PENDING: "Pendentes",
      PARTIAL: "Parciais",
    };
    active.push(`Status: ${statusMap[filters.filterStatus]}`);
  }

  if (filters.filterCategory !== "ALL") {
    const categoryName =
      categories.find((c) => c.id === filters.filterCategory)?.name ||
      "Selecionada";
    active.push(`Categoria: ${categoryName}`);
  }

  if (filters.filterAccount !== "ALL") {
    const accountName =
      accounts.find((a) => a.id === filters.filterAccount)?.name ||
      "Selecionada";
    active.push(`Conta: ${accountName}`);
  }

  if (filters.filterContact !== "ALL") {
    const contactName =
      contacts.find((c) => c.id === filters.filterContact)?.fantasyName ||
      "Selecionado";
    active.push(`Pessoa: ${contactName}`);
  }

  if (filters.filterTag !== "ALL") {
    active.push(`Tag: #${filters.filterTag}`);
  }

  if (filters.onlyFixedExpenses) {
    active.push("Somente Despesas Fixas");
  }

  if (filters.searchQuery.trim()) {
    active.push(`Busca: "${filters.searchQuery.trim()}"`);
  }

  return active.join("  •  ");
};

const drawHeader = (
  doc: jsPDF,
  pageWidth: number,
  marginX: number,
  periodLabel: string,
  totalCount: number,
  activeFiltersLabel: string
): number => {
  const headerHeight = activeFiltersLabel ? 26 : 21;

  doc.setFillColor(...COLORS.headerBg);
  doc.rect(0, 0, pageWidth, headerHeight, "F");

  doc.setTextColor(...COLORS.white);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text("Extrato de Lançamentos", marginX, 10);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text("Finances IA  •  Relatório Financeiro", marginX, 15.5);

  const generatedAt = new Date().toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  doc.setTextColor(...COLORS.white);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text(`Período: ${periodLabel}`, pageWidth - marginX, 9.5, {
    align: "right",
  });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(
    `${totalCount} ${totalCount === 1 ? "lançamento" : "lançamentos"}  •  Gerado em ${generatedAt}`,
    pageWidth - marginX,
    15,
    { align: "right" }
  );

  if (activeFiltersLabel) {
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    const truncated = doc.splitTextToSize(
      `Filtros ativos: ${activeFiltersLabel}`,
      pageWidth - marginX * 2
    );
    doc.text(truncated[0], marginX, 22);
  }

  return headerHeight + 6;
};

const drawSummaryCards = (
  doc: jsPDF,
  pageWidth: number,
  marginX: number,
  startY: number,
  summary: TransactionExportSummary
): number => {
  const realizedBalance = summary.incomeRealized - summary.expenseRealized;
  const projectedBalance =
    summary.incomeRealized +
    summary.incomePending -
    (summary.expenseRealized + summary.expensePending);

  const cards: Array<{ label: string; value: number; color: RgbColor }> = [
    {
      label: "RECEITAS REALIZADAS",
      value: summary.incomeRealized,
      color: COLORS.emerald,
    },
    {
      label: "RECEITAS PENDENTES",
      value: summary.incomePending,
      color: COLORS.emeraldSoft,
    },
    {
      label: "DESPESAS REALIZADAS",
      value: summary.expenseRealized,
      color: COLORS.rose,
    },
    {
      label: "DESPESAS PENDENTES",
      value: summary.expensePending,
      color: COLORS.roseSoft,
    },
    {
      label: "SALDO REALIZADO",
      value: realizedBalance,
      color: realizedBalance >= 0 ? COLORS.blue : COLORS.rose,
    },
    {
      label: "SALDO PROJETADO",
      value: projectedBalance,
      color: projectedBalance >= 0 ? COLORS.ink : COLORS.rose,
    },
  ];

  const gap = 3;
  const usableWidth = pageWidth - marginX * 2;
  const cardWidth = (usableWidth - gap * (cards.length - 1)) / cards.length;
  const cardHeight = 16;

  cards.forEach((card, index) => {
    const x = marginX + index * (cardWidth + gap);

    doc.setFillColor(...COLORS.surface);
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.25);
    doc.roundedRect(x, startY, cardWidth, cardHeight, 1.5, 1.5, "FD");

    doc.setFillColor(...card.color);
    doc.rect(x, startY + 1.5, 1.2, cardHeight - 3, "F");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.2);
    doc.setTextColor(...COLORS.muted);
    doc.text(card.label, x + 3.5, startY + 5.5);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(...card.color);
    doc.text(formatCurrency(card.value), x + 3.5, startY + 12.2);
  });

  return startY + cardHeight + 6;
};

type ColumnKey = Exclude<keyof TransactionVisibleColumns, "acoes">;

interface ColumnSpec {
  key: ColumnKey;
  header: string;
  halign: "left" | "center" | "right";
}

const ALL_COLUMNS: ColumnSpec[] = [
  { key: "vencimento", header: "Vencimento", halign: "center" },
  { key: "tipo", header: "Tipo", halign: "center" },
  { key: "categoria", header: "Categoria", halign: "left" },
  { key: "pessoa", header: "Pessoa / Forn.", halign: "left" },
  { key: "descricao", header: "Descrição", halign: "left" },
  { key: "conta", header: "Conta", halign: "left" },
  { key: "previsto", header: "Previsto", halign: "right" },
  { key: "realizado", header: "Realizado", halign: "right" },
  { key: "saldo", header: "Saldo", halign: "right" },
  { key: "status", header: "Status", halign: "center" },
];

export const exportTransactionsToPdf = ({
  transactions,
  childrenMap,
  accounts,
  categories,
  contacts,
  creditCards = [],
  summary,
  filters,
  visibleColumns,
}: ExportTransactionsPdfParams): void => {
  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;

  const periodLabel = filters.ignoreDate
    ? "Todos os períodos"
    : `${formatDateBr(filters.startDate)} a ${formatDateBr(filters.endDate)}`;

  const activeFiltersLabel = buildActiveFiltersLabel(
    filters,
    accounts,
    categories,
    contacts
  );

  const summaryY = drawHeader(
    doc,
    pageWidth,
    marginX,
    periodLabel,
    transactions.length,
    activeFiltersLabel
  );

  const tableStartY = drawSummaryCards(
    doc,
    pageWidth,
    marginX,
    summaryY,
    summary
  );

  const selectedColumns = ALL_COLUMNS.filter((col) => visibleColumns[col.key]);
  const columnsToRender =
    selectedColumns.length > 0 ? selectedColumns : ALL_COLUMNS;

  const accountMap = new Map(accounts.map((a) => [a.id, a.name]));
  const categoryMap = new Map(categories.map((c) => [c.id, c.name]));
  const contactMap = new Map(contacts.map((c) => [c.id, c.fantasyName]));
  const creditCardMap = new Map(creditCards.map((c) => [c.id, c.name]));

  const headRow: CellDef[] = columnsToRender.map((col) => ({
    content: col.header,
    styles: { halign: col.halign },
  }));

  const bodyRows: CellDef[][] = transactions.map((tx) => {
    const { realized, balance, statusLabel, statusColor } =
      getTransactionFinancials(tx, childrenMap);
    const typeColor = getTransactionTypeColor(tx.type);
    const recurrenceSuffix = tx.isRecurring
      ? tx.recurringType === "FIXED"
        ? " (Fixo)"
        : Number.isFinite(tx.installmentCurrent) && Number.isFinite(tx.installmentTotal)
        ? ` (${tx.installmentCurrent}/${tx.installmentTotal})`
        : " (Parcelado)"
      : "";

    const cellValues: Record<ColumnKey, CellDef> = {
      vencimento: { content: formatDateBr(tx.date) },
      tipo: {
        content: getTransactionTypeLabel(tx.type),
        styles: { textColor: typeColor, fontStyle: "bold" },
      },
      categoria: {
        content: tx.categoryId ? categoryMap.get(tx.categoryId) || "-" : "-",
      },
      pessoa: {
        content: tx.contactId ? contactMap.get(tx.contactId) || "-" : "-",
      },
      descricao: { content: `${tx.description}${recurrenceSuffix}` },
      conta: {
        content: tx.accountId
          ? accountMap.get(tx.accountId) || "-"
          : tx.creditCardId
          ? creditCardMap.get(tx.creditCardId) || "Cartão"
          : "-",
      },
      previsto: {
        content: formatCurrency(tx.amount),
        styles: { textColor: typeColor, fontStyle: "bold" },
      },
      realizado: { content: formatCurrency(realized) },
      saldo: {
        content: formatCurrency(balance),
        styles:
          balance > 0 && realized > 0
            ? { textColor: COLORS.amber, fontStyle: "bold" }
            : undefined,
      },
      status: {
        content: statusLabel,
        styles: { textColor: statusColor, fontStyle: "bold" },
      },
    };

    return columnsToRender.map((col) => cellValues[col.key]);
  });

  const columnStyles: Record<number, Partial<Styles>> = {};
  columnsToRender.forEach((col, index) => {
    columnStyles[index] = { halign: col.halign };
    if (col.key === "vencimento") columnStyles[index].cellWidth = 22;
    if (col.key === "tipo") columnStyles[index].cellWidth = 18;
    if (col.key === "status") columnStyles[index].cellWidth = 22;
    if (col.key === "previsto" || col.key === "realizado" || col.key === "saldo") {
      columnStyles[index].cellWidth = 26;
    }
  });

  autoTable(doc, {
    startY: tableStartY,
    margin: { left: marginX, right: marginX, bottom: 14 },
    head: [headRow],
    body: bodyRows,
    theme: "striped",
    styles: {
      font: "helvetica",
      fontSize: 8,
      cellPadding: { top: 2.2, right: 2.5, bottom: 2.2, left: 2.5 },
      textColor: COLORS.ink,
      lineColor: COLORS.border,
      lineWidth: 0.1,
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: COLORS.headerBg,
      textColor: COLORS.white,
      fontStyle: "bold",
      fontSize: 7.5,
      cellPadding: { top: 2.8, right: 2.5, bottom: 2.8, left: 2.5 },
    },
    alternateRowStyles: {
      fillColor: COLORS.surface,
    },
    columnStyles,
  });

  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 10, pageWidth - marginX, pageHeight - 10);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...COLORS.muted);
    doc.text("Finances IA — Extrato de Lançamentos", marginX, pageHeight - 6);
    doc.text(
      `Página ${page} de ${totalPages}`,
      pageWidth - marginX,
      pageHeight - 6,
      { align: "right" }
    );
  }

  const fileName = filters.ignoreDate
    ? `lancamentos_completo_${getLocalTodayISO()}.pdf`
    : `lancamentos_${filters.startDate}_a_${filters.endDate}.pdf`;

  doc.save(fileName);
};

// =====================================================
// EXPORTAÇÃO PDF — RELATÓRIO DE PATRIMÔNIO
// =====================================================

export interface ExportAssetsPdfParams {
  portfolio: AssetPortfolioSummary;
  items?: Array<{ asset: Asset; summary: AssetCalculatedSummary }>;
  userName?: string;
  includeBankAccounts: boolean;
  currency?: string;
  filterCategory?: AssetCategory | "ALL";
  filterLiquidity?: AssetLiquidity | "ALL";
  filterStatus?: AssetDebtStatus | "ALL";
}

const formatMoneyWithCurrency = (
  value: number,
  currency = "BRL"
): string => {
  try {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency,
    }).format(value || 0);
  } catch {
    return formatCurrency(value || 0);
  }
};

const buildAssetsFiltersLabel = (params: ExportAssetsPdfParams): string => {
  const parts: string[] = [
    params.includeBankAccounts
      ? "Contas bancárias incluídas no patrimônio"
      : "Somente bens e investimentos (sem contas bancárias)",
  ];

  if (params.filterCategory && params.filterCategory !== "ALL") {
    parts.push(`Categoria: ${ASSET_CATEGORY_CONFIG[params.filterCategory].label}`);
  }
  if (params.filterLiquidity && params.filterLiquidity !== "ALL") {
    parts.push(`Liquidez: ${ASSET_LIQUIDITY_CONFIG[params.filterLiquidity].label}`);
  }
  if (params.filterStatus && params.filterStatus !== "ALL") {
    parts.push(`Situação: ${ASSET_DEBT_STATUS_CONFIG[params.filterStatus].label}`);
  }

  return parts.join("  •  ");
};

const getAssetStatusPdfColor = (status: AssetDebtStatus): RgbColor => {
  if (status === "PAID_OFF") return COLORS.emerald;
  if (status === "FINANCING") return [2, 132, 199];
  if (status === "OVERDUE") return COLORS.rose;
  return COLORS.amber;
};

const drawAssetsHeader = (
  doc: jsPDF,
  pageWidth: number,
  marginX: number,
  portfolio: AssetPortfolioSummary,
  userName: string | undefined,
  subtitleFilters: string
): number => {
  const headerHeight = 26;

  doc.setFillColor(...COLORS.headerBg);
  doc.rect(0, 0, pageWidth, headerHeight, "F");

  doc.setTextColor(...COLORS.white);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text("Relatório de Patrimônio", marginX, 10);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(
    `Finances IA  •  Posição Patrimonial Consolidada${userName ? `  •  ${userName}` : ""}`,
    marginX,
    15.5
  );

  const generatedAt = new Date().toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  doc.setTextColor(...COLORS.white);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("Posição Patrimonial Atual", pageWidth - marginX, 9.5, {
    align: "right",
  });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(
    `${portfolio.activeAssetsCount} ${portfolio.activeAssetsCount === 1 ? "bem ativo" : "bens ativos"}  •  Gerado em ${generatedAt}`,
    pageWidth - marginX,
    15,
    { align: "right" }
  );

  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  const truncated = doc.splitTextToSize(subtitleFilters, pageWidth - marginX * 2);
  doc.text(truncated[0], marginX, 22);

  return headerHeight + 6;
};

const drawAssetKpiCards = (
  doc: jsPDF,
  pageWidth: number,
  marginX: number,
  startY: number,
  portfolio: AssetPortfolioSummary,
  includeBankAccounts: boolean,
  currency: string
): number => {
  const skyColor: RgbColor = [2, 132, 199];
  const cards: Array<{
    label: string;
    value: number;
    subtext: string;
    color: RgbColor;
  }> = [
    {
      label: "PATRIMÔNIO BRUTO",
      value: portfolio.totalGrossPatrimony,
      subtext: `Em bens: ${formatMoneyWithCurrency(portfolio.totalGrossAssets, currency)}`,
      color: COLORS.blue,
    },
    {
      label: "CONTAS BANCÁRIAS",
      value: portfolio.totalBankAccountsBalance,
      subtext: includeBankAccounts ? "Incluído no total" : "Não incluído no total",
      color: skyColor,
    },
    {
      label: "SALDO DEVEDOR",
      value: portfolio.totalOutstandingDebt,
      subtext:
        portfolio.totalOverdueDebt > 0
          ? `Em atraso: ${formatMoneyWithCurrency(portfolio.totalOverdueDebt, currency)}`
          : `${portfolio.financingAssetsCount} em financiamento`,
      color: portfolio.totalOutstandingDebt > 0 ? COLORS.rose : COLORS.slate,
    },
    {
      label: "PATRIMÔNIO LÍQUIDO",
      value: portfolio.totalNetEquity,
      subtext: `Quitação geral: ${portfolio.overallPaidOffRatio.toFixed(1)}%`,
      color: portfolio.totalNetEquity >= 0 ? COLORS.emerald : COLORS.rose,
    },
  ];

  const gap = 4;
  const usableWidth = pageWidth - marginX * 2;
  const cardWidth = (usableWidth - gap * (cards.length - 1)) / cards.length;
  const cardHeight = 20;

  cards.forEach((card, index) => {
    const x = marginX + index * (cardWidth + gap);

    doc.setFillColor(...COLORS.surface);
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.25);
    doc.roundedRect(x, startY, cardWidth, cardHeight, 1.5, 1.5, "FD");

    doc.setFillColor(...card.color);
    doc.rect(x, startY + 1.5, 1.3, cardHeight - 3, "F");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(...COLORS.muted);
    doc.text(card.label, x + 4, startY + 5.5);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(...card.color);
    doc.text(formatMoneyWithCurrency(card.value, currency), x + 4, startY + 12.2);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.8);
    doc.setTextColor(...COLORS.slate);
    doc.text(card.subtext, x + 4, startY + 17);
  });

  return startY + cardHeight + 7;
};

export const exportAssetsReportToPdf = (params: ExportAssetsPdfParams): void => {
  const {
    portfolio,
    items,
    userName,
    includeBankAccounts,
    currency = "BRL",
  } = params;

  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;

  const subtitleFilters = buildAssetsFiltersLabel(params);
  const kpiY = drawAssetsHeader(
    doc,
    pageWidth,
    marginX,
    portfolio,
    userName,
    subtitleFilters
  );

  let currentY = drawAssetKpiCards(
    doc,
    pageWidth,
    marginX,
    kpiY,
    portfolio,
    includeBankAccounts,
    currency
  );

  // 1. Tabela Resumo por Categoria
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...COLORS.ink);
  doc.text("Resumo por Categoria", marginX, currentY);
  currentY += 3;

  const hasPositiveBank =
    includeBankAccounts && portfolio.totalBankAccountsBalance > 0;
  const compositionBase =
    portfolio.totalGrossAssets +
    (hasPositiveBank ? portfolio.totalBankAccountsBalance : 0);

  const categoryRows: CellDef[][] = portfolio.byCategory.map((cat) => {
    const share =
      compositionBase > 0
        ? roundMoney((cat.marketValue / compositionBase) * 100)
        : 0;
    return [
      { content: cat.label, styles: { fontStyle: "bold" } },
      { content: String(cat.count) },
      { content: formatMoneyWithCurrency(cat.marketValue, currency) },
      {
        content: formatMoneyWithCurrency(cat.outstandingDebt, currency),
        styles:
          cat.outstandingDebt > 0
            ? { textColor: COLORS.rose, fontStyle: "bold" }
            : undefined,
      },
      {
        content: formatMoneyWithCurrency(cat.netEquity, currency),
        styles: {
          textColor: cat.netEquity >= 0 ? COLORS.emerald : COLORS.rose,
          fontStyle: "bold",
        },
      },
      { content: `${share.toFixed(1)}%` },
    ];
  });

  if (hasPositiveBank) {
    const bankShare =
      compositionBase > 0
        ? roundMoney((portfolio.totalBankAccountsBalance / compositionBase) * 100)
        : 0;
    categoryRows.push([
      {
        content: "Contas Bancárias",
        styles: { fontStyle: "bold", textColor: [2, 132, 199] },
      },
      { content: "-" },
      {
        content: formatMoneyWithCurrency(
          portfolio.totalBankAccountsBalance,
          currency
        ),
      },
      { content: formatMoneyWithCurrency(0, currency) },
      {
        content: formatMoneyWithCurrency(
          portfolio.totalBankAccountsBalance,
          currency
        ),
        styles: { textColor: COLORS.emerald, fontStyle: "bold" },
      },
      { content: `${bankShare.toFixed(1)}%` },
    ]);
  }

  if (categoryRows.length === 0) {
    categoryRows.push([
      {
        content: "Nenhum ativo ou saldo em conta registrado.",
        colSpan: 6,
        styles: { halign: "center", textColor: COLORS.muted },
      },
    ]);
  }

  const categoryTotalMarket = roundMoney(
    portfolio.totalGrossAssets +
      (hasPositiveBank ? portfolio.totalBankAccountsBalance : 0)
  );
  const categoryTotalNet = roundMoney(
    categoryTotalMarket - portfolio.totalOutstandingDebt
  );

  autoTable(doc, {
    startY: currentY,
    margin: { left: marginX, right: marginX, bottom: 14 },
    head: [
      [
        { content: "Categoria", styles: { halign: "left" } },
        { content: "Qtd.", styles: { halign: "center" } },
        { content: "Valor de Mercado", styles: { halign: "right" } },
        { content: "Saldo Devedor", styles: { halign: "right" } },
        { content: "Patrimônio Líquido", styles: { halign: "right" } },
        { content: "% do Total", styles: { halign: "right" } },
      ],
    ],
    body: categoryRows,
    foot:
      categoryRows.length > 0 && portfolio.byCategory.length + (hasPositiveBank ? 1 : 0) > 0
        ? [
            [
              { content: "Total Consolidado", styles: { halign: "left" } },
              {
                content: String(portfolio.activeAssetsCount),
                styles: { halign: "center" },
              },
              {
                content: formatMoneyWithCurrency(categoryTotalMarket, currency),
                styles: { halign: "right" },
              },
              {
                content: formatMoneyWithCurrency(
                  portfolio.totalOutstandingDebt,
                  currency
                ),
                styles: { halign: "right" },
              },
              {
                content: formatMoneyWithCurrency(categoryTotalNet, currency),
                styles: { halign: "right" },
              },
              {
                content: compositionBase > 0 ? "100.0%" : "0.0%",
                styles: { halign: "right" },
              },
            ],
          ]
        : undefined,
    theme: "striped",
    styles: {
      font: "helvetica",
      fontSize: 8,
      cellPadding: { top: 2.2, right: 2.5, bottom: 2.2, left: 2.5 },
      textColor: COLORS.ink,
      lineColor: COLORS.border,
      lineWidth: 0.1,
    },
    headStyles: {
      fillColor: COLORS.headerBg,
      textColor: COLORS.white,
      fontStyle: "bold",
      fontSize: 7.5,
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: COLORS.ink,
      fontStyle: "bold",
      fontSize: 8,
    },
    alternateRowStyles: {
      fillColor: COLORS.surface,
    },
    columnStyles: {
      0: { halign: "left" },
      1: { halign: "center", cellWidth: 16 },
      2: { halign: "right", cellWidth: 36 },
      3: { halign: "right", cellWidth: 36 },
      4: { halign: "right", cellWidth: 38 },
      5: { halign: "right", cellWidth: 24 },
    },
  });

  const lastTableY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY || currentY + 30;

  let analyticalY = lastTableY + 8;
  if (analyticalY > pageHeight - 36) {
    doc.addPage();
    analyticalY = 16;
  }

  // 2. Tabela Analítica de Bens
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...COLORS.ink);
  doc.text("Detalhamento Analítico de Bens", marginX, analyticalY);
  analyticalY += 3;

  const analyticalItems = items ?? portfolio.assetSummaries;
  const totalBaseForShare =
    compositionBase > 0 ? compositionBase : portfolio.totalGrossAssets;

  const analyticalRows: CellDef[][] = analyticalItems.map(
    ({ asset, summary }) => {
      const catLabel = ASSET_CATEGORY_CONFIG[asset.category]?.label || asset.category;
      const liqLabel = ASSET_LIQUIDITY_CONFIG[asset.liquidity]?.label || asset.liquidity;
      const statusMeta = ASSET_DEBT_STATUS_CONFIG[summary.effectiveStatus];
      const share =
        asset.status === "ACTIVE" && totalBaseForShare > 0
          ? roundMoney((summary.marketValue / totalBaseForShare) * 100)
          : 0;

      const nameExtra = [asset.institution, asset.subcategory]
        .filter(Boolean)
        .join(" • ");
      const nameCell = nameExtra ? `${asset.name}\n${nameExtra}` : asset.name;

      const statusText =
        summary.totalInstallmentsCount > 0
          ? `${statusMeta.label} (${summary.paidInstallmentsCount}/${summary.totalInstallmentsCount})`
          : statusMeta.label;

      return [
        { content: nameCell, styles: { fontStyle: "bold" } },
        { content: catLabel },
        { content: liqLabel.replace(" Liquidez", "") },
        {
          content:
            summary.acquisitionValue !== undefined
              ? formatMoneyWithCurrency(summary.acquisitionValue, currency)
              : "-",
        },
        {
          content: formatMoneyWithCurrency(summary.marketValue, currency),
          styles: { fontStyle: "bold" },
        },
        {
          content: formatMoneyWithCurrency(summary.outstandingDebt, currency),
          styles:
            summary.outstandingDebt > 0
              ? { textColor: COLORS.rose, fontStyle: "bold" }
              : undefined,
        },
        {
          content: formatMoneyWithCurrency(summary.netEquity, currency),
          styles: {
            textColor: summary.netEquity >= 0 ? COLORS.emerald : COLORS.rose,
            fontStyle: "bold",
          },
        },
        { content: `${share.toFixed(1)}%` },
        {
          content: statusText,
          styles: {
            textColor: getAssetStatusPdfColor(summary.effectiveStatus),
            fontStyle: "bold",
          },
        },
      ];
    }
  );

  if (analyticalRows.length === 0) {
    analyticalRows.push([
      {
        content: "Nenhum bem encontrado para os filtros selecionados.",
        colSpan: 9,
        styles: { halign: "center", textColor: COLORS.muted },
      },
    ]);
  }

  const sumAcquisition = roundMoney(
    analyticalItems.reduce(
      (acc, { summary }) => acc + (summary.acquisitionValue || 0),
      0
    )
  );
  const sumMarket = roundMoney(
    analyticalItems.reduce((acc, { summary }) => acc + summary.marketValue, 0)
  );
  const sumDebt = roundMoney(
    analyticalItems.reduce(
      (acc, { summary }) => acc + summary.outstandingDebt,
      0
    )
  );
  const sumNet = roundMoney(
    analyticalItems.reduce((acc, { summary }) => acc + summary.netEquity, 0)
  );
  const sumShare =
    totalBaseForShare > 0
      ? roundMoney(
          analyticalItems.reduce(
            (acc, { asset, summary }) =>
              acc +
              (asset.status === "ACTIVE"
                ? (summary.marketValue / totalBaseForShare) * 100
                : 0),
            0
          )
        )
      : 0;

  autoTable(doc, {
    startY: analyticalY,
    margin: { left: marginX, right: marginX, bottom: 14 },
    head: [
      [
        { content: "Patrimônio", styles: { halign: "left" } },
        { content: "Categoria", styles: { halign: "left" } },
        { content: "Liquidez", styles: { halign: "center" } },
        { content: "Aquisição", styles: { halign: "right" } },
        { content: "Valor de Mercado", styles: { halign: "right" } },
        { content: "Saldo Devedor", styles: { halign: "right" } },
        { content: "Patrimônio Líquido", styles: { halign: "right" } },
        { content: "% Total", styles: { halign: "right" } },
        { content: "Situação", styles: { halign: "center" } },
      ],
    ],
    body: analyticalRows,
    foot:
      analyticalItems.length > 0
        ? [
            [
              {
                content: `Totais (${analyticalItems.length} ${analyticalItems.length === 1 ? "item" : "itens"})`,
                styles: { halign: "left" },
              },
              { content: "", styles: { halign: "left" } },
              { content: "", styles: { halign: "center" } },
              {
                content: formatMoneyWithCurrency(sumAcquisition, currency),
                styles: { halign: "right" },
              },
              {
                content: formatMoneyWithCurrency(sumMarket, currency),
                styles: { halign: "right" },
              },
              {
                content: formatMoneyWithCurrency(sumDebt, currency),
                styles: { halign: "right" },
              },
              {
                content: formatMoneyWithCurrency(sumNet, currency),
                styles: { halign: "right" },
              },
              {
                content: `${sumShare.toFixed(1)}%`,
                styles: { halign: "right" },
              },
              { content: "", styles: { halign: "center" } },
            ],
          ]
        : undefined,
    theme: "striped",
    styles: {
      font: "helvetica",
      fontSize: 7.5,
      cellPadding: { top: 2.2, right: 2.2, bottom: 2.2, left: 2.2 },
      textColor: COLORS.ink,
      lineColor: COLORS.border,
      lineWidth: 0.1,
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: COLORS.headerBg,
      textColor: COLORS.white,
      fontStyle: "bold",
      fontSize: 7.3,
      cellPadding: { top: 2.6, right: 2.2, bottom: 2.6, left: 2.2 },
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: COLORS.ink,
      fontStyle: "bold",
      fontSize: 7.5,
    },
    alternateRowStyles: {
      fillColor: COLORS.surface,
    },
    columnStyles: {
      0: { halign: "left" },
      1: { halign: "left", cellWidth: 32 },
      2: { halign: "center", cellWidth: 18 },
      3: { halign: "right", cellWidth: 28 },
      4: { halign: "right", cellWidth: 30 },
      5: { halign: "right", cellWidth: 28 },
      6: { halign: "right", cellWidth: 30 },
      7: { halign: "right", cellWidth: 17 },
      8: { halign: "center", cellWidth: 28 },
    },
  });

  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 10, pageWidth - marginX, pageHeight - 10);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...COLORS.muted);
    doc.text(
      "Finances IA — Relatório de Patrimônio",
      marginX,
      pageHeight - 6
    );
    doc.text(
      `Página ${page} de ${totalPages}`,
      pageWidth - marginX,
      pageHeight - 6,
      { align: "right" }
    );
  }

  const todayIso = getLocalTodayISO();
  doc.save(`relatorio_patrimonio_${todayIso}.pdf`);
};
