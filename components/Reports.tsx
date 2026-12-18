// aria-label added for accessibility

import React, { useState, useMemo } from 'react';
import { Transaction, Category, TransactionType, DreCategory, User, AIAnalysisResult, Asset, Account } from '../types';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, BarChart, Bar, Cell, PieChart, Pie, Legend } from 'recharts';
import { analyzeReport } from '../services/geminiService';
import { Button } from './ui/Button';
import { MonthSelector } from './ui/MonthSelector';
import { AIAnalysisCard } from './AIAnalysisCard';
import { AssetReportView } from './assets/AssetReportView';
import { formatLocalDateISO, getLocalTodayISO, getMonthRangeISO } from '../services/dateUtils';
import { getCategoryColorClasses } from '../services/uiUtils';

interface ReportsProps {
    transactions: Transaction[];
    categories: Category[];
    user: User;
    assets?: Asset[];
    accounts?: Account[];
}

const dreHierarchyMap: Record<string, string> = {
    'DRE_GROSS_REVENUE': 'Receita > Operacional Bruta',
    'DRE_TAXES': 'Deduções > Impostos',
    'DRE_COSTS': 'Custos > Diretos/Serviço',
    'DRE_EXPENSE_PERSONNEL': 'Desp. Operacional > Pessoal',
    'DRE_EXPENSE_COMMERCIAL': 'Desp. Operacional > Comercial',
    'DRE_EXPENSE_ADMIN': 'Desp. Operacional > Administrativa',
    'DRE_FINANCIAL_INCOME': 'Resultado Financeiro > Receitas',
    'DRE_FINANCIAL_EXPENSE': 'Resultado Financeiro > Despesas',
};

