import React, { useEffect, useMemo, useRef, useState } from 'react';
import { NumericFormat } from 'react-number-format';
import {
  Account,
  Asset,
  AssetCustomPaymentInput,
  AssetInstallmentPlanInput,
  AssetPaymentKind,
  Category,
  Contact,
  PaymentMethod,
} from '../../types';
import {
  ASSET_PAYMENT_KIND_LABELS,
  buildInstallmentSchedulePreview,
  formatAssetCurrency,
  formatAssetDateBR,
  roundMoney,
} from '../../services/assetCalculator';
import { ContactAutocomplete } from '../contacts/ContactAutocomplete';

export interface AssetPaymentScheduleValue {
  financingLabel: string;
  useInstallmentPlan: boolean;
  installmentsCount: number;
  inputMode: 'PER_INSTALLMENT' | 'TOTAL_AMOUNT';
  amount: number;
  firstDueDate: string;
  accountId: string;
  categoryId: string;
  paymentMethodId: string;
  contactId: string;
  descriptionPrefix: string;
  customPayments: AssetCustomPaymentInput[];
}

export const getTodayISODate = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export const createInitialScheduleValue = (
  accounts: Account[],
  defaultPrefix = '',
  useInstallmentPlan = true,
): AssetPaymentScheduleValue => ({
  financingLabel: '',
  useInstallmentPlan,
  installmentsCount: 12,
  inputMode: 'PER_INSTALLMENT',
  amount: 0,
  firstDueDate: getTodayISODate(),
  accountId: accounts[0]?.id || '',
  categoryId: '',
  paymentMethodId: '',
  contactId: '',
  descriptionPrefix: defaultPrefix,
  customPayments: [],
});

export const buildPayloadsFromScheduleValue = (
  assetName: string,
  value: AssetPaymentScheduleValue,
): {
  installmentPlan?: AssetInstallmentPlanInput;
  customPayments?: AssetCustomPaymentInput[];
  error?: string;
} => {
  let installmentPlan: AssetInstallmentPlanInput | undefined;

  if (value.useInstallmentPlan) {
    if (value.installmentsCount <= 0 || !Number.isFinite(value.installmentsCount)) {
      return { error: 'Informe um número de parcelas mensal maior que zero.' };
    }
    if (value.amount <= 0) {
      return {
        error:
          value.inputMode === 'PER_INSTALLMENT'
            ? 'Informe o valor de cada parcela maior que zero.'
            : 'Informe o valor total a parcelar maior que zero.',
      };
    }
    if (!value.firstDueDate) {
      return { error: 'Informe a data do 1º vencimento do parcelamento.' };
    }

    installmentPlan = {
      installmentsCount: Math.trunc(value.installmentsCount),
      inputMode: value.inputMode,
      amount: roundMoney(value.amount),
      firstDueDate: value.firstDueDate,
      accountId: value.accountId || undefined,
      categoryId: value.categoryId || undefined,
      paymentMethodId: value.paymentMethodId || undefined,
      contactId: value.contactId || undefined,
      descriptionPrefix: (value.descriptionPrefix || assetName).trim() || undefined,
    };
  }

  const validCustomPayments: AssetCustomPaymentInput[] = [];
  for (let idx = 0; idx < value.customPayments.length; idx++) {
    const cp = value.customPayments[idx];
    if (!cp.description.trim()) {
      return { error: `Informe a descrição do pagamento extra #${idx + 1}.` };
    }
    if (!cp.dueDate) {
      return { error: `Informe a data do pagamento extra "${cp.description.trim()}".` };
    }
    if (Number(cp.amount || 0) <= 0) {
      return {
        error: `Informe um valor maior que zero para o pagamento extra "${cp.description.trim()}".`,
      };
    }
    validCustomPayments.push({
      ...cp,
      description: cp.description.trim(),
      amount: roundMoney(Number(cp.amount)),
      accountId: cp.accountId || undefined,
      categoryId: cp.categoryId || undefined,
      paymentMethodId: cp.paymentMethodId || undefined,
      contactId: cp.contactId || undefined,
      status: cp.status || 'PENDING',
    });
  }

  if (!installmentPlan && validCustomPayments.length === 0) {
    return {
      error:
        'Configure o parcelamento mensal ou adicione ao menos um pagamento extra.',
    };
  }

  return {
    installmentPlan,
    customPayments: validCustomPayments.length > 0 ? validCustomPayments : undefined,
  };
};

