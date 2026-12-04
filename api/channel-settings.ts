import { getEffectiveAiPolicyInfo } from './lib/channels/aiKeyResolver.js';
import { encryptSecret } from './lib/channels/crypto.js';
import { getServiceSupabase } from './lib/channels/supabaseAdmin.js';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...CORS_HEADERS,
    },
  });
}

async function authenticateRequest(
  request: Request,
): Promise<{ ok: true; userId: string } | { ok: false; response: Response }> {
  const authHeader = request.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Token de autenticação ausente.' }, 401),
    };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Token de autenticação inválido.' }, 401),
    };
  }

  const supabase = getServiceSupabase();
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user?.id) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Sessão inválida ou expirada.' }, 401),
    };
  }

  return { ok: true, userId: data.user.id };
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

let cachedTelegramBotUsername: string | null | undefined = undefined;

async function resolveTelegramBotUsername(): Promise<string | null> {
  const fromEnv =
    process.env.TELEGRAM_BOT_USERNAME?.trim() ||
    process.env.VITE_TELEGRAM_BOT_USERNAME?.trim() ||
    '';
  if (fromEnv) return fromEnv.replace(/^@/, '');

  if (cachedTelegramBotUsername !== undefined) {
    return cachedTelegramBotUsername;
  }

  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) {
    cachedTelegramBotUsername = null;
    return null;
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getMe`);
    if (res.ok) {
      const json = (await res.json()) as {
        ok?: boolean;
        result?: { username?: string };
      };
      if (json.ok && json.result?.username) {
        cachedTelegramBotUsername = json.result.username.replace(/^@/, '');
        return cachedTelegramBotUsername;
      }
    }
  } catch {
    // fallback silently
  }

  return null;
}

export async function GET(request: Request): Promise<Response> {
  try {
    const auth = await authenticateRequest(request);
    if ('response' in auth) return auth.response;

    const supabase = getServiceSupabase();
    const [policyInfo, botUsername] = await Promise.all([
      getEffectiveAiPolicyInfo(supabase, auth.userId),
      resolveTelegramBotUsername(),
    ]);

    return jsonResponse({
      ...policyInfo,
      telegramBotUsername: botUsername,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Erro ao consultar configurações de IA.';
    return jsonResponse({ error: message }, 500);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const auth = await authenticateRequest(request);
    if ('response' in auth) return auth.response;

    const body = (await request.json()) as {
      aiKeyMode?: 'PLATFORM' | 'USER_BYOK';
      geminiApiKey?: string;
      removeKey?: boolean;
    };

    const supabase = getServiceSupabase();
    const nowIso = new Date().toISOString();

    const { data: existing } = await supabase
      .from('user_ai_settings')
      .select('ai_key_mode, encrypted_gemini_key, key_last4')
      .eq('user_id', auth.userId)
      .maybeSingle();

    let nextMode: 'PLATFORM' | 'USER_BYOK' =
      body.aiKeyMode === 'USER_BYOK'
        ? 'USER_BYOK'
        : body.aiKeyMode === 'PLATFORM'
          ? 'PLATFORM'
          : (existing?.ai_key_mode as 'PLATFORM' | 'USER_BYOK') || 'PLATFORM';

    let nextEncrypted: string | null =
      (existing?.encrypted_gemini_key as string | null) ?? null;
    let nextLast4: string | null = (existing?.key_last4 as string | null) ?? null;

    if (body.removeKey) {
      nextEncrypted = null;
      nextLast4 = null;
      if (!body.aiKeyMode) {
        nextMode = 'PLATFORM';
      }
    } else if (typeof body.geminiApiKey === 'string' && body.geminiApiKey.trim()) {
      const cleanedKey = body.geminiApiKey.trim();
      if (cleanedKey.length < 20) {
        return jsonResponse(
          { error: 'A chave da API Gemini informada parece curta demais.' },
          400,
        );
      }
      nextEncrypted = encryptSecret(cleanedKey);
      nextLast4 = cleanedKey.slice(-4);
      if (!body.aiKeyMode) {
        nextMode = 'USER_BYOK';
      }
    }

    const { error: upsertError } = await supabase.from('user_ai_settings').upsert(
      {
        user_id: auth.userId,
        ai_key_mode: nextMode,
        encrypted_gemini_key: nextEncrypted,
        key_last4: nextLast4,
        updated_at: nowIso,
      },
      { onConflict: 'user_id' },
    );

    if (upsertError) {
      return jsonResponse({ error: upsertError.message }, 500);
    }

    const updatedInfo = await getEffectiveAiPolicyInfo(supabase, auth.userId);
    return jsonResponse({ ok: true, ...updatedInfo });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Erro ao salvar configurações de IA.';
    return jsonResponse({ error: message }, 500);
  }
}
