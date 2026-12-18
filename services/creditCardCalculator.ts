import type {
  CardPurchaseFormat,
  CardSplitMode,
  CardThirdPartySplitInput,
  Contact,
  ContactBalanceItem,
  ContactBalanceSummary,
  CreditCard,
  CreditCardCalculatedSummary,
  CreditCardInvoicePayment,
  CreditCardInvoiceStatus,
  CreditCardInvoiceSummary,
  Transaction,
} from '../types';

export interface InvoiceScheduleResult {
  invoiceMonth: string; // YYYY-MM
  closingDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
}

export interface ComputedParticipantSplit {
  contactId: string;
  splitMode: CardSplitMode;
  splitValue: number;
  amount: number;
}

export interface PurchaseSplitResult {
  valid: boolean;
  error?: string;
  totalAmount: number;
  format: CardPurchaseFormat;
  mode: CardSplitMode;
  ownerAmount: number;
  thirdPartyAmount: number;
  participants: ComputedParticipantSplit[];
}

export interface InstallmentSplitAllocation {
  installmentIndex: number; // 0-based
  installmentNumber: number; // 1-based
  totalAmount: number;
  ownerAmount: number;
  thirdPartyAmount: number;
  participants: ComputedParticipantSplit[];
}

export const roundMoney = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
};

export const getTodayISO = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

export const getDaysInMonth = (year: number, month: number): number => {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
};

export const clampDay = (year: number, month: number, day: number): number => {
  const maxDay = getDaysInMonth(year, month);
  const intDay = Math.trunc(day || 1);
  return Math.min(Math.max(1, intDay), maxDay);
};

export const parseISODateParts = (
  dateISO: string,
): { year: number; month: number; day: number } => {
  const clean = (dateISO || '').split('T')[0];
  const [yStr, mStr, dStr] = clean.split('-');
  const year = Number(yStr) || 1970;
  const month = Math.min(12, Math.max(1, Number(mStr) || 1));
  const day = Math.min(31, Math.max(1, Number(dStr) || 1));
  return { year, month, day };
};

export const formatISODateParts = (
  year: number,
  month: number,
  day: number,
): string => {
  const clamped = clampDay(year, month, day);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
};

export const formatInvoiceMonth = (year: number, month: number): string =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;

export const parseInvoiceMonth = (
  invoiceMonth: string,
): { year: number; month: number } => {
  const [yStr, mStr] = (invoiceMonth || '').split('-');
  const year = Number(yStr) || 1970;
  const month = Math.min(12, Math.max(1, Number(mStr) || 1));
  return { year, month };
};

export const addMonthsYM = (
  year: number,
  month: number,
  deltaMonths: number,
): { year: number; month: number } => {
  const totalMonths = year * 12 + (month - 1) + Math.trunc(deltaMonths);
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = (((totalMonths % 12) + 12) % 12) + 1;
  return { year: nextYear, month: nextMonth };
};

export const getBestPurchaseDay = (closingDay: number): number => {
  return Math.min(31, Math.max(1, Math.trunc(closingDay || 1)));
};

export const computeInvoiceMonthAndDueDate = (
  purchaseDateISO: string,
  closingDay: number,
  dueDay: number,
  installmentIndex0Based = 0,
): InvoiceScheduleResult => {
  const { year, month, day: purchaseDay } = parseISODateParts(purchaseDateISO);
  const normalizedClosingDay = Math.min(31, Math.max(1, Math.trunc(closingDay || 1)));
  const normalizedDueDay = Math.min(31, Math.max(1, Math.trunc(dueDay || 1)));

  const effectiveClosingDay = clampDay(year, month, normalizedClosingDay);
  const baseOffset = purchaseDay >= effectiveClosingDay ? 1 : 0;
  const closingYM = addMonthsYM(
    year,
    month,
    baseOffset + Math.trunc(installmentIndex0Based || 0),
  );

  const dueOffset = normalizedDueDay <= normalizedClosingDay ? 1 : 0;
  const dueYM = addMonthsYM(closingYM.year, closingYM.month, dueOffset);

  return {
    invoiceMonth: formatInvoiceMonth(dueYM.year, dueYM.month),
    closingDate: formatISODateParts(
      closingYM.year,
      closingYM.month,
      normalizedClosingDay,
    ),
    dueDate: formatISODateParts(dueYM.year, dueYM.month, normalizedDueDay),
  };
};