interface AssetPaymentScheduleEditorProps {
  assetName: string;
  marketValue: number;
  existingOutstandingDebt?: number;
  showFinancingLabel?: boolean;
  value: AssetPaymentScheduleValue;
  onChange: (next: AssetPaymentScheduleValue) => void;
  accounts: Account[];
  categories: Category[];
  paymentMethods: PaymentMethod[];
  contacts: Contact[];
  currency?: string;
}

const INSTALLMENT_SHORTCUTS = [12, 24, 36, 48, 60];

export const AssetPaymentScheduleEditor: React.FC<AssetPaymentScheduleEditorProps> = ({
  assetName,
  marketValue,
  existingOutstandingDebt = 0,
  showFinancingLabel = false,
  value,
  onChange,
  accounts,
  categories,
  paymentMethods,
  contacts,
  currency = 'BRL',
}) => {
  const [showFullSchedule, setShowFullSchedule] = useState(false);
  const customPaymentKeysRef = useRef<WeakMap<object, string>>(new WeakMap());
  const customPaymentKeySeqRef = useRef(0);
  const getCustomPaymentKey = (item: AssetCustomPaymentInput): string => {
    let key = customPaymentKeysRef.current.get(item);
    if (!key) {
      customPaymentKeySeqRef.current += 1;
      key = `cp_item_${customPaymentKeySeqRef.current}`;
      customPaymentKeysRef.current.set(item, key);
    }
    return key;
  };

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'EXPENSE'),
    [categories],
  );

  const schedulePreview = useMemo(() => {
    if (!value.useInstallmentPlan) return [];
    return buildInstallmentSchedulePreview(assetName || 'Patrimônio', {
      installmentsCount: value.installmentsCount,
      inputMode: value.inputMode,
      amount: value.amount,
      firstDueDate: value.firstDueDate,
      descriptionPrefix: value.descriptionPrefix || assetName || 'Patrimônio',
    });
  }, [
    assetName,
    value.useInstallmentPlan,
    value.installmentsCount,
    value.inputMode,
    value.amount,
    value.firstDueDate,
    value.descriptionPrefix,
  ]);

  const previewTotals = useMemo(() => {
    const monthlyCount = schedulePreview.length;
    const monthlyTotal = roundMoney(
      schedulePreview.reduce((sum, item) => sum + item.amount, 0),
    );

    const customPendingList = value.customPayments.filter(
      (cp) => (cp.status || 'PENDING') === 'PENDING' && Number(cp.amount || 0) > 0,
    );
    const customPaidList = value.customPayments.filter(
      (cp) => cp.status === 'PAID' && Number(cp.amount || 0) > 0,
    );

    const customPendingTotal = roundMoney(
      customPendingList.reduce((sum, cp) => sum + Number(cp.amount || 0), 0),
    );
    const customPaidTotal = roundMoney(
      customPaidList.reduce((sum, cp) => sum + Number(cp.amount || 0), 0),
    );

    const addedDebt = roundMoney(monthlyTotal + customPendingTotal);
    const projectedTotalDebt = roundMoney(existingOutstandingDebt + addedDebt);
    const projectedNetEquity = roundMoney(marketValue - projectedTotalDebt);

    return {
      monthlyCount,
      monthlyTotal,
      customPendingCount: customPendingList.length,
      customPaidCount: customPaidList.length,
      customPendingTotal,
      customPaidTotal,
      totalTransactionsCount: monthlyCount + value.customPayments.length,
      addedDebt,
      projectedTotalDebt,
      projectedNetEquity,
    };
  }, [schedulePreview, value.customPayments, existingOutstandingDebt, marketValue]);

  const updateField = <K extends keyof AssetPaymentScheduleValue>(
    field: K,
    fieldValue: AssetPaymentScheduleValue[K],
  ) => {
    onChange({ ...value, [field]: fieldValue });
  };

  const handleAddCustomPayment = () => {
    const nextItem: AssetCustomPaymentInput = {
      description: '',
      amount: 0,
      dueDate: value.firstDueDate || getTodayISODate(),
      paymentKind: value.customPayments.length === 0 ? 'DOWN_PAYMENT' : 'BALLOON',
      accountId: value.accountId || accounts[0]?.id || '',
      categoryId: value.categoryId || '',
      paymentMethodId: value.paymentMethodId || '',
      contactId: value.contactId || '',
      status: 'PENDING',
    };
    updateField('customPayments', [...value.customPayments, nextItem]);
  };

  const handleUpdateCustomPayment = (
    index: number,
    patch: Partial<AssetCustomPaymentInput>,
  ) => {
    const next = value.customPayments.map((item, idx) =>
      idx === index ? { ...item, ...patch } : item,
    );
    updateField('customPayments', next);
  };

  const handleRemoveCustomPayment = (index: number) => {
    updateField(
      'customPayments',
      value.customPayments.filter((_, idx) => idx !== index),
    );
  };

  return (
    <div className="space-y-5">
      {showFinancingLabel && (
        <div>
          <label className="block text-xs font-semibold text-gray-700 mb-1.5">
            Rótulo do Financiamento / Dívida
          </label>
          <input
            type="text"
            value={value.financingLabel}
            onChange={(e) => updateField('financingLabel', e.target.value)}
            placeholder="Ex: Financiamento Caixa, Consórcio Honda, Parcelamento Direto"
            className="w-full px-3.5 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none transition-all"
          />
        </div>
      )}

      {/* Bloco de Parcelamento Mensal */}
      <div className="rounded-2xl border border-gray-200 bg-gray-50/70 p-4 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-gray-900">Parcelamento Mensal</h4>
            <p className="text-xs text-gray-500">
              Gera automaticamente parcelas mensais pendentes na aba Lançamentos
            </p>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={value.useInstallmentPlan}
              onChange={(e) => updateField('useInstallmentPlan', e.target.checked)}
              className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
            />
            <span className="text-xs font-semibold text-gray-700">
              Gerar parcelas mensais
            </span>
          </label>
        </div>

        {value.useInstallmentPlan && (
          <div className="space-y-4 pt-2 border-t border-gray-200/80">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Quantidade de parcelas + atalhos */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Nº de Parcelas *
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    type="number"
                    min={1}
                    max={480}
                    value={value.installmentsCount || ''}
                    onChange={(e) =>
                      updateField(
                        'installmentsCount',
                        Math.max(0, Math.min(480, parseInt(e.target.value, 10) || 0)),
                      )
                    }
                    className="w-24 px-3 py-2 text-sm font-semibold bg-white border border-gray-200 rounded-xl focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                  />
                  <div className="flex items-center gap-1 flex-wrap">
                    {INSTALLMENT_SHORTCUTS.map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => updateField('installmentsCount', n)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          value.installmentsCount === n
                            ? 'bg-blue-600 text-white'
                            : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-100'
                        }`}
                      >
                        {n}x
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Data 1º vencimento */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Data do 1º Vencimento *
                </label>
                <input
                  type="date"
                  value={value.firstDueDate}
                  onChange={(e) => updateField('firstDueDate', e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-white border border-gray-200 rounded-xl focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                />
              </div>
            </div>

            {/* Alternador de modo + Valor */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Forma de Cálculo do Valor
                </label>
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-white border border-gray-200 rounded-xl">
                  <button
                    type="button"
                    onClick={() => updateField('inputMode', 'PER_INSTALLMENT')}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      value.inputMode === 'PER_INSTALLMENT'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-gray-600 hover:bg-gray-100'
                    }`}
                  >
                    Valor da parcela
                  </button>
                  <button
                    type="button"
                    onClick={() => updateField('inputMode', 'TOTAL_AMOUNT')}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      value.inputMode === 'TOTAL_AMOUNT'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-gray-600 hover:bg-gray-100'
                    }`}
                  >
                    Total a parcelar
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  {value.inputMode === 'PER_INSTALLMENT'
                    ? 'Valor de Cada Parcela *'
                    : 'Valor Total a Parcelar *'}
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-gray-500">
                    R$
                  </span>
                  <NumericFormat
                    value={value.amount === 0 ? '' : value.amount}
                    onValueChange={(values) => updateField('amount', values.floatValue ?? 0)}
                    thousandSeparator="."
                    decimalSeparator=","
                    decimalScale={2}
                    fixedDecimalScale
                    allowNegative={false}
                    placeholder="0,00"
                    className="w-full pl-10 pr-4 py-2 text-sm font-semibold text-gray-900 bg-white border border-gray-200 rounded-xl focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Categoria, Conta, Forma de Pagamento e Prefixo */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Categoria de Despesa
                </label>
                <select
                  value={value.categoryId}
                  onChange={(e) => updateField('categoryId', e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-gray-200 rounded-xl focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                >
                  <option value="">Sem categoria definida</option>
                  {expenseCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Conta Bancária Prevista
                </label>
                <select
                  value={value.accountId}
                  onChange={(e) => updateField('accountId', e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-gray-200 rounded-xl focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                >
                  <option value="">Definir na baixa</option>
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({formatAssetCurrency(acc.balance, currency)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Forma de Pagamento
                </label>
                <select
                  value={value.paymentMethodId}
                  onChange={(e) => updateField('paymentMethodId', e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-gray-200 rounded-xl focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                >
                  <option value="">Opcional</option>
                  {paymentMethods.map((pm) => (
                    <option key={pm.id} value={pm.id}>
                      {pm.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Descrição Base das Parcelas
                </label>
                <input
                  type="text"
                  value={value.descriptionPrefix}
                  onChange={(e) => updateField('descriptionPrefix', e.target.value)}
                  placeholder={assetName || 'Ex: Financiamento Apartamento'}
                  className="w-full px-3 py-2 text-sm bg-white border border-gray-200 rounded-xl focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                />
              </div>
            </div>

            <div>
              <ContactAutocomplete
                label="Credor / Instituição (Contato)"
                contacts={contacts}
                value={value.contactId}
                onChange={(id) => updateField('contactId', id)}
              />
            </div>
          </div>
        )}
      </div>

      {/* Pagamentos Extras / Intermediárias / Balões / Entrada */}
      <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-gray-900">
              Pagamentos Extras / Entrada / Balões
            </h4>
            <p className="text-xs text-gray-500">
              Entrada já paga, parcelas intermediárias anuais, reforços ou balões finais
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddCustomPayment}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-50 text-teal-700 border border-teal-200 hover:bg-teal-100 text-xs font-semibold transition-colors shrink-0"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            + Adicionar pagamento extra
          </button>
        </div>

        {value.customPayments.length === 0 ? (
          <p className="text-xs text-gray-400 italic">
            Nenhum pagamento extra adicionado.
          </p>
        ) : (
          <div className="space-y-3">
            {value.customPayments.map((cp, index) => (
              <div
                key={getCustomPaymentKey(cp)}
                className="p-3.5 rounded-xl border border-gray-200 bg-gray-50/70 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-gray-700">
                    Pagamento Extra #{index + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveCustomPayment(index)}
                    className="text-xs font-semibold text-rose-600 hover:text-rose-700 px-2 py-1 rounded-lg hover:bg-rose-50 transition-colors"
                  >
                    Remover
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                      Descrição *
                    </label>
                    <input
                      type="text"
                      value={cp.description}
                      onChange={(e) =>
                        handleUpdateCustomPayment(index, { description: e.target.value })
                      }
                      placeholder="Ex: Sinal / Entrada, Balão Dez/2026"
                      className="w-full px-3 py-2 text-xs bg-white border border-gray-200 rounded-xl focus:border-blue-500 outline-none"
                    />
                  </div>

                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                      Tipo
                    </label>
                    <select
                      value={cp.paymentKind}
                      onChange={(e) =>
                        handleUpdateCustomPayment(index, {
                          paymentKind: e.target.value as AssetPaymentKind,
                        })
                      }
                      className="w-full px-3 py-2 text-xs bg-white border border-gray-200 rounded-xl focus:border-blue-500 outline-none"
                    >
                      {(Object.keys(ASSET_PAYMENT_KIND_LABELS) as AssetPaymentKind[]).map(
                        (kind) => (
                          <option key={kind} value={kind}>
                            {ASSET_PAYMENT_KIND_LABELS[kind]}
                          </option>
                        ),
                      )}
                    </select>
                  </div>

                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                      Situação
                    </label>
                    <select
                      value={cp.status || 'PENDING'}
                      onChange={(e) =>
                        handleUpdateCustomPayment(index, {
                          status: e.target.value as 'PENDING' | 'PAID',
                        })
                      }
                      className="w-full px-3 py-2 text-xs bg-white border border-gray-200 rounded-xl focus:border-blue-500 outline-none"
                    >
                      <option value="PENDING">Pendente (a pagar)</option>
                      <option value="PAID">Já pago</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                      Data *
                    </label>
                    <input
                      type="date"
                      value={cp.dueDate}
                      onChange={(e) =>
                        handleUpdateCustomPayment(index, { dueDate: e.target.value })
                      }
                      className="w-full px-3 py-2 text-xs bg-white border border-gray-200 rounded-xl focus:border-blue-500 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                      Valor *
                    </label>
                    <div className="relative">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-gray-500">
                        R$
                      </span>
                      <NumericFormat
                        value={cp.amount === 0 ? '' : cp.amount}
                        onValueChange={(values) =>
                          handleUpdateCustomPayment(index, {
                            amount: values.floatValue ?? 0,
                          })
                        }
                        thousandSeparator="."
                        decimalSeparator=","
                        decimalScale={2}
                        fixedDecimalScale
                        allowNegative={false}
                        placeholder="0,00"
                        className="w-full pl-8 pr-3 py-2 text-xs font-semibold bg-white border border-gray-200 rounded-xl focus:border-blue-500 outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                      Conta
                    </label>
                    <select
                      value={cp.accountId || ''}
                      onChange={(e) =>
                        handleUpdateCustomPayment(index, { accountId: e.target.value })
                      }
                      className="w-full px-3 py-2 text-xs bg-white border border-gray-200 rounded-xl focus:border-blue-500 outline-none"
                    >
                      <option value="">Nenhuma</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                      Categoria
                    </label>
                    <select
                      value={cp.categoryId || ''}
                      onChange={(e) =>
                        handleUpdateCustomPayment(index, { categoryId: e.target.value })
                      }
                      className="w-full px-3 py-2 text-xs bg-white border border-gray-200 rounded-xl focus:border-blue-500 outline-none"
                    >
                      <option value="">Nenhuma</option>
                      {expenseCategories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Resumo Prévio ao Vivo */}
      <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-sky-600" />
            <h4 className="text-xs font-bold text-sky-900 uppercase tracking-wider">
              Resumo Prévio ao Vivo
            </h4>
          </div>
          {schedulePreview.length > 0 && (
            <button
              type="button"
              onClick={() => setShowFullSchedule((prev) => !prev)}
              className="text-xs font-semibold text-sky-700 hover:text-sky-900 underline underline-offset-2"
            >
              {showFullSchedule
                ? 'Ocultar cronograma'
                : `Ver todas as ${schedulePreview.length} parcelas`}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-white rounded-xl p-3 border border-sky-100">
            <p className="text-[11px] font-semibold text-gray-500 uppercase">
              Lançamentos a Gerar
            </p>
            <p className="text-base font-bold text-gray-900 mt-1">
              {previewTotals.totalTransactionsCount}{' '}
              {previewTotals.totalTransactionsCount === 1 ? 'lançamento' : 'lançamentos'}
            </p>
            <p className="text-[11px] text-gray-500 mt-0.5">
              {previewTotals.monthlyCount} mensais
              {value.customPayments.length > 0
                ? ` + ${value.customPayments.length} extra(s)`
                : ''}
            </p>
          </div>

          <div className="bg-white rounded-xl p-3 border border-sky-100">
            <p className="text-[11px] font-semibold text-gray-500 uppercase">
              {existingOutstandingDebt > 0
                ? 'Novo Saldo Devedor Total'
                : 'Saldo Devedor Inicial'}
            </p>
            <p className="text-base font-bold text-rose-600 mt-1">
              {formatAssetCurrency(previewTotals.projectedTotalDebt, currency)}
            </p>
            <p className="text-[11px] text-gray-500 mt-0.5">
              +{formatAssetCurrency(previewTotals.addedDebt, currency)} em aberto
              {previewTotals.customPaidTotal > 0
                ? ` (${formatAssetCurrency(previewTotals.customPaidTotal, currency)} já pago)`
                : ''}
            </p>
          </div>

          <div className="bg-white rounded-xl p-3 border border-sky-100">
            <p className="text-[11px] font-semibold text-gray-500 uppercase">
              Patrimônio Líquido Estimado
            </p>
            <p
              className={`text-base font-bold mt-1 ${
                previewTotals.projectedNetEquity >= 0
                  ? 'text-emerald-700'
                  : 'text-rose-600'
              }`}
            >
              {formatAssetCurrency(previewTotals.projectedNetEquity, currency)}
            </p>
            <p className="text-[11px] text-gray-500 mt-0.5">
              Mercado ({formatAssetCurrency(marketValue, currency)}) − Dívida
            </p>
          </div>
        </div>

        {schedulePreview.length > 0 && (
          <div className="bg-white rounded-xl border border-sky-100 overflow-hidden">
            <div className="px-3 py-2 bg-sky-50/60 border-b border-sky-100 flex items-center justify-between text-[11px] font-semibold text-sky-900">
              <span>
                1ª parcela: {formatAssetDateBR(schedulePreview[0].dueDate)} (
                {formatAssetCurrency(schedulePreview[0].amount, currency)})
              </span>
              <span>
                Última: {formatAssetDateBR(schedulePreview[schedulePreview.length - 1].dueDate)}
              </span>
            </div>

            {showFullSchedule && (
              <div className="max-h-48 overflow-y-auto divide-y divide-gray-100 text-xs">
                {schedulePreview.map((item) => (
                  <div
                    key={item.installmentCurrent}
                    className="px-3 py-1.5 flex items-center justify-between gap-2"
                  >
                    <span className="text-gray-700 truncate">{item.description}</span>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-gray-500">
                        {formatAssetDateBR(item.dueDate)}
                      </span>
                      <span className="font-semibold text-gray-900">
                        {formatAssetCurrency(item.amount, currency)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex items-start gap-2 text-xs text-sky-900 bg-white/80 rounded-xl p-2.5 border border-sky-100">
          <svg
            className="w-4 h-4 text-sky-600 shrink-0 mt-0.5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
          <span>
            As parcelas e pagamentos futuros aparecerão automaticamente em{' '}
            <strong>Lançamentos</strong>. A baixa efetuada lá atualiza automaticamente o
            saldo devedor deste patrimônio.
          </span>
        </div>
      </div>
    </div>
  );
};

export interface AssetFuturePaymentsModalProps {
  isOpen: boolean;
  asset: Asset | null;
  existingOutstandingDebt?: number;
  accounts: Account[];
  categories: Category[];
  paymentMethods: PaymentMethod[];
  contacts: Contact[];
  currency?: string;
  onClose: () => void;
  onSubmit: (
    asset: Asset,
    installmentPlan?: AssetInstallmentPlanInput,
    customPayments?: AssetCustomPaymentInput[],
  ) => Promise<void>;
}

export const AssetFuturePaymentsModal: React.FC<AssetFuturePaymentsModalProps> = ({
  isOpen,
  asset,
  existingOutstandingDebt = 0,
  accounts,
  categories,
  paymentMethods,
  contacts,
  currency = 'BRL',
  onClose,
  onSubmit,
}) => {
  const [scheduleValue, setScheduleValue] = useState<AssetPaymentScheduleValue>(() =>
    createInitialScheduleValue(accounts, '', true),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && asset) {
      setScheduleValue(createInitialScheduleValue(accounts, asset.name, true));
      setError(null);
      setSubmitting(false);
    }
  }, [isOpen, asset, accounts]);

  if (!isOpen || !asset) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const built = buildPayloadsFromScheduleValue(asset.name, scheduleValue);
    if (built.error) {
      setError(built.error);
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(asset, built.installmentPlan, built.customPayments);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Erro ao adicionar pagamentos futuros.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[210] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] overflow-y-auto border border-gray-100">
        <div className="sticky top-0 z-10 bg-white px-6 py-4 border-b border-gray-100 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-gray-900 truncate">
              Adicionar Pagamentos Futuros — {asset.name}
            </h2>
            <p className="text-xs text-gray-500">
              Valor de mercado atual: {formatAssetCurrency(asset.marketValue, currency)} ·
              Saldo devedor atual:{' '}
              {formatAssetCurrency(existingOutstandingDebt, currency)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-xl transition-colors"
            aria-label="Fechar"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm font-medium">
              {error}
            </div>
          )}

          <AssetPaymentScheduleEditor
            assetName={asset.name}
            marketValue={asset.marketValue}
            existingOutstandingDebt={existingOutstandingDebt}
            value={scheduleValue}
            onChange={setScheduleValue}
            accounts={accounts}
            categories={categories}
            paymentMethods={paymentMethods}
            contacts={contacts}
            currency={currency}
          />

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-100">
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
              className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 transition-colors shadow-sm"
            >
              {submitting ? 'Gerando lançamentos...' : 'Lançar Pagamentos Futuros'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
