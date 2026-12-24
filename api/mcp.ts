import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { AppConfig } from '../mcp-server/src/config.js';
import { FinancesSupabaseManager } from '../mcp-server/src/supabase.js';
import { createFinancesMcpServer } from '../mcp-server/src/server.js';
import {
  checkRateLimit,
  getClientIp,
  timingSafeEqualStr,
} from './lib/security.js';
import {
  type AccessTokenPayload,
  OAUTH_PREFIX,
  buildWwwAuthenticateHeader,
  decryptOAuthToken,
  getPublicBaseUrl,
  isAcceptedResource,
  sha256Hex,
  validateActiveMcpKeyHash,
} from './lib/mcpOAuth.js';

function getCorsHeaders(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, Accept, Mcp-Session-Id, Mcp-Protocol-Version, x-api-key',
    'Access-Control-Expose-Headers': 'Mcp-Session-Id, WWW-Authenticate',
  };
}

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(getCorsHeaders())) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonError(
  request: Request,
  status: number,
  code: number,
  message: string,
  oauthErrCode?: 'invalid_token',
): Response {
  const extraHeaders: Record<string, string> = {};
  if (status === 401) {
    extraHeaders['WWW-Authenticate'] = buildWwwAuthenticateHeader(
      request,
      oauthErrCode,
    );
  }

  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      error: { code, message },
      id: null,
    }),
    {
      status,
      headers: {
        'Content-Type': 'application/json',
        ...getCorsHeaders(),
        ...extraHeaders,
      },
    },
  );
}

function extractRequestToken(request: Request): string | null {
  const authHeader = request.headers.get('authorization') || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const t = authHeader.slice(7).trim();
    if (t) return t;
  }

  const xApiKey = request.headers.get('x-api-key')?.trim();
  if (xApiKey) return xApiKey;

  return null;
}

function loadVercelConfig(): AppConfig {
  const supabaseUrl =
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const supabaseAnonKey =
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    undefined;
  const supabaseServiceRoleKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || undefined;

  if (!supabaseUrl) {
    throw new Error(
      'SUPABASE_URL (ou VITE_SUPABASE_URL) não configurado nas variáveis de ambiente da Vercel.',
    );
  }

  return {
    supabaseUrl,
    supabaseAnonKey,
    supabaseServiceRoleKey,
    mcpUserEmail: process.env.MCP_USER_EMAIL || undefined,
    mcpUserPassword: process.env.MCP_USER_PASSWORD || undefined,
    mcpUserId: process.env.MCP_USER_ID || undefined,
    transport: 'http',
    httpHost: '0.0.0.0',
    httpPort: 0,
    httpApiKey: process.env.MCP_HTTP_API_KEY || undefined,
  };
}

let cachedServiceClient: SupabaseClient | null = null;
let cachedLegacyManager: FinancesSupabaseManager | null = null;

function getServiceClient(config: AppConfig): SupabaseClient {
  if (!config.supabaseServiceRoleKey) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY não configurada na Vercel (obrigatória para modo multi-tenant por chave de usuário).',
    );
  }
  if (!cachedServiceClient) {
    cachedServiceClient = createClient(
      config.supabaseUrl,
      config.supabaseServiceRoleKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      },
    );
  }
  return cachedServiceClient;
}

async function resolveManagerForRequest(
  request: Request,
  config: AppConfig,
): Promise<
  | { ok: true; db: FinancesSupabaseManager }
  | {
      ok: false;
      status: number;
      code: number;
      message: string;
      oauthErrCode?: 'invalid_token';
    }