const DreRow = ({
    label,
    value,
    av,
    type = 'detail',
    indent = 0,
    isNegative = false
}: {
    label: string;
    value: number;
    av: number;
    type?: 'header' | 'subtotal' | 'detail' | 'result';
    indent?: number;
    isNegative?: boolean;
}) => {
    const formatCurrency = (val: number) => Math.abs(val).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
    const styles = {
        header: "bg-emerald-50/80 text-emerald-900 font-bold border-l-4 border-emerald-500",
        subtotal: "bg-gray-50 text-gray-800 font-bold border-l-4 border-gray-400",
        detail: "bg-white text-gray-600 hover:bg-gray-50 border-l-4 border-transparent transition-colors",
        result: "bg-gradient-to-r from-gray-900 to-gray-800 text-white font-bold shadow-md transform scale-[1.01] my-2 rounded-lg border-l-4 border-emerald-400",
        highlight_profit: "bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-bold shadow-lg transform scale-[1.01] my-2 rounded-lg border-l-4 border-emerald-200",
        highlight_loss: "bg-gradient-to-r from-red-600 to-rose-600 text-white font-bold shadow-lg transform scale-[1.01] my-2 rounded-lg border-l-4 border-rose-200"
    };
    let className = styles.detail;
    if (type === 'header') className = styles.header;
    if (type === 'subtotal') className = styles.subtotal;
    if (type === 'result') {
        if (value >= 0) className = styles.highlight_profit;
        else className = styles.highlight_loss;
    }
    const valueColor = type === 'result' ? 'text-white' : (isNegative ? 'text-rose-600' : 'text-emerald-700');
    const avColor = type === 'result' ? 'text-white/80' : 'text-gray-400';
    return (
        <div className={`flex items-center justify-between p-3 ${className} ${type !== 'result' ? 'border-b border-gray-50' : ''}`}>
            <div className="flex items-center gap-2 flex-1">
                <div style={{ width: indent * 16 }} />
                <span className={`${type === 'detail' ? 'font-medium' : 'text-lg tracking-tight'}`}>
                    {label}
                </span>
            </div>
            <div className="flex items-center gap-4 md:gap-8">
                <div className={`text-right ${valueColor} ${type === 'detail' ? 'font-medium' : 'font-bold text-lg'}`}>
                    {isNegative && type !== 'result' ? '-' : ''} R$ {formatCurrency(value)}
                </div>
                <div className="w-16 md:w-24 text-right hidden sm:block">
                    <span className={`text-xs font-bold ${avColor}`}>{av.toFixed(1)}%</span>
                    {type !== 'result' && (
                        <div className="h-1 w-full bg-gray-100 rounded-full mt-1 overflow-hidden">
                            <div
                                className={`h-full ${isNegative ? 'bg-rose-300' : 'bg-emerald-300'}`}
                                style={{ width: `${Math.min(Math.abs(av), 100)}%` }}
                            />
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export const Reports: React.FC<ReportsProps> = ({ transactions, categories, user, assets = [], accounts = [] }) => {
    const [selectedDate, setSelectedDate] = useState(new Date());
    const [aiAnalysis, setAiAnalysis] = useState<AIAnalysisResult | null>(null);
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [activeTab, setActiveTab] = useState<'GENERAL' | 'DRE' | 'CATEGORY' | 'ASSETS'>('GENERAL');
    const [isExporting, setIsExporting] = useState(false);
    const [breakdownVisibility, setBreakdownVisibility] = useState({ income: true, expense: true });
    const [collapsedBreakdownIds, setCollapsedBreakdownIds] = useState<Set<string>>(new Set());
    const [accountingBasis, setAccountingBasis] = useState<'COMPETENCE' | 'CASH'>('COMPETENCE');
    const [categoryViewType, setCategoryViewType] = useState<TransactionType>('EXPENSE');

    const [filterStart, setFilterStart] = useState(() => {
        const d = new Date(selectedDate);
        return getMonthRangeISO(d.getFullYear(), d.getMonth()).start;
    });
    const [filterEnd, setFilterEnd] = useState(() => {
        const d = new Date(selectedDate);
        return getMonthRangeISO(d.getFullYear(), d.getMonth()).end;
    });

    const handleMonthChange = (newDate: Date) => {
        setSelectedDate(newDate);
        const { start, end } = getMonthRangeISO(newDate.getFullYear(), newDate.getMonth());
        setFilterStart(start);
        setFilterEnd(end);
        setAiAnalysis(null);
    };

    const toggleBreakdown = (id: string) => {
        const newSet = new Set(collapsedBreakdownIds);
        if (newSet.has(id)) newSet.delete(id);
        else newSet.add(id);
        setCollapsedBreakdownIds(newSet);
    };

    const handleExportPDF = () => {
        const element = document.getElementById('report-content-export');
        if (!element) return;
        setIsExporting(true);
        const opt = {
            margin: [10, 10, 10, 10],
            filename: `Relatorio-${activeTab}-${accountingBasis}-${selectedDate.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}.pdf`,
            image: { type: 'jpeg', quality: 0.98 },
            html2canvas: { scale: 2, useCORS: true, letterRendering: true },
            jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
        };
        // @ts-ignore
        if (window.html2pdf) {
            // @ts-ignore
            window.html2pdf()
                .set(opt)
                .from(element)
                .save()
                .catch((err: unknown) => {
                    console.error('Erro ao exportar PDF do relatório:', err);
                    alert('Não foi possível gerar o PDF. Tente novamente.');
                })
                .finally(() => {
                    setIsExporting(false);
                });
        } else {
            alert("Biblioteca de PDF não carregada. Tente recarregar a página.");
            setIsExporting(false);
        }
    };

    const childrenMap = useMemo(() => {
        const map = new Map<string, Transaction[]>();
        transactions.forEach(t => {
            if (t.parentId) {
                const list = map.get(t.parentId) || [];
                list.push(t);
                map.set(t.parentId, list);
            }
        });
        return map;
    }, [transactions]);

    const activeTransactions = useMemo(() => {
        const effectiveBasis = activeTab === 'DRE' ? accountingBasis : 'COMPETENCE';
        if (effectiveBasis === 'CASH') {
            return transactions.filter(t => {
                if (t.status !== 'PAID' || !t.paymentDate || t.paymentDate < filterStart || t.paymentDate > filterEnd) return false;
                if (t.parentId) return true;
                const hasChildren = (childrenMap.get(t.id) || []).length > 0;
                if (hasChildren) return false;
                return true;
            });
        }
        return transactions.filter(t => {
            if (t.date < filterStart || t.date > filterEnd) return false;
            if (t.parentId) return false;
            return true;
        });
    }, [transactions, filterStart, filterEnd, accountingBasis, activeTab, childrenMap]);

    const kpis = useMemo(() => {
        const income = activeTransactions.filter(t => t.type === 'INCOME').reduce((acc, t) => acc + t.amount, 0);
        const expense = activeTransactions.filter(t => t.type === 'EXPENSE' && !t.isCardInvoicePayment).reduce((acc, t) => acc + t.amount, 0);
        const balance = income - expense;
        const savingsRate = income > 0 ? (balance / income) * 100 : 0;
        const fixedExpenses = activeTransactions.filter(t => t.type === 'EXPENSE' && !t.isCardInvoicePayment && t.isRecurring).reduce((acc, t) => acc + t.amount, 0);
        const variableExpenses = expense - fixedExpenses;

        const start = new Date(filterStart + 'T00:00:00');
        const end = new Date(filterEnd + 'T00:00:00');
        const diffTime = Math.abs(end.getTime() - start.getTime());
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;

        const today = new Date();
        const todayStr = getLocalTodayISO();
        let daysPassed = diffDays;

        if (todayStr >= filterStart && todayStr <= filterEnd) {
            const timePassed = Math.abs(today.getTime() - start.getTime());
            daysPassed = Math.ceil(timePassed / (1000 * 60 * 60 * 24));
        } else if (todayStr < filterStart) {
            daysPassed = 1;
        }

        const dailyAverage = expense / (daysPassed || 1);
        return { income, expense, balance, savingsRate, fixedExpenses, variableExpenses, dailyAverage, fixedRatio: expense > 0 ? (fixedExpenses / expense) * 100 : 0 };
    }, [activeTransactions, filterStart, filterEnd]);

    const dailyFlowData = useMemo(() => {
        const start = new Date(filterStart + 'T00:00:00');
        const end = new Date(filterEnd + 'T00:00:00');
        const diffTime = Math.abs(end.getTime() - start.getTime());
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;

        const data = [];
        let cumulativeBalance = 0;
        const effectiveBasis = activeTab === 'DRE' ? accountingBasis : 'COMPETENCE';

        for (let i = 0; i < diffDays; i++) {
            const currentDate = new Date(start);
            currentDate.setDate(start.getDate() + i);
            const dateStr = formatLocalDateISO(currentDate);

            const dayTxs = activeTransactions.filter(t => {
                const tDate = effectiveBasis === 'CASH' ? t.paymentDate : t.date;
                return tDate === dateStr;
            });
            const dayIncome = dayTxs.filter(t => t.type === 'INCOME').reduce((acc, t) => acc + t.amount, 0);
            const dayExpense = dayTxs.filter(t => t.type === 'EXPENSE' && !t.isCardInvoicePayment).reduce((acc, t) => acc + t.amount, 0);
            cumulativeBalance += (dayIncome - dayExpense);
            data.push({
                day: currentDate.getDate(),
                fullDate: dateStr,
                Entrada: dayIncome,
                Saída: dayExpense,
                Acumulado: cumulativeBalance
            });
        }
        return data;
    }, [activeTransactions, filterStart, filterEnd, accountingBasis, activeTab]);

    function calculateBreakdown(type: TransactionType) {
        const typeTransactions = activeTransactions.filter(
            t => t.type === type && !(type === 'EXPENSE' && t.isCardInvoicePayment)
        );
        const totalAmount = typeTransactions.reduce((sum, t) => sum + t.amount, 0);
        const categoryValues: Record<string, number> = {};
        typeTransactions.forEach(t => {
            categoryValues[t.categoryId] = (categoryValues[t.categoryId] || 0) + t.amount;
        });
        const parents = categories.filter(c => c.type === type && !c.parentId);
        const data = parents.map(parent => {
            const directValue = categoryValues[parent.id] || 0;
            const children = categories.filter(c => c.parentId === parent.id);
            const childrenData = children.map(child => {
                const val = categoryValues[child.id] || 0;
                return { ...child, value: val, percentOfParent: 0 };
            }).filter(c => c.value > 0).sort((a, b) => b.value - a.value);
            const childrenTotal = childrenData.reduce((sum, c) => sum + c.value, 0);
            const parentTotal = directValue + childrenTotal;
            childrenData.forEach(c => {
                c.percentOfParent = parentTotal > 0 ? (c.value / parentTotal) * 100 : 0;
            });
            return { ...parent, value: parentTotal, percentOfTotal: totalAmount > 0 ? (parentTotal / totalAmount) * 100 : 0, children: childrenData, hasDirectTransactions: directValue > 0, directValue };
        }).filter(p => p.value > 0).sort((a, b) => b.value - a.value);
        return { data, totalAmount };
    }

    const currentBreakdownData = useMemo(() => calculateBreakdown(categoryViewType), [activeTransactions, categories, categoryViewType]);

    const budgetChartData = useMemo(() => {
        return currentBreakdownData.data
            .filter(cat => cat.budgetLimit > 0)
            .map(cat => ({
                name: cat.name,
                Realizado: cat.value,
                Meta: cat.budgetLimit
            }))
            .slice(0, 5);
    }, [currentBreakdownData]);

    const categoryStats = useMemo(() => {
        const totalAmount = currentBreakdownData.totalAmount;
        const stats = currentBreakdownData.data;
        return { stats, totalAmount };
    }, [currentBreakdownData]);

    const categoryMixData = useMemo(() => {
        const expenses = activeTransactions.filter(t => t.type === 'EXPENSE' && !t.isCardInvoicePayment);
        const map = new Map<string, number>();
        expenses.forEach(t => {
            const current = map.get(t.categoryId) || 0;
            map.set(t.categoryId, current + t.amount);
        });
        return Array.from(map.entries())
            .map(([catId, value]) => {
                const cat = categories.find(c => c.id === catId);
                return { name: cat?.name || 'Sem Categoria', value };
            })
            .sort((a, b) => b.value - a.value)
            .slice(0, 5);
    }, [activeTransactions, categories]);



    const incomeBreakdownData = useMemo(() => calculateBreakdown('INCOME'), [activeTransactions, categories]);
    const expenseBreakdownData = useMemo(() => calculateBreakdown('EXPENSE'), [activeTransactions, categories]);

    const dreData = useMemo(() => {
        const values: Record<DreCategory, number> = { 'DRE_GROSS_REVENUE': 0, 'DRE_TAXES': 0, 'DRE_COSTS': 0, 'DRE_EXPENSE_PERSONNEL': 0, 'DRE_EXPENSE_COMMERCIAL': 0, 'DRE_EXPENSE_ADMIN': 0, 'DRE_FINANCIAL_INCOME': 0, 'DRE_FINANCIAL_EXPENSE': 0 };
        let unclassifiedIncome = 0;
        let unclassifiedExpense = 0;
        activeTransactions.forEach(t => {
            if (t.type === 'TRANSFER' || t.isCardInvoicePayment) return;
            const category = categories.find(c => c.id === t.categoryId);
            if (category?.dreCategory) values[category.dreCategory] += t.amount;
            else {
                if (t.type === 'INCOME') unclassifiedIncome += t.amount;
                else if (t.type === 'EXPENSE') unclassifiedExpense += t.amount;
            }
        });
        const grossRevenue = values['DRE_GROSS_REVENUE'] + unclassifiedIncome;
        const taxes = values['DRE_TAXES'];
        const netRevenue = grossRevenue - taxes;
        const costs = values['DRE_COSTS'];
        const contributionMargin = netRevenue - costs;
        const expPersonnel = values['DRE_EXPENSE_PERSONNEL'];
        const expCommercial = values['DRE_EXPENSE_COMMERCIAL'];
        const expAdmin = values['DRE_EXPENSE_ADMIN'] + unclassifiedExpense;
        const totalOpExpenses = expPersonnel + expCommercial + expAdmin;
        const ebitda = contributionMargin - totalOpExpenses;
        const finIncome = values['DRE_FINANCIAL_INCOME'];
        const finExpense = values['DRE_FINANCIAL_EXPENSE'];
        const finResult = finIncome - finExpense;
        const netProfit = ebitda + finResult;
        return { grossRevenue, taxes, netRevenue, costs, contributionMargin, expPersonnel, expCommercial, expAdmin, totalOpExpenses, ebitda, finIncome, finExpense, finResult, netProfit, unclassifiedIncome, unclassifiedExpense };
    }, [activeTransactions, categories]);

    const calcAV = (val: number) => {
        if (dreData.grossRevenue === 0) return 0;
        return (val / dreData.grossRevenue) * 100;
    };

    const handleDeepAnalysis = async () => {
        setIsAnalyzing(true);
        setAiAnalysis(null);
        let context = "";
        let reportType: 'DRE' | 'CATEGORY' | 'GENERAL' = 'GENERAL';
        if (activeTab === 'DRE') {
            reportType = 'DRE';
            context = ` Mês: ${selectedDate.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })} Regime: ${accountingBasis === 'COMPETENCE' ? 'Competência' : 'Caixa'} DADOS DRE: 1. Receita Bruta: R$ ${dreData.grossRevenue.toFixed(2)} ... `;
        } else if (activeTab === 'CATEGORY') {
            reportType = 'CATEGORY';
            const topCats = categoryStats.stats.slice(0, 5).map(c => `${c.name}: R$ ${c.value.toFixed(2)} (${c.percentOfTotal.toFixed(1)}%)`).join(', ');
            context = ` Tipo: ${categoryViewType === 'EXPENSE' ? 'Despesas' : 'Receitas'} Total: R$ ${categoryStats.totalAmount.toFixed(2)} Top 5: ${topCats} `;
        } else {
            reportType = 'GENERAL';
            context = ` Mês: ${selectedDate.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })} KPIs: Receita R$ ${kpis.income}, Despesa R$ ${kpis.expense} `;
        }
        try {
            const result = await analyzeReport(context, reportType);
            setAiAnalysis(result);
        } catch (e) {
            console.error(e);
        } finally {
            setIsAnalyzing(false);
        }
    };

    const renderBreakdownColumn = (title: string, breakdown: { data: any[], totalAmount: number }, themeColor: 'emerald' | 'rose') => {
        const isEmerald = themeColor === 'emerald';
        const bgHeader = isEmerald ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800';
        const barColor = isEmerald ? 'bg-emerald-500' : 'bg-rose-500';
        const barSubColor = isEmerald ? 'bg-emerald-400' : 'bg-rose-400';

        const allCollapsed = breakdown.data.length > 0 && breakdown.data.every(p => collapsedBreakdownIds.has(p.id));
        
        const toggleAll = () => {
            if (allCollapsed) {
                const newSet = new Set(collapsedBreakdownIds);
                breakdown.data.forEach(p => newSet.delete(p.id));
                setCollapsedBreakdownIds(newSet);
            } else {
                const newSet = new Set(collapsedBreakdownIds);
                breakdown.data.forEach(p => newSet.add(p.id));
                setCollapsedBreakdownIds(newSet);
            }
        };

        return (
            <div className="flex-1 min-w-0">
                <div className={`p-4 rounded-t-xl border-b border-gray-100 ${bgHeader}`}>
                    <div className="flex justify-between items-center mb-2">
                        <h4 className="font-bold text-lg">{title}</h4>
                        <span className="font-bold">R$ {breakdown.totalAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                    </div>
                    {breakdown.data.length > 0 && (
                        <div className="flex justify-end">
                            <button onClick={toggleAll} className={`text-xs font-semibold px-3 py-1 rounded-md transition-colors ${isEmerald ? 'bg-emerald-100 hover:bg-emerald-200 text-emerald-700' : 'bg-rose-100 hover:bg-rose-200 text-rose-700'}`}>
                                {allCollapsed ? 'Expandir Todos' : 'Recolher Todos'}
                            </button>
                        </div>
                    )}
                </div>
                <div className="p-4 bg-white rounded-b-xl border border-t-0 border-gray-100 space-y-6">
                    {breakdown.data.length === 0 ? (
                        <div className="text-center py-6 text-gray-400 text-sm">Nenhum dado registrado.</div>
                    ) : (
                        breakdown.data.map((parent) => {
                            const isCollapsed = collapsedBreakdownIds.has(parent.id);
                            const hasChildren = parent.children.length > 0 || parent.hasDirectTransactions;
                            return (
                                <div key={parent.id} className="space-y-2">
                                    <div className={`cursor-pointer transition-opacity ${hasChildren ? 'hover:opacity-80' : ''}`} onClick={() => hasChildren && toggleBreakdown(parent.id)}>
                                        <div className="flex items-center justify-between mb-1">
                                            <div className="flex items-center gap-3">
                                                <div className={`w-8 h-8 rounded-lg ${getCategoryColorClasses(parent.color).badgeClass} flex items-center justify-center shrink-0`}>
                                                    <span className="font-bold text-sm">{(parent.name || '?').charAt(0).toUpperCase()}</span>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <p className="text-sm font-bold text-gray-800">{parent.name}</p>
                                                    {hasChildren && <svg className={`w-3 h-3 text-gray-400 transition-transform duration-200 ${isCollapsed ? '-rotate-90' : 'rotate-0'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>}
                                                </div>
                                            </div>
                                            <div className="text-right">
                                                <p className="text-sm font-bold text-gray-800">R$ {parent.value.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
                                                <p className="text-xs text-gray-400">{parent.percentOfTotal.toFixed(1)}%</p>
                                            </div>
                                        </div>
                                        <div className="h-2 w-full bg-gray-100 rounded-full overflow-hidden mb-3">
                                            <div className={`h-full ${barColor}`} style={{ width: `${parent.percentOfTotal}%` }}></div>
                                        </div>
                                    </div>
                                    {!isCollapsed && (
                                        <div className="pl-11 space-y-3 animate-fade-in">
                                            {parent.hasDirectTransactions && (
                                                <div className="relative">
                                                    <div className="flex justify-between text-xs text-gray-400 mb-1">
                                                        <span>(Sem subcategoria)</span>
                                                        <div className="flex gap-2"><span>R$ {parent.directValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span><span className="w-8 text-right">{(parent.value > 0 ? (parent.directValue / parent.value) * 100 : 0).toFixed(0)}%</span></div>
                                                    </div>
                                                </div>
                                            )}
                                            {parent.children.map((child: any) => (
                                                <div key={child.id} className="relative">
                                                    <div className="flex justify-between text-xs text-gray-600 mb-1"><span>{child.name}</span><div className="flex gap-2"><span>R$ {child.value.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span><span className="w-8 text-right">{child.percentOfParent.toFixed(0)}%</span></div></div>
                                                    <div className="h-1 w-full bg-gray-50 rounded-full overflow-hidden"><div className={`h-full ${barSubColor} opacity-70`} style={{ width: `${child.percentOfParent}%` }}></div></div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )
                        })
                    )}
                </div>
            </div>
        );
    };

    const COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#10B981', '#EC4899', '#6366F1', '#14B8A6'];

    return (
        <div className="space-y-6 animate-fade-in pb-10">
            <div className="flex flex-col md:flex-row justify-between items-center gap-4 bg-white p-4 rounded-xl shadow-sm border border-gray-100">
                <div className="bg-gray-100 p-1 rounded-lg flex w-full md:w-auto overflow-x-auto shadow-inner">
                    <button onClick={() => setActiveTab('GENERAL')} className={`flex-1 md:flex-none px-4 py-2 text-sm font-semibold rounded-md transition-all whitespace-nowrap ${activeTab === 'GENERAL' ? 'bg-white text-blue-700 shadow-sm ring-1 ring-black/5' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-200/50'}`}>Visão Geral</button>
                    <button onClick={() => setActiveTab('CATEGORY')} className={`flex-1 md:flex-none px-4 py-2 text-sm font-semibold rounded-md transition-all whitespace-nowrap ${activeTab === 'CATEGORY' ? 'bg-white text-blue-700 shadow-sm ring-1 ring-black/5' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-200/50'}`}>Por Categoria</button>
                    <button onClick={() => setActiveTab('DRE')} className={`flex-1 md:flex-none px-4 py-2 text-sm font-semibold rounded-md transition-all whitespace-nowrap ${activeTab === 'DRE' ? 'bg-white text-blue-700 shadow-sm ring-1 ring-black/5' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-200/50'}`}>DRE Gerencial</button>
                    <button onClick={() => setActiveTab('ASSETS')} className={`flex-1 md:flex-none px-4 py-2 text-sm font-semibold rounded-md transition-all whitespace-nowrap ${activeTab === 'ASSETS' ? 'bg-white text-emerald-700 shadow-sm ring-1 ring-black/5' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-200/50'}`}>Patrimônio</button>
                </div>
                {activeTab === 'ASSETS' ? (
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-700">
                        <span className="h-2 w-2 rounded-full bg-emerald-500" />
                        Posição Patrimonial Atual
                    </div>
                ) : (
                    <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto items-center">
                        <MonthSelector selectedDate={selectedDate} onChange={handleMonthChange} />
                        <div className="h-6 w-px bg-gray-200 mx-1 hidden sm:block"></div>
                        <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-lg border border-gray-200 shadow-sm">
                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">De:</span>
                            <input
                                type="date"
                                value={filterStart}
                                onChange={(e) => setFilterStart(e.target.value)}
                                className="bg-transparent border-none p-0 text-xs font-bold text-gray-600 outline-none focus:ring-0"
                            />
                        </div>
                        <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-lg border border-gray-200 shadow-sm">
                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Até:</span>
                            <input
                                type="date"
                                value={filterEnd}
                                onChange={(e) => setFilterEnd(e.target.value)}
                                className="bg-transparent border-none p-0 text-xs font-bold text-gray-600 outline-none focus:ring-0"
                            />
                        </div>
                    </div>
                )}
            </div>

            {activeTab === 'GENERAL' && (
                <div className="space-y-6 animate-fade-in">
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className={`p-6 rounded-2xl border flex flex-col justify-between ${kpis.savingsRate >= 20 ? 'bg-gradient-to-br from-emerald-50 to-teal-50 border-emerald-100' : kpis.savingsRate > 0 ? 'bg-gradient-to-br from-blue-50 to-indigo-50 border-blue-100' : 'bg-gradient-to-br from-red-50 to-orange-50 border-red-100'}`}>
                            <div className="flex justify-between items-start"><div><p className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-1">{user.accountType === 'BUSINESS' ? 'Margem de Lucro' : 'Taxa de Poupança'}</p><h3 className={`text-3xl font-bold ${kpis.savingsRate >= 0 ? 'text-gray-800' : 'text-red-600'}`}>{kpis.savingsRate.toFixed(1)}%</h3></div><div className="p-2 bg-white/60 rounded-lg"><svg className="w-6 h-6 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" /></svg></div></div>
                        </div>
                        <div className="bg-white p-6 rounded-2xl border border-gray-100 shadow-sm flex flex-col justify-between"><div><p className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-1">Resultado Líquido</p><h3 className={`text-3xl font-bold ${kpis.balance >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>R$ {kpis.balance.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</h3></div></div>
                        <div className="bg-white p-6 rounded-2xl border border-gray-100 shadow-sm flex flex-col justify-between"><div><p className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-1">Estrutura de Custo</p><div className="flex items-end gap-2"><h3 className="text-2xl font-bold text-gray-800">{kpis.fixedRatio.toFixed(0)}%</h3><span className="text-sm text-gray-500 mb-1">Fixo</span></div></div><div className="mt-4 w-full h-2 bg-gray-100 rounded-full overflow-hidden flex"><div className="h-full bg-blue-500" style={{ width: `${Math.min(kpis.fixedRatio, 100)}%` }}></div><div className="h-full bg-orange-400" style={{ width: `${Math.max(0, 100 - kpis.fixedRatio)}%` }}></div></div></div>
                        <div className="bg-white p-6 rounded-2xl border border-gray-100 shadow-sm flex flex-col justify-between"><div><p className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-1">Média Diária</p><h3 className="text-3xl font-bold text-gray-800">R$ {kpis.dailyAverage.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}</h3></div></div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                        <div className="lg:col-span-2 bg-white p-6 rounded-2xl border border-gray-100 shadow-sm min-w-0">
                            <h3 className="font-bold text-gray-800 mb-6">Fluxo de Caixa (Dia a Dia)</h3>
                            <div className="h-80 min-h-[320px] w-full min-w-0">
                                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                                    <AreaChart data={dailyFlowData}>
                                        <defs><linearGradient id="colorAcumulado" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#3B82F6" stopOpacity={0.1} /><stop offset="95%" stopColor="#3B82F6" stopOpacity={0} /></linearGradient></defs>
                                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
                                        <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: '#9CA3AF', fontSize: 12 }} interval={2} />
                                        <YAxis axisLine={false} tickLine={false} tick={{ fill: '#9CA3AF', fontSize: 12 }} tickFormatter={(val) => `R$${val / 1000}k`} />
                                        <Tooltip />
                                        <Area type="monotone" dataKey="Acumulado" stroke="#3B82F6" strokeWidth={3} fillOpacity={1} fill="url(#colorAcumulado)" />
                                    </AreaChart>
                                </ResponsiveContainer>
                            </div>
                        </div>
                        <div className="bg-white p-6 rounded-2xl border border-gray-100 shadow-sm min-w-0">
                            <h3 className="font-bold text-gray-800 mb-6">Top Categorias</h3>
                            <div className="h-80 min-h-[320px] w-full min-w-0">
                                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                                    <BarChart layout="vertical" data={categoryMixData} margin={{ left: 40 }}>
                                        <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#E5E7EB" />
                                        <XAxis type="number" hide />
                                        <YAxis type="category" dataKey="name" width={100} axisLine={false} tickLine={false} tick={{ fill: '#4B5563', fontSize: 11, fontWeight: 600 }} />
                                        <Tooltip cursor={{ fill: '#F3F4F6' }} formatter={(value: number) => `R$ ${value.toFixed(2)}`} />
                                        <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={20}>{categoryMixData.map((entry, index) => (<Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />))}</Bar>
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {activeTab === 'CATEGORY' && (
                <div id="report-content-export" className="space-y-6 animate-fade-in">
                    <div className="flex justify-center mb-4">
                        <div className="bg-gray-100 p-1 rounded-lg flex shadow-inner">
                            <button onClick={() => setCategoryViewType('EXPENSE')} className={`px-6 py-2 text-sm font-bold rounded-md transition-all ${categoryViewType === 'EXPENSE' ? 'bg-white text-rose-600 shadow-sm ring-1 ring-black/5' : 'text-gray-500 hover:text-gray-700'}`}>Despesas</button>
                            <button onClick={() => setCategoryViewType('INCOME')} className={`px-6 py-2 text-sm font-bold rounded-md transition-all ${categoryViewType === 'INCOME' ? 'bg-white text-emerald-600 shadow-sm ring-1 ring-black/5' : 'text-gray-500 hover:text-gray-700'}`}>Receitas</button>
                            <button onClick={() => setCategoryViewType('TRANSFER')} className={`px-6 py-2 text-sm font-bold rounded-md transition-all ${categoryViewType === 'TRANSFER' ? 'bg-white text-blue-600 shadow-sm ring-1 ring-black/5' : 'text-gray-500 hover:text-gray-700'}`}>Transferências</button>
                        </div>
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 flex flex-col items-center justify-center min-w-0 lg:sticky lg:top-24 self-start">
                            <h3 className="text-lg font-bold text-gray-800 mb-2 w-full text-center">Distribuição</h3>
                            <p className="text-3xl font-bold text-gray-800 mb-8">R$ {categoryStats.totalAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
                            <div className="w-full h-64 min-h-[300px]">
                                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                                    <PieChart><Pie data={categoryStats.stats} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={60} outerRadius={80} paddingAngle={2}>{categoryStats.stats.map((entry, index) => (<Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />))}</Pie><Tooltip formatter={(value: number) => `R$ ${value.toFixed(2)}`} /></PieChart>
                                </ResponsiveContainer>
                            </div>
                            <div className="flex flex-wrap gap-2 justify-center mt-4">{categoryStats.stats.slice(0, 5).map((entry, index) => (<div key={entry.id} className="flex items-center gap-1 text-xs text-gray-500"><span className="w-2 h-2 rounded-full" style={{ backgroundColor: COLORS[index % COLORS.length] }}></span><span>{entry.name}</span></div>))}</div>
                            {budgetChartData.length > 0 && (
                                <div className="w-full mt-8 border-t border-gray-100 pt-6">
                                    <h3 className="text-sm font-bold text-gray-800 mb-4 text-center">Realizado vs Meta</h3>
                                    <div className="w-full h-48 min-h-[200px]">
                                        <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                                            <BarChart data={budgetChartData} layout="vertical" margin={{ left: 30, right: 10 }}>
                                                <CartesianGrid strokeDasharray="3 3" horizontal={true} vertical={false} stroke="#E5E7EB" />
                                                <XAxis type="number" hide />
                                                <YAxis type="category" dataKey="name" width={80} axisLine={false} tickLine={false} tick={{ fill: '#4B5563', fontSize: 10 }} />
                                                <Tooltip cursor={{ fill: '#F3F4F6' }} formatter={(val: number) => `R$ ${val.toLocaleString('pt-BR', {minimumFractionDigits: 2})}`} />
                                                <Legend iconType="circle" wrapperStyle={{ fontSize: '10px' }} />
                                                <Bar dataKey="Realizado" fill="#3B82F6" radius={[0, 4, 4, 0]} barSize={8} />
                                                <Bar dataKey="Meta" fill="#9CA3AF" radius={[0, 4, 4, 0]} barSize={8} />
                                            </BarChart>
                                        </ResponsiveContainer>
                                    </div>
                                </div>
                            )}
                        </div>
                        <div className="lg:col-span-2 min-w-0 flex flex-col gap-4">
                            <div className="flex justify-end">
                                <Button onClick={handleExportPDF} isLoading={isExporting} size="sm" variant="secondary" className="text-xs">Baixar PDF</Button>
                            </div>
                            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                                {renderBreakdownColumn(
                                    categoryViewType === 'EXPENSE' ? 'Detalhamento de Despesas' : categoryViewType === 'INCOME' ? 'Detalhamento de Receitas' : 'Detalhamento de Transferências', 
                                    currentBreakdownData, 
                                    (categoryViewType === 'EXPENSE' ? 'rose' : 'emerald') as any
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {activeTab === 'DRE' && (
                <div className="space-y-8 animate-fade-in">
                    <div className="flex justify-center"><div className="bg-gray-100 p-1 rounded-lg flex shadow-sm border border-gray-200"><button onClick={() => setAccountingBasis('COMPETENCE')} className={`px-4 py-2 text-xs font-bold rounded-md transition-all ${accountingBasis === 'COMPETENCE' ? 'bg-white text-blue-600 shadow-sm ring-1 ring-black/5' : 'text-gray-500 hover:text-gray-700'}`}>Regime de Competência</button><button onClick={() => setAccountingBasis('CASH')} className={`px-4 py-2 text-xs font-bold rounded-md transition-all ${accountingBasis === 'CASH' ? 'bg-white text-blue-600 shadow-sm ring-1 ring-black/5' : 'text-gray-500 hover:text-gray-700'}`}>Regime de Caixa</button></div></div>
                    <div id="report-content-export" className="w-full bg-white shadow-xl rounded-2xl overflow-hidden border border-gray-100"><div className="p-8 bg-gradient-to-r from-gray-900 to-gray-800 text-white relative overflow-hidden"><div className="relative z-10 flex flex-col md:flex-row justify-between md:items-start gap-4"><div><h2 className="text-2xl font-bold">Demonstração do Resultado</h2><p className="text-sm text-gray-400 mt-1">{accountingBasis === 'COMPETENCE' ? 'Regime de Competência' : 'Regime de Caixa'}</p></div><div className="flex flex-col gap-3"><Button onClick={handleExportPDF} isLoading={isExporting} variant="ghost" className="bg-white/10 hover:bg-white/20 border border-white/20 text-white shadow-sm text-xs py-2 h-auto" title="Salvar como PDF">{!isExporting && <svg className="w-4 h-4 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>} Exportar PDF</Button></div></div><div className="absolute right-0 top-0 w-64 h-64 bg-white opacity-5 rounded-full blur-3xl transform translate-x-1/2 -translate-y-1/2"></div></div><div className="p-4 md:p-8 bg-white space-y-2"><div className="flex justify-between px-3 text-xs uppercase text-gray-400 font-bold tracking-wider mb-4 border-b border-gray-100 pb-2"><span>Estrutura</span><div className="flex gap-8"><span className="text-right w-24">Valor</span><span className="text-right w-24 hidden sm:block">AV %</span></div></div><DreRow label="(+) RECEITA BRUTA" value={dreData.grossRevenue} av={100} type="header" /><DreRow label="(-) Impostos sobre Vendas" value={dreData.taxes} av={calcAV(dreData.taxes)} isNegative indent={1} /><DreRow label="(=) RECEITA LÍQUIDA" value={dreData.netRevenue} av={calcAV(dreData.netRevenue)} type="subtotal" /><div className="h-4"></div><DreRow label="(-) Custos do Serviço" value={dreData.costs} av={calcAV(dreData.costs)} isNegative indent={1} /><DreRow label="(=) MARGEM DE CONTRIBUIÇÃO" value={dreData.contributionMargin} av={calcAV(dreData.contributionMargin)} type="subtotal" /><div className="h-4"></div><div className="px-3 py-2 text-xs font-bold text-gray-400 uppercase tracking-widest border-b border-gray-100 mb-2">Despesas Operacionais</div><DreRow label="(-) Despesas com Pessoal" value={dreData.expPersonnel} av={calcAV(dreData.expPersonnel)} isNegative indent={1} /><DreRow label="(-) Despesas Comerciais" value={dreData.expCommercial} av={calcAV(dreData.expCommercial)} isNegative indent={1} /><DreRow label="(-) Despesas Administrativas" value={dreData.expAdmin} av={calcAV(dreData.expAdmin)} isNegative indent={1} /><div className="h-4"></div><DreRow label="(=) E.B.I.T.D.A." value={dreData.ebitda} av={calcAV(dreData.ebitda)} type="subtotal" /><DreRow label="(+/-) Resultado Financeiro" value={dreData.finResult} av={calcAV(dreData.finResult)} isNegative={dreData.finResult < 0} indent={1} /><div className="h-8 border-t border-gray-100 mt-4"></div><DreRow label="(=) LUCRO LÍQUIDO DO EXERCÍCIO" value={dreData.netProfit} av={calcAV(dreData.netProfit)} type="result" /></div></div>
                </div>
            )}

            {activeTab === 'ASSETS' && (
                <AssetReportView
                    assets={assets}
                    transactions={transactions}
                    accounts={accounts}
                    userName={user.name}
                />
            )}

            {activeTab !== 'ASSETS' && (
                <div className="mt-8"><AIAnalysisCard result={aiAnalysis} isLoading={isAnalyzing} onAnalyze={handleDeepAnalysis} title={activeTab === 'DRE' ? 'Consultor de DRE' : activeTab === 'CATEGORY' ? 'Consultor de Gastos' : 'Consultor Financeiro'} subtitle={activeTab === 'DRE' ? 'Analise a eficiência e margens' : activeTab === 'CATEGORY' ? 'Identifique gargalos' : 'Analise o fluxo de caixa'} buttonText={aiAnalysis ? 'Regerar Análise' : 'Gerar Análise IA'} /></div>
            )}
        </div>
    );
};
