import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load mcp-server/.env first, then fall back to parent project .env and .env.local
// Existing process.env values take precedence over all files.
const mcpRoot = path.resolve(__dirname, '..');
const projectRoot = path.resolve(mcpRoot, '..');

dotenv.config({ path: path.join(mcpRoot, '.env'), quiet: true } as any);
dotenv.config({ path: path.join(projectRoot, '.env.local'), quiet: true } as any);
dotenv.config({ path: path.join(projectRoot, '.env'), quiet: true } as any);

export type TransportMode = 'stdio' | 'http';

export interface AppConfig {
  supabaseUrl: string;
  supabaseAnonKey?: string;
  supabaseServiceRoleKey?: string;
  mcpUserEmail?: string;
  mcpUserPassword?: string;
  mcpUserId?: string;
  transport: TransportMode;
  httpHost: string;
  httpPort: number;
  httpApiKey?: string;
}

export function loadConfig(): AppConfig {
  const args = process.argv.slice(2);
  const cliHttp = args.includes('--http') || args.includes('--transport=http');
  const envTransport = (process.env.MCP_TRANSPORT || '').toLowerCase();
  const transport: TransportMode =
    cliHttp || envTransport === 'http' ? 'http' : 'stdio';

  const supabaseUrl =
    process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const supabaseAnonKey =
    process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || undefined;
  const supabaseServiceRoleKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || undefined;

  if (!supabaseUrl) {
    throw new Error(
      'SUPABASE_URL (ou VITE_SUPABASE_URL) não configurado. Defina no .env ou nas variáveis de ambiente do cliente MCP.',
    );
  }

  const hasUserCreds = Boolean(
    process.env.MCP_USER_EMAIL && process.env.MCP_USER_PASSWORD,
  );
  const hasServiceRole = Boolean(supabaseServiceRoleKey);

  if (!hasUserCreds && !hasServiceRole) {
    throw new Error(
      'Nenhuma credencial de autenticação configurada. Configure (MCP_USER_EMAIL + MCP_USER_PASSWORD + SUPABASE_ANON_KEY) ou (SUPABASE_SERVICE_ROLE_KEY + MCP_USER_ID).',
    );
  }

  if (hasUserCreds && !supabaseAnonKey) {
    throw new Error(
      'SUPABASE_ANON_KEY (ou VITE_SUPABASE_ANON_KEY) é obrigatório ao autenticar com MCP_USER_EMAIL e MCP_USER_PASSWORD.',
    );
  }

  return {
    supabaseUrl,
    supabaseAnonKey,
    supabaseServiceRoleKey,
    mcpUserEmail: process.env.MCP_USER_EMAIL || undefined,
    mcpUserPassword: process.env.MCP_USER_PASSWORD || undefined,
    mcpUserId: process.env.MCP_USER_ID || undefined,
    transport,
    httpHost: process.env.MCP_HTTP_HOST || '127.0.0.1',
    httpPort: Number(process.env.MCP_HTTP_PORT || 3333),
    httpApiKey: process.env.MCP_HTTP_API_KEY || undefined,
  };
}
