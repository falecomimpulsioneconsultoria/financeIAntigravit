import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { timingSafeEqualStr } from './security.js';

const ALGORITHM = 'aes-256-gcm';
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const HKDF_INFO = 'finances-ai:mcp-oauth:v1';

export const OAUTH_PREFIX = {
  CLIENT_ID: 'finai_cid_',
  AUTH_REQ: 'finai_areq_',
  AUTH_CODE: 'finai_ac_',
  ACCESS_TOKEN: 'finai_oat_',
  REFRESH_TOKEN: 'finai_ort_',
} as const;

export interface RegisteredClientPayload {
  t: 'cid';
  n: string;
  r: string[];
  am: string;
  iat: number;
}

export interface AuthRequestPayload {
  t: 'areq';
  cid: string;
  cname: string;
  ru: string;
  cc: string;
  st: string;
  res: string;
  sc: string;
  exp: number;
}

export interface AuthCodePayload {
  t: 'ac';
  kh: string;
  cid: string;
  ru: string;
  cc: string;
  res: string;
  sc: string;
  jti: string;
  exp: number;
}

export interface AccessTokenPayload {
  t: 'at';
  kh: string;
  aud: string;
  sc: string;
  exp: number;
}

export interface RefreshTokenPayload {
  t: 'rt';
  kh: string;
  cid: string;
  aud: string;
  sc: string;
  exp: number;
}

type AnyOAuthPayload =
  | RegisteredClientPayload
  | AuthRequestPayload
  | AuthCodePayload
  | AccessTokenPayload
  | RefreshTokenPayload;

const consumedAuthCodes = new Map<string, number>();

function cleanupConsumedCodes(now: number): void {
  if (consumedAuthCodes.size <= 500) return;
  for (const [jti, exp] of consumedAuthCodes.entries()) {
    if (exp <= now) {
      consumedAuthCodes.delete(jti);
    }
  }
}

export function consumeAuthCodeOnce(jti: string, exp: number): boolean {
  const now = Date.now();
  cleanupConsumedCodes(now);
  const existingExp = consumedAuthCodes.get(jti);
  if (existingExp && existingExp > now) {
    return false;
  }
  consumedAuthCodes.set(jti, exp);
  return true;
}

function getOAuthMasterSecret(): string {
  const secret =
    process.env.MCP_OAUTH_SECRET?.trim() ||
    process.env.AI_KEY_ENCRYPTION_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    '';

  if (!secret || secret.length < 16) {
    throw new Error(
      'Segredo criptográfico indisponível na Vercel (configure SUPABASE_SERVICE_ROLE_KEY ou MCP_OAUTH_SECRET).',
    );
  }
  return secret;
}

function deriveAesKey(secret: string, salt: Buffer): Buffer {
  const derived = crypto.hkdfSync(
    'sha256',
    Buffer.from(secret, 'utf8'),
    salt,
    Buffer.from(HKDF_INFO, 'utf8'),
    32,
  );
  return Buffer.from(derived);
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function sha256Base64Url(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('base64url');
}

export function deriveClientSecret(clientId: string): string {
  const master = getOAuthMasterSecret();
  return crypto
    .createHmac('sha256', master)
    .update(`mcp-client-secret:${clientId}`, 'utf8')
    .digest('base64url');
}

export function encryptOAuthToken<T extends AnyOAuthPayload>(
  prefix: string,
  payload: T,
): string {
  const secret = getOAuthMasterSecret();
  const salt = crypto.randomBytes(SALT_LENGTH);
  const key = deriveAesKey(secret, salt);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });

  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  const packed = Buffer.concat([salt, iv, authTag, encrypted]).toString('base64url');
  return `${prefix}${packed}`;
}