export const computeClosingAndDueForInvoiceMonth = (
  invoiceMonth: string,
  closingDay: number,
  dueDay: number,
): InvoiceScheduleResult => {
  const { year: dueYear, month: dueMonth } = parseInvoiceMonth(invoiceMonth);
  const normalizedClosingDay = Math.min(31, Math.max(1, Math.trunc(closingDay || 1)));
  const normalizedDueDay = Math.min(31, Math.max(1, Math.trunc(dueDay || 1)));

  const closingOffset = normalizedDueDay <= normalizedClosingDay ? -1 : 0;
  const closingYM = addMonthsYM(dueYear, dueMonth, closingOffset);

  return {
    invoiceMonth: formatInvoiceMonth(dueYear, dueMonth),
    closingDate: formatISODateParts(
      closingYM.year,
      closingYM.month,
      normalizedClosingDay,
    ),
    dueDate: formatISODateParts(dueYear, dueMonth, normalizedDueDay),
  };
};

export const splitInstallments = (totalAmount: number, count: number): number[] => {
  const normalizedTotal = roundMoney(totalAmount);
  const n = Math.max(1, Math.trunc(count || 1));
  if (n === 1) return [normalizedTotal];

  const totalCents = Math.round(normalizedTotal * 100);
  const baseCents = Math.floor(totalCents / n);
  const remainderCents = totalCents - baseCents * n;

  const result: number[] = [];
  for (let i = 0; i < n; i++) {
    const cents = i === 0 ? baseCents + remainderCents : baseCents;
    result.push(cents / 100);
  }
  return result;
};

