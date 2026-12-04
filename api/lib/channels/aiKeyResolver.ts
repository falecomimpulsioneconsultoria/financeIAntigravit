import type { SupabaseClient } from '@supabase/supabase-js';
import { decryptSecret } from './crypto.js';
import type { AiKeyMode, AiKeyPolicy } from './types.js';

export interface ResolvedAiKey {
  apiKey: string;
  source: 'PLATFORM' | 'USER_BYOK';
  effectivePolicy: AiKeyPolicy;
}

export interface EffectivePolicyInfo {
  effectivePolicy: AiKeyPolicy;
  policySource: 'USER_OVERRIDE' | 'PLAN' | 'GLOBAL';
  userMode: AiKeyMode;
  hasUserKey: boolean;
  keyLast4: string | null;
}

function normalizePolicy(raw?: string | null): AiKeyPolicy | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  if (upper === 'PLATFORM' || upper === 'PLATFORM_ONLY') return 'PLATFORM';
  if (upper === 'USER_BYOK' || upper === 'USER_ONLY') return 'USER_BYOK';
  if (upper === 'HYBRID') return 'HYBRID';
  return null;
}

function getPlatformApiKey(): string | null {
  const key =
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.API_KEY?.trim() ||
    process.env.VITE_GEMINI_API_KEY?.trim() ||
    '';
  return key || null;
}

export async function getEffectiveAiPolicyInfo(
  supabase: SupabaseClient,
  userId: string,
): Promise<EffectivePolicyInfo> {
  const { data: profile } = await supabase
    .from('profiles')
    .select('plan_id, ai_key_policy_override')
    .eq('id', userId)
    .maybeSingle();

  let effectivePolicy: AiKeyPolicy | null = normalizePolicy(
    (profile as { ai_key_policy_override?: string | null } | null)
      ?.ai_key_policy_override,
  );
  let policySource: 'USER_OVERRIDE' | 'PLAN' | 'GLOBAL' = 'USER_OVERRIDE';

  if (!effectivePolicy) {
    const planId = (profile as { plan_id?: string | null } | null)?.plan_id;
    if (planId) {
      const { data: plan } = await supabase
        .from('plans')
        .select('ai_key_policy')
        .eq('id', planId)
        .maybeSingle();
      const planPolicy = normalizePolicy(
        (plan as { ai_key_policy?: string | null } | null)?.ai_key_policy,
      );
      if (planPolicy) {
        effectivePolicy = planPolicy;
        policySource = 'PLAN';
      }
    }
  }

  if (!effectivePolicy) {
    effectivePolicy = normalizePolicy(process.env.AI_KEY_POLICY) || 'HYBRID';
    policySource = 'GLOBAL';
  }

  const { data: settings } = await supabase
    .from('user_ai_settings')
    .select('ai_key_mode, encrypted_gemini_key, key_last4')
    .eq('user_id', userId)
    .maybeSingle();

  const userMode: AiKeyMode =
    (settings as { ai_key_mode?: string } | null)?.ai_key_mode === 'USER_BYOK'
      ? 'USER_BYOK'
      : 'PLATFORM';
  const hasUserKey = Boolean(
    (settings as { encrypted_gemini_key?: string | null } | null)
      ?.encrypted_gemini_key,
  );
  const keyLast4 =
    (settings as { key_last4?: string | null } | null)?.key_last4 ?? null;

  return {
    effectivePolicy,
    policySource,
    userMode,
    hasUserKey,
    keyLast4,
  };
}

export async function resolveGeminiApiKey(
  supabase: SupabaseClient,
  userId: string,
): Promise<
  | { ok: true; data: ResolvedAiKey }
  | { ok: false; userMessage: string }
> {
  const info = await getEffectiveAiPolicyInfo(supabase, userId);

  const loadDecryptedUserKey = async (): Promise<string | null> => {
    const { data: settings } = await supabase
      .from('user_ai_settings')
      .select('encrypted_gemini_key')
      .eq('user_id', userId)
      .maybeSingle();

    const encrypted = (
      settings as { encrypted_gemini_key?: string | null } | null
    )?.encrypted_gemini_key;
    if (!encrypted) return null;

    try {
      return decryptSecret(encrypted);
    } catch {
      return null;
    }
  };

  if (info.effectivePolicy === 'USER_BYOK') {
    const userKey = await loadDecryptedUserKey();
    if (!userKey) {
      return {
        ok: false,
        userMessage:
          '🔑 Seu plano utiliza *chave própria do Gemini (BYOK)*.\n\nAcesse *Configurações → Canais (Telegram/WhatsApp)* no Finances AI e cadastre sua chave da API Gemini para começar a registrar mensagens por aqui.',
      };
    }
    return {
      ok: true,
      data: {
        apiKey: userKey,
        source: 'USER_BYOK',
        effectivePolicy: info.effectivePolicy,
      },
    };
  }

  if (info.effectivePolicy === 'PLATFORM') {
    const platformKey = getPlatformApiKey();
    if (!platformKey) {
      return {
        ok: false,
        userMessage:
          '⚠️ A chave de IA da plataforma não está configurada no servidor no momento. Avise o administrador.',
      };
    }
    return {
      ok: true,
      data: {
        apiKey: platformKey,
        source: 'PLATFORM',
        effectivePolicy: info.effectivePolicy,
      },
    };
  }

  // HYBRID: usa chave do usuário se selecionada/cadastrada; senão fallback para a chave da plataforma
  if (info.userMode === 'USER_BYOK' && info.hasUserKey) {
    const userKey = await loadDecryptedUserKey();
    if (userKey) {
      return {
        ok: true,
        data: {
          apiKey: userKey,
          source: 'USER_BYOK',
          effectivePolicy: info.effectivePolicy,
        },
      };
    }
  }

  const platformKey = getPlatformApiKey();
  if (platformKey) {
    return {
      ok: true,
      data: {
        apiKey: platformKey,
        source: 'PLATFORM',
        effectivePolicy: info.effectivePolicy,
      },
    };
  }

  // Se plataforma não tiver chave configurada, tenta chave do usuário mesmo se modo estava PLATFORM
  if (info.hasUserKey) {
    const userKey = await loadDecryptedUserKey();
    if (userKey) {
      return {
        ok: true,
        data: {
          apiKey: userKey,
          source: 'USER_BYOK',
          effectivePolicy: info.effectivePolicy,
        },
      };
    }
  }

  return {
    ok: false,
    userMessage:
      '🔑 Nenhuma chave de IA disponível no momento. Cadastre sua chave Gemini em *Configurações → Canais* no Finances AI.',
  };
}