export function decryptOAuthToken<T extends AnyOAuthPayload>(
  token: string,
  expectedPrefix: string,
  expectedType: T['t'],
): T | null {
  try {
    if (!token.startsWith(expectedPrefix)) return null;
    const raw = Buffer.from(token.slice(expectedPrefix.length), 'base64url');
    const minLen = SALT_LENGTH + IV_LENGTH + AUTH_TAG_LENGTH + 2;
    if (raw.length < minLen) return null;

    const salt = raw.subarray(0, SALT_LENGTH);
    const iv = raw.subarray(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
    const authTag = raw.subarray(
      SALT_LENGTH + IV_LENGTH,
      SALT_LENGTH + IV_LENGTH + AUTH_TAG_LENGTH,
    );
    const ciphertext = raw.subarray(SALT_LENGTH + IV_LENGTH + AUTH_TAG_LENGTH);

    const secret = getOAuthMasterSecret();
    const key = deriveAesKey(secret, salt);
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_LENGTH,
    });
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');

    const parsed = JSON.parse(decrypted) as T;
    if (!parsed || parsed.t !== expectedType) return null;

    if ('exp' in parsed && typeof parsed.exp === 'number') {
      if (Date.now() >= parsed.exp) return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export function verifyPkceS256(
  codeVerifier: string,
  expectedChallenge: string,
): boolean {
  if (!codeVerifier || codeVerifier.length < 43 || codeVerifier.length > 128) {
    return false;
  }
  if (!/^[A-Za-z0-9\-._~]+$/.test(codeVerifier)) {
    return false;
  }
  const computed = sha256Base64Url(codeVerifier);
  return timingSafeEqualStr(computed, expectedChallenge);
}

export function getPublicBaseUrl(request: Request): string {
  const parsed = new URL(request.url);
  const rawHost =
    request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    request.headers.get('host')?.trim() ||
    parsed.host;

  const safeHost = /^[a-zA-Z0-9.-]+(?::\d+)?$/.test(rawHost)
    ? rawHost
    : parsed.host;

  const isLocal =
    safeHost.startsWith('localhost') || safeHost.startsWith('127.0.0.1');
  const forwardedProto = request.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim();
  const proto =
    forwardedProto === 'http' && isLocal
      ? 'http'
      : isLocal && parsed.protocol === 'http:'
        ? 'http'
        : 'https';

  return `${proto}://${safeHost}`;
}

export function normalizeResourceUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

export function isAcceptedResource(
  resource: string | null | undefined,
  baseUrl: string,
): boolean {
  if (!resource) return true;
  const norm = normalizeResourceUrl(resource);
  const expectedMcp = normalizeResourceUrl(`${baseUrl}/mcp`);
  const expectedRoot = normalizeResourceUrl(baseUrl);
  return norm === expectedMcp || norm === expectedRoot;
}

export function buildWwwAuthenticateHeader(
  request: Request,
  errorCode?: 'invalid_token' | 'invalid_request',
): string {
  const baseUrl = getPublicBaseUrl(request);
  const parts = [`Bearer realm="Finances AI MCP"`];
  if (errorCode) {
    parts.push(`error="${errorCode}"`);
  }
  parts.push(
    `resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`,
  );
  return parts.join(', ');
}

export function isValidRedirectUriFormat(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.hash) return false;
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

const TRUSTED_MANUAL_CALLBACK_HOSTS = [
  'chatgpt.com',
  'openai.com',
  'claude.ai',
  'anthropic.com',
];

function isTrustedCallbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === '127.0.0.1') return true;
  return TRUSTED_MANUAL_CALLBACK_HOSTS.some(
    (domain) => lower === domain || lower.endsWith(`.${domain}`),
  );
}

export function validateClientAndRedirect(
  clientId: string,
  redirectUri: string,
): { ok: true; clientName: string; authMethod: string } | { ok: false; error: string } {
  if (!clientId || !redirectUri) {
    return { ok: false, error: 'Parâmetros client_id e redirect_uri são obrigatórios.' };
  }

  if (!isValidRedirectUriFormat(redirectUri)) {
    return {
      ok: false,
      error: 'redirect_uri inválido. Deve utilizar HTTPS (ou localhost para desenvolvimento).',
    };
  }

  if (clientId.startsWith(OAUTH_PREFIX.CLIENT_ID)) {
    const reg = decryptOAuthToken<RegisteredClientPayload>(
      clientId,
      OAUTH_PREFIX.CLIENT_ID,
      'cid',
    );
    if (!reg) {
      return { ok: false, error: 'client_id inválido ou corrompido.' };
    }
    if (!reg.r.includes(redirectUri)) {
      return {
        ok: false,
        error: 'redirect_uri não corresponde ao endereço registrado para este cliente OAuth.',
      };
    }
    return { ok: true, clientName: reg.n || 'Cliente MCP', authMethod: reg.am || 'none' };
  }

  // Client ID Metadata Document (CIMD - URL https://...) ou Client ID manual para hosts confiáveis
  try {
    if (clientId.startsWith('https://')) {
      const cidUrl = new URL(clientId);
      const redirUrl = new URL(redirectUri);
      if (
        cidUrl.origin === redirUrl.origin ||
        isTrustedCallbackHost(redirUrl.hostname)
      ) {
        return {
          ok: true,
          clientName: cidUrl.hostname,
          authMethod: 'none',
        };
      }
    }
  } catch {
    // fallback below
  }

  const redirHost = new URL(redirectUri).hostname;
  if (isTrustedCallbackHost(redirHost)) {
    const friendly = redirHost.includes('chatgpt') || redirHost.includes('openai')
      ? 'ChatGPT'
      : redirHost.includes('claude') || redirHost.includes('anthropic')
        ? 'Claude'
        : redirHost;
    return { ok: true, clientName: friendly, authMethod: 'none' };
  }

  return {
    ok: false,
    error:
      'client_id não reconhecido para este redirect_uri. Utilize Dynamic Client Registration (/oauth/register).',
  };
}