export const computePurchaseSplit = (
  totalAmount: number,
  format: CardPurchaseFormat,
  mode: CardSplitMode = 'AMOUNT',
  participants: CardThirdPartySplitInput[] = [],
): PurchaseSplitResult => {
  const total = roundMoney(totalAmount);

  const invalid = (error: string): PurchaseSplitResult => ({
    valid: false,
    error,
    totalAmount: total,
    format,
    mode,
    ownerAmount: 0,
    thirdPartyAmount: 0,
    participants: [],
  });

  if (total <= 0) {
    return invalid('O valor total da compra deve ser maior que zero.');
  }

  if (format === 'FULL') {
    return {
      valid: true,
      totalAmount: total,
      format,
      mode,
      ownerAmount: total,
      thirdPartyAmount: 0,
      participants: [],
    };
  }

  if (!participants || participants.length === 0) {
    return invalid('Selecione ao menos uma pessoa para o rateio.');
  }

  const seenContacts = new Set<string>();
  for (const p of participants) {
    if (!p.contactId) {
      return invalid('Todas as linhas do rateio devem ter uma pessoa selecionada.');
    }
    if (seenContacts.has(p.contactId)) {
      return invalid('Não é permitido repetir a mesma pessoa no rateio.');
    }
    seenContacts.add(p.contactId);
    if (!Number.isFinite(p.splitValue) || p.splitValue <= 0) {
      return invalid('Todos os valores/percentuais do rateio devem ser maiores que zero.');
    }
  }

  if (mode === 'PERCENTAGE') {
    const sumPct = participants.reduce((acc, p) => acc + Number(p.splitValue), 0);

    if (format === 'THIRD_PARTY') {
      if (Math.abs(sumPct - 100) > 0.01) {
        return invalid(
          'No formato 100% Terceiros, a soma dos percentuais deve ser igual a 100%.',
        );
      }

      const totalCents = Math.round(total * 100);
      const rawCents = participants.map((p) =>
        Math.floor((totalCents * Number(p.splitValue)) / 100),
      );
      const allocated = rawCents.reduce((a, b) => a + b, 0);
      let remainingCents = totalCents - allocated;
      for (let i = 0; i < rawCents.length && remainingCents > 0; i++) {
        rawCents[i] += 1;
        remainingCents -= 1;
      }

      const computedParticipants: ComputedParticipantSplit[] = participants.map(
        (p, idx) => ({
          contactId: p.contactId,
          splitMode: 'PERCENTAGE',
          splitValue: roundMoney(p.splitValue),
          amount: rawCents[idx] / 100,
        }),
      );

      return {
        valid: true,
        totalAmount: total,
        format,
        mode,
        ownerAmount: 0,
        thirdPartyAmount: total,
        participants: computedParticipants,
      };
    }

    // MIXED + PERCENTAGE
    if (sumPct <= 0 || sumPct >= 100 - 0.001) {
      return invalid(
        'No formato Misto, o percentual total de terceiros deve ser maior que 0% e menor que 100%.',
      );
    }

    const computedParticipants: ComputedParticipantSplit[] = participants.map((p) => ({
      contactId: p.contactId,
      splitMode: 'PERCENTAGE',
      splitValue: roundMoney(p.splitValue),
      amount: roundMoney(total * (Number(p.splitValue) / 100)),
    }));

    const thirdPartyAmount = roundMoney(
      computedParticipants.reduce((acc, p) => acc + p.amount, 0),
    );
    const ownerAmount = roundMoney(total - thirdPartyAmount);

    if (ownerAmount <= 0 || thirdPartyAmount <= 0) {
      return invalid(
        'No formato Misto, tanto sua parte quanto a parte de terceiros devem ser maiores que zero.',
      );
    }

    return {
      valid: true,
      totalAmount: total,
      format,
      mode,
      ownerAmount,
      thirdPartyAmount,
      participants: computedParticipants,
    };
  }

  // AMOUNT mode
  const computedParticipants: ComputedParticipantSplit[] = participants.map((p) => ({
    contactId: p.contactId,
    splitMode: 'AMOUNT',
    splitValue: roundMoney(p.splitValue),
    amount: roundMoney(p.splitValue),
  }));

  const sumThirdParty = roundMoney(
    computedParticipants.reduce((acc, p) => acc + p.amount, 0),
  );

  if (format === 'THIRD_PARTY') {
    if (Math.abs(sumThirdParty - total) > 0.01) {
      return invalid(
        'No formato 100% Terceiros, a soma dos valores deve ser igual ao valor total da compra.',
      );
    }
    const diffCents = Math.round((total - sumThirdParty) * 100);
    if (diffCents !== 0 && computedParticipants.length > 0) {
      computedParticipants[0] = {
        ...computedParticipants[0],
        amount: roundMoney(computedParticipants[0].amount + diffCents / 100),
      };
    }
    return {
      valid: true,
      totalAmount: total,
      format,
      mode,
      ownerAmount: 0,
      thirdPartyAmount: total,
      participants: computedParticipants,
    };
  }

  // MIXED + AMOUNT
  if (sumThirdParty <= 0 || sumThirdParty >= total - 0.009) {
    return invalid(
      'No formato Misto, o total atribuído a terceiros deve ser maior que zero e menor que o valor total da compra.',
    );
  }

  const ownerAmount = roundMoney(total - sumThirdParty);

  return {
    valid: true,
    totalAmount: total,
    format,
    mode,
    ownerAmount,
    thirdPartyAmount: sumThirdParty,
    participants: computedParticipants,
  };
};

