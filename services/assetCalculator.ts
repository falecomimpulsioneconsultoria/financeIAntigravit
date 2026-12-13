import type {
  Account,
  Asset,
  AssetCalculatedSummary,
  AssetCategory,
  AssetCategoryBreakdown,
  AssetDebtStatus,
  AssetInstallmentItem,
  AssetInstallmentPlanInput,
  AssetLiquidity,
  AssetLiquidityBreakdown,
  AssetMonthlyDebtScheduleItem,
  AssetPaymentKind,
  AssetPortfolioSummary,
  Transaction,
} from '../types';

export interface AssetCategoryMeta {
  label: string;
  shortLabel: string;
  description: string;
  defaultLiquidity: AssetLiquidity;
  defaultColor: string;
}

export const ASSET_CATEGORY_CONFIG: Record<AssetCategory, AssetCategoryMeta> = {
  REAL_ESTATE: {
    label: 'Imóveis',
    shortLabel: 'Imóveis',
    description: 'Casas, apartamentos, terrenos, salas comerciais e galpões.',
    defaultLiquidity: 'LOW',
    defaultColor: '#0F766E',
  },
  VEHICLE: {
    label: 'Veículos',
    shortLabel: 'Veículos',
    description: 'Automóveis, motocicletas, utilitários e embarcações.',
    defaultLiquidity: 'MEDIUM',
    defaultColor: '#2563EB',
  },
  INVESTMENT: {
    label: 'Investimentos',
    shortLabel: 'Invest.',
    description: 'Renda fixa, ações, fundos imobiliários, previdência e ETFs.',
    defaultLiquidity: 'HIGH',
    defaultColor: '#059669',
  },
  CRYPTO_CURRENCY: {
    label: 'Cripto & Moedas',
    shortLabel: 'Cripto',
    description: 'Bitcoin, criptoativos, dólar, euro e reservas cambiais.',
    defaultLiquidity: 'HIGH',
    defaultColor: '#D97706',
  },
  BUSINESS_EQUITY: {
    label: 'Participações & Empresas',
    shortLabel: 'Empresas',
    description: 'Quotas societárias, participação em negócios e franquias.',
    defaultLiquidity: 'LOW',
    defaultColor: '#0284C7',
  },
  EQUIPMENT_GOODS: {
    label: 'Máquinas & Bens Móveis',
    shortLabel: 'Bens/Equip.',
    description: 'Equipamentos profissionais, maquinário, eletrônicos e joias.',
    defaultLiquidity: 'MEDIUM',
    defaultColor: '#475569',
  },
  RIGHTS_OTHER: {
    label: 'Direitos & Outros Bens',
    shortLabel: 'Outros',
    description: 'Precatórios, consórcios contemplados, marcas e patentes.',
    defaultLiquidity: 'LOW',
    defaultColor: '#0D9488',
  },
};

export const ASSET_LIQUIDITY_CONFIG: Record<
  AssetLiquidity,
  { label: string; description: string; badgeClass: string }
