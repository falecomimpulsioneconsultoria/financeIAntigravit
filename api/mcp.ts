import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { AppConfig } from '../mcp-server/src/config.js';
import { FinancesSupabaseManager } from '../mcp-server/src/supabase.js';
import { createFinancesMcpServer } from '../mcp-server/src/server.js';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, x-api-key',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonError(status: number, code: number, message: string): Response {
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
        ...CORS_HEADERS,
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

  try {
    const url = new URL(request.url);
    const queryKey =
      url.searchParams.get('api_key') || url.searchParams.get('token');
    if (queryKey?.trim()) return queryKey.trim();
  } catch {
    // ignore malformed URL
  }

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
      return {
        ok: false,
        status: 500,
        code: -32603,
        message: `Erro ao validar chave MCP: ${keyErr.message}`,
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
      .select('id, email, is_active, owner_id')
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

    if ((profile as any).is_active === false) {
      return {
        ok: false,
        status: 403,
        code: -32002,
        message: 'Conta desativada. Regularize o acesso para utilizar o servidor MCP.',
      };
    }

    const effectiveUserId: string =
      (profile as any).owner_id || (profile as any).id;

    // Update last_used_at asynchronously (non-blocking)
    serviceClient
      .from('mcp_api_keys')
      .update({ last_used_at: new Date().toISOString() })
      .eq('id', (keyRow as any).id)
      .then(() => {});

    const userScopedDb = FinancesSupabaseManager.forResolvedUser(
      config,
      serviceClient,
      effectiveUserId,
      (profile as any).email || undefined,
    );

    return { ok: true, db: userScopedDb };
  }

  // 2. Legacy single-tenant fallback (MCP_HTTP_API_KEY + MCP_USER_EMAIL/PASSWORD)
  if (hasLegacyAuth) {
    if (config.httpApiKey && token !== config.httpApiKey) {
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
        'Chave MCP ausente. Gere sua chave em Configurações → Conectar IA (MCP) e envie via Authorization: Bearer <chave>, x-api-key ou ?api_key=...',
    };
  }

  return {
    ok: false,
    status: 401,
    code: -32001,
    message: 'Chave MCP inválida.',
  };
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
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
          ...CORS_HEADERS,
        },
      },
    );
  }

  return jsonError(
    405,
    -32000,
    'SSE GET não habilitado no modo stateless. Utilize POST /mcp.',
  );
}

export async function POST(request: Request): Promise<Response> {
  try {
    const config = loadVercelConfig();
    const resolved = await resolveManagerForRequest(request, config);

    if (!resolved.ok) {
      return jsonError(resolved.status, resolved.code, resolved.message);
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
    return jsonError(500, -32603, message);
  }
}

export async function DELETE(): Promise<Response> {
  return jsonError(405, -32000, 'DELETE não suportado no modo stateless.');
}