export const buildInstallmentSplits = (
  splitResult: PurchaseSplitResult,
  installmentsCount: number,
): InstallmentSplitAllocation[] => {
  const n = Math.max(1, Math.trunc(installmentsCount || 1));
  const installmentTotals = splitInstallments(splitResult.totalAmount, n);

  if (splitResult.format === 'FULL' || splitResult.participants.length === 0) {
    return installmentTotals.map((amt, idx) => ({
      installmentIndex: idx,
      installmentNumber: idx + 1,
      totalAmount: amt,
      ownerAmount: amt,
      thirdPartyAmount: 0,
      participants: [],
    }));
  }

  const participantCents: number[][] = splitResult.participants.map((p) =>
    splitInstallments(p.amount, n).map((amt) => Math.round(amt * 100)),
  );

  if (splitResult.format === 'MIXED') {
    for (let idx = 0; idx < n; idx++) {
      const targetCents = Math.round(installmentTotals[idx] * 100);
      const thirdPartyCents = participantCents.reduce(
        (acc, pCents) => acc + pCents[idx],
        0,
      );
      if (thirdPartyCents > targetCents) {
        let excess = thirdPartyCents - targetCents;
        for (
          let pIdx = participantCents.length - 1;
          pIdx >= 0 && excess > 0;
          pIdx--
        ) {
          const delta = Math.min(participantCents[pIdx][idx], excess);
          if (delta > 0) {
            participantCents[pIdx][idx] -= delta;
            if (idx + 1 < n) {
              participantCents[pIdx][idx + 1] += delta;
            }
            excess -= delta;
          }
        }
      }
    }
  }

  return installmentTotals.map((instTotal, idx) => {
    const instParticipants: ComputedParticipantSplit[] = splitResult.participants.map(
      (p, pIdx) => ({
        contactId: p.contactId,
        splitMode: p.splitMode,
        splitValue: p.splitValue,
        amount: roundMoney(participantCents[pIdx][idx] / 100),
      }),
    );

    if (splitResult.format === 'THIRD_PARTY') {
      const currentSumCents = Math.round(
        instParticipants.reduce((acc, p) => acc + p.amount, 0) * 100,
      );
      const targetCents = Math.round(instTotal * 100);
      const diffCents = targetCents - currentSumCents;
      if (diffCents !== 0 && instParticipants.length > 0) {
        instParticipants[0] = {
          ...instParticipants[0],
          amount: roundMoney(instParticipants[0].amount + diffCents / 100),
        };
      }
      return {
        installmentIndex: idx,
        installmentNumber: idx + 1,
        totalAmount: instTotal,
        ownerAmount: 0,
        thirdPartyAmount: instTotal,
        participants: instParticipants,
      };
    }

    const targetCents = Math.round(instTotal * 100);
    const thirdPartyCents = Math.min(
      targetCents,
      instParticipants.reduce((acc, p) => acc + Math.round(p.amount * 100), 0),
    );
    const thirdPartyAmount = roundMoney(thirdPartyCents / 100);
    const ownerAmount = roundMoney(Math.max(0, (targetCents - thirdPartyCents) / 100));

    return {
      installmentIndex: idx,
      installmentNumber: idx + 1,
      totalAmount: instTotal,
      ownerAmount,
      thirdPartyAmount,
      participants: instParticipants,
    };
  });
};

const resolveInvoiceStatus = (
  totalAmount: number,
  paidAmount: number,
  remainingAmount: number,
  closingDate: string,
  dueDate: string,
  todayISO: string,
): CreditCardInvoiceStatus => {
  if (totalAmount > 0 && remainingAmount <= 0.01) {
    return 'PAID';
  }
  if (totalAmount === 0 && paidAmount > 0) {
    return 'PAID';
  }
  if (totalAmount > 0 && remainingAmount > 0.01) {
    if (todayISO > dueDate) return 'OVERDUE';
    if (paidAmount > 0) return 'PARTIAL';
    if (todayISO >= closingDate) return 'CLOSED';
    return 'OPEN';
  }
  return todayISO >= closingDate ? 'CLOSED' : 'OPEN';
};

