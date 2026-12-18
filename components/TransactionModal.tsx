import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
    Transaction,
    Account,
    Category,
    TransactionType,
    RecurrenceType,
    PaymentMethod,
    Contact,
    CreditCard,
    CardPurchaseFormat,
    CardSplitMode,
    CardThirdPartySplitInput,
} from '../types';
import { Button } from './ui/Button';
import { NumericFormat } from 'react-number-format';
import { ContactAutocomplete } from './contacts/ContactAutocomplete';
import { ContactFormModal } from './contacts/ContactFormModal';
import {
    computeInvoiceMonthAndDueDate,
    computePurchaseSplit,
    splitInstallments,
} from '../services/creditCardCalculator';
import { getLocalTodayISO } from '../services/dateUtils';
import { dataService } from '../services/dataService';
import { getCategoryColorHex, getSafeUrl } from '../services/uiUtils';

export interface TransactionFormData extends Omit<Transaction, 'id'> {
    recurrenceCount?: number;
    file?: File;
    saveSuggestion?: boolean;
    creditCardId?: string;
    cardPurchaseFormat?: CardPurchaseFormat;
    cardInstallments?: number;
    cardIsFixedRecurring?: boolean;
    cardReimbursementCategoryId?: string;
    cardSplitMode?: CardSplitMode;
    cardThirdParties?: CardThirdPartySplitInput[];
}

interface ThirdPartyRow {
    key: string;
    contactId: string;
    splitValue: string;
}

const CARD_FORMAT_LABELS: Record<CardPurchaseFormat, string> = {
    FULL: 'Integral',
    THIRD_PARTY: 'Terceiros',
    MIXED: 'Mista',
};

