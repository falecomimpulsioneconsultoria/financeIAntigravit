import crypto from 'node:crypto';
import { getServiceSupabase } from './lib/channels/supabaseAdmin.js';
import {
  checkRateLimit,
  getClientIp,
  timingSafeEqualStr,
} from './lib/security.js';
import {
  type AccessTokenPayload,
  type AuthCodePayload,
  type AuthRequestPayload,
  type RefreshTokenPayload,
  type RegisteredClientPayload,
  OAUTH_PREFIX,
  consumeAuthCodeOnce,
  decryptOAuthToken,
  deriveClientSecret,
  encryptOAuthToken,
  getPublicBaseUrl,
  isAcceptedResource,
  isValidRedirectUriFormat,
  sha256Hex,
  validateActiveMcpKeyHash,
  validateClientAndRedirect,
  verifyPkceS256,
} from './lib/mcpOAuth.js';

const ACCESS_TOKEN_TTL_SEC = 8 * 60 * 60; // 8 horas
const REFRESH_TOKEN_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 dias
const AUTH_REQ_TTL_MS = 15 * 60 * 1000; // 15 minutos
const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutos

type OAuthEndpoint =
  | 'protected-resource'
  | 'authorization-server'
  | 'register'
  | 'authorize'
  | 'token'
  | null;

const OPEN_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, Accept, Mcp-Protocol-Version',
};

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...OPEN_CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function oauthError(
  error: string,
  description: string,
  status = 400,
): Response {
  return jsonResponse(
    {
      error,
      error_description: description,
    },
    status,
    {
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
    },
  );
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
    },
  });
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveEndpoint(url: URL): OAuthEndpoint {
  const qp = url.searchParams.get('endpoint');
  if (
    qp === 'protected-resource' ||
    qp === 'authorization-server' ||
    qp === 'register' ||
    qp === 'authorize' ||
    qp === 'token'
  ) {
    return qp;
  }

  const path = url.pathname.replace(/\/+$/, '');
  if (path.startsWith('/.well-known/oauth-protected-resource')) {
    return 'protected-resource';
  }
  if (
    path.startsWith('/.well-known/oauth-authorization-server') ||
    path.startsWith('/.well-known/openid-configuration')
  ) {
    return 'authorization-server';
  }
  if (path === '/oauth/register') return 'register';
  if (path === '/oauth/authorize') return 'authorize';
  if (path === '/oauth/token') return 'token';
  return null;
}

async function parseRequestParams(
  request: Request,
): Promise<Record<string, string>> {
  const contentType = (request.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const data = (await request.json()) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  }

  const text = await request.text();
  const params = new URLSearchParams(text);
  const out: Record<string, string> = {};
  for (const [k, v] of params.entries()) {
    out[k] = v;
  }
  return out;
}

function extractBasicClientCredentials(
  request: Request,
): { clientId?: string; clientSecret?: string } {
  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Basic ')) return {};
  try {
    const decoded = Buffer.from(auth.slice(6).trim(), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep === -1) return {};
    return {
      clientId: decodeURIComponent(decoded.slice(0, sep)),
      clientSecret: decodeURIComponent(decoded.slice(sep + 1)),
    };
  } catch {
    return {};
  }
}

function handleProtectedResourceMetadata(request: Request): Response {
  const baseUrl = getPublicBaseUrl(request);
  return jsonResponse({
    resource: `${baseUrl}/mcp`,
    authorization_servers: [baseUrl],
    scopes_supported: ['mcp:full'],
    bearer_methods_supported: ['header'],
    resource_name: 'Finances AI MCP',
    resource_documentation: baseUrl,
  });
}

function handleAuthorizationServerMetadata(request: Request): Response {
  const baseUrl = getPublicBaseUrl(request);
  return jsonResponse({
    issuer: baseUrl,
    authorization_endpoint: `${baseUrl}/oauth/authorize`,
    token_endpoint: `${baseUrl}/oauth/token`,
    registration_endpoint: `${baseUrl}/oauth/register`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: [
      'none',
      'client_secret_post',
      'client_secret_basic',
    ],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: ['mcp:full'],
    client_id_metadata_document_supported: true,
  });
}

