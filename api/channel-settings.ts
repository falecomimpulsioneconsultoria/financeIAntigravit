import { getEffectiveAiPolicyInfo } from './lib/channels/aiKeyResolver.js';
import { encryptSecret } from './lib/channels/crypto.js';
import { getServiceSupabase } from './lib/channels/supabaseAdmin.js';
import { buildCorsHeaders, checkRateLimit } from './lib/security.js';

function getCorsHeaders(request: Request): Record<string, string> {
  return buildCorsHeaders(
    request,
    'GET, POST, OPTIONS',
    'Content-Type, Authorization',
  );
}

function jsonResponse(request: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...getCorsHeaders(request),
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
      response: jsonResponse(request, { error: 'Token de autenticação ausente.' }, 401),
    };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return {
      ok: false,
      response: jsonResponse(request, { error: 'Token de autenticação inválido.' }, 401),
    };
  }

  const supabase = getServiceSupabase();
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user?.id) {
    return {
      ok: false,
      response: jsonResponse(request, { error: 'Sessão inválida ou expirada.' }, 401),
    };
  }

  const { data: profile, error: profError } = await supabase
    .from('profiles')
    .select('id, is_active, payment_status')
    .eq('id', data.user.id)
    .maybeSingle();

  const profileRow = profile as {
    id: string;
    is_active?: boolean | null;
    payment_status?: string | null;
  } | null;

  if (
    profError ||
    !profileRow ||
    profileRow.is_active === false ||
    profileRow.payment_status === 'SUSPENDED'
  ) {
    return {
      ok: false,
      response: jsonResponse(request, { error: 'Conta desativada ou suspensa.' }, 403),
    };
  }

  return { ok: true, userId: data.user.id };
}

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, { status: 204, headers: getCorsHeaders(request) });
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

    return jsonResponse(request, {
      ...policyInfo,
      telegramBotUsername: botUsername,
    });
  } catch (err) {
    console.error(
      '[api/channel-settings][GET]',
      err instanceof Error ? err.message : err,
    );
    return jsonResponse(
      request,
      { error: 'Erro ao consultar configurações de IA.' },
      500,
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const auth = await authenticateRequest(request);
    if ('response' in auth) return auth.response;

    const rl = checkRateLimit(`ch-settings:${auth.userId}`, 30, 60_000);
    if (!rl.allowed) {
      return jsonResponse(
        request,
        { error: 'Muitas requisições. Aguarde alguns instantes e tente novamente.' },
        429,
      );
    }

    const body = (await request.json()) as {
      aiKeyMode?: 'PLATFORM' | 'USER_BYOK';
      geminiApiKey?: string;
      removeKey?: boolean;
    };

    const supabase = getServiceSupabase();
    const currentPolicyInfo = await getEffectiveAiPolicyInfo(supabase, auth.userId);
    const hasSubmittedKey =
      typeof body.geminiApiKey === 'string' && Boolean(body.geminiApiKey.trim());

    if (
      currentPolicyInfo.effectivePolicy === 'PLATFORM' &&
      (body.aiKeyMode === 'USER_BYOK' || hasSubmittedKey)
    ) {
      return jsonResponse(
        request,
        { error: 'Seu plano utiliza exclusivamente a chave de IA da plataforma.' },
        403,
      );
    }

    if (
      currentPolicyInfo.effectivePolicy === 'USER_BYOK' &&
      body.aiKeyMode === 'PLATFORM'
    ) {
      return jsonResponse(
        request,
        { error: 'Seu plano exige o uso de chave própria do Gemini (BYOK).' },
        400,
      );
    }

    const nowIso = new Date().toISOString();

    const { data: existing } = await supabase
      .from('user_ai_settings')
      .select('ai_key_mode, encrypted_gemini_key, key_last4')
      .eq('user_id', auth.userId)
      .maybeSingle();

    let nextMode: 'PLATFORM' | 'USER_BYOK' =
      currentPolicyInfo.effectivePolicy === 'USER_BYOK'
        ? 'USER_BYOK'
        : currentPolicyInfo.effectivePolicy === 'PLATFORM'
          ? 'PLATFORM'
          : body.aiKeyMode === 'USER_BYOK'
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
      if (!body.aiKeyMode && currentPolicyInfo.effectivePolicy !== 'USER_BYOK') {
        nextMode = 'PLATFORM';
      }
    } else if (hasSubmittedKey) {
      const cleanedKey = body.geminiApiKey!.trim();
      if (cleanedKey.length < 20) {
        return jsonResponse(
          request,
          { error: 'A chave da API Gemini informada parece curta demais.' },
          400,
        );
      }
      nextEncrypted = encryptSecret(cleanedKey);
      nextLast4 = cleanedKey.slice(-4);
      if (!body.aiKeyMode && currentPolicyInfo.effectivePolicy !== 'PLATFORM') {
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
      console.error('[api/channel-settings][UPSERT]', upsertError.message);
      return jsonResponse(
        request,
        { error: 'Erro interno ao salvar configurações de IA.' },
        500,
      );
    }

    const updatedInfo = await getEffectiveAiPolicyInfo(supabase, auth.userId);
    return jsonResponse(request, { ok: true, ...updatedInfo });
  } catch (err) {
    console.error(
      '[api/channel-settings][POST]',
      err instanceof Error ? err.message : err,
    );
    return jsonResponse(
      request,
      { error: 'Erro ao salvar configurações de IA.' },
      500,
    );
  }
}