const formatDateBR = (isoDate?: string): string => {
    if (!isoDate) return '-';
    const clean = isoDate.split('T')[0];
    const parts = clean.split('-');
    if (parts.length !== 3) return isoDate;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

const formatInvoiceMonthBR = (invoiceMonth?: string): string => {
    if (!invoiceMonth) return '-';
    const parts = invoiceMonth.split('-');
    if (parts.length !== 2) return invoiceMonth;
    return `${parts[1]}/${parts[0]}`;
};

const formatCurrencyValue = (value: number, currency: string): string =>
    new Intl.NumberFormat('pt-BR', {
        style: 'currency',
        currency: currency || 'BRL',
        minimumFractionDigits: 2,
    }).format(Number.isFinite(value) ? value : 0);

const makeRowKey = (): string =>
    `tp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

interface TransactionModalProps {
    isOpen: boolean;
    onClose: () => void;
    accounts: Account[];
    categories: Category[];
    paymentMethods?: PaymentMethod[];
    contacts?: Contact[];
    creditCards?: CreditCard[];
    initialCardId?: string;
    initialData?: Transaction | null;
    initialType?: TransactionType;
    currency?: string;
    availableTags?: string[];
    descriptionSuggestions?: {id: string, text: string}[];
    onSubmit: (data: TransactionFormData) => Promise<void> | void;
    onCreateContact?: (name: string, data: Omit<Contact, 'id' | 'userId' | 'createdAt'>) => Promise<Contact | null>;
}

export function TransactionModal({
    isOpen,
    onClose,
    accounts,
    categories,
    paymentMethods = [],
    contacts = [],
    creditCards = [],
    initialCardId,
    initialData,
    initialType = 'EXPENSE',
    currency = 'BRL',
    availableTags = [],
    descriptionSuggestions = [],
    onSubmit,
    onCreateContact,
}: TransactionModalProps) {
    const [description, setDescription] = useState('');
    const [amount, setAmount] = useState('');
    // ... rest of state unchanged until render ...

    // Helper to format display
    const formatDisplayAmount = (val: string) => {
        if (!val) return { integer: '0', fraction: '00', symbol: currency === 'BRL' ? 'R$' : currency === 'USD' ? '$' : '€' };

        // Simulating currency locale formatting
        const num = parseFloat(val);
        if (isNaN(num)) return { integer: '0', fraction: '00', symbol: '' };

        const parts = new Intl.NumberFormat('pt-BR', {
            style: 'currency',
            currency: currency,
            minimumFractionDigits: 2
        }).formatToParts(num);

        const symbol = parts.find(p => p.type === 'currency')?.value || '';
        const integer = parts.filter(p => p.type === 'integer' || p.type === 'group').map(p => p.value).join('');
        const fraction = parts.find(p => p.type === 'fraction')?.value || '00';

        return { integer, fraction, symbol };
    };

    const display = formatDisplayAmount(amount);

    // ... (keep useEffect and other handlers same) ...
    // Note: I am rewriting the top part to inject props, but for the render part I need to target the Input specifically.
    // Instead of replacing the whole file, I will target the PROPS definition first, then the Input.
    // Since this tool replaces a block, I should check line numbers carefully.
    // The previous ViewFile showed lines 1-395.
    // Props are at lines 10-19. Component def at 21.
    // Input is at 201-216.

    // I will return EARLY from this tool call because I need MULTI-REPLACE to do this safely without rewriting the large logic block in between.
    // I will use multi_replace for this.

    const [date, setDate] = useState(() => getLocalTodayISO());
    const [paymentDate, setPaymentDate] = useState(() => getLocalTodayISO());
    const [type, setType] = useState<TransactionType>(initialType);
    const [categoryId, setCategoryId] = useState('');
    const [accountId, setAccountId] = useState('');
    const [toAccountId, setToAccountId] = useState('');
    const [paymentMethodId, setPaymentMethodId] = useState('');
    const [status, setStatus] = useState<'PAID' | 'PENDING'>('PAID');
    const [observation, setObservation] = useState('');

    // Recurrence & Expansion
    const [isExpanded, setIsExpanded] = useState(false);
    const [isRecurring, setIsRecurring] = useState(false);
    const [recurringType, setRecurringType] = useState<RecurrenceType>('FIXED');
    const [recurrenceCount, setRecurrenceCount] = useState(12);

    // Tags & Receipt
    const [tags, setTags] = useState<string[]>([]);
    const [tagInput, setTagInput] = useState('');
    const [tagFocused, setTagFocused] = useState(false);
    const [receiptFile, setReceiptFile] = useState<File | null>(null);
    const [receiptUrl, setReceiptUrl] = useState<string | undefined>(undefined);
    const [resolvedReceiptUrl, setResolvedReceiptUrl] = useState<string | undefined>(undefined);
    const [receiptObjectUrl, setReceiptObjectUrl] = useState<string | undefined>(undefined);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isEditing, setIsEditing] = useState(!initialData);
    const [showReceiptPreview, setShowReceiptPreview] = useState(false);
    const [showCategoryDropdown, setShowCategoryDropdown] = useState(false);
    const [categorySearch, setCategorySearch] = useState('');
    const tagBlurTimerRef = useRef<number | null>(null);

    // Contact state
    const [contactId, setContactId] = useState('');
    const [showInlineContactForm, setShowInlineContactForm] = useState(false);
    const [inlineContactPrefill, setInlineContactPrefill] = useState('');
    const [inlineContactTarget, setInlineContactTarget] = useState<'main' | number>('main');
    const [saveSuggestion, setSaveSuggestion] = useState(false);

    // Credit Card Purchase state (new EXPENSE transactions)
    const [isCreditCardPurchase, setIsCreditCardPurchase] = useState(false);
    const [selectedCardId, setSelectedCardId] = useState('');
    const [cardBillingMode, setCardBillingMode] = useState<'SINGLE' | 'INSTALLMENT' | 'FIXED'>('SINGLE');
    const [cardInstallments, setCardInstallments] = useState(2);
    const [cardPurchaseFormat, setCardPurchaseFormat] = useState<CardPurchaseFormat>('FULL');
    const [reimbursementCategoryId, setReimbursementCategoryId] = useState('');
    const [showReimbursementCategoryDropdown, setShowReimbursementCategoryDropdown] = useState(false);
    const [reimbursementCategorySearch, setReimbursementCategorySearch] = useState('');
    const [cardSplitMode, setCardSplitMode] = useState<CardSplitMode>('PERCENTAGE');
    const [thirdPartyRows, setThirdPartyRows] = useState<ThirdPartyRow[]>([
        { key: makeRowKey(), contactId: '', splitValue: '100' },
    ]);
    const [cardSubmitError, setCardSubmitError] = useState<string | null>(null);

    const activeCreditCards = useMemo(
        () => creditCards.filter((c) => c.isActive),
        [creditCards],
    );

    const isCardPurchaseActive = !initialData && type === 'EXPENSE' && isCreditCardPurchase;

    const selectedCard = useMemo(
        () => activeCreditCards.find((c) => c.id === selectedCardId) || null,
        [activeCreditCards, selectedCardId],
    );

    const numericAmount = useMemo(() => {
        const parsed = parseFloat(amount);
        return Number.isFinite(parsed) ? parsed : 0;
    }, [amount]);

    const parsedThirdParties: CardThirdPartySplitInput[] = useMemo(
        () =>
            thirdPartyRows.map((row) => {
                const raw = parseFloat((row.splitValue || '').replace(',', '.'));
                return {
                    contactId: row.contactId,
                    splitValue: Number.isFinite(raw) ? raw : 0,
                };
            }),
        [thirdPartyRows],
    );

    const cardSplitResult = useMemo(
        () =>
            computePurchaseSplit(
                numericAmount,
                cardPurchaseFormat,
                cardSplitMode,
                parsedThirdParties,
            ),
        [numericAmount, cardPurchaseFormat, cardSplitMode, parsedThirdParties],
    );

    const effectiveCardInstallments =
        cardBillingMode === 'INSTALLMENT' ? Math.max(2, cardInstallments) : 1;

    const cardSchedulePreview = useMemo(() => {
        if (!selectedCard || !date) return null;
        const first = computeInvoiceMonthAndDueDate(
            date,
            selectedCard.closingDay,
            selectedCard.dueDay,
            0,
        );
        const last =
            cardBillingMode === 'INSTALLMENT' && effectiveCardInstallments > 1
                ? computeInvoiceMonthAndDueDate(
                      date,
                      selectedCard.closingDay,
                      selectedCard.dueDay,
                      effectiveCardInstallments - 1,
                  )
                : null;
        return { first, last };
    }, [selectedCard, date, cardBillingMode, effectiveCardInstallments]);

    const installmentAmounts = useMemo(
        () => splitInstallments(numericAmount, effectiveCardInstallments),
        [numericAmount, effectiveCardInstallments],
    );

    useEffect(() => {
        return () => {
            if (tagBlurTimerRef.current !== null) {
                window.clearTimeout(tagBlurTimerRef.current);
            }
        };
    }, []);

    useEffect(() => {
        if (!receiptFile) {
            setReceiptObjectUrl(undefined);
            return;
        }
        const objectUrl = URL.createObjectURL(receiptFile);
        setReceiptObjectUrl(objectUrl);
        return () => {
            URL.revokeObjectURL(objectUrl);
        };
    }, [receiptFile]);

    useEffect(() => {
        if (!isOpen || !receiptUrl || receiptFile) {
            if (!receiptUrl) setResolvedReceiptUrl(undefined);
            return;
        }
        let cancelled = false;
        dataService
            .getReceiptSignedUrl(receiptUrl)
            .then((signed) => {
                if (!cancelled) {
                    setResolvedReceiptUrl(signed || undefined);
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setResolvedReceiptUrl(undefined);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [isOpen, receiptUrl, receiptFile]);

    const rawPreviewCandidate = receiptObjectUrl || (receiptFile ? undefined : resolvedReceiptUrl);
    const safeReceiptPreviewUrl = getSafeUrl(rawPreviewCandidate, { allowBlob: true });
    const hasReceiptAttachment = Boolean(receiptFile || receiptUrl);
    const cleanReceiptPath = (receiptUrl || '').split('?')[0].toLowerCase();
    const isReceiptImage = receiptFile
        ? receiptFile.type.startsWith('image/')
        : Boolean(
              receiptUrl &&
                  (/\.(jpg|jpeg|png|gif|webp)$/i.test(cleanReceiptPath) ||
                      !cleanReceiptPath.endsWith('.pdf')),
          );

    const resetForm = () => {
        const todayISO = getLocalTodayISO();
        setDescription('');
        setAmount('');
        setDate(todayISO);
        setPaymentDate(todayISO);
        setCategoryId('');
        setAccountId('');
        setToAccountId('');
        setPaymentMethodId('');
        setStatus('PAID');
        setObservation('');
        setIsExpanded(false);
        setIsRecurring(false);
        setRecurringType('FIXED');
        setRecurrenceCount(12);
        setTags([]);
        setTagInput('');
        setTagFocused(false);
        setReceiptFile(null);
        setReceiptUrl(undefined);
        setResolvedReceiptUrl(undefined);
        setShowReceiptPreview(false);
        setShowCategoryDropdown(false);
        setCategorySearch('');
        setContactId('');
        setSaveSuggestion(false);
        setIsCreditCardPurchase(false);
        setSelectedCardId(activeCreditCards[0]?.id || '');
        setCardBillingMode('SINGLE');
        setCardInstallments(2);
        setCardPurchaseFormat('FULL');
        setReimbursementCategoryId('');
        setShowReimbursementCategoryDropdown(false);
        setReimbursementCategorySearch('');
        setCardSplitMode('PERCENTAGE');
        setThirdPartyRows([{ key: makeRowKey(), contactId: '', splitValue: '100' }]);
        setCardSubmitError(null);
        setIsSubmitting(false);
    };

    useEffect(() => {
        if (isOpen) {
            resetForm();
            if (initialData) {
                setDescription(initialData.description);
                setAmount(initialData.amount.toString());
                setDate(initialData.date);
                setPaymentDate(initialData.paymentDate || initialData.date);
                setType(initialData.type);
                setCategoryId(initialData.categoryId || '');
                setAccountId(initialData.accountId || '');
                setToAccountId(initialData.toAccountId || '');
                setPaymentMethodId(initialData.paymentMethodId || '');
                setStatus(initialData.status);
                setObservation(initialData.observation || '');
                setIsRecurring(initialData.isRecurring);
                if (initialData.recurringType) setRecurringType(initialData.recurringType);
                if (initialData.installmentTotal) setRecurrenceCount(initialData.installmentTotal);
                if (initialData.tags) setTags(initialData.tags);
                setReceiptUrl(initialData.receiptUrl);
                if (initialData.isRecurring || initialData.tags?.length || initialData.observation || initialData.receiptUrl) {
                    setIsExpanded(true);
                }
                setContactId(initialData.contactId || '');
                setIsCreditCardPurchase(false);
                setIsEditing(false); // Default to View Mode
            } else {
                const shouldActivateCard = Boolean(initialCardId);
                setType(shouldActivateCard ? 'EXPENSE' : initialType);
                setIsCreditCardPurchase(shouldActivateCard);
                if (shouldActivateCard && initialCardId) {
                    setSelectedCardId(initialCardId);
                } else if (activeCreditCards.length > 0) {
                    setSelectedCardId(activeCreditCards[0].id);
                }
                setIsExpanded(false);
                setIsEditing(true); // Default to Edit Mode
            }
        }
    }, [isOpen, initialData, initialType, initialCardId]);

    const handleToggleCardPurchase = (enabled: boolean) => {
        setIsCreditCardPurchase(enabled);
        setCardSubmitError(null);
        if (enabled) {
            if (!selectedCardId || !activeCreditCards.some((c) => c.id === selectedCardId)) {
                setSelectedCardId(initialCardId || activeCreditCards[0]?.id || '');
            }
            setIsRecurring(false);
        } else {
            setReimbursementCategoryId('');
            setShowReimbursementCategoryDropdown(false);
            setReimbursementCategorySearch('');
        }
    };

    const handleChangeCardFormat = (nextFormat: CardPurchaseFormat) => {
        setCardPurchaseFormat(nextFormat);
        setCardSubmitError(null);
        if (nextFormat === 'FULL') {
            setReimbursementCategoryId('');
            setShowReimbursementCategoryDropdown(false);
            setReimbursementCategorySearch('');
        }
        if (nextFormat === 'THIRD_PARTY') {
            if (thirdPartyRows.length === 0) {
                setThirdPartyRows([
                    {
                        key: makeRowKey(),
                        contactId: '',
                        splitValue: cardSplitMode === 'PERCENTAGE' ? '100' : numericAmount > 0 ? numericAmount.toFixed(2) : '',
                    },
                ]);
            } else if (thirdPartyRows.length === 1 && !thirdPartyRows[0].splitValue) {
                setThirdPartyRows([
                    {
                        ...thirdPartyRows[0],
                        splitValue: cardSplitMode === 'PERCENTAGE' ? '100' : numericAmount > 0 ? numericAmount.toFixed(2) : '',
                    },
                ]);
            }
        } else if (nextFormat === 'MIXED') {
            if (thirdPartyRows.length === 0) {
                setThirdPartyRows([{ key: makeRowKey(), contactId: '', splitValue: '' }]);
            } else if (thirdPartyRows.length === 1 && cardSplitMode === 'PERCENTAGE' && thirdPartyRows[0].splitValue === '100') {
                setThirdPartyRows([{ ...thirdPartyRows[0], splitValue: '50' }]);
            }
        }
    };

    const handleChangeCardSplitMode = (nextMode: CardSplitMode) => {
        if (nextMode === cardSplitMode) return;
        setCardSplitMode(nextMode);
        setCardSubmitError(null);
        if (numericAmount > 0) {
            setThirdPartyRows((prev) =>
                prev.map((row) => {
                    const val = parseFloat((row.splitValue || '').replace(',', '.'));
                    if (!Number.isFinite(val) || val <= 0) return row;
                    if (nextMode === 'AMOUNT') {
                        const converted = (numericAmount * val) / 100;
                        return { ...row, splitValue: converted.toFixed(2) };
                    }
                    const convertedPct = (val / numericAmount) * 100;
                    return { ...row, splitValue: Number(convertedPct.toFixed(2)).toString() };
                }),
            );
        } else if (cardPurchaseFormat === 'THIRD_PARTY' && thirdPartyRows.length === 1) {
            setThirdPartyRows((prev) => [
                { ...prev[0], splitValue: nextMode === 'PERCENTAGE' ? '100' : '' },
            ]);
        }
    };

    const handleAddThirdPartyRow = () => {
        setThirdPartyRows((prev) => [
            ...prev,
            { key: makeRowKey(), contactId: '', splitValue: '' },
        ]);
        setCardSubmitError(null);
    };

    const handleRemoveThirdPartyRow = (idx: number) => {
        setThirdPartyRows((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
        setCardSubmitError(null);
    };

    const handleUpdateThirdPartyRow = (idx: number, patch: Partial<ThirdPartyRow>) => {
        setThirdPartyRows((prev) =>
            prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)),
        );
        setCardSubmitError(null);
    };

    const addTag = (tag: string) => {
        const trimmedTag = tag.trim();
        if (!trimmedTag) return;
        
        // Find existing tag ignoring case to reuse and avoid duplicates
        const existingGlobal = availableTags.find(t => t.toLowerCase() === trimmedTag.toLowerCase());
        const finalTag = existingGlobal || trimmedTag;

        if (!tags.some(t => t.toLowerCase() === finalTag.toLowerCase())) {
            setTags([...tags, finalTag]);
        }
        setTagInput('');
    };

    const handleAddTag = () => {
        addTag(tagInput);
    };

    const handleTagInputKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            handleAddTag();
        }
    };

    const removeTag = (tagToRemove: string) => {
        setTags(tags.filter(tag => tag !== tagToRemove));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isSubmitting) return;
        setCardSubmitError(null);

        if (isCardPurchaseActive) {
            if (activeCreditCards.length === 0 || !selectedCard) {
                setCardSubmitError('Selecione um cartão de crédito ativo antes de salvar.');
                return;
            }
            if (!description.trim()) {
                setCardSubmitError('Informe uma descrição para a compra no cartão.');
                return;
            }
            if (numericAmount <= 0) {
                setCardSubmitError('Informe um valor maior que zero.');
                return;
            }
            if (!cardSplitResult.valid) {
                setCardSubmitError(cardSplitResult.error || 'Rateio inválido.');
                return;
            }

            const isFixedCardPurchase = cardBillingMode === 'FIXED';

            setIsSubmitting(true);
            try {
                await onSubmit({
                    description: description.trim(),
                    amount: numericAmount,
                    date,
                    purchaseDate: date,
                    paymentDate: undefined,
                    type: 'EXPENSE',
                    categoryId: categoryId || undefined,
                    accountId: undefined,
                    paymentMethodId: paymentMethodId || undefined,
                    status: 'PENDING',
                    observation,
                    tags,
                    isRecurring: isFixedCardPurchase || effectiveCardInstallments > 1,
                    recurringType: isFixedCardPurchase
                        ? 'FIXED'
                        : effectiveCardInstallments > 1
                        ? 'INSTALLMENT'
                        : undefined,
                    file: receiptFile || undefined,
                    contactId: contactId || undefined,
                    saveSuggestion: saveSuggestion ? true : undefined,
                    creditCardId: selectedCard.id,
                    cardPurchaseFormat,
                    cardInstallments: isFixedCardPurchase ? 1 : effectiveCardInstallments,
                    cardIsFixedRecurring: isFixedCardPurchase,
                    cardReimbursementCategoryId:
                        cardPurchaseFormat === 'FULL' ? undefined : reimbursementCategoryId || undefined,
                    cardSplitMode: cardPurchaseFormat === 'FULL' ? undefined : cardSplitMode,
                    cardThirdParties:
                        cardPurchaseFormat === 'FULL'
                            ? undefined
                            : cardSplitResult.participants.map((p) => ({
                                  contactId: p.contactId,
                                  splitValue: p.splitValue,
                              })),
                });
                onClose();
            } catch (err: any) {
                setCardSubmitError(err?.message || 'Erro ao salvar compra no cartão.');
            } finally {
                setIsSubmitting(false);
            }
            return;
        }

        // Require contact only for NEW non-card transactions; existing ones are safe
        if (!initialData && !contactId) {
            alert('Por favor, selecione uma Pessoa / Fornecedor antes de salvar.');
            return;
        }
        setIsSubmitting(true);
        try {
            await onSubmit({
                description,
                amount: parseFloat(amount),
                date,
                paymentDate: status === 'PAID' ? paymentDate : undefined,
                type,
                categoryId: type === 'TRANSFER' ? 'transfer_internal' : categoryId,
                accountId: accountId || undefined,
                toAccountId: type === 'TRANSFER' ? toAccountId : undefined,
                paymentMethodId: paymentMethodId || undefined,
                status,
                observation,
                tags,
                receiptUrl: receiptFile ? undefined : receiptUrl,
                isRecurring,
                recurringType: isRecurring ? recurringType : undefined,
                recurrenceCount: (isRecurring && recurringType === 'INSTALLMENT') ? recurrenceCount : undefined,
                file: receiptFile || undefined,
                parentId: initialData?.parentId,
                contactId: contactId || undefined,
                saveSuggestion: (!initialData && saveSuggestion) ? true : undefined,
                groupId: initialData?.groupId,
                installmentCurrent: initialData?.installmentCurrent,
                installmentTotal: initialData?.installmentTotal,
                creditCardId: initialData?.creditCardId,
                cardPurchaseFormat: initialData?.cardPurchaseFormat,
                cardInvoiceMonth: initialData?.cardInvoiceMonth,
                purchaseDate: initialData?.purchaseDate,
                ownerAmount: initialData?.ownerAmount,
                thirdPartyAmount: initialData?.thirdPartyAmount,
                isCardInvoicePayment: initialData?.isCardInvoicePayment,
                isThirdPartyReimbursement: initialData?.isThirdPartyReimbursement,
                sourceCardTransactionId: initialData?.sourceCardTransactionId,
            });
            onClose();
        } catch (err: any) {
            setCardSubmitError(err?.message || 'Erro ao salvar lançamento.');
        } finally {
            setIsSubmitting(false);
        }
    };

    const renderCategoryOptions = () => {
        const filtered = categories.filter(c => c.type === type);
        const parents = filtered.filter(c => !c.parentId);
        return parents.map(parent => {
            const children = filtered.filter(c => c.parentId === parent.id);
            return (
                <React.Fragment key={parent.id}>
                    <option value={parent.id} className="font-semibold text-gray-900">{parent.name}</option>
                    {children.map(child => (
                        <option key={child.id} value={child.id} className="text-gray-600">&nbsp;&nbsp;↳ {child.name}</option>
                    ))}
                </React.Fragment>
            );
        });
    };

    if (!isOpen) return null;

    return (
        <>
        <div className="fixed inset-0 z-[200] flex items-start sm:items-center justify-center p-4 py-6 bg-black/60 backdrop-blur-sm animate-fade-in overflow-y-auto">
            <div
                className={`my-auto bg-white rounded-2xl shadow-2xl transform transition-all duration-300 ease-in-out flex flex-col md:flex-row overflow-visible
                    ${isExpanded && isEditing ? 'w-full max-w-5xl' : isCardPurchaseActive && isEditing ? 'w-full max-w-2xl' : 'w-full max-w-lg'}
                `}
            >
                {/* LEFT PANEL (MAIN FORM) */}
                <div className="flex-1 min-w-0 w-full p-6 md:p-8 flex flex-col min-h-0 bg-transparent z-10 relative rounded-2xl md:rounded-r-none md:rounded-l-2xl">
                    <div className="flex justify-between items-start mb-6">
                        <div>
                            <h2 className="text-2xl font-bold text-gray-800">
                                {isEditing ? (initialData ? 'Editar Lançamento' : 'Novo Lançamento') : 'Detalhes'}
                            </h2>
                            <p className="text-sm text-gray-400 font-medium">
                                {isEditing ? 'Preencha os dados principais' : 'Visualizar informações'}
                            </p>
                        </div>
                        {/* HEADER ACTIONS: EXPANSION TOGGLE (DESKTOP) & CLOSE */}
                        <div className="flex items-center gap-3">
                            {type !== 'TRANSFER' && isEditing && (
                                <button
                                    type="button"
                                    onClick={() => setIsExpanded(!isExpanded)}
                                    className={`hidden md:flex items-center gap-2 text-xs font-bold uppercase tracking-wider transition-colors px-3 py-2 rounded-lg
                                        ${isExpanded ? 'bg-blue-50 text-blue-600' : 'bg-gray-50 text-gray-500 hover:bg-gray-100 hover:text-gray-700'}`}
                                >
                                    {isExpanded ? (
                                        <>
                                            Menos Opções
                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
                                        </>
                                    ) : (
                                        <>
                                            Mais Opções
                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                                        </>
                                    )}
                                </button>
                            )}

                            {/* Mobile Toggle */}
                            {isEditing && (
                                <button
                                    type="button"
                                    onClick={() => setIsExpanded(!isExpanded)}
                                    className="md:hidden p-2 bg-gray-50 text-blue-600 rounded-lg"
                                >
                                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={isExpanded ? "M15 19l-7-7 7-7" : "M9 5l7 7-7 7"} /></svg>
                                </button>
                            )}
                        </div>
                    </div>

                    {!isEditing ? (
                        /* VIEW MODE */
                        <div className="flex-1 flex flex-col space-y-6">
                            {/* Type Badge + Card Tags */}
                            <div className="flex flex-wrap items-center gap-2">
                                <span className={`px-3 py-1 rounded-lg text-xs font-bold uppercase tracking-wider ${type === 'INCOME' ? 'bg-emerald-100 text-emerald-700' :
                                    type === 'EXPENSE' ? 'bg-rose-100 text-rose-700' :
                                        'bg-blue-100 text-blue-700'
                                    }`}>
                                    {type === 'INCOME' ? 'Receita' : type === 'EXPENSE' ? 'Despesa' : 'Transferência'}
                                </span>
                                {initialData?.isCardInvoicePayment && (
                                    <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-100 text-indigo-700">
                                        Pagamento de Fatura de Cartão
                                    </span>
                                )}
                                {initialData?.isThirdPartyReimbursement && (
                                    <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-100 text-amber-800">
                                        Reembolso de Terceiros (Cartão)
                                    </span>
                                )}
                            </div>

                            {/* Amount */}
                            <div>
                                <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-1">Valor</p>
                                <div className={`text-4xl font-bold ${type === 'INCOME' ? 'text-emerald-600' :
                                    type === 'EXPENSE' ? 'text-rose-600' :
                                        'text-blue-600'
                                    }`}>
                                    {currency === 'BRL' ? 'R$' : currency === 'USD' ? '$' : '€'} {parseFloat(amount || '0').toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                </div>
                                <div className="mt-1 flex items-center gap-2">
                                    <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${status === 'PAID' ? (type === 'INCOME' ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600') : 'bg-gray-100 text-gray-500'
                                        }`}>
                                        {status === 'PAID' ? 'Efetivado' : 'Pendente'}
                                    </span>
                                    {status === 'PAID' && <span className="text-xs text-gray-400">em {formatDateBR(paymentDate)}</span>}
                                </div>
                            </div>

                            {/* Credit Card Details Card (View Mode) */}
                            {initialData?.creditCardId && (() => {
                                const viewCard = creditCards.find((c) => c.id === initialData.creditCardId);
                                const formatLabel = initialData.cardPurchaseFormat
                                    ? CARD_FORMAT_LABELS[initialData.cardPurchaseFormat]
                                    : null;
                                const hasOwnerOrThird =
                                    typeof initialData.ownerAmount === 'number' ||
                                    typeof initialData.thirdPartyAmount === 'number';
                                return (
                                    <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2">
                                                <div
                                                    className="w-3 h-3 rounded-full shrink-0"
                                                    style={{ backgroundColor: viewCard?.color || '#334155' }}
                                                />
                                                <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                                                    Cartão de Crédito: {viewCard ? `${viewCard.name}${viewCard.lastFourDigits ? ` (•••• ${viewCard.lastFourDigits})` : ''}` : 'Cartão'}
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                                                {initialData.isRecurring && initialData.recurringType === 'FIXED' && (
                                                    <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-50 border border-indigo-200 text-indigo-700">
                                                        Despesa Fixa / Assinatura
                                                    </span>
                                                )}
                                                {formatLabel && (
                                                    <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-white border border-slate-200 text-slate-700">
                                                        Formato: {formatLabel}
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-2 gap-3 text-xs">
                                            <div>
                                                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Fatura</p>
                                                <p className="font-semibold text-slate-800">
                                                    {initialData.cardInvoiceMonth ? formatInvoiceMonthBR(initialData.cardInvoiceMonth) : '-'}
                                                </p>
                                            </div>
                                            <div>
                                                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Data da Compra</p>
                                                <p className="font-semibold text-slate-800">
                                                    {initialData.purchaseDate ? formatDateBR(initialData.purchaseDate) : formatDateBR(initialData.date)}
                                                </p>
                                            </div>
                                            {hasOwnerOrThird && (
                                                <>
                                                    <div>
                                                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Sua Parte (Dono)</p>
                                                        <p className="font-bold text-slate-800">
                                                            {formatCurrencyValue(Number(initialData.ownerAmount || 0), currency)}
                                                        </p>
                                                    </div>
                                                    <div>
                                                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Parte Terceiros</p>
                                                        <p className="font-bold text-amber-700">
                                                            {formatCurrencyValue(Number(initialData.thirdPartyAmount || 0), currency)}
                                                        </p>
                                                    </div>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                );
                            })()}

                            {/* Details Grid */}
                            <div className="grid grid-cols-2 gap-6">
                                <div>
                                    <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-1">Data Venc.</p>
                                    <p className="font-semibold text-gray-800">{formatDateBR(date)}</p>
                                </div>
                                <div>
                                    <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-1">Conta</p>
                                    <p className="font-semibold text-gray-800">{accounts.find(a => a.id === accountId)?.name || '-'}</p>
                                </div>
                                <div>
                                    <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-1">Categoria</p>
                                    <p className="font-semibold text-gray-800">
                                        {categories.find(c => c.id === categoryId)?.name || (type === 'TRANSFER' ? 'Transferência' : '-')}
                                    </p>
                                </div>
                                {type === 'TRANSFER' && (
                                    <div>
                                        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-1">Para Conta</p>
                                        <p className="font-semibold text-gray-800">{accounts.find(a => a.id === toAccountId)?.name || '-'}</p>
                                    </div>
                                )}
                            </div>

                            {/* Description */}
                            <div>
                                <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-1">Descrição</p>
                                <p className="font-medium text-gray-800 text-lg">{description}</p>
                                {observation && <p className="mt-1 text-sm text-gray-500 italic">"{observation}"</p>}
                            </div>

                            {/* Tags */}
                            {tags.length > 0 && (
                                <div>
                                    <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-1">Tags</p>
                                    <div className="flex flex-wrap gap-2">
                                        {tags.map(tag => (
                                            <span key={tag} className="px-2 py-1 bg-gray-100 text-gray-600 text-xs rounded-lg font-bold">#{tag}</span>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Recurrence Info */}
                            {isRecurring && (
                                <div>
                                    <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-1">Recorrência</p>
                                    <p className="text-sm font-medium text-blue-600 flex items-center gap-1">
                                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                                        {recurringType === 'FIXED' ? 'Fixo Mensal' : `Parcelado (${recurrenceCount}x)`}
                                    </p>
                                </div>
                            )}

                            {/* Attachment Link (Micro-Preview Style) */}
                            {hasReceiptAttachment && (
                                <div>
                                    <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-1">Comprovante</p>
                                    <div
                                        onClick={() => setShowReceiptPreview(true)}
                                        className="flex items-center gap-3 p-2 bg-gray-50/50 rounded-xl cursor-pointer hover:bg-gray-100 transition-colors group"
                                    >
                                        {/* Preview Thumbnail */}
                                        <div className="w-10 h-10 shrink-0 bg-white rounded-lg overflow-hidden flex items-center justify-center border border-gray-100 relative">
                                            {isReceiptImage && safeReceiptPreviewUrl ? (
                                                <img
                                                    src={safeReceiptPreviewUrl}
                                                    alt="Preview"
                                                    className="w-full h-full object-cover group-hover:scale-110 transition-transform"
                                                />
                                            ) : (
                                                <svg className="w-5 h-5 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                                            )}
                                        </div>

                                        {/* Info */}
                                        <div className="flex-1 min-w-0">
                                            <p className="text-sm font-bold text-gray-700 truncate group-hover:text-blue-600 transition-colors">
                                                {receiptFile ? receiptFile.name : 'Visualizar Comprovante'}
                                            </p>
                                            <p className="text-xs text-gray-400 group-hover:text-blue-400 transition-colors">
                                                Clique para ampliar
                                            </p>
                                        </div>
                                    </div>
                                </div>
                            )}

                            <div className="flex-1"></div>

                            {/* ACTION BUTTONS (VIEW MODE) */}
                            <div className="flex gap-3 pt-4 border-t border-gray-100">
                                <button onClick={onClose} className="flex-1 py-3 text-gray-500 font-bold hover:bg-gray-100 rounded-xl transition-colors uppercase tracking-wider text-xs">
                                    Fechar
                                </button>
                                <button onClick={() => { setIsEditing(true); setIsExpanded(true); }} className="flex-1 py-3 bg-blue-600 text-white font-bold rounded-xl hover:bg-blue-700 transition-all shadow-lg shadow-blue-500/20 uppercase tracking-wider text-xs flex items-center justify-center gap-2">
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
                                    Editar
                                </button>
                            </div>
                        </div>
                    ) : (
                        <form id="transaction-form" onSubmit={handleSubmit} className="space-y-5 flex-1 flex flex-col min-w-0 w-full">

                            {/* TYPE TOGGLE */}
                            <div className="flex bg-gray-100 p-1 rounded-xl shadow-inner w-full mb-2">
                                <button type="button" onClick={() => { setType('INCOME'); setIsCreditCardPurchase(false); setCardSubmitError(null); }} className={`flex-1 py-2 text-sm font-bold rounded-lg transition-all ${type === 'INCOME' ? 'bg-white text-emerald-600 shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}>Receita</button>
                                <button type="button" onClick={() => { setType('EXPENSE'); setCardSubmitError(null); }} className={`flex-1 py-2 text-sm font-bold rounded-lg transition-all ${type === 'EXPENSE' ? 'bg-white text-rose-600 shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}>Despesa</button>
                                <button type="button" onClick={() => { setType('TRANSFER'); setIsCreditCardPurchase(false); setCardSubmitError(null); }} className={`flex-1 py-2 text-sm font-bold rounded-lg transition-all ${type === 'TRANSFER' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}>Transf.</button>
                            </div>

                            {/* CREDIT CARD PURCHASE TOGGLE (NEW EXPENSE ONLY) */}
                            {!initialData && type === 'EXPENSE' && (
                                <div
                                    onClick={() => handleToggleCardPurchase(!isCreditCardPurchase)}
                                    role="switch"
                                    aria-checked={isCreditCardPurchase}
                                    tabIndex={0}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            handleToggleCardPurchase(!isCreditCardPurchase);
                                        }
                                    }}
                                    className={`flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border-2 cursor-pointer transition-all select-none ${
                                        isCreditCardPurchase
                                            ? 'bg-slate-900 border-slate-900 text-white shadow-md'
                                            : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:border-slate-300'
                                    }`}
                                >
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                                            isCreditCardPurchase ? 'bg-white/15 text-amber-300' : 'bg-white text-slate-600 border border-slate-200'
                                        }`}>
                                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
                                            </svg>
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-sm font-bold leading-tight">Pagamento no Cartão de Crédito</p>
                                            <p className={`text-[11px] truncate ${isCreditCardPurchase ? 'text-slate-300' : 'text-slate-400'}`}>
                                                Lança na fatura do cartão com opção Integral, Terceiros ou Mista
                                            </p>
                                        </div>
                                    </div>
                                    <div className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors shrink-0 ${
                                        isCreditCardPurchase ? 'bg-emerald-500' : 'bg-slate-300'
                                    }`}>
                                        <div className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform ${
                                            isCreditCardPurchase ? 'translate-x-5' : 'translate-x-0'
                                        }`} />
                                    </div>
                                </div>
                            )}

                            {/* MAIN FORM ROW */}
                            <div className="flex flex-col gap-4 min-w-0 w-full">

                                {/* TOP ROW: AMOUNT & STATUS */}
                                <div className="flex flex-col sm:flex-row gap-3 sm:items-center min-w-0">
                                    {/* AMOUNT */}
                                    <div className="relative flex-1 min-w-0">
                                        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 font-medium text-xl">
                                            {currency === 'USD' ? '$' : currency === 'EUR' ? '€' : 'R$'}
                                        </span>
                                        <NumericFormat
                                            required
                                            value={amount}
                                            onValueChange={(values) => {
                                                setAmount(values.value || '');
                                                setCardSubmitError(null);
                                            }}
                                            thousandSeparator="."
                                            decimalSeparator=","
                                            decimalScale={2}
                                            fixedDecimalScale
                                            allowNegative={false}
                                            placeholder="0,00"
                                            className={`w-full pl-12 pr-4 py-3 text-3xl font-bold bg-white border-2 rounded-2xl outline-none transition-all placeholder-gray-300
                                            ${type === 'INCOME' ? 'text-emerald-600 border-emerald-100 focus:border-emerald-500/50 focus:bg-emerald-50/10' :
                                                    type === 'EXPENSE' ? 'text-rose-600 border-rose-100 focus:border-rose-500/50 focus:bg-rose-50/10' :
                                                        'text-blue-600 border-blue-100 focus:border-blue-500/50 focus:bg-blue-50/10'}`}
                                        />
                                        {isCardPurchaseActive && cardBillingMode === 'FIXED' && (
                                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-100 pointer-events-none">
                                                Mensal
                                            </span>
                                        )}
                                    </div>

                                    {/* STATUS TOGGLE (EFETIVADO/PENDENTE) — hidden for TRANSFER and Credit Card Purchase */}
                                    {type !== 'TRANSFER' && !isCardPurchaseActive && (
                                        <div className="flex flex-col items-center shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => setStatus(status === 'PAID' ? 'PENDING' : 'PAID')}
                                                className={`relative inline-flex h-12 w-[180px] items-center rounded-xl p-1 transition-colors focus:outline-none border-2 shadow-sm shrink-0
                                                ${status === 'PAID'
                                                        ? (type === 'INCOME' ? 'bg-emerald-50 border-emerald-100' : 'bg-rose-50 border-rose-100')
                                                        : 'bg-gray-50 border-gray-200'}`}
                                            >
                                                <span className="sr-only">Status</span>
                                                {/* Slider */}
                                                <span
                                                    className={`inline-block h-full w-[calc(50%-2px)] transform rounded-lg bg-white shadow-sm transition-transform duration-300 ease-out border
                                                    ${status === 'PAID'
                                                            ? `translate-x-[100%] ${type === 'INCOME' ? 'border-emerald-200' : 'border-rose-200'}`
                                                            : 'translate-x-0 border-gray-200'}`}
                                                />
                                                {/* Labels Overlay */}
                                                <div className="absolute inset-0 flex items-center justify-between px-1 pointer-events-none">
                                                    <span className={`w-1/2 text-center text-[10px] font-black uppercase tracking-wider transition-opacity duration-200 ${status === 'PENDING' ? 'text-gray-800 opacity-100' : 'text-gray-400 opacity-60'}`}>
                                                        Pendente
                                                    </span>
                                                    <span className={`w-1/2 text-center text-[10px] font-black uppercase tracking-wider transition-opacity duration-200 ${status === 'PAID' ? (type === 'INCOME' ? 'text-emerald-600 opacity-100' : 'text-rose-600 opacity-100') : 'text-gray-400 opacity-60'}`}>
                                                        Efetivado
                                                    </span>
                                                </div>
                                            </button>
                                        </div>
                                    )}
                                </div>

                                {/* CREDIT CARD SELECTOR, INSTALLMENTS & FIXED SUBSCRIPTION */}
                                {isCardPurchaseActive && (
                                    <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-4 min-w-0 w-full">
                                        {activeCreditCards.length === 0 ? (
                                            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium flex items-start gap-2.5">
                                                <svg className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                                </svg>
                                                <div>
                                                    <p className="font-bold">Nenhum cartão de crédito ativo encontrado</p>
                                                    <p className="mt-0.5 text-amber-800">
                                                        Cadastre ou ative um cartão na aba <strong>Cartões</strong> para registrar compras no crédito.
                                                    </p>
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="space-y-3 min-w-0">
                                                <div className="min-w-0">
                                                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5 ml-1">
                                                        Cartão de Crédito
                                                    </label>
                                                    <select
                                                        required
                                                        value={selectedCardId}
                                                        onChange={(e) => {
                                                            setSelectedCardId(e.target.value);
                                                            setCardSubmitError(null);
                                                        }}
                                                        className="w-full min-w-0 max-w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                                                    >
                                                        <option value="">Selecione um cartão...</option>
                                                        {activeCreditCards.map((c) => (
                                                            <option key={c.id} value={c.id}>
                                                                {c.name}{c.lastFourDigits ? ` (•••• ${c.lastFourDigits})` : ''} — Fecha {c.closingDay} / Vence {c.dueDay}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>

                                                <div className="min-w-0 space-y-2">
                                                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest ml-1">
                                                        Condição / Recorrência
                                                    </label>
                                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                                        {[
                                                            { id: 'SINGLE' as const, label: 'À vista (1x)', sub: 'Cobrança única' },
                                                            { id: 'INSTALLMENT' as const, label: 'Parcelado', sub: '2x a 48x na fatura' },
                                                            { id: 'FIXED' as const, label: 'Fixo / Assinatura', sub: 'Despesa fixa mensal' },
                                                        ].map((opt) => {
                                                            const active = cardBillingMode === opt.id;
                                                            return (
                                                                <button
                                                                    key={opt.id}
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setCardBillingMode(opt.id);
                                                                        if (opt.id === 'INSTALLMENT' && cardInstallments < 2) {
                                                                            setCardInstallments(2);
                                                                        }
                                                                        setCardSubmitError(null);
                                                                    }}
                                                                    className={`px-3 py-2 rounded-xl border text-left transition-all min-w-0 ${
                                                                        active
                                                                            ? opt.id === 'FIXED'
                                                                                ? 'border-indigo-500 bg-indigo-50/80 text-indigo-900 shadow-sm'
                                                                                : 'border-blue-600 bg-blue-50/70 text-blue-900 shadow-sm'
                                                                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                                                                    }`}
                                                                >
                                                                    <p className="text-xs font-extrabold leading-tight truncate">{opt.label}</p>
                                                                    <p className={`text-[10px] mt-0.5 truncate ${active ? 'opacity-80' : 'text-slate-400'}`}>
                                                                        {opt.sub}
                                                                    </p>
                                                                </button>
                                                            );
                                                        })}
                                                    </div>

                                                    {cardBillingMode === 'INSTALLMENT' && (
                                                        <div className="flex flex-wrap items-center gap-2 pt-1">
                                                            <select
                                                                value={effectiveCardInstallments}
                                                                onChange={(e) => setCardInstallments(Number(e.target.value))}
                                                                className="w-24 shrink-0 px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                                                            >
                                                                {Array.from({ length: 47 }, (_, i) => i + 2).map((n) => (
                                                                    <option key={n} value={n}>
                                                                        {n}x
                                                                    </option>
                                                                ))}
                                                            </select>
                                                            <div className="flex-1 min-w-[140px] px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 whitespace-nowrap">
                                                                {numericAmount > 0 ? (
                                                                    <>
                                                                        {effectiveCardInstallments}x de{' '}
                                                                        <span className="font-bold text-slate-900">
                                                                            {formatCurrencyValue(
                                                                                installmentAmounts[installmentAmounts.length - 1] || 0,
                                                                                currency,
                                                                            )}
                                                                        </span>
                                                                    </>
                                                                ) : (
                                                                    <span className="text-slate-400">Informe o valor total</span>
                                                                )}
                                                            </div>
                                                        </div>
                                                    )}

                                                    {cardBillingMode === 'FIXED' && (
                                                        <div className="p-2.5 rounded-xl bg-indigo-50/80 border border-indigo-200 text-indigo-900 text-[11px] font-medium flex items-start gap-2">
                                                            <svg className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                                                            </svg>
                                                            <span>
                                                                Classificado como <strong>Despesa Fixa</strong> (assinatura mensal sem parcelas — projeta cobranças mensais na fatura pelos próximos 12 meses).
                                                            </span>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* BOTTOM ROW: DATES */}
                                <div className="flex flex-col sm:flex-row gap-4 min-w-0">
                                    {/* DUE DATE OR PURCHASE DATE */}
                                    <div className="flex-1 min-w-0">
                                        <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">
                                            {isCardPurchaseActive ? 'Data da Compra' : 'Vencimento'}
                                        </label>
                                        <input
                                            required
                                            type="date"
                                            value={date}
                                            onChange={e => setDate(e.target.value)}
                                            className="w-full px-4 py-3 bg-gray-50/50 border-none rounded-xl text-sm font-semibold outline-none focus:bg-white focus:ring-2 focus:ring-blue-100 transition-colors text-gray-700"
                                        />
                                        {isCardPurchaseActive && cardSchedulePreview && (
                                            <div className="mt-1.5 ml-1 space-y-0.5">
                                                <p className="text-xs font-bold text-blue-700">
                                                    {cardBillingMode === 'FIXED' ? '1ª Fatura ' : 'Fatura '}
                                                    {formatInvoiceMonthBR(cardSchedulePreview.first.invoiceMonth)} • Vencimento {formatDateBR(cardSchedulePreview.first.dueDate)}
                                                </p>
                                                {cardBillingMode === 'FIXED' && (
                                                    <p className="text-[11px] font-medium text-indigo-600">
                                                        Assinatura mensal contínua (Despesa Fixa) • Cobrança todo mês na fatura
                                                    </p>
                                                )}
                                                {cardSchedulePreview.last && (
                                                    <p className="text-[11px] font-medium text-slate-500">
                                                        Parcelas 1/{effectiveCardInstallments} a {effectiveCardInstallments}/{effectiveCardInstallments} (faturas de {formatInvoiceMonthBR(cardSchedulePreview.first.invoiceMonth)} até {formatInvoiceMonthBR(cardSchedulePreview.last.invoiceMonth)})
                                                    </p>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {/* PAYMENT DATE (CONDITIONAL - hidden on card purchase) */}
                                    {!isCardPurchaseActive && (
                                        <div className={`flex-1 transition-all duration-300 ${status === 'PAID' ? 'opacity-100 translate-x-0' : 'opacity-50 pointer-events-none grayscale'}`}>
                                            <label className={`block text-[10px] font-bold uppercase tracking-widest mb-1.5 ml-1 ${type === 'INCOME' ? 'text-emerald-600' : 'text-rose-600'}`}>Pagamento</label>
                                            <input
                                                type="date"
                                                disabled={status !== 'PAID'}
                                                value={paymentDate}
                                                onChange={e => setPaymentDate(e.target.value)}
                                                className={`w-full px-4 py-3 bg-white border-2 rounded-xl text-sm font-semibold outline-none transition-colors
                                                ${type === 'INCOME' ? 'border-emerald-100 text-emerald-800 focus:border-emerald-300' : 'border-rose-100 text-rose-800 focus:border-rose-300'}`}
                                            />
                                        </div>
                                    )}
                                </div>

                            </div>

                            {/* PURCHASE FORMAT & SPLIT (CREDIT CARD ONLY) */}
                            {isCardPurchaseActive && activeCreditCards.length > 0 && (
                                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4 min-w-0 w-full">
                                    <div>
                                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-2">
                                            Formato da Compra
                                        </label>
                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                            {[
                                                {
                                                    id: 'FULL' as CardPurchaseFormat,
                                                    title: 'Integral',
                                                    desc: '100% seu',
                                                },
                                                {
                                                    id: 'THIRD_PARTY' as CardPurchaseFormat,
                                                    title: 'Terceiros',
                                                    desc: '100% terceiros',
                                                },
                                                {
                                                    id: 'MIXED' as CardPurchaseFormat,
                                                    title: 'Mista',
                                                    desc: 'Você + terceiros',
                                                },
                                            ].map((opt) => {
                                                const active = cardPurchaseFormat === opt.id;
                                                return (
                                                    <button
                                                        key={opt.id}
                                                        type="button"
                                                        onClick={() => handleChangeCardFormat(opt.id)}
                                                        className={`p-2.5 rounded-xl border-2 text-left transition-all ${
                                                            active
                                                                ? 'border-blue-600 bg-blue-50/70 text-blue-900 shadow-sm'
                                                                : 'border-slate-200 bg-slate-50/50 text-slate-600 hover:border-slate-300'
                                                        }`}
                                                    >
                                                        <p className="text-xs font-extrabold">{opt.title}</p>
                                                        <p className={`text-[10px] mt-0.5 ${active ? 'text-blue-700' : 'text-slate-400'}`}>
                                                            {opt.desc}
                                                        </p>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>

                                    {cardPurchaseFormat === 'FULL' && (
                                        <p className="text-xs text-slate-500 bg-slate-50 px-3 py-2 rounded-xl border border-slate-100">
                                            100% do valor será assumido por você (dono do cartão) na fatura.
                                        </p>
                                    )}

                                    {(cardPurchaseFormat === 'THIRD_PARTY' || cardPurchaseFormat === 'MIXED') && (
                                        <div className="space-y-3 pt-1">
                                            {/* Split Mode Toggle */}
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <span className="text-xs font-bold text-slate-700">
                                                    Rateio de Terceiros
                                                </span>
                                                <div className="inline-flex bg-slate-100 p-0.5 rounded-lg">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleChangeCardSplitMode('PERCENTAGE')}
                                                        className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-all ${
                                                            cardSplitMode === 'PERCENTAGE'
                                                                ? 'bg-white text-blue-700 shadow-sm'
                                                                : 'text-slate-500 hover:text-slate-700'
                                                        }`}
                                                    >
                                                        Percentual (%)
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleChangeCardSplitMode('AMOUNT')}
                                                        className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-all ${
                                                            cardSplitMode === 'AMOUNT'
                                                                ? 'bg-white text-blue-700 shadow-sm'
                                                                : 'text-slate-500 hover:text-slate-700'
                                                        }`}
                                                    >
                                                        Valor (R$)
                                                    </button>
                                                </div>
                                            </div>

                                            {/* Third-party rows */}
                                            <div className="space-y-2.5">
                                                {thirdPartyRows.map((row, idx) => (
                                                    <div
                                                        key={row.key}
                                                        className="relative z-10 focus-within:z-[85] p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2"
                                                    >
                                                        <div className="flex items-start gap-2">
                                                            <div className="flex-1 min-w-0">
                                                                <ContactAutocomplete
                                                                    contacts={contacts}
                                                                    value={row.contactId}
                                                                    label={`Terceiro ${idx + 1}`}
                                                                    required
                                                                    onChange={(cid) =>
                                                                        handleUpdateThirdPartyRow(idx, { contactId: cid })
                                                                    }
                                                                    onRequestCreate={
                                                                        onCreateContact
                                                                            ? (name) => {
                                                                                  setInlineContactTarget(idx);
                                                                                  setInlineContactPrefill(name);
                                                                                  setShowInlineContactForm(true);
                                                                              }
                                                                            : undefined
                                                                    }
                                                                />
                                                            </div>
                                                            <div className="w-28 shrink-0">
                                                                <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
                                                                    {cardSplitMode === 'PERCENTAGE' ? '%' : 'Valor'}
                                                                </label>
                                                                <div className="relative">
                                                                    <input
                                                                        type="number"
                                                                        step="0.01"
                                                                        min="0"
                                                                        max={cardSplitMode === 'PERCENTAGE' ? '100' : undefined}
                                                                        value={row.splitValue}
                                                                        onChange={(e) =>
                                                                            handleUpdateThirdPartyRow(idx, {
                                                                                splitValue: e.target.value,
                                                                            })
                                                                        }
                                                                        placeholder={cardSplitMode === 'PERCENTAGE' ? '0' : '0,00'}
                                                                        className="w-full px-3 py-2.5 bg-white border border-gray-200 rounded-xl text-sm font-bold text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                                                                    />
                                                                </div>
                                                            </div>
                                                            {thirdPartyRows.length > 1 && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleRemoveThirdPartyRow(idx)}
                                                                    className="mt-7 p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                                                                    title="Remover terceiro"
                                                                >
                                                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                                                    </svg>
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>

                                            <button
                                                type="button"
                                                onClick={handleAddThirdPartyRow}
                                                className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 hover:text-blue-700 px-2 py-1 rounded-lg hover:bg-blue-50 transition-colors"
                                            >
                                                + Adicionar outro terceiro
                                            </button>

                                            {/* Categoria do Reembolso (Receita) */}
                                            <div className="relative z-[70]">
                                                <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5 ml-1">
                                                    Categoria do Reembolso (Receita)
                                                </label>
                                                <div
                                                    onClick={() => {
                                                        setShowReimbursementCategoryDropdown(!showReimbursementCategoryDropdown);
                                                        setShowCategoryDropdown(false);
                                                    }}
                                                    className="w-full px-3 py-2.5 bg-slate-50/80 border border-slate-200 rounded-xl text-sm font-medium outline-none transition-all cursor-pointer flex items-center justify-between hover:bg-slate-100"
                                                >
                                                    <div className="flex items-center gap-2 min-w-0">
                                                        {reimbursementCategoryId ? (
                                                            (() => {
                                                                const cat = categories.find((c) => c.id === reimbursementCategoryId);
                                                                return (
                                                                    <>
                                                                        <div
                                                                            className="w-3 h-3 rounded-full shadow-sm shrink-0"
                                                                            style={{ backgroundColor: getCategoryColorHex(cat?.color, '#10B981') }}
                                                                        />
                                                                        <span className="text-gray-900 truncate">{cat?.name || 'Categoria selecionada'}</span>
                                                                    </>
                                                                );
                                                            })()
                                                        ) : (
                                                            <span className="text-gray-400 truncate">Selecione uma categoria de receita (opcional)...</span>
                                                        )}
                                                    </div>
                                                    <div className="flex items-center gap-1.5 shrink-0">
                                                        {reimbursementCategoryId && (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setReimbursementCategoryId('');
                                                                }}
                                                                className="text-gray-400 hover:text-rose-500 p-0.5 rounded"
                                                                title="Limpar categoria"
                                                            >
                                                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                                                </svg>
                                                            </button>
                                                        )}
                                                        <svg
                                                            className={`w-4 h-4 text-gray-400 transition-transform ${showReimbursementCategoryDropdown ? 'rotate-180' : ''}`}
                                                            fill="none"
                                                            viewBox="0 0 24 24"
                                                            stroke="currentColor"
                                                        >
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                                        </svg>
                                                    </div>
                                                </div>

                                                {showReimbursementCategoryDropdown && (
                                                    <>
                                                        <div
                                                            className="fixed inset-0 z-40"
                                                            onClick={() => setShowReimbursementCategoryDropdown(false)}
                                                        />
                                                        <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl z-50 max-h-60 flex flex-col overflow-hidden animate-fadeIn">
                                                            <div className="p-2 border-b border-gray-50 bg-gray-50/50">
                                                                <input
                                                                    type="text"
                                                                    placeholder="Buscar categoria de receita..."
                                                                    value={reimbursementCategorySearch}
                                                                    onChange={(e) => setReimbursementCategorySearch(e.target.value)}
                                                                    className="w-full px-3 py-1.5 bg-white border border-gray-200 rounded-lg text-sm outline-none focus:border-emerald-400"
                                                                    autoFocus
                                                                />
                                                            </div>
                                                            <div className="overflow-y-auto flex-1 p-1">
                                                                {(() => {
                                                                    const incomeCats = categories.filter((c) => c.type === 'INCOME');
                                                                    const filtered = incomeCats.filter((c) =>
                                                                        c.name.toLowerCase().includes(reimbursementCategorySearch.toLowerCase()),
                                                                    );
                                                                    const parents = filtered.filter((c) => !c.parentId);

                                                                    if (reimbursementCategorySearch) {
                                                                        return filtered.length > 0 ? (
                                                                            filtered.map((cat) => (
                                                                                <button
                                                                                    key={cat.id}
                                                                                    type="button"
                                                                                    onClick={() => {
                                                                                        setReimbursementCategoryId(cat.id);
                                                                                        setShowReimbursementCategoryDropdown(false);
                                                                                    }}
                                                                                    className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 rounded-lg transition-colors flex items-center gap-2"
                                                                                >
                                                                                    <div
                                                                                        className="w-2 h-2 rounded-full shrink-0"
                                                                                        style={{ backgroundColor: getCategoryColorHex(cat.color, '#10B981') }}
                                                                                    />
                                                                                    <span className="text-gray-700">{cat.name}</span>
                                                                                    {cat.parentId && (
                                                                                        <span className="text-xs text-gray-400 ml-auto">Subcategoria</span>
                                                                                    )}
                                                                                </button>
                                                                            ))
                                                                        ) : (
                                                                            <div className="p-3 text-center text-xs text-gray-400">
                                                                                Nenhuma categoria de receita encontrada.
                                                                            </div>
                                                                        );
                                                                    }

                                                                    if (parents.length === 0) {
                                                                        return (
                                                                            <div className="p-3 text-center text-xs text-gray-400">
                                                                                Nenhuma categoria de receita cadastrada.
                                                                            </div>
                                                                        );
                                                                    }

                                                                    return parents.map((parent) => {
                                                                        const children = incomeCats.filter((c) => c.parentId === parent.id);
                                                                        return (
                                                                            <div key={parent.id} className="mb-1">
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => {
                                                                                        setReimbursementCategoryId(parent.id);
                                                                                        setShowReimbursementCategoryDropdown(false);
                                                                                    }}
                                                                                    className={`w-full text-left px-3 py-2 text-sm hover:bg-gray-50 rounded-lg transition-colors flex items-center gap-2 font-bold ${
                                                                                        reimbursementCategoryId === parent.id
                                                                                            ? 'bg-emerald-50 text-emerald-700'
                                                                                            : 'text-gray-800'
                                                                                    }`}
                                                                                >
                                                                                    <div
                                                                                        className="w-2.5 h-2.5 rounded-full shadow-sm shrink-0"
                                                                                        style={{ backgroundColor: getCategoryColorHex(parent.color, '#10B981') }}
                                                                                    />
                                                                                    {parent.name}
                                                                                </button>
                                                                                {children.map((child) => (
                                                                                    <button
                                                                                        key={child.id}
                                                                                        type="button"
                                                                                        onClick={() => {
                                                                                            setReimbursementCategoryId(child.id);
                                                                                            setShowReimbursementCategoryDropdown(false);
                                                                                        }}
                                                                                        className={`w-full text-left pl-8 pr-3 py-1.5 text-sm hover:bg-gray-50 rounded-lg transition-colors flex items-center gap-2 ${
                                                                                            reimbursementCategoryId === child.id
                                                                                                ? 'bg-emerald-50 text-emerald-600 font-bold'
                                                                                                : 'text-gray-500'
                                                                                        }`}
                                                                                    >
                                                                                        <div
                                                                                            className="w-1.5 h-1.5 rounded-full opacity-60 shrink-0"
                                                                                            style={{ backgroundColor: getCategoryColorHex(child.color || parent.color, '#10B981') }}
                                                                                        />
                                                                                        {child.name}
                                                                                    </button>
                                                                                ))}
                                                                            </div>
                                                                        );
                                                                    });
                                                                })()}
                                                            </div>
                                                        </div>
                                                    </>
                                                )}
                                            </div>

                                            {/* Live Split Summary */}
                                            {numericAmount > 0 && (
                                                <div className="grid grid-cols-2 gap-2 pt-1">
                                                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                                                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                                                            Sua Parte (Dono)
                                                        </p>
                                                        <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                                                            {cardSplitResult.valid
                                                                ? formatCurrencyValue(cardSplitResult.ownerAmount, currency)
                                                                : cardPurchaseFormat === 'THIRD_PARTY'
                                                                ? formatCurrencyValue(0, currency)
                                                                : '—'}
                                                        </p>
                                                    </div>
                                                    <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200">
                                                        <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
                                                            Parte Terceiros
                                                        </p>
                                                        <p className="text-sm font-extrabold text-amber-900 mt-0.5">
                                                            {cardSplitResult.valid
                                                                ? formatCurrencyValue(cardSplitResult.thirdPartyAmount, currency)
                                                                : '—'}
                                                        </p>
                                                    </div>
                                                </div>
                                            )}

                                            {/* Split Validation Error */}
                                            {!cardSplitResult.valid && (
                                                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                                                    {cardSplitResult.error}
                                                </div>
                                            )}

                                            {/* Mandatory Info Banner */}
                                            <div className="p-2.5 rounded-xl bg-blue-50/80 border border-blue-200 text-blue-800 text-[11px] font-medium flex items-start gap-2">
                                                <svg className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                </svg>
                                                <span>
                                                    {cardPurchaseFormat === 'THIRD_PARTY'
                                                        ? 'Serão lançadas previsões de entrada referentes às parcelas para cada terceiro na data de vencimento do cartão.'
                                                        : 'A parte dos terceiros será lançada como previsão de entrada na data de vencimento do cartão.'}
                                                </span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* DESCRIPTION */}
                            <div>
                                <input 
                                    type="text" 
                                    list="description-suggestions-list"
                                    value={description} 
                                    onChange={e => {
                                        setDescription(e.target.value);
                                        if (cardSubmitError) setCardSubmitError(null);
                                    }} 
                                    className="w-full px-4 py-3 bg-gray-50/50 border-none rounded-xl font-medium focus:bg-white focus:ring-2 focus:ring-blue-100 outline-none transition-all placeholder-gray-300 text-lg" 
                                    placeholder={isCardPurchaseActive ? "Descrição da compra (ex: Supermercado, Farmácia)" : "Descrição (ex: Mercado, Salário)"} 
                                />
                                {descriptionSuggestions && descriptionSuggestions.length > 0 && (
                                    <datalist id="description-suggestions-list">
                                        {descriptionSuggestions.map(s => (
                                            <option key={s.id} value={s.text} />
                                        ))}
                                    </datalist>
                                )}
                                {!initialData && description && (
                                    <label className="flex items-center gap-2 mt-2 ml-2 cursor-pointer group">
                                        <input 
                                            type="checkbox" 
                                            checked={saveSuggestion} 
                                            onChange={e => setSaveSuggestion(e.target.checked)}
                                            className="w-4 h-4 text-blue-600 bg-gray-100 border-gray-300 rounded focus:ring-blue-500 focus:ring-2 cursor-pointer"
                                        />
                                        <span className="text-xs text-gray-500 font-medium group-hover:text-gray-700 transition-colors">Salvar como sugestão para os próximos lançamentos</span>
                                    </label>
                                )}
                            </div>

                            {/* PESSOA / FORNECEDOR */}
                            {type !== 'TRANSFER' && (
                                <div className="relative z-20 focus-within:z-[80]">
                                    <ContactAutocomplete
                                        contacts={contacts}
                                        value={contactId}
                                        onChange={setContactId}
                                        label={isCardPurchaseActive ? 'Pessoa / Fornecedor (Opcional)' : 'Pessoa / Fornecedor'}
                                        required={!initialData && !isCardPurchaseActive}
                                        onRequestCreate={(name) => {
                                            setInlineContactTarget('main');
                                            setInlineContactPrefill(name);
                                            setShowInlineContactForm(true);
                                        }}
                                    />
                                </div>
                            )}

                            {/* ACCOUNTS & CATEGORY GRID */}
                            <div className={`grid gap-4 ${isCardPurchaseActive ? 'grid-cols-1' : 'grid-cols-2'}`}>
                                {!isCardPurchaseActive && (
                                    <div>
                                        <label className="block text-xs font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">Conta</label>
                                        <select required={!initialData?.creditCardId} value={accountId} onChange={e => setAccountId(e.target.value)} className="w-full px-3 py-2.5 bg-gray-50/50 border-none rounded-xl text-sm font-medium focus:bg-white focus:ring-2 focus:ring-blue-500/20 outline-none transition-colors">
                                            <option value="">Selecione...</option>
                                            {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                                        </select>
                                    </div>
                                )}

                                {type === 'TRANSFER' ? (
                                    <div>
                                        <label className="block text-xs font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">Para</label>
                                        <select required value={toAccountId} onChange={e => setToAccountId(e.target.value)} className="w-full px-3 py-2.5 bg-gray-50/50 border-none rounded-xl text-sm font-medium focus:bg-white focus:ring-2 focus:ring-blue-500/20 outline-none transition-colors">
                                            <option value="">Selecione...</option>
                                            {accounts.filter(a => a.id !== accountId).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                                        </select>
                                    </div>
                                ) : (
                                    <div className="relative z-[60]">
                                        <label className="block text-xs font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">Categoria</label>

                                        {/* CUSTOM SELECT TRIGGER */}
                                        <div
                                            onClick={() => setShowCategoryDropdown(!showCategoryDropdown)}
                                            className="w-full px-3 py-2.5 bg-gray-50/50 border-none rounded-xl text-sm font-medium focus:bg-white focus:ring-2 focus:ring-blue-500/20 outline-none transition-all cursor-pointer flex items-center justify-between hover:bg-gray-100"
                                        >
                                            <div className="flex items-center gap-2">
                                                {categoryId ? (
                                                    (() => {
                                                        const cat = categories.find(c => c.id === categoryId);
                                                        return (
                                                            <>
                                                                <div className="w-3 h-3 rounded-full shadow-sm" style={{ backgroundColor: getCategoryColorHex(cat?.color, '#ccc') }} />
                                                                <span className="text-gray-900">{cat?.name}</span>
                                                            </>
                                                        );
                                                    })()
                                                ) : (
                                                    <span className="text-gray-400">Selecione...</span>
                                                )}
                                            </div>
                                            <svg className={`w-4 h-4 text-gray-400 transition-transform ${showCategoryDropdown ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                                        </div>

                                        {/* DROPDOWN PANEL */}
                                        {showCategoryDropdown && (
                                            <>
                                                {/* Backdrop to close */}
                                                <div className="fixed inset-0 z-40" onClick={() => setShowCategoryDropdown(false)}></div>

                                                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-gray-100 rounded-xl shadow-xl z-50 max-h-60 flex flex-col overflow-hidden animate-fadeIn">
                                                    {/* Search */}
                                                    <div className="p-2 border-b border-gray-50 bg-gray-50/50">
                                                        <input
                                                            type="text"
                                                            placeholder="Buscar categoria..."
                                                            value={categorySearch}
                                                            onChange={e => setCategorySearch(e.target.value)}
                                                            className="w-full px-3 py-1.5 bg-white border border-gray-200 rounded-lg text-sm outline-none focus:border-blue-400"
                                                            autoFocus
                                                        />
                                                    </div>

                                                    {/* List */}
                                                    <div className="overflow-y-auto flex-1 p-1">
                                                        {(() => {
                                                            const filtered = categories.filter(c => c.type === type && c.name.toLowerCase().includes(categorySearch.toLowerCase()));
                                                            const parents = filtered.filter(c => !c.parentId);

                                                            // If search is active, show flat list or filtered hierarchy? 
                                                            // Simple flat list for search, Hierarchy for default.
                                                            if (categorySearch) {
                                                                return filtered.length > 0 ? filtered.map(cat => (
                                                                    <button
                                                                        key={cat.id}
                                                                        type="button"
                                                                        onClick={() => { setCategoryId(cat.id); setShowCategoryDropdown(false); }}
                                                                        className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 rounded-lg transition-colors flex items-center gap-2"
                                                                    >
                                                                        <div className="w-2 h-2 rounded-full" style={{ backgroundColor: getCategoryColorHex(cat.color) }} />
                                                                        <span className="text-gray-700">{cat.name}</span>
                                                                        {cat.parentId && <span className="text-xs text-gray-400 ml-auto">Subcategoria</span>}
                                                                    </button>
                                                                )) : <div className="p-3 text-center text-xs text-gray-400">Nenhuma categoria encontrada.</div>;
                                                            }

                                                            return parents.map(parent => {
                                                                const children = categories.filter(c => c.parentId === parent.id && c.type === type); // children might not be in 'filtered' if parent matched search but child didnt. Using base logic.

                                                                return (
                                                                    <div key={parent.id} className="mb-1">
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => { setCategoryId(parent.id); setShowCategoryDropdown(false); }}
                                                                            className={`w-full text-left px-3 py-2 text-sm hover:bg-gray-50 rounded-lg transition-colors flex items-center gap-2 font-bold ${categoryId === parent.id ? 'bg-blue-50 text-blue-700' : 'text-gray-800'}`}
                                                                        >
                                                                            <div className="w-2.5 h-2.5 rounded-full shadow-sm" style={{ backgroundColor: getCategoryColorHex(parent.color) }} />
                                                                            {parent.name}
                                                                        </button>
                                                                        {children.map(child => (
                                                                            <button
                                                                                key={child.id}
                                                                                type="button"
                                                                                onClick={() => { setCategoryId(child.id); setShowCategoryDropdown(false); }}
                                                                                className={`w-full text-left pl-8 pr-3 py-1.5 text-sm hover:bg-gray-50 rounded-lg transition-colors flex items-center gap-2 ${categoryId === child.id ? 'bg-blue-50 text-blue-600 font-bold' : 'text-gray-500'}`}
                                                                            >
                                                                                <div className="w-1.5 h-1.5 rounded-full opacity-50" style={{ backgroundColor: getCategoryColorHex(child.color || parent.color) }} />
                                                                                {child.name}
                                                                            </button>
                                                                        ))}
                                                                    </div>
                                                                );
                                                            });
                                                        })()}
                                                    </div>
                                                </div>
                                            </>
                                        )}
                                    </div>
                                )}
                            </div>



                            <div className="flex-1"></div>

                            {cardSubmitError && (
                                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                                    {cardSubmitError}
                                </div>
                            )}

                            {/* ACTION BUTTONS - BOTTOM LEFT */}
                            <div className="flex gap-3 pt-4 mt-2">
                                <button type="button" onClick={onClose} className="px-6 py-3 text-gray-500 font-bold hover:bg-gray-100 rounded-xl transition-colors uppercase tracking-wider text-xs">
                                    Cancelar
                                </button>
                                <button
                                    form="transaction-form"
                                    type="submit"
                                    disabled={isSubmitting || (isCardPurchaseActive && activeCreditCards.length === 0)}
                                    className="px-8 py-3 bg-gray-900 text-white font-bold rounded-xl hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-xl shadow-gray-900/10 uppercase tracking-wider text-xs flex items-center justify-center gap-2"
                                >
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
                                    {isSubmitting ? 'Salvando...' : 'Salvar'}
                                </button>
                            </div>
                        </form>
                    )}
                </div>

                {/* RIGHT PANEL (EXPANDED OPTIONS) */}
                <div className={`bg-transparent border-l border-gray-50 transition-all duration-500 ease-in-out flex flex-col rounded-b-2xl md:rounded-bl-none md:rounded-r-2xl
                    ${isExpanded && isEditing ? 'md:w-96 opacity-100 overflow-visible' : 'md:w-0 opacity-0 pointer-events-none overflow-hidden'}`}
                >
                    <div className="p-6 md:p-8 space-y-6 overflow-y-auto h-full min-w-[20rem]">
                        <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider border-b border-gray-200 pb-2">Opções Avançadas</h3>

                        {/* RECURRENCE (Conditional on Type and not Card Purchase) */}
                        {type !== 'TRANSFER' && !isCardPurchaseActive && (
                            <>
                                <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                        <label className="text-sm font-medium text-gray-700">Repetir Lançamento?</label>
                                        <div
                                            onClick={() => setIsRecurring(!isRecurring)}
                                            className={`w-11 h-6 flex items-center rounded-full p-1 cursor-pointer transition-colors ${isRecurring ? 'bg-blue-500' : 'bg-gray-300'}`}
                                        >
                                            <div className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform ${isRecurring ? 'translate-x-5' : 'translate-x-0'}`} />
                                        </div>
                                    </div>

                                    {isRecurring && (
                                        <div className="bg-white p-3 rounded-xl border border-gray-200 animate-fadeIn space-y-3">
                                            <div className="flex bg-gray-50 p-1 rounded-lg">
                                                <button type="button" onClick={() => setRecurringType('FIXED')} className={`flex-1 py-1.5 text-[10px] uppercase font-bold rounded-md transition-all ${recurringType === 'FIXED' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500'}`}>Fixo (Mensal)</button>
                                                <button type="button" onClick={() => setRecurringType('INSTALLMENT')} className={`flex-1 py-1.5 text-[10px] uppercase font-bold rounded-md transition-all ${recurringType === 'INSTALLMENT' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500'}`}>Parcelado</button>
                                            </div>
                                            {recurringType === 'INSTALLMENT' ? (
                                                <div className="flex items-center gap-2">
                                                    <input type="number" min="2" max="999" value={recurrenceCount} onChange={e => setRecurrenceCount(Math.max(2, Number(e.target.value) || 2))} className="w-16 px-2 py-1.5 bg-gray-50 border border-gray-200 rounded-lg text-sm font-bold text-center outline-none focus:border-blue-500" />
                                                    <span className="text-xs text-gray-500 font-medium">parcelas de R$ {(recurrenceCount > 0 ? Number(amount || 0) / recurrenceCount : 0).toFixed(2)}</span>
                                                </div>
                                            ) : (
                                                <p className="text-xs text-blue-500 bg-blue-50 p-2 rounded-lg">Lançamento por tempo <strong>indeterminado</strong>. O sistema gerará as recorrências automaticamente.</p>
                                            )}
                                        </div>
                                    )}
                                </div>
                                <hr className="border-gray-200" />
                            </>
                        )}

                        {/* OBS */}
                        <div>
                            <label className="block text-xs font-bold text-gray-400 uppercase tracking-widest mb-1.5">Observações</label>
                            <textarea
                                value={observation}
                                onChange={e => setObservation(e.target.value)}
                                rows={3}
                                className="w-full px-3 py-2 bg-white border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500/20 outline-none resize-none"
                                placeholder="Detalhes adicionais..."
                            />
                        </div>

                        {/* TAGS (Autocomplete & Chips) */}
                        <div className="relative group z-[60]">
                            <label className="block text-xs font-bold text-gray-400 uppercase tracking-widest mb-1.5">Tags</label>
                            <div className="min-h-[42px] w-full px-2 py-1.5 bg-white border border-gray-200 rounded-xl text-sm focus-within:ring-2 focus-within:ring-blue-500/20 focus-within:border-blue-300 transition-all flex flex-wrap items-center gap-2">
                                {tags.map(tag => (
                                    <span key={tag} className="px-2 py-1 bg-gray-100 text-gray-700 text-xs rounded-lg flex items-center gap-1 font-bold animate-fadeIn">
                                        #{tag}
                                        <button type="button" onClick={() => removeTag(tag)} className="text-gray-400 hover:text-red-500 ml-1 rounded-full p-0.5">×</button>
                                    </span>
                                ))}
                                <input
                                    type="text"
                                    value={tagInput}
                                    onChange={e => setTagInput(e.target.value)}
                                    onFocus={() => setTagFocused(true)}
                                    onBlur={() => {
                                        if (tagBlurTimerRef.current !== null) {
                                            window.clearTimeout(tagBlurTimerRef.current);
                                        }
                                        tagBlurTimerRef.current = window.setTimeout(() => setTagFocused(false), 150);
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ',') {
                                            e.preventDefault();
                                            handleAddTag();
                                        } else if (e.key === 'Backspace' && !tagInput && tags.length > 0) {
                                            removeTag(tags[tags.length - 1]);
                                        }
                                    }}
                                    placeholder={tags.length === 0 ? "Adicionar tag..." : ""}
                                    className="flex-1 bg-transparent outline-none min-w-[100px] placeholder-gray-400 h-8"
                                />
                            </div>

                            {/* Autocomplete Suggestions */}
                            {tagFocused && (
                                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-gray-100 rounded-xl shadow-lg z-30 max-h-48 overflow-y-auto w-full">
                                    {availableTags
                                        .filter(t => t.toLowerCase().includes(tagInput.toLowerCase()) && !tags.some(tag => tag.toLowerCase() === t.toLowerCase()))
                                        .length > 0 && (
                                        <>
                                            {tagInput.trim().length === 0 && (
                                                <p className="px-4 pt-2 pb-1 text-xs font-bold text-gray-400 uppercase tracking-widest">Tags existentes</p>
                                            )}
                                            {availableTags
                                                .filter(t => t.toLowerCase().includes(tagInput.toLowerCase()) && !tags.some(tag => tag.toLowerCase() === t.toLowerCase()))
                                                .map(suggestion => (
                                                    <button
                                                        key={suggestion}
                                                        type="button"
                                                        onMouseDown={(e) => e.preventDefault()}
                                                        onClick={() => {
                                                            setTags([...tags, suggestion]);
                                                            setTagInput('');
                                                        }}
                                                        className="w-full text-left px-4 py-2 text-sm hover:bg-gray-50 text-gray-700 font-medium transition-colors flex items-center gap-2"
                                                    >
                                                        <span className="text-gray-400">#</span> {suggestion}
                                                    </button>
                                                ))}
                                        </>
                                    )}
                                    {/* Create new option */}
                                    {tagInput.trim().length > 0 && !availableTags.some(t => t.toLowerCase() === tagInput.trim().toLowerCase()) && !tags.some(tag => tag.toLowerCase() === tagInput.trim().toLowerCase()) && (
                                        <button
                                            type="button"
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={handleAddTag}
                                            className="w-full text-left px-4 py-2 text-sm hover:bg-blue-50 text-blue-600 font-bold transition-colors border-t border-gray-50"
                                        >
                                            Criar "{tagInput}"
                                        </button>
                                    )}
                                    {availableTags.filter(t => !tags.some(tag => tag.toLowerCase() === t.toLowerCase())).length === 0 && tagInput.trim().length === 0 && (
                                        <p className="px-4 py-3 text-sm text-gray-400 text-center">Nenhuma tag cadastrada ainda.</p>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* ATTACHMENT (Micro-Preview) */}
                        <div>
                            <label className="block text-xs font-bold text-gray-400 uppercase tracking-widest mb-1.5">Comprovante</label>

                            {hasReceiptAttachment ? (
                                <div className="flex items-center gap-3 p-2 bg-white border border-gray-200 rounded-xl shadow-sm">
                                    {/* Preview */}
                                    <div className="w-10 h-10 shrink-0 bg-gray-100 rounded-lg overflow-hidden flex items-center justify-center border border-gray-100 relative group">
                                        {isReceiptImage && safeReceiptPreviewUrl ? (
                                            <img
                                                src={safeReceiptPreviewUrl}
                                                alt="Preview"
                                                className="w-full h-full object-cover"
                                            />
                                        ) : (
                                            <svg className="w-5 h-5 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                                        )}
                                    </div>

                                    {/* Info */}
                                    <div className="flex-1 min-w-0">
                                        <p className="text-sm font-bold text-gray-700 truncate">
                                            {receiptFile ? receiptFile.name : 'Comprovante Salvo'}
                                        </p>
                                        <p className="text-xs text-gray-400">
                                            {receiptFile ? `${(receiptFile.size / 1024).toFixed(0)}KB` : 'Anexo disponível'}
                                        </p>
                                    </div>

                                    {/* Actions */}
                                    <div className="flex items-center gap-1 pr-1">
                                        {/* Remove */}
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setReceiptFile(null);
                                                setReceiptUrl(undefined);
                                                setResolvedReceiptUrl(undefined);
                                                setShowReceiptPreview(false);
                                            }}
                                            className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                                            title="Remover"
                                        >
                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <label className="cursor-pointer flex items-center justify-center gap-2 p-3 bg-white border border-dashed border-gray-300 rounded-xl hover:bg-gray-50 hover:border-gray-400 transition-all group">
                                    <div className="p-1.5 bg-blue-50 text-blue-500 rounded-lg group-hover:bg-blue-100 transition-colors">
                                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                                    </div>
                                    <span className="text-xs font-bold text-gray-600 group-hover:text-gray-800">Clique para anexar arquivo ou imagem</span>
                                    <input
                                        type="file"
                                        className="hidden"
                                        onChange={e => {
                                            if (e.target.files?.[0]) {
                                                setReceiptFile(e.target.files[0]);
                                            }
                                        }}
                                        accept="image/*,.pdf"
                                    />
                                </label>
                            )}
                        </div>

                    </div>
                </div>
            </div>

            {/* FULL SCREEN PREVIEW MODAL */}
            {
                showReceiptPreview && (
                    <div className="fixed inset-0 z-[300] bg-black/90 backdrop-blur-md flex flex-col animate-fade-in">
                        {/* Toolbar */}
                        <div className="flex items-center justify-between p-4 text-white bg-black/50">
                            <h3 className="font-bold text-lg">Visualização do Comprovante</h3>
                            <div className="flex items-center gap-4">
                                {safeReceiptPreviewUrl && (
                                <a
                                    href={safeReceiptPreviewUrl}
                                    download
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="p-2 hover:bg-white/10 rounded-full transition-colors text-gray-300 hover:text-white"
                                    title="Baixar Original"
                                >
                                    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4-4m0 0l-4 4m4-4v12" /></svg>
                                </a>
                                )}
                                <button
                                    onClick={() => setShowReceiptPreview(false)}
                                    className="p-2 hover:bg-white/20 rounded-full transition-colors text-gray-300 hover:text-white"
                                >
                                    <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                </button>
                            </div>
                        </div>

                        {/* Content */}
                        <div className="flex-1 flex items-center justify-center p-4 overflow-hidden" onClick={() => setShowReceiptPreview(false)}>
                            <div className="relative max-w-full max-h-full shadow-2xl rounded-lg overflow-hidden" onClick={e => e.stopPropagation()}>
                                {!safeReceiptPreviewUrl ? (
                                    <div className="bg-white text-gray-700 p-8 rounded-lg text-sm font-medium">
                                        Não foi possível carregar o comprovante com segurança.
                                    </div>
                                ) : isReceiptImage ? (
                                    <img
                                        src={safeReceiptPreviewUrl}
                                        alt="Full Size"
                                        className="max-w-full max-h-[85vh] object-contain"
                                    />
                                ) : (
                                    <iframe
                                        src={safeReceiptPreviewUrl}
                                        sandbox="allow-same-origin"
                                        className="w-[80vw] h-[80vh] bg-white rounded-lg"
                                        title="Document Preview"
                                    />
                                )}
                            </div>
                        </div>
                    </div>
                )
            }
        </div>

        {/* INLINE CONTACT CREATION (from autocomplete "Criar") */}
        {showInlineContactForm && onCreateContact && (
            <ContactFormModal
                isOpen={showInlineContactForm}
                prefillName={inlineContactPrefill}
                onClose={() => setShowInlineContactForm(false)}
                onSubmit={async (data) => {
                    const created = await onCreateContact(inlineContactPrefill, data);
                    if (created) {
                        if (inlineContactTarget === 'main') {
                            setContactId(created.id);
                        } else {
                            handleUpdateThirdPartyRow(inlineContactTarget, { contactId: created.id });
                        }
                        setShowInlineContactForm(false);
                        return {};
                    }
                    return {};
                }}
            />
        )}
        </>
    );
}