export type KeyResolutionResult =
  | {
      ok: true;
      keyId: string;
      keyHash: string;
      effectiveUserId: string;
      userEmail?: string;
    }
  | {
      ok: false;
      status: number;
      code: number;
      message: string;
    };

export async function validateActiveMcpKeyHash(
  serviceClient: SupabaseClient,
  keyHash: string,
  touchLastUsed: boolean,
): Promise<KeyResolutionResult> {
  const { data: keyRow, error: keyErr } = await serviceClient
    .from('mcp_api_keys')
    .select('id, user_id, is_active')
    .eq('key_hash', keyHash)
    .eq('is_active', true)
    .maybeSingle();

  if (keyErr) {
    console.error('[mcp-auth][KEY_LOOKUP]', keyErr.message);
    return {
      ok: false,
      status: 500,
      code: -32603,
      message: 'Erro interno ao validar chave MCP.',
    };
  }

  if (!keyRow) {
    return {
      ok: false,
      status: 401,
      code: -32001,
      message:
        'Chave MCP inválida ou revogada. Gere uma nova chave em Configurações → Conectar IA (MCP).',
    };
  }

  const typedKey = keyRow as { id: string; user_id: string; is_active: boolean };

  const { data: profile, error: profErr } = await serviceClient
    .from('profiles')
    .select('id, email, is_active, owner_id, role, permissions, payment_status')
    .eq('id', typedKey.user_id)
    .maybeSingle();

  if (profErr || !profile) {
    return {
      ok: false,
      status: 403,
      code: -32002,
      message: 'Usuário vinculado à chave MCP não encontrado.',
    };
  }

  const profileRow = profile as {
    id: string;
    email?: string | null;
    is_active?: boolean | null;
    owner_id?: string | null;
    role?: string | null;
    permissions?: Record<string, unknown> | null;
    payment_status?: string | null;
  };

  if (
    profileRow.is_active === false ||
    profileRow.payment_status === 'SUSPENDED'
  ) {
    return {
      ok: false,
      status: 403,
      code: -32002,
      message:
        'Conta desativada ou suspensa. Regularize o acesso para utilizar o servidor MCP.',
    };
  }

  if (profileRow.owner_id) {
    if (profileRow.permissions?.manageTransactions !== true) {
      return {
        ok: false,
        status: 403,
        code: -32002,
        message:
          'Seu perfil de equipe não possui permissão para operar o servidor MCP.',
      };
    }

    const { data: ownerProfile } = await serviceClient
      .from('profiles')
      .select('id, is_active, payment_status')
      .eq('id', profileRow.owner_id)
      .maybeSingle();

    const ownerRow = ownerProfile as {
      id: string;
      is_active?: boolean | null;
      payment_status?: string | null;
    } | null;

    if (
      !ownerRow ||
      ownerRow.is_active === false ||
      ownerRow.payment_status === 'SUSPENDED'
    ) {
      return {
        ok: false,
        status: 403,
        code: -32002,
        message: 'A conta principal vinculada está desativada ou suspensa.',
      };
    }
  }

  if (touchLastUsed) {
    try {
      await serviceClient
        .from('mcp_api_keys')
        .update({ last_used_at: new Date().toISOString() })
        .eq('id', typedKey.id);
    } catch (updateErr) {
      console.error(
        '[mcp-auth][LAST_USED]',
        updateErr instanceof Error ? updateErr.message : updateErr,
      );
    }
  }

  return {
    ok: true,
    keyId: typedKey.id,
    keyHash,
    effectiveUserId: profileRow.owner_id || profileRow.id,
    userEmail: profileRow.email || undefined,
  };
}
