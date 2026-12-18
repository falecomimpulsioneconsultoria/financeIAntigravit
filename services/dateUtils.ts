const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

export const getDaysInMonth = (year: number, month1To12: number): number => {
  if (month1To12 === 2) return isLeapYear(year) ? 29 : 28;
  if (
    month1To12 === 4 ||
    month1To12 === 6 ||
    month1To12 === 9 ||
    month1To12 === 11
  ) {
    return 30;
  }
  return 31;
};

export const normalizeISODate = (dateStr?: string | null): string => {
  return (dateStr || '').trim().split('T')[0];
};

export const formatLocalDateISO = (date: Date): string => {
  if (!Number.isFinite(date.getTime())) {
    return getLocalTodayISO();
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const getLocalTodayISO = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const getMonthRangeISO = (
  year: number,
  monthIndex0: number,
): { start: string; end: string } => {
  const totalMonths = year * 12 + Math.trunc(monthIndex0);
  const normYear = Math.floor(totalMonths / 12);
  const normMonth = (((totalMonths % 12) + 12) % 12) + 1;
  const maxDay = getDaysInMonth(normYear, normMonth);
  const yStr = String(normYear).padStart(4, '0');
  const mStr = String(normMonth).padStart(2, '0');
  const dStr = String(maxDay).padStart(2, '0');
  return {
    start: `${yStr}-${mStr}-01`,
    end: `${yStr}-${mStr}-${dStr}`,
  };
};

export const addMonthsPreserveDay = (
  isoDate: string,
  monthsToAdd: number,
): string => {
  const clean = normalizeISODate(isoDate);
  const [yStr, mStr, dStr] = clean.split('-');
  const year = Number(yStr) || 1970;
  const month = Math.min(12, Math.max(1, Number(mStr) || 1));
  const day = Math.min(31, Math.max(1, Number(dStr) || 1));

  const totalMonths = year * 12 + (month - 1) + Math.trunc(monthsToAdd || 0);
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = (((totalMonths % 12) + 12) % 12) + 1;
  const maxDay = getDaysInMonth(nextYear, nextMonth);
  const clampedDay = Math.min(Math.max(1, day), maxDay);

  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
};

export const addMonthsToTimestampISO = (
  base: string | Date,
  monthsToAdd: number,
): string => {
  const baseDate = base instanceof Date ? base : new Date(base);
  const validDate = Number.isFinite(baseDate.getTime()) ? baseDate : new Date();
  const baseIso = validDate.toISOString();
  const [datePart, timePart] = baseIso.split('T');
  const nextDatePart = addMonthsPreserveDay(datePart, monthsToAdd);
  return `${nextDatePart}T${timePart || '00:00:00.000Z'}`;
};