> {
  const token = extractRequestToken(request);
  const hasMultiTenant = Boolean(config.supabaseServiceRoleKey);
  const hasLegacyAuth = Boolean(
    (config.mcpUserEmail && config.mcpUserPassword && config.supabaseAnonKey) ||
      (config.supabaseServiceRoleKey && config.mcpUserId),
  );

  // 1A. OAuth 2.1 access token (emitido por /oauth/token para ChatGPT, Claude Web, etc.)
  if (token && hasMultiTenant && token.startsWith(OAUTH_PREFIX.ACCESS_TOKEN)) {
    const parsed = decryptOAuthToken<AccessTokenPayload>(
      token,
      OAUTH_PREFIX.ACCESS_TOKEN,
      'at',
    );

    if (!parsed || !isAcceptedResource(parsed.aud, getPublicBaseUrl(request))) {
      return {
        ok: false,
        status: 401,
        code: -32001,
        message: 'Token OAuth MCP expirado ou inválido.',
        oauthErrCode: 'invalid_token',
      };
    }

    const serviceClient = getServiceClient(config);
    const resolvedKey = await validateActiveMcpKeyHash(
      serviceClient,
      parsed.kh,
      true,
    );

    if ('status' in resolvedKey) {
      return {
        ...resolvedKey,
        oauthErrCode: resolvedKey.status === 401 ? 'invalid_token' : undefined,
      };
    }

    const userScopedDb = FinancesSupabaseManager.forResolvedUser(
      config,
      serviceClient as unknown as Parameters<
        typeof FinancesSupabaseManager.forResolvedUser
      >[1],
      resolvedKey.effectiveUserId,
      resolvedKey.userEmail,
    );

    return { ok: true, db: userScopedDb };
  }

  // 1B. Multi-tenant direct user key path (keys generated inside Finances AI Settings: finai_u_...)
  if (token && hasMultiTenant && token.startsWith('finai_u_')) {
    const serviceClient = getServiceClient(config);
    const keyHash = sha256Hex(token);
    const resolvedKey = await validateActiveMcpKeyHash(
      serviceClient,
      keyHash,
      true,
    );

    if ('status' in resolvedKey) {
      return {
        ...resolvedKey,
        oauthErrCode: resolvedKey.status === 401 ? 'invalid_token' : undefined,
      };
    }

    const userScopedDb = FinancesSupabaseManager.forResolvedUser(
      config,
      serviceClient as unknown as Parameters<
        typeof FinancesSupabaseManager.forResolvedUser
      >[1],
      resolvedKey.effectiveUserId,
      resolvedKey.userEmail,
    );

    return { ok: true, db: userScopedDb };
  }

  // 2. Legacy single-tenant fallback (requer MCP_HTTP_API_KEY obrigatória)
  if (hasLegacyAuth) {
    if (!config.httpApiKey) {
      console.error(
        '[api/mcp][CONFIG] Fallback legado ativo sem MCP_HTTP_API_KEY configurada.',
      );
      return {
        ok: false,
        status: 401,
        code: -32001,
        message:
          'Autenticação MCP não configurada corretamente. Utilize sua chave pessoal (finai_u_...) ou conecte via OAuth.',
      };
    }

    if (!token || !timingSafeEqualStr(token, config.httpApiKey)) {
      return {
        ok: false,
        status: 401,
        code: -32001,
        message:
          'Não autorizado. Conecte via OAuth ou envie sua chave pessoal (finai_u_...).',
        oauthErrCode: token ? 'invalid_token' : undefined,
      };
    }
    if (!cachedLegacyManager) {
      cachedLegacyManager = new FinancesSupabaseManager(config);
    }
    return { ok: true, db: cachedLegacyManager };
  }

  // 3. Pure multi-tenant mode without a valid token
  if (!token) {
    return {
      ok: false,
      status: 401,
      code: -32001,
      message:
        'Chave MCP ausente. Conecte via OAuth 2.1 ou gere sua chave em Configurações → Conectar IA (MCP) e envie via header Authorization: Bearer <chave> ou x-api-key.',
    };
  }

  return {
    ok: false,
    status: 401,
    code: -32001,
    message: 'Chave ou token MCP inválido.',
    oauthErrCode: 'invalid_token',
  };
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: getCorsHeaders() });
}

export async function GET(request: Request): Promise<Response> {
  const accept = (request.headers.get('accept') || '').toLowerCase();
  const isBrowserDocumentVisit =
    accept.includes('text/html') && !accept.includes('text/event-stream');

  if (isBrowserDocumentVisit) {
    const baseUrl = getPublicBaseUrl(request);
    const hasUrl = Boolean(
      process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL,
    );
    const multiTenantEnabled = Boolean(
      hasUrl && process.env.SUPABASE_SERVICE_ROLE_KEY,
    );
    const singleTenantConfigured = Boolean(
      hasUrl &&
        ((process.env.MCP_USER_EMAIL && process.env.MCP_USER_PASSWORD) ||
          process.env.SUPABASE_SERVICE_ROLE_KEY),
    );
    return new Response(
      JSON.stringify({
        ok: true,
        service: 'finances-ai-mcp-server',
        transport: 'streamable-http',
        endpoint: '/mcp',
        oauthDiscovery: `${baseUrl}/.well-known/oauth-protected-resource`,
        authProtected: Boolean(
          process.env.MCP_HTTP_API_KEY || multiTenantEnabled,
        ),
        supabaseConfigured: singleTenantConfigured || multiTenantEnabled,
        multiTenantEnabled,
        timestamp: new Date().toISOString(),
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          ...getCorsHeaders(),
        },
      },
    );
  }

  // Para clientes MCP (ChatGPT, Claude, etc.) que sondam GET /mcp antes do OAuth,
  // retornamos 401 + WWW-Authenticate quando não autenticado.
  try {
    const config = loadVercelConfig();
    const resolved = await resolveManagerForRequest(request, config);
    if ('status' in resolved) {
      return jsonError(
        request,
        resolved.status,
        resolved.code,
        resolved.message,
        resolved.oauthErrCode,
      );
    }
  } catch (err) {
    console.error(
      '[api/mcp][GET_AUTH]',
      err instanceof Error ? err.message : err,
    );
  }

  return jsonError(
    request,
    405,
    -32000,
    'SSE GET não habilitado no modo stateless. Utilize POST /mcp.',
  );
}

export async function POST(request: Request): Promise<Response> {
  try {
    const rl = checkRateLimit(`mcp:${getClientIp(request)}`, 120, 60_000);
    if (!rl.allowed) {
      return jsonError(
        request,
        429,
        -32003,
        'Limite de requisições excedido. Tente novamente em instantes.',
      );
    }

    const config = loadVercelConfig();
    const resolved = await resolveManagerForRequest(request, config);

    if ('status' in resolved) {
      return jsonError(
        request,
        resolved.status,
        resolved.code,
        resolved.message,
        resolved.oauthErrCode,
      );
    }

    const server = createFinancesMcpServer(resolved.db);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    await server.connect(transport);
    const response = await transport.handleRequest(request);
    return withCors(response);
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Erro interno ao processar requisição MCP.';
    console.error('[api/mcp][ERROR]', message);
    return jsonError(
      request,
      500,
      -32603,
      'Erro interno ao processar requisição MCP.',
    );
  }
}

export async function DELETE(request: Request): Promise<Response> {
  return jsonError(
    request,
    405,
    -32000,
    'DELETE não suportado no modo stateless.',
  );
}