async function handleDynamicClientRegistration(
  request: Request,
): Promise<Response> {
  const rl = checkRateLimit(`oauth-reg:${getClientIp(request)}`, 30, 60_000);
  if (!rl.allowed) {
    return oauthError(
      'temporarily_unavailable',
      'Muitas tentativas de registro. Aguarde alguns instantes.',
      429,
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return oauthError('invalid_client_metadata', 'JSON inválido no corpo da requisição.');
  }

  const rawRedirects = body?.redirect_uris;
  if (
    !Array.isArray(rawRedirects) ||
    rawRedirects.length === 0 ||
    rawRedirects.length > 10
  ) {
    return oauthError(
      'invalid_redirect_uri',
      'Informe entre 1 e 10 URLs em redirect_uris.',
    );
  }

  const redirectUris: string[] = [];
  for (const item of rawRedirects) {
    if (typeof item !== 'string' || !isValidRedirectUriFormat(item)) {
      return oauthError(
        'invalid_redirect_uri',
        'Todos os redirect_uris devem utilizar HTTPS (ou http://localhost em desenvolvimento) sem fragmentos.',
      );
    }
    redirectUris.push(item);
  }

  const clientName =
    typeof body.client_name === 'string' && body.client_name.trim()
      ? body.client_name.trim().slice(0, 80)
      : 'Assistente IA (MCP)';

  const requestedAuthMethod =
    typeof body.token_endpoint_auth_method === 'string'
      ? body.token_endpoint_auth_method
      : 'none';

  const authMethod =
    requestedAuthMethod === 'client_secret_post' ||
    requestedAuthMethod === 'client_secret_basic'
      ? requestedAuthMethod
      : 'none';

  const issuedAt = Math.floor(Date.now() / 1000);
  const payload: RegisteredClientPayload = {
    t: 'cid',
    n: clientName,
    r: redirectUris,
    am: authMethod,
    iat: issuedAt,
  };

  const clientId = encryptOAuthToken(OAUTH_PREFIX.CLIENT_ID, payload);

  const responsePayload: Record<string, unknown> = {
    client_id: clientId,
    client_id_issued_at: issuedAt,
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: authMethod,
  };

  if (authMethod !== 'none') {
    responsePayload.client_secret = deriveClientSecret(clientId);
    responsePayload.client_secret_expires_at = 0;
  }

  return jsonResponse(responsePayload, 201, {
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
  });
}

function renderErrorPage(title: string, message: string): Response {
  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)} — Finances AI</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f8fafc; color: #0f172a; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; }
    .card { max-width: 440px; width: 100%; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px; box-shadow: 0 10px 25px -5px rgba(15, 23, 42, 0.06); }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; background: #fef2f2; color: #b91c1c; font-size: 12px; font-weight: 600; margin-bottom: 12px; }
    h1 { font-size: 18px; margin: 0 0 8px; }
    p { font-size: 14px; color: #475569; line-height: 1.5; margin: 0; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">Erro de Autorização OAuth</span>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </div>
</body>
</html>`;
  return htmlResponse(html, 400);
}

function handleAuthorizeGet(request: Request, url: URL): Response {
  const baseUrl = getPublicBaseUrl(request);
  const responseType = url.searchParams.get('response_type') || '';
  const clientId = url.searchParams.get('client_id') || '';
  const redirectUri = url.searchParams.get('redirect_uri') || '';
  const codeChallenge = url.searchParams.get('code_challenge') || '';
  const codeChallengeMethod =
    url.searchParams.get('code_challenge_method') || '';
  const state = url.searchParams.get('state') || '';
  const scope = url.searchParams.get('scope') || 'mcp:full';
  const resource = url.searchParams.get('resource') || `${baseUrl}/mcp`;

  const clientCheck = validateClientAndRedirect(clientId, redirectUri);
  if ('error' in clientCheck) {
    return renderErrorPage('Cliente OAuth inválido', clientCheck.error);
  }

  if (responseType !== 'code') {
    return renderErrorPage(
      'Tipo de resposta não suportado',
      'Este servidor OAuth 2.1 exige response_type=code.',
    );
  }

  if (!codeChallenge || codeChallengeMethod !== 'S256') {
    return renderErrorPage(
      'PKCE obrigatório',
      'Este servidor OAuth 2.1 exige code_challenge com método S256.',
    );
  }

  if (!isAcceptedResource(resource, baseUrl)) {
    return renderErrorPage(
      'Recurso inválido',
      'O parâmetro resource solicitado não corresponde a este servidor MCP.',
    );
  }

  const authReqToken = encryptOAuthToken<AuthRequestPayload>(
    OAUTH_PREFIX.AUTH_REQ,
    {
      t: 'areq',
      cid: clientId,
      cname: clientCheck.clientName,
      ru: redirectUri,
      cc: codeChallenge,
      st: state,
      res: `${baseUrl}/mcp`,
      sc: scope || 'mcp:full',
      exp: Date.now() + AUTH_REQ_TTL_MS,
    },
  );

  const cancelUrl = new URL(redirectUri);
  cancelUrl.searchParams.set('error', 'access_denied');
  cancelUrl.searchParams.set(
    'error_description',
    'Autorização cancelada pelo usuário.',
  );
  if (state) cancelUrl.searchParams.set('state', state);

  const callbackHost = new URL(redirectUri).hostname;

  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Conectar IA (MCP) — Finances AI</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f1f5f9; color: #0f172a; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; }
    .card { max-width: 460px; width: 100%; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 18px; padding: 28px; box-shadow: 0 12px 30px -8px rgba(15, 23, 42, 0.08); }
    .brand { display: flex; align-items: center; gap: 10px; margin-bottom: 18px; }
    .brand-icon { width: 38px; height: 38px; border-radius: 10px; background: #2563eb; color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 16px; }
    .brand-title { font-weight: 700; font-size: 16px; color: #0f172a; }
    .brand-sub { font-size: 12px; color: #64748b; }
    h1 { font-size: 19px; margin: 0 0 8px; line-height: 1.3; }
    .desc { font-size: 13.5px; color: #475569; line-height: 1.5; margin: 0 0 16px; }
    .client-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px 14px; margin-bottom: 18px; font-size: 12.5px; color: #334155; }
    .client-box strong { color: #0f172a; }
    .steps { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 12px; padding: 12px 14px; margin-bottom: 18px; font-size: 12.5px; color: #1e3a8a; line-height: 1.5; }
    .steps a { color: #1d4ed8; font-weight: 600; text-decoration: underline; }
    label { display: block; font-size: 13px; font-weight: 600; color: #1e293b; margin-bottom: 6px; }
    .input-wrap { position: relative; display: flex; gap: 8px; }
    input[type="password"], input[type="text"] { width: 100%; padding: 11px 12px; border: 1px solid #cbd5e1; border-radius: 10px; font-size: 13.5px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; outline: none; transition: border-color 0.15s, box-shadow 0.15s; }
    input:focus { border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.15); }
    .toggle-btn { padding: 0 12px; border: 1px solid #cbd5e1; background: #f8fafc; border-radius: 10px; font-size: 12px; font-weight: 600; color: #475569; cursor: pointer; white-space: nowrap; }
    .error-box { display: none; margin-top: 12px; padding: 10px 12px; border-radius: 10px; background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; font-size: 12.5px; line-height: 1.4; }
    .actions { display: flex; gap: 10px; margin-top: 20px; }
    .btn { flex: 1; padding: 11px 16px; border-radius: 10px; font-size: 13.5px; font-weight: 600; cursor: pointer; border: none; transition: background 0.15s, opacity 0.15s; text-align: center; text-decoration: none; }
    .btn-cancel { background: #f1f5f9; color: #475569; border: 1px solid #e2e8f0; }
    .btn-cancel:hover { background: #e2e8f0; }
    .btn-primary { background: #2563eb; color: #ffffff; }
    .btn-primary:hover { background: #1d4ed8; }
    .btn-primary:disabled { opacity: 0.65; cursor: not-allowed; }
    .foot { margin-top: 16px; font-size: 11.5px; color: #64748b; text-align: center; line-height: 1.4; }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">
      <div class="brand-icon">FA</div>
      <div>
        <div class="brand-title">Finances AI</div>
        <div class="brand-sub">Conexão Segura OAuth 2.1 (MCP)</div>
      </div>
    </div>

    <h1>Autorizar acesso à sua conta</h1>
    <p class="desc">
      <strong>${escapeHtml(clientCheck.clientName)}</strong> solicita permissão completa para consultar e gerenciar seus dados financeiros via MCP.
    </p>

    <div class="client-box">
      Redirecionamento verificado: <strong>${escapeHtml(callbackHost)}</strong>
    </div>

    <div class="steps">
      1. No <a href="${escapeHtml(baseUrl)}" target="_blank" rel="noopener noreferrer">Finances AI</a>, acesse <strong>Configurações → Conectar IA (MCP)</strong>.<br/>
      2. Gere uma <strong>Chave de Conexão</strong> e cole-a abaixo. Você poderá revogar este acesso a qualquer momento na mesma lista.
    </div>

    <form id="oauth-form">
      <input type="hidden" id="auth_req" value="${escapeHtml(authReqToken)}" />
      <label for="mcp_key">Sua Chave Pessoal MCP</label>
      <div class="input-wrap">
        <input
          id="mcp_key"
          name="mcp_key"
          type="password"
          placeholder="finai_u_..."
          autocomplete="off"
          spellcheck="false"
          required
        />
        <button type="button" id="toggle-vis" class="toggle-btn">Mostrar</button>
      </div>

      <div id="error-box" class="error-box"></div>

      <div class="actions">
        <button type="button" id="cancel-btn" class="btn btn-cancel">Cancelar</button>
        <button type="submit" id="submit-btn" class="btn btn-primary">Autorizar Conexão</button>
      </div>
    </form>

    <div class="foot">
      Sua chave é validada com criptografia e nunca fica exposta na URL do assistente.
    </div>
  </div>

  <script>
    (function () {
      var form = document.getElementById('oauth-form');
      var keyInput = document.getElementById('mcp_key');
      var authReqInput = document.getElementById('auth_req');
      var toggleBtn = document.getElementById('toggle-vis');
      var cancelBtn = document.getElementById('cancel-btn');
      var submitBtn = document.getElementById('submit-btn');
      var errorBox = document.getElementById('error-box');
      var cancelTarget = ${JSON.stringify(cancelUrl.toString())};

      toggleBtn.addEventListener('click', function () {
        var isPwd = keyInput.type === 'password';
        keyInput.type = isPwd ? 'text' : 'password';
        toggleBtn.textContent = isPwd ? 'Ocultar' : 'Mostrar';
      });

      cancelBtn.addEventListener('click', function () {
        window.location.assign(cancelTarget);
      });

      function showError(msg) {
        errorBox.textContent = msg;
        errorBox.style.display = 'block';
      }

      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        errorBox.style.display = 'none';
        var key = (keyInput.value || '').trim();
        if (!key) {
          showError('Cole sua chave MCP (iniciada por finai_u_).');
          return;
        }
        submitBtn.disabled = true;
        submitBtn.textContent = 'Validando...';
        try {
          var res = await fetch('/oauth/authorize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              auth_req: authReqInput.value,
              mcp_key: key
            })
          });
          var data = await res.json();
          if (!res.ok || !data.redirectTo) {
            showError(data.error || 'Não foi possível validar a chave MCP.');
            submitBtn.disabled = false;
            submitBtn.textContent = 'Autorizar Conexão';
            return;
          }
          window.location.assign(data.redirectTo);
        } catch (err) {
          showError('Falha de conexão ao autorizar. Tente novamente.');
          submitBtn.disabled = false;
          submitBtn.textContent = 'Autorizar Conexão';
        }
      });
    })();
  </script>
</body>
</html>`;

  return htmlResponse(html, 200);
}

