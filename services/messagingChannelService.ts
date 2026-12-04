import { supabase } from '../lib/supabaseClient';
import type { AiKeyPolicy } from '../types';

export type MessagingProvider = 'telegram' | 'whatsapp';

export interface MessagingChannel {
  id: string;
  userId: string;
  provider: MessagingProvider;
  externalChatId: string | null;
  externalUsername: string | null;
  linkingCode: string | null;
  linkingCodeExpiresAt: string | null;
  isActive: boolean;
  lastInteractionAt: string | null;
  createdAt: string;
}

export interface ChannelAiSettings {
  effectivePolicy: AiKeyPolicy;
  policySource: 'USER_OVERRIDE' | 'PLAN' | 'GLOBAL';
  userMode: 'PLATFORM' | 'USER_BYOK';
  hasUserKey: boolean;
  keyLast4: string | null;
  telegramBotUsername: string | null;
}

function mapChannelRow(row: any): MessagingChannel {
  return {
    id: row.id,
    userId: row.user_id,
    provider: row.provider,
    externalChatId: row.external_chat_id ?? null,
    externalUsername: row.external_username ?? null,
    linkingCode: row.linking_code ?? null,
    linkingCodeExpiresAt: row.linking_code_expires_at ?? null,
    isActive: Boolean(row.is_active),
    lastInteractionAt: row.last_interaction_at ?? null,
    createdAt: row.created_at,
  };
}

function generateSixDigitCode(): string {
  const randomValues = new Uint32Array(1);
  crypto.getRandomValues(randomValues);
  return String(100000 + (randomValues[0] % 900000));
}

async function getAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error('Sessão expirada. Faça login novamente.');
  }
  return token;
}

export const messagingChannelService = {
  async listChannels(userId: string): Promise<MessagingChannel[]> {
    const { data, error } = await supabase
      .from('messaging_channels')
      .select(
        'id, user_id, provider, external_chat_id, external_username, linking_code, linking_code_expires_at, is_active, last_interaction_at, created_at',
      )
      .eq('user_id', userId);

    if (error) {
      throw new Error(error.message);
    }

    return (data || []).map(mapChannelRow);
  },

  async generateLinkingCode(
    userId: string,
    provider: MessagingProvider,
  ): Promise<MessagingChannel> {
    const code = generateSixDigitCode();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const nowIso = new Date().toISOString();

    const { data, error } = await supabase
      .from('messaging_channels')
      .upsert(
        {
          user_id: userId,
          provider,
          linking_code: code,
          linking_code_expires_at: expiresAt,
          updated_at: nowIso,
        },
        { onConflict: 'user_id,provider' },
      )
      .select(
        'id, user_id, provider, external_chat_id, external_username, linking_code, linking_code_expires_at, is_active, last_interaction_at, created_at',
      )
      .single();

    if (error) {
      throw new Error(error.message);
    }

    return mapChannelRow(data);
  },

  async disconnectChannel(
    userId: string,
    provider: MessagingProvider,
  ): Promise<void> {
    const { error } = await supabase
      .from('messaging_channels')
      .update({
        external_chat_id: null,
        external_username: null,
        linking_code: null,
        linking_code_expires_at: null,
        is_active: false,
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId)
      .eq('provider', provider);

    if (error) {
      throw new Error(error.message);
    }
  },

  async getAiSettings(): Promise<ChannelAiSettings> {
    const token = await getAccessToken();
    const res = await fetch('/api/channel-settings', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    const json = await res.json();
    if (!res.ok) {
      throw new Error(json?.error || 'Não foi possível carregar configurações de IA.');
    }

    return json as ChannelAiSettings;
  },

  async saveAiSettings(payload: {
    aiKeyMode?: 'PLATFORM' | 'USER_BYOK';
    geminiApiKey?: string;
    removeKey?: boolean;
  }): Promise<ChannelAiSettings> {
    const token = await getAccessToken();
    const res = await fetch('/api/channel-settings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });

    const json = await res.json();
    if (!res.ok) {
      throw new Error(json?.error || 'Não foi possível salvar configurações de IA.');
    }

    return json as ChannelAiSettings;
  },
};
