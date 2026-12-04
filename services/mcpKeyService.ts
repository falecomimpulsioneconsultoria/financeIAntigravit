import { supabase } from '../lib/supabaseClient';

export interface McpApiKey {
  id: string;
  userId: string;
  name: string;
  keyPrefix: string;
  isActive: boolean;
  lastUsedAt?: string | null;
  createdAt: string;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

function generatePlaintextKey(): string {
  const randomBytes = new Uint8Array(32);
  crypto.getRandomValues(randomBytes);
  return `finai_u_${bytesToBase64Url(randomBytes)}`;
}

function mapKeyRow(row: any): McpApiKey {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    keyPrefix: row.key_prefix,
    isActive: Boolean(row.is_active),
    lastUsedAt: row.last_used_at ?? null,
    createdAt: row.created_at,
  };
}

export const mcpKeyService = {
  async listKeys(userId: string): Promise<McpApiKey[]> {
    const { data, error } = await supabase
      .from('mcp_api_keys')
      .select('id, user_id, name, key_prefix, is_active, last_used_at, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(error.message);
    }

    return (data || []).map(mapKeyRow);
  },

  async createKey(
    userId: string,
    name: string,
  ): Promise<{ key: McpApiKey; plaintextKey: string }> {
    const trimmedName = name.trim() || 'Chave MCP';
    const plaintextKey = generatePlaintextKey();
    const keyHash = await sha256Hex(plaintextKey);
    const keyPrefix = `${plaintextKey.slice(0, 16)}...`;

    const { data, error } = await supabase
      .from('mcp_api_keys')
      .insert([
        {
          user_id: userId,
          name: trimmedName,
          key_prefix: keyPrefix,
          key_hash: keyHash,
          is_active: true,
        },
      ])
      .select('id, user_id, name, key_prefix, is_active, last_used_at, created_at')
      .single();

    if (error) {
      throw new Error(error.message);
    }

    return {
      key: mapKeyRow(data),
      plaintextKey,
    };
  },

  async revokeKey(userId: string, keyId: string): Promise<void> {
    const { error } = await supabase
      .from('mcp_api_keys')
      .update({ is_active: false })
      .eq('id', keyId)
      .eq('user_id', userId);

    if (error) {
      throw new Error(error.message);
    }
  },

  async deleteKey(userId: string, keyId: string): Promise<void> {
    const { error } = await supabase
      .from('mcp_api_keys')
      .delete()
      .eq('id', keyId)
      .eq('user_id', userId);

    if (error) {
      throw new Error(error.message);
    }
  },
};
