import { supabase } from "../lib/supabaseClient";
import { Transaction, Account, Category, AccountType, AIAnalysisResult } from "../types";

async function callAiEndpoint<T>(body: Record<string, unknown>): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error("Sessão expirada. Faça login novamente.");
  }

  const res = await fetch("/api/ai", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });

  const rawText = await res.text();
  let parsed: any = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    throw new Error(parsed?.error || "Falha ao processar solicitação com IA.");
  }

  return parsed as T;
}

export const analyzeFinances = async (
  transactions: Transaction[],
  accounts: Account[],
  categories: Category[],
  accountType: AccountType = "PERSONAL"
): Promise<AIAnalysisResult | null> => {
  const recentTransactions = [...transactions]
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 50)
    .map((t) => ({
      date: t.date,
      description: t.description,
      categoryName: categories.find((c) => c.id === t.categoryId)?.name || "Outros",
      amount: t.amount,
      type: t.type,
      status: t.status,
    }));

  const accountSummary = accounts.slice(0, 50).map((a) => ({
    name: a.name,
    balance: a.balance,
  }));

  try {
    return await callAiEndpoint<AIAnalysisResult>({
      action: "analyzeFinances",
      accountType,
      accounts: accountSummary,
      transactions: recentTransactions,
    });
  } catch (error) {
    console.error("Error fetching Gemini analysis:", error);
    return null;
  }
};

export const analyzeReport = async (
  reportContext: string,
  reportType: "DRE" | "CATEGORY" | "GENERAL"
): Promise<AIAnalysisResult | null> => {
  try {
    return await callAiEndpoint<AIAnalysisResult>({
      action: "analyzeReport",
      reportType,
      reportContext: reportContext.slice(0, 12000),
    });
  } catch (error) {
    console.error("Error fetching Gemini report analysis:", error);
    return null;
  }
};

export const generateChartOfAccounts = async (
  accountType: AccountType,
  activityDescription: string,
  detailLevel: "SIMPLE" | "DETAILED"
): Promise<any[]> => {
  try {
    return await callAiEndpoint<any[]>({
      action: "generateChartOfAccounts",
      accountType,
      activityDescription: activityDescription.trim().slice(0, 500),
      detailLevel,
    });
  } catch (error) {
    console.error("Error generating chart of accounts:", error);
    throw new Error(
      error instanceof Error ? error.message : "Falha ao gerar plano de contas via IA."
    );
  }
};
