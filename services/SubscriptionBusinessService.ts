import { PlanInterval, User, PaymentStatus } from "../types";
import { addMonthsToTimestampISO } from "./dateUtils";

function isValidCPF(digits: string): boolean {
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(digits[i]) * (10 - i);
  }
  let remainder = (sum * 10) % 11;
  if (remainder === 10) remainder = 0;
  if (remainder !== Number(digits[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(digits[i]) * (11 - i);
  }
  remainder = (sum * 10) % 11;
  if (remainder === 10) remainder = 0;
  return remainder === Number(digits[10]);
}

function isValidCNPJ(digits: string): boolean {
  if (digits.length !== 14 || /^(\d)\1{13}$/.test(digits)) return false;

  const weights1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(digits[i]) * weights1[i];
  }
  let remainder = sum % 11;
  const digit1 = remainder < 2 ? 0 : 11 - remainder;
  if (digit1 !== Number(digits[12])) return false;

  const weights2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  sum = 0;
  for (let i = 0; i < 13; i++) {
    sum += Number(digits[i]) * weights2[i];
  }
  remainder = sum % 11;
  const digit2 = remainder < 2 ? 0 : 11 - remainder;
  return digit2 === Number(digits[13]);
}

export const SubscriptionBusinessService = {
  // 1. Validação real de CPF / CNPJ (dígitos verificadores)
  validateDocument: (document: string, type: 'PERSONAL' | 'BUSINESS'): boolean => {
    const cleanDoc = document.replace(/\D/g, '');
    if (type === 'PERSONAL') return isValidCPF(cleanDoc);
    if (type === 'BUSINESS') return isValidCNPJ(cleanDoc);
    return false;
  },

  // 2. Cálculo de Vencimento
  calculateNextDue: (currentExpiration: string, interval: PlanInterval): string => {
    const monthsMap: Record<PlanInterval, number> = {
      MONTHLY: 1,
      QUARTERLY: 3,
      SEMESTER: 6,
      ANNUAL: 12,
    };
    return addMonthsToTimestampISO(currentExpiration, monthsMap[interval] || 1);
  },

  // 3. Checagem de Status
  determineUserStatus: (user: User): { status: PaymentStatus; daysOverdue: number } => {
    const now = new Date();
    const expiration = new Date(user.expirationDate);
    if (!Number.isFinite(expiration.getTime())) {
      return { status: user.paymentStatus || 'PENDING', daysOverdue: 0 };
    }
    const diffTime = now.getTime() - expiration.getTime();
    const daysOverdue = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (daysOverdue <= 0) return { status: 'PAID', daysOverdue: 0 };
    if (daysOverdue > 3) return { status: 'SUSPENDED', daysOverdue };
    return { status: 'OVERDUE', daysOverdue };
  },
};