async function handleAuthorizePost(request: Request): Promise<Response> {
  const rl = checkRateLimit(`oauth-authz:${getClientIp(request)}`, 15, 60_000);
  if (!rl.allowed) {
    return jsonResponse(
      { error: 'Muitas tentativas. Aguarde um minuto e tente novamente.' },
      429,
    );
  }

  let params: Record<string, string>;
  try {
    params = await parseRequestParams(request);
  } catch {
    return jsonResponse({ error: 'Requisição inválida.' }, 400);
  }

  const authReqRaw = (params.auth_req || '').trim();
  const mcpKey = (params.mcp_key || '').trim();

  const authReq = decryptOAuthToken<AuthRequestPayload>(
    authReqRaw,
    OAUTH_PREFIX.AUTH_REQ,
    'areq',
  );

  if (!authReq) {
    return jsonResponse(
      {
        error:
          'Sessão de autorização expirada. Volte ao aplicativo de IA e inicie a conexão novamente.',
      },
      400,
    );
  }

  if (!mcpKey.startsWith('finai_u_') || mcpKey.length < 24) {
    return jsonResponse(
      {
        error:
          'Formato de chave inválido. Copie a Chave Pessoal completa gerada em Configurações → Conectar IA (MCP) (iniciada por finai_u_).',
      },
      400,
    );
  }

  const keyHash = sha256Hex(mcpKey);
  const serviceClient = getServiceSupabase();
  const validation = await validateActiveMcpKeyHash(
    serviceClient,
    keyHash,
    false,
  );

  if ('status' in validation) {
    return jsonResponse(
      { error: validation.message },
      validation.status >= 500 ? 500 : 401,
    );
  }

  const codeExp = Date.now() + AUTH_CODE_TTL_MS;
  const authCode = encryptOAuthToken<AuthCodePayload>(OAUTH_PREFIX.AUTH_CODE, {
    t: 'ac',
    kh: keyHash,
    cid: authReq.cid,
    ru: authReq.ru,
    cc: authReq.cc,
    res: authReq.res,
    sc: authReq.sc,
    jti: crypto.randomBytes(16).toString('base64url'),
    exp: codeExp,
  });

  const redirectTarget = new URL(authReq.ru);
  redirectTarget.searchParams.set('code', authCode);
  if (authReq.st) {
    redirectTarget.searchParams.set('state', authReq.st);
  }

  return jsonResponse(
    { redirectTo: redirectTarget.toString() },
    200,
    { 'Cache-Control': 'no-store' },
  );
}

