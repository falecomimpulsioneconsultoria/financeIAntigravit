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

  const hasUserCreds = Boolean(
    process.env.MCP_USER_EMAIL && process.env.MCP_USER_PASSWORD,
  );
  const hasServiceRole = Boolean(supabaseServiceRoleKey);

  if (!hasUserCreds && !hasServiceRole) {
    throw new Error(
      'Configure (MCP_USER_EMAIL + MCP_USER_PASSWORD) ou (SUPABASE_SERVICE_ROLE_KEY + MCP_USER_ID) nas Environment Variables da Vercel.',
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

function checkApiKey(request: Request, expectedKey?: string): boolean {
  if (!expectedKey) return true;

  const authHeader = request.headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    if (authHeader.slice(7).trim() === expectedKey) return true;
  }

  const xApiKey = request.headers.get('x-api-key')?.trim();
  if (xApiKey === expectedKey) return true;

  try {
    const url = new URL(request.url);
    const queryKey =
      url.searchParams.get('api_key') || url.searchParams.get('token');
    if (queryKey === expectedKey) return true;
  } catch {
    // ignore malformed URL
  }

  return false;
}

let cachedManager: FinancesSupabaseManager | null = null;

function getDbManager(): { db: FinancesSupabaseManager; config: AppConfig } {
  const config = loadVercelConfig();
  if (!cachedManager) {
    cachedManager = new FinancesSupabaseManager(config);
  }
  return { db: cachedManager, config };
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(request: Request): Promise<Response> {
  const accept = request.headers.get('accept') || '';
  // Healthcheck / discovery JSON for browsers and monitoring
  if (!accept.includes('text/event-stream')) {
    const configured = Boolean(
      (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL) &&
        ((process.env.MCP_USER_EMAIL && process.env.MCP_USER_PASSWORD) ||
          process.env.SUPABASE_SERVICE_ROLE_KEY),
    );
    return new Response(
      JSON.stringify({
        ok: true,
        service: 'finances-ai-mcp-server',
        transport: 'streamable-http',
        endpoint: '/mcp',
        authProtected: Boolean(process.env.MCP_HTTP_API_KEY),
        supabaseConfigured: configured,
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

  return jsonError(405, -32000, 'SSE GET não habilitado no modo stateless. Utilize POST /mcp.');
}

export async function POST(request: Request): Promise<Response> {
  try {
    const { db, config } = getDbManager();

    if (!checkApiKey(request, config.httpApiKey)) {
      return jsonError(
        401,
        -32001,
        'Não autorizado. Envie Authorization: Bearer <MCP_HTTP_API_KEY>, header x-api-key ou ?api_key=...',
      );
    }

    const server = createFinancesMcpServer(db);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    await server.connect(transport);
    const response = await transport.handleRequest(request);
    return withCors(response);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Erro interno ao processar requisição MCP.';
    console.error('[api/mcp][ERROR]', message);
    return jsonError(500, -32603, message);
  }
}

export async function DELETE(): Promise<Response> {
  return jsonError(405, -32000, 'DELETE não suportado no modo stateless.');
}