export const calculateCardSummary = (
  card: CreditCard,
  transactions: Transaction[],
  invoicePayments: CreditCardInvoicePayment[],
  todayISO: string = getTodayISO(),
): CreditCardCalculatedSummary => {
  const cardExpenses = transactions.filter(
    (t) =>
      !t.parentId &&
      t.creditCardId === card.id &&
      t.type === 'EXPENSE' &&
      !t.isCardInvoicePayment &&
      !t.isThirdPartyReimbursement,
  );

  const cardPayments = invoicePayments.filter((p) => p.creditCardId === card.id);

  const { invoiceMonth: currentInvoiceMonth } = computeInvoiceMonthAndDueDate(
    todayISO,
    card.closingDay,
    card.dueDay,
    0,
  );

  const txByMonth = new Map<string, Transaction[]>();
  for (const tx of cardExpenses) {
    const invMonth =
      tx.cardInvoiceMonth ||
      computeInvoiceMonthAndDueDate(
        tx.purchaseDate || tx.date,
        card.closingDay,
        card.dueDay,
        0,
      ).invoiceMonth;
    const list = txByMonth.get(invMonth) || [];
    list.push(tx);
    txByMonth.set(invMonth, list);
  }

  const paymentsByMonth = new Map<string, CreditCardInvoicePayment[]>();
  for (const payment of cardPayments) {
    const list = paymentsByMonth.get(payment.invoiceMonth) || [];
    list.push(payment);
    paymentsByMonth.set(payment.invoiceMonth, list);
  }

  const allMonths = new Set<string>([
    currentInvoiceMonth,
    ...txByMonth.keys(),
    ...paymentsByMonth.keys(),
  ]);

  const invoices: CreditCardInvoiceSummary[] = Array.from(allMonths)
    .sort()
    .map((invoiceMonth) => {
      const monthTxs = (txByMonth.get(invoiceMonth) || []).slice().sort((a, b) =>
        (a.purchaseDate || a.date).localeCompare(b.purchaseDate || b.date),
      );
      const monthPayments = (paymentsByMonth.get(invoiceMonth) || [])
        .slice()
        .sort((a, b) => a.paymentDate.localeCompare(b.paymentDate));

      const schedule = computeClosingAndDueForInvoiceMonth(
        invoiceMonth,
        card.closingDay,
        card.dueDay,
      );

      const totalAmount = roundMoney(
        monthTxs.reduce((acc, t) => acc + Number(t.amount || 0), 0),
      );
      const ownerAmount = roundMoney(
        monthTxs.reduce((acc, t) => {
          if (typeof t.ownerAmount === 'number') return acc + t.ownerAmount;
          return acc + (t.cardPurchaseFormat === 'THIRD_PARTY' ? 0 : Number(t.amount || 0));
        }, 0),
      );
      const thirdPartyAmount = roundMoney(
        monthTxs.reduce((acc, t) => acc + Number(t.thirdPartyAmount || 0), 0),
      );

      const paidFromPayments = roundMoney(
        monthPayments.reduce((acc, p) => acc + Number(p.amount || 0), 0),
      );
      const paidFromTx = roundMoney(
        monthTxs
          .filter((t) => t.status === 'PAID')
          .reduce((acc, t) => acc + Number(t.amount || 0), 0),
      );
      const paidAmount = roundMoney(Math.max(paidFromPayments, paidFromTx));
      const remainingAmount = roundMoney(Math.max(0, totalAmount - paidAmount));

      const status = resolveInvoiceStatus(
        totalAmount,
        paidAmount,
        remainingAmount,
        schedule.closingDate,
        schedule.dueDate,
        todayISO,
      );

      return {
        creditCardId: card.id,
        invoiceMonth,
        closingDate: schedule.closingDate,
        dueDate: schedule.dueDate,
        totalAmount,
        ownerAmount,
        thirdPartyAmount,
        paidAmount,
        remainingAmount,
        status,
        itemsCount: monthTxs.length,
        transactions: monthTxs,
        payments: monthPayments,
      };
    });

  const usedLimit = roundMoney(
    invoices.reduce((acc, inv) => acc + inv.remainingAmount, 0),
  );
  const creditLimit = roundMoney(card.creditLimit);
  const availableLimit = roundMoney(creditLimit - usedLimit);
  const usagePercent =
    creditLimit > 0 ? roundMoney((usedLimit / creditLimit) * 100) : 0;

  const currentInvoice = invoices.find(
    (inv) => inv.invoiceMonth === currentInvoiceMonth,
  );
  const nextInvoice = invoices.find(
    (inv) => inv.invoiceMonth > currentInvoiceMonth && inv.itemsCount > 0,
  ) || invoices.find((inv) => inv.invoiceMonth > currentInvoiceMonth);

  return {
    creditCardId: card.id,
    creditLimit,
    usedLimit,
    availableLimit,
    usagePercent,
    bestPurchaseDay: getBestPurchaseDay(card.closingDay),
    currentInvoiceMonth,
    currentInvoice,
    nextInvoice,
    invoices,
  };
};