function verifyConfidentialSecretIfNeeded(
  clientId: string,
  providedSecret: string | undefined,
): boolean {
  if (!clientId.startsWith(OAUTH_PREFIX.CLIENT_ID)) {
    return true;
  }
  const reg = decryptOAuthToken<RegisteredClientPayload>(
    clientId,
    OAUTH_PREFIX.CLIENT_ID,
    'cid',
  );
  if (!reg) return false;
  if (!reg.am || reg.am === 'none') return true;
  if (!providedSecret) return false;
  return timingSafeEqualStr(providedSecret, deriveClientSecret(clientId));
}

async function handleTokenPost(request: Request): Promise<Response> {
  const rl = checkRateLimit(`oauth-token:${getClientIp(request)}`, 60, 60_000);
  if (!rl.allowed) {
    return oauthError(
      'temporarily_unavailable',
      'Limite de requisições excedido. Tente novamente em instantes.',
      429,
    );
  }

  let params: Record<string, string>;
  try {
    params = await parseRequestParams(request);
  } catch {
    return oauthError('invalid_request', 'Corpo da requisição malformado.');
  }

  const baseUrl = getPublicBaseUrl(request);
  const basicCreds = extractBasicClientCredentials(request);
  const clientId = (basicCreds.clientId || params.client_id || '').trim();
  const clientSecret = basicCreds.clientSecret || params.client_secret;
  const grantType = (params.grant_type || '').trim();
  const resource = params.resource;

  if (!isAcceptedResource(resource, baseUrl)) {
    return oauthError(
      'invalid_target',
      'O parâmetro resource solicitado não corresponde a este servidor MCP.',
    );
  }

  if (grantType === 'authorization_code') {
    const code = (params.code || '').trim();
    const codeVerifier = (params.code_verifier || '').trim();
    const redirectUri = (params.redirect_uri || '').trim();

    if (!code || !codeVerifier) {
      return oauthError(
        'invalid_request',
        'Os parâmetros code e code_verifier são obrigatórios.',
      );
    }

    const authCode = decryptOAuthToken<AuthCodePayload>(
      code,
      OAUTH_PREFIX.AUTH_CODE,
      'ac',
    );
    if (!authCode) {
      return oauthError(
        'invalid_grant',
        'Código de autorização inválido ou expirado.',
      );
    }

    if (!consumeAuthCodeOnce(authCode.jti, authCode.exp)) {
      return oauthError(
        'invalid_grant',
        'Este código de autorização já foi utilizado.',
      );
    }

    const effectiveClientId = clientId || authCode.cid;
    if (effectiveClientId !== authCode.cid) {
      return oauthError('invalid_client', 'client_id não corresponde ao código emitido.', 401);
    }

    if (!verifyConfidentialSecretIfNeeded(authCode.cid, clientSecret)) {
      return oauthError('invalid_client', 'Credenciais do cliente inválidas.', 401);
    }

    if (redirectUri && redirectUri !== authCode.ru) {
      return oauthError(
        'invalid_grant',
        'redirect_uri não corresponde à solicitação original.',
      );
    }

    if (!verifyPkceS256(codeVerifier, authCode.cc)) {
      return oauthError('invalid_grant', 'Falha na verificação PKCE (S256).');
    }

    const serviceClient = getServiceSupabase();
    const keyValidation = await validateActiveMcpKeyHash(
      serviceClient,
      authCode.kh,
      true,
    );

    if ('status' in keyValidation) {
      return oauthError('invalid_grant', keyValidation.message);
    }

    const audience = `${baseUrl}/mcp`;
    const scope = authCode.sc || 'mcp:full';

    const accessToken = encryptOAuthToken<AccessTokenPayload>(
      OAUTH_PREFIX.ACCESS_TOKEN,
      {
        t: 'at',
        kh: authCode.kh,
        aud: audience,
        sc: scope,
        exp: Date.now() + ACCESS_TOKEN_TTL_SEC * 1000,
      },
    );

    const refreshToken = encryptOAuthToken<RefreshTokenPayload>(
      OAUTH_PREFIX.REFRESH_TOKEN,
      {
        t: 'rt',
        kh: authCode.kh,
        cid: authCode.cid,
        aud: audience,
        sc: scope,
        exp: Date.now() + REFRESH_TOKEN_TTL_MS,
      },
    );

    return jsonResponse(
      {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_SEC,
        refresh_token: refreshToken,
        scope,
      },
      200,
      {
        'Cache-Control': 'no-store',
        Pragma: 'no-cache',
      },
    );
  }

  if (grantType === 'refresh_token') {
    const rawRefresh = (params.refresh_token || '').trim();
    if (!rawRefresh) {
      return oauthError('invalid_request', 'Parâmetro refresh_token ausente.');
    }

    const rt = decryptOAuthToken<RefreshTokenPayload>(
      rawRefresh,
      OAUTH_PREFIX.REFRESH_TOKEN,
      'rt',
    );
    if (!rt) {
      return oauthError('invalid_grant', 'refresh_token inválido ou expirado.');
    }

    if (clientId && clientId !== rt.cid) {
      return oauthError('invalid_client', 'client_id incompatível com o refresh_token.', 401);
    }

    if (!verifyConfidentialSecretIfNeeded(rt.cid, clientSecret)) {
      return oauthError('invalid_client', 'Credenciais do cliente inválidas.', 401);
    }

    const serviceClient = getServiceSupabase();
    const keyValidation = await validateActiveMcpKeyHash(
      serviceClient,
      rt.kh,
      true,
    );

    if ('status' in keyValidation) {
      return oauthError('invalid_grant', keyValidation.message);
    }

    const audience = `${baseUrl}/mcp`;
    const scope = rt.sc || 'mcp:full';

    const accessToken = encryptOAuthToken<AccessTokenPayload>(
      OAUTH_PREFIX.ACCESS_TOKEN,
      {
        t: 'at',
        kh: rt.kh,
        aud: audience,
        sc: scope,
        exp: Date.now() + ACCESS_TOKEN_TTL_SEC * 1000,
      },
    );

    const nextRefreshToken = encryptOAuthToken<RefreshTokenPayload>(
      OAUTH_PREFIX.REFRESH_TOKEN,
      {
        t: 'rt',
        kh: rt.kh,
        cid: rt.cid,
        aud: audience,
        sc: scope,
        exp: Date.now() + REFRESH_TOKEN_TTL_MS,
      },
    );

    return jsonResponse(
      {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_SEC,
        refresh_token: nextRefreshToken,
        scope,
      },
      200,
      {
        'Cache-Control': 'no-store',
        Pragma: 'no-cache',
      },
    );
  }

  return oauthError(
    'unsupported_grant_type',
    'Grant type não suportado. Utilize authorization_code ou refresh_token.',
  );
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: OPEN_CORS_HEADERS,
  });
}

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const endpoint = resolveEndpoint(url);

    if (endpoint === 'protected-resource') {
      return handleProtectedResourceMetadata(request);
    }
    if (endpoint === 'authorization-server') {
      return handleAuthorizationServerMetadata(request);
    }
    if (endpoint === 'authorize') {
      return handleAuthorizeGet(request, url);
    }

    return jsonResponse({ error: 'Endpoint OAuth não encontrado.' }, 404);
  } catch (err) {
    console.error(
      '[api/mcp-oauth][GET]',
      err instanceof Error ? err.message : err,
    );
    return jsonResponse(
      { error: 'Erro interno no servidor OAuth MCP.' },
      500,
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const endpoint = resolveEndpoint(url);

    if (endpoint === 'register') {
      return await handleDynamicClientRegistration(request);
    }
    if (endpoint === 'authorize') {
      return await handleAuthorizePost(request);
    }
    if (endpoint === 'token') {
      return await handleTokenPost(request);
    }

    return jsonResponse({ error: 'Endpoint OAuth não suporta POST.' }, 405);
  } catch (err) {
    console.error(
      '[api/mcp-oauth][POST]',
      err instanceof Error ? err.message : err,
    );
    return oauthError(
      'server_error',
      'Erro interno ao processar autenticação OAuth.',
      500,
    );
  }
}