> = {
  HIGH: {
    label: 'Alta Liquidez',
    description: 'Conversão rápida em caixa (até D+5) sem perda relevante de valor.',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  MEDIUM: {
    label: 'Média Liquidez',
    description: 'Conversão moderada em semanas ou poucos meses.',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  LOW: {
    label: 'Baixa Liquidez',
    description: 'Ativo imobilizado ou de realização de longo prazo.',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
};

export const ASSET_DEBT_STATUS_CONFIG: Record<
  AssetDebtStatus,
  { label: string; badgeClass: string }
> = {
  PAID_OFF: {
    label: 'Quitado',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  FINANCING: {
    label: 'Financiado',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  OVERDUE: {
    label: 'Em Atraso',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
  },
  SOLD: {
    label: 'Vendido',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
  },
};

export const ASSET_PAYMENT_KIND_LABELS: Record<AssetPaymentKind, string> = {
  INSTALLMENT: 'Parcela',
  DOWN_PAYMENT: 'Entrada',
  BALLOON: 'Intermediária / Balão',
  CONTRIBUTION: 'Aporte / Reforço',
};

const MONTH_SHORT_PT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

export const roundMoney = (val: number): number => {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 100) / 100;
};

const getTodayISO = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

const getDaysInMonth = (year: number, month: number): number => {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
};

const parseISODateParts = (
  isoDate: string,
): { year: number; month: number; day: number } => {
  const clean = (isoDate || '').split('T')[0];
  const [yStr, mStr, dStr] = clean.split('-');
  const year = Number(yStr) || 1970;
  const month = Math.min(12, Math.max(1, Number(mStr) || 1));
  const day = Math.min(31, Math.max(1, Number(dStr) || 1));
  return { year, month, day };
};

const diffDaysISO = (fromDateStr: string, toDateStr: string): number => {
  const fromParts = parseISODateParts(fromDateStr);
  const toParts = parseISODateParts(toDateStr);
  const fromUTC = Date.UTC(fromParts.year, fromParts.month - 1, fromParts.day);
  const toUTC = Date.UTC(toParts.year, toParts.month - 1, toParts.day);
  return Math.floor((toUTC - fromUTC) / 86400000);
};

export const addMonthsPreserveDay = (
  isoDate: string,
  monthsToAdd: number,
): string => {
  const { year, month, day } = parseISODateParts(isoDate);
  const totalMonths = year * 12 + (month - 1) + Math.trunc(monthsToAdd || 0);
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = (((totalMonths % 12) + 12) % 12) + 1;
  const maxDay = getDaysInMonth(nextYear, nextMonth);
  const clampedDay = Math.min(Math.max(1, day), maxDay);

  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
};

export const buildInstallmentSchedulePreview = (
  assetName: string,
  plan: AssetInstallmentPlanInput,
): Array<{
  installmentCurrent: number;
  installmentTotal: number;
  dueDate: string;
  amount: number;
  description: string;
}> => {
  const total = Math.max(0, Math.trunc(plan.installmentsCount || 0));
  const inputAmount = roundMoney(plan.amount);
  if (total <= 0 || inputAmount <= 0 || !plan.firstDueDate) {
    return [];
  }

  const prefix = (plan.descriptionPrefix || assetName || 'Parcela').trim();
  const basePerInstallment =
    plan.inputMode === 'TOTAL_AMOUNT'
      ? roundMoney(inputAmount / total)
      : inputAmount;

  const remainderDiff =
    plan.inputMode === 'TOTAL_AMOUNT'
      ? roundMoney(inputAmount - roundMoney(basePerInstallment * total))
      : 0;

  const schedule: Array<{
    installmentCurrent: number;
    installmentTotal: number;
    dueDate: string;
    amount: number;
    description: string;
  }> = [];

  for (let i = 0; i < total; i++) {
    const installmentCurrent = i + 1;
    const amount =
      i === 0
        ? roundMoney(basePerInstallment + remainderDiff)
        : basePerInstallment;

    schedule.push({
      installmentCurrent,
      installmentTotal: total,
      dueDate: addMonthsPreserveDay(plan.firstDueDate, i),
      amount,
      description: `${prefix} (${installmentCurrent}/${total})`,
    });
  }

  return schedule;
};

export const calculateAssetSummary = (
  asset: Asset,
  allTransactions: Transaction[],
  referenceDateISO: string = getTodayISO(),
): AssetCalculatedSummary => {
  const childrenByParent = new Map<string, Transaction[]>();
  const rootAssetTransactions: Transaction[] = [];

  for (const tx of allTransactions) {
    if (tx.parentId) {
      const list = childrenByParent.get(tx.parentId) || [];
      list.push(tx);
      childrenByParent.set(tx.parentId, list);
    } else if (tx.assetId === asset.id) {
      rootAssetTransactions.push(tx);
    }
  }

  const installments: AssetInstallmentItem[] = rootAssetTransactions
    .map((tx): AssetInstallmentItem => {
      const plannedAmount = roundMoney(Number(tx.amount || 0));
      const children = childrenByParent.get(tx.id) || [];

      const rawPaid =
        children.length > 0
          ? roundMoney(
              children
                .filter((c) => c.status === 'PAID')
                .reduce((acc, c) => acc + Number(c.amount || 0), 0),
            )
          : tx.status === 'PAID'
            ? plannedAmount
            : 0;

      const paidAmount = roundMoney(Math.min(plannedAmount, Math.max(0, rawPaid)));
      const remainingAmount = roundMoney(Math.max(0, plannedAmount - paidAmount));
      const isOverdue = remainingAmount > 0.01 && tx.date < referenceDateISO;
      const daysOverdue = isOverdue ? Math.max(0, diffDaysISO(tx.date, referenceDateISO)) : 0;

      let status: AssetInstallmentItem['status'];
      if (remainingAmount <= 0.01) {
        status = 'PAID';
      } else if (isOverdue) {
        status = 'OVERDUE';
      } else if (paidAmount > 0.01) {
        status = 'PARTIAL';
      } else {
        status = 'PENDING';
      }

      return {
        transaction: tx,
        plannedAmount,
        paidAmount,
        remainingAmount,
        status,
        isOverdue,
        daysOverdue,
      };
    })
    .sort((a, b) => {
      const dateCmp = a.transaction.date.localeCompare(b.transaction.date);
      if (dateCmp !== 0) return dateCmp;
      return (
        (a.transaction.installmentCurrent || 0) -
        (b.transaction.installmentCurrent || 0)
      );
    });

  const marketValue = roundMoney(Number(asset.marketValue || 0));
  const acquisitionValue =
    asset.acquisitionValue !== undefined && asset.acquisitionValue !== null
      ? roundMoney(Number(asset.acquisitionValue))
      : undefined;

  const appreciationAmount =
    acquisitionValue !== undefined
      ? roundMoney(marketValue - acquisitionValue)
      : undefined;
  const appreciationPercent =
    acquisitionValue !== undefined && acquisitionValue > 0
      ? roundMoney(((marketValue - acquisitionValue) / acquisitionValue) * 100)
      : undefined;

  const totalScheduled = roundMoney(
    installments.reduce((sum, item) => sum + item.plannedAmount, 0),
  );
  const totalPaid = roundMoney(
    installments.reduce((sum, item) => sum + item.paidAmount, 0),
  );
  const outstandingDebt = roundMoney(
    installments.reduce((sum, item) => sum + item.remainingAmount, 0),
  );
  const netEquity = roundMoney(marketValue - outstandingDebt);

  const paidInstallmentsCount = installments.filter((i) => i.status === 'PAID').length;
  const partialInstallmentsCount = installments.filter((i) => i.status === 'PARTIAL').length;
  const pendingInstallmentsCount = installments.filter((i) => i.status === 'PENDING').length;
  const overdueInstallmentsCount = installments.filter((i) => i.status === 'OVERDUE').length;
  const overdueAmount = roundMoney(
    installments
      .filter((i) => i.isOverdue)
      .reduce((sum, item) => sum + item.remainingAmount, 0),
  );

  const nextDueInstallment = installments.find((i) => i.remainingAmount > 0.01);

  let effectiveStatus: AssetDebtStatus;
  if (asset.status === 'SOLD') {
    effectiveStatus = 'SOLD';
  } else if (overdueInstallmentsCount > 0) {
    effectiveStatus = 'OVERDUE';
  } else if (
    outstandingDebt > 0.01 ||
    (installments.length === 0 && !asset.isPaidOff)
  ) {
    effectiveStatus = 'FINANCING';
  } else {
    effectiveStatus = 'PAID_OFF';
  }

  const paidOffPercent =
    totalScheduled > 0
      ? Math.min(100, roundMoney((totalPaid / totalScheduled) * 100))
      : asset.isPaidOff
        ? 100
        : 0;

  return {
    assetId: asset.id,
    marketValue,
    acquisitionValue,
    appreciationAmount,
    appreciationPercent,
    totalScheduled,
    totalPaid,
    outstandingDebt,
    netEquity,
    paidOffPercent,
    totalInstallmentsCount: installments.length,
    paidInstallmentsCount,
    partialInstallmentsCount,
    pendingInstallmentsCount,
    overdueInstallmentsCount,
    overdueAmount,
    nextDueInstallment,
    effectiveStatus,
    installments,
  };
};

export const calculatePortfolioSummary = (
  assets: Asset[],
  transactions: Transaction[],
  accounts: Account[],
  options?: { includeBankAccounts?: boolean; referenceDateISO?: string },
): AssetPortfolioSummary => {
  const includeBankAccounts = options?.includeBankAccounts ?? true;
  const referenceDateISO = options?.referenceDateISO || getTodayISO();

  const assetSummaries = assets.map((asset) => ({
    asset,
    summary: calculateAssetSummary(asset, transactions, referenceDateISO),
  }));

  const activeItems = assetSummaries.filter(({ asset }) => asset.status === 'ACTIVE');
  const soldItems = assetSummaries.filter(({ asset }) => asset.status === 'SOLD');

  const paidOffAssetsCount = activeItems.filter(
    ({ summary }) => summary.effectiveStatus === 'PAID_OFF',
  ).length;
  const financingAssetsCount = activeItems.filter(
    ({ summary }) => summary.effectiveStatus === 'FINANCING',
  ).length;
  const overdueAssetsCount = activeItems.filter(
    ({ summary }) => summary.effectiveStatus === 'OVERDUE',
  ).length;

  const totalGrossAssets = roundMoney(
    activeItems.reduce((sum, { summary }) => sum + summary.marketValue, 0),
  );
  const totalBankAccountsBalance = roundMoney(
    accounts.reduce((sum, acc) => sum + Number(acc.balance || 0), 0),
  );
  const totalGrossPatrimony = roundMoney(
    totalGrossAssets + (includeBankAccounts ? totalBankAccountsBalance : 0),
  );
  const totalOutstandingDebt = roundMoney(
    activeItems.reduce((sum, { summary }) => sum + summary.outstandingDebt, 0),
  );
  const totalOverdueDebt = roundMoney(
    activeItems.reduce((sum, { summary }) => sum + summary.overdueAmount, 0),
  );
  const totalNetEquity = roundMoney(totalGrossPatrimony - totalOutstandingDebt);

  const itemsWithAcquisition = activeItems.filter(
    ({ summary }) => summary.acquisitionValue !== undefined,
  );
  const totalAcquisitionValue = roundMoney(
    itemsWithAcquisition.reduce(
      (sum, { summary }) => sum + (summary.acquisitionValue || 0),
      0,
    ),
  );
  const totalAppreciation = roundMoney(
    itemsWithAcquisition.reduce(
      (sum, { summary }) => sum + (summary.appreciationAmount || 0),
      0,
    ),
  );
  const totalAppreciationPercent =
    totalAcquisitionValue > 0
      ? roundMoney((totalAppreciation / totalAcquisitionValue) * 100)
      : undefined;

  const activeAssetsNet = roundMoney(totalGrossAssets - totalOutstandingDebt);
  const overallPaidOffRatio =
    totalGrossAssets > 0
      ? Math.max(0, Math.min(100, roundMoney((activeAssetsNet / totalGrossAssets) * 100)))
      : totalOutstandingDebt > 0
        ? 0
        : 100;

  const categoryMap = new Map<
    AssetCategory,
    { count: number; marketValue: number; outstandingDebt: number }
  >();
  const liquidityMap = new Map<
    AssetLiquidity,
    { count: number; marketValue: number; outstandingDebt: number }
  >([
    ['HIGH', { count: 0, marketValue: 0, outstandingDebt: 0 }],
    ['MEDIUM', { count: 0, marketValue: 0, outstandingDebt: 0 }],
    ['LOW', { count: 0, marketValue: 0, outstandingDebt: 0 }],
  ]);

  for (const { asset, summary } of activeItems) {
    const catCurrent = categoryMap.get(asset.category) || {
      count: 0,
      marketValue: 0,
      outstandingDebt: 0,
    };
    catCurrent.count += 1;
    catCurrent.marketValue = roundMoney(catCurrent.marketValue + summary.marketValue);
    catCurrent.outstandingDebt = roundMoney(
      catCurrent.outstandingDebt + summary.outstandingDebt,
    );
    categoryMap.set(asset.category, catCurrent);

    const liqCurrent = liquidityMap.get(asset.liquidity) || {
      count: 0,
      marketValue: 0,
      outstandingDebt: 0,
    };
    liqCurrent.count += 1;
    liqCurrent.marketValue = roundMoney(liqCurrent.marketValue + summary.marketValue);
    liqCurrent.outstandingDebt = roundMoney(
      liqCurrent.outstandingDebt + summary.outstandingDebt,
    );
    liquidityMap.set(asset.liquidity, liqCurrent);
  }

  const byCategory: AssetCategoryBreakdown[] = (
    Object.keys(ASSET_CATEGORY_CONFIG) as AssetCategory[]
  )
    .map((category): AssetCategoryBreakdown | null => {
      const bucket = categoryMap.get(category);
      if (!bucket || bucket.count === 0) return null;
      const meta = ASSET_CATEGORY_CONFIG[category];
      const netEquity = roundMoney(bucket.marketValue - bucket.outstandingDebt);
      return {
        category,
        label: meta.label,
        color: meta.defaultColor,
        count: bucket.count,
        marketValue: bucket.marketValue,
        outstandingDebt: bucket.outstandingDebt,
        netEquity,
        shareOfGrossPercent:
          totalGrossAssets > 0
            ? roundMoney((bucket.marketValue / totalGrossAssets) * 100)
            : 0,
        shareOfNetPercent:
          activeAssetsNet > 0 ? roundMoney((netEquity / activeAssetsNet) * 100) : 0,
      };
    })
    .filter((item): item is AssetCategoryBreakdown => item !== null)
    .sort((a, b) => b.marketValue - a.marketValue);

  const byLiquidity: AssetLiquidityBreakdown[] = (
    ['HIGH', 'MEDIUM', 'LOW'] as AssetLiquidity[]
  ).map((liquidity) => {
    const bucket = liquidityMap.get(liquidity) || {
      count: 0,
      marketValue: 0,
      outstandingDebt: 0,
    };
    const netEquity = roundMoney(bucket.marketValue - bucket.outstandingDebt);
    return {
      liquidity,
      label: ASSET_LIQUIDITY_CONFIG[liquidity].label,
      count: bucket.count,
      marketValue: bucket.marketValue,
      outstandingDebt: bucket.outstandingDebt,
      netEquity,
      sharePercent:
        totalGrossAssets > 0
          ? roundMoney((bucket.marketValue / totalGrossAssets) * 100)
          : 0,
    };
  });

  const { year: startYear, month: startMonth } = parseISODateParts(referenceDateISO);
  const scheduleBuckets = new Map<string, AssetMonthlyDebtScheduleItem>();
  const orderedMonthKeys: string[] = [];

  for (let offset = 0; offset < 12; offset++) {
    const totalMonths = startYear * 12 + (startMonth - 1) + offset;
    const y = Math.floor(totalMonths / 12);
    const m = (((totalMonths % 12) + 12) % 12) + 1;
    const monthKey = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
    const label = `${MONTH_SHORT_PT[m - 1]}/${String(y).slice(-2)}`;
    orderedMonthKeys.push(monthKey);
    scheduleBuckets.set(monthKey, {
      monthKey,
      label,
      pendingAmount: 0,
      overdueAmount: 0,
      paidAmount: 0,
      totalAmount: 0,
      count: 0,
    });
  }

  for (const { summary } of activeItems) {
    for (const item of summary.installments) {
      const monthKey = (item.transaction.date || '').slice(0, 7);
      const bucket = scheduleBuckets.get(monthKey);
      if (!bucket) continue;

      if (item.isOverdue) {
        bucket.overdueAmount = roundMoney(bucket.overdueAmount + item.remainingAmount);
      } else if (item.remainingAmount > 0.01) {
        bucket.pendingAmount = roundMoney(bucket.pendingAmount + item.remainingAmount);
      }
      bucket.paidAmount = roundMoney(bucket.paidAmount + item.paidAmount);
      bucket.totalAmount = roundMoney(
        bucket.pendingAmount + bucket.overdueAmount + bucket.paidAmount,
      );
      bucket.count += 1;
    }
  }

  const monthlySchedule = orderedMonthKeys
    .map((key) => scheduleBuckets.get(key)!)
    .filter(Boolean);

  return {
    activeAssetsCount: activeItems.length,
    soldAssetsCount: soldItems.length,
    paidOffAssetsCount,
    financingAssetsCount,
    overdueAssetsCount,
    totalGrossAssets,
    totalBankAccountsBalance,
    totalGrossPatrimony,
    totalOutstandingDebt,
    totalOverdueDebt,
    totalNetEquity,
    totalAcquisitionValue,
    totalAppreciation,
    totalAppreciationPercent,
    overallPaidOffRatio,
    byCategory,
    byLiquidity,
    monthlySchedule,
    assetSummaries,
  };
};

export const formatAssetCurrency = (
  value: number,
  currency = 'BRL',
): string => {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency,
  }).format(value || 0);
};

export const formatAssetDateBR = (isoDate?: string): string => {
  if (!isoDate) return '-';
  const parts = isoDate.split('T')[0].split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};