export const calculateContactBalances = (
  contacts: Contact[],
  transactions: Transaction[],
  todayISO: string = getTodayISO(),
): Map<string, ContactBalanceSummary> => {
  const result = new Map<string, ContactBalanceSummary>();

  for (const contact of contacts) {
    result.set(contact.id, {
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
    });
  }

  const childrenByParent = new Map<string, Transaction[]>();
  for (const tx of transactions) {
    if (tx.parentId) {
      const list = childrenByParent.get(tx.parentId) || [];
      list.push(tx);
      childrenByParent.set(tx.parentId, list);
    }
  }

  for (const tx of transactions) {
    if (tx.parentId || !tx.contactId) continue;
    if (tx.type !== 'INCOME' && tx.type !== 'EXPENSE') continue;
    if (tx.type === 'EXPENSE' && Boolean(tx.creditCardId)) continue;

    const summary = result.get(tx.contactId);
    if (!summary) continue;

    const originalAmount = roundMoney(Number(tx.amount || 0));
    const children = childrenByParent.get(tx.id) || [];

    let paidAmount = 0;
    let pendingAmount = 0;

    if (tx.status === 'PAID') {
      paidAmount = originalAmount;
      pendingAmount = 0;
    } else {
      const paidFromChildren = roundMoney(
        children
          .filter((c) => c.status === 'PAID')
          .reduce((acc, c) => acc + Number(c.amount || 0), 0),
      );
      paidAmount = roundMoney(Math.min(originalAmount, paidFromChildren));
      pendingAmount = roundMoney(Math.max(0, originalAmount - paidFromChildren));
    }

    const isCardThirdParty = Boolean(tx.isThirdPartyReimbursement);
    const isOverdue = pendingAmount > 0 && tx.date < todayISO;

    const item: ContactBalanceItem = {
      transaction: tx,
      originalAmount,
      paidAmount,
      pendingAmount,
      isCardThirdParty,
      isOverdue,
    };
    summary.items.push(item);

    if (tx.type === 'INCOME') {
      if (isCardThirdParty) {
        summary.cardThirdPartyPending = roundMoney(
          summary.cardThirdPartyPending + pendingAmount,
        );
        summary.cardThirdPartyPaid = roundMoney(
          summary.cardThirdPartyPaid + paidAmount,
        );
      } else {
        summary.otherReceivablePending = roundMoney(
          summary.otherReceivablePending + pendingAmount,
        );
      }

      summary.totalPendingToReceive = roundMoney(
        summary.totalPendingToReceive + pendingAmount,
      );
      summary.totalReceived = roundMoney(summary.totalReceived + paidAmount);

      if (isOverdue) {
        summary.overduePendingAmount = roundMoney(
          summary.overduePendingAmount + pendingAmount,
        );
      }
      if (pendingAmount > 0) {
        summary.pendingCount += 1;
      }
    } else if (tx.type === 'EXPENSE') {
      summary.totalPayablePending = roundMoney(
        summary.totalPayablePending + pendingAmount,
      );
      if (pendingAmount > 0) {
        summary.pendingCount += 1;
      }
    }
  }

  for (const summary of result.values()) {
    summary.netBalance = roundMoney(
      summary.totalPendingToReceive - summary.totalPayablePending,
    );
    summary.items.sort((a, b) => {
      const aPending = a.pendingAmount > 0 ? 0 : 1;
      const bPending = b.pendingAmount > 0 ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      return a.transaction.date.localeCompare(b.transaction.date);
    });
  }

  return result;
};
