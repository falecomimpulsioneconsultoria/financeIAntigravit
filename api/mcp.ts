import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { AppConfig } from '../mcp-server/src/config.js';
import { FinancesSupabaseManager } from '../mcp-server/src/supabase.js';
import { createFinancesMcpServer } from '../mcp-server/src/server.js';
import {
  buildCorsHeaders,
  checkRateLimit,
  getClientIp,
  timingSafeEqualStr,
} from './lib/security.js';

function getCorsHeaders(request: Request): Record<string, string> {
  return buildCorsHeaders(
    request,
    'GET, POST, DELETE, OPTIONS',
    'Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, x-api-key',
    'Mcp-Session-Id',
  );
}

function withCors(request: Request, response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(getCorsHeaders(request))) {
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
): Response {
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
        ...getCorsHeaders(request),
      },
    },
  );
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function extractRequestToken(request: Request): string | null {
  const authHeader = request.headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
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
    process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || undefined;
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
  | { ok: false; status: number; code: number; message: string }
> {
  const token = extractRequestToken(request);
  const hasMultiTenant = Boolean(config.supabaseServiceRoleKey);
  const hasLegacyAuth = Boolean(
    (config.mcpUserEmail && config.mcpUserPassword && config.supabaseAnonKey) ||
      (config.supabaseServiceRoleKey && config.mcpUserId),
  );

  // 1. Multi-tenant user key path (keys generated inside Finances AI Settings: finai_u_...)
  if (token && hasMultiTenant && token.startsWith('finai_u_')) {
    const serviceClient = getServiceClient(config);
    const keyHash = sha256Hex(token);

    const { data: keyRow, error: keyErr } = await serviceClient
      .from('mcp_api_keys')
      .select('id, user_id, is_active')
      .eq('key_hash', keyHash)
      .eq('is_active', true)
      .maybeSingle();

    if (keyErr) {
      console.error('[api/mcp][KEY_LOOKUP]', keyErr.message);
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
        message: 'Chave MCP inválida ou revogada. Gere uma nova chave em Configurações → Conectar IA (MCP).',
      };
    }

    const { data: profile, error: profErr } = await serviceClient
      .from('profiles')
      .select('id, email, is_active, owner_id, role, permissions, payment_status')
      .eq('id', (keyRow as any).user_id)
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

    if (profileRow.is_active === false || profileRow.payment_status === 'SUSPENDED') {
      return {
        ok: false,
        status: 403,
        code: -32002,
        message: 'Conta desativada ou suspensa. Regularize o acesso para utilizar o servidor MCP.',
      };
    }

    if (profileRow.owner_id) {
      if (profileRow.permissions?.manageTransactions !== true) {
        return {
          ok: false,
          status: 403,
          code: -32002,
          message: 'Seu perfil de equipe não possui permissão para operar o servidor MCP.',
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

    const effectiveUserId: string = profileRow.owner_id || profileRow.id;

    try {
      await serviceClient
        .from('mcp_api_keys')
        .update({ last_used_at: new Date().toISOString() })
        .eq('id', (keyRow as any).id);
    } catch (updateErr) {
      console.error(
        '[api/mcp][LAST_USED]',
        updateErr instanceof Error ? updateErr.message : updateErr,
      );
    }

    const userScopedDb = FinancesSupabaseManager.forResolvedUser(
      config,
      serviceClient as unknown as Parameters<typeof FinancesSupabaseManager.forResolvedUser>[1],
      effectiveUserId,
      profileRow.email || undefined,
    );

    return { ok: true, db: userScopedDb };
  }

  // 2. Legacy single-tenant fallback (requer MCP_HTTP_API_KEY obrigatória)
  if (hasLegacyAuth) {
    if (!config.httpApiKey) {
      console.error('[api/mcp][CONFIG] Fallback legado ativo sem MCP_HTTP_API_KEY configurada.');
      return {
        ok: false,
        status: 401,
        code: -32001,
        message: 'Autenticação MCP não configurada corretamente. Utilize sua chave pessoal (finai_u_...).',
      };
    }

    if (!token || !timingSafeEqualStr(token, config.httpApiKey)) {
      return {
        ok: false,
        status: 401,
        code: -32001,
        message:
          'Não autorizado. Envie sua chave pessoal (finai_u_...) ou o token Bearer configurado.',
      };
    }
    if (!cachedLegacyManager) {
      cachedLegacyManager = new FinancesSupabaseManager(config);
    }
    return { ok: true, db: cachedLegacyManager };
  }

  // 3. Pure multi-tenant mode without a valid finai_u_ token
  if (!token) {
    return {
      ok: false,
      status: 401,
      code: -32001,
      message:
        'Chave MCP ausente. Gere sua chave em Configurações → Conectar IA (MCP) e envie via header Authorization: Bearer <chave> ou x-api-key.',
    };
  }

  return {
    ok: false,
    status: 401,
    code: -32001,
    message: 'Chave MCP inválida.',
  };
}

export async function OPTIONS(request: Request): Promise<Response> {
  return new Response(null, { status: 204, headers: getCorsHeaders(request) });
}

export async function GET(request: Request): Promise<Response> {
  const accept = request.headers.get('accept') || '';
  if (!accept.includes('text/event-stream')) {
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
          ...getCorsHeaders(request),
        },
      },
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
      return jsonError(request, resolved.status, resolved.code, resolved.message);
    }

    const server = createFinancesMcpServer(resolved.db);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    await server.connect(transport);
    const response = await transport.handleRequest(request);
    return withCors(request, response);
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
  return jsonError(request, 405, -32000, 'DELETE não suportado no modo stateless.');
}
