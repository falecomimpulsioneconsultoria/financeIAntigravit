import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AppConfig } from './config.js';
import { logStderr } from './utils.js';

export type AuthMode = 'user_auth' | 'service_role' | 'user_token';

export interface SupabaseContext {
  client: SupabaseClient;
  userId: string;
  authMode: AuthMode;
  userEmail?: string;
}

export class FinancesSupabaseManager {
  private readonly config: AppConfig;
  private client: SupabaseClient | null = null;
  private authMode: AuthMode | null = null;
  private cachedUserId: string | null = null;
  private cachedEmail: string | undefined;
  private sessionExpiresAt = 0;
  private fixedContext: SupabaseContext | null = null;

  constructor(config: AppConfig, fixedContext?: SupabaseContext) {
    this.config = config;
    if (fixedContext) {
      this.fixedContext = fixedContext;
    }
  }

  public static forResolvedUser(
    config: AppConfig,
    client: SupabaseClient,
    userId: string,
    userEmail?: string,
  ): FinancesSupabaseManager {
    return new FinancesSupabaseManager(config, {
      client,
      userId,
      authMode: 'user_token',
      userEmail,
    });
  }

  private async authenticateWithUserCredentials(): Promise<void> {
    if (
      !this.config.supabaseAnonKey ||
      !this.config.mcpUserEmail ||
      !this.config.mcpUserPassword
    ) {
      throw new Error('Credenciais de usuário incompletas.');
    }

    if (!this.client || this.authMode !== 'user_auth') {
      this.client = createClient(
        this.config.supabaseUrl,
        this.config.supabaseAnonKey,
        {
          auth: {
            persistSession: false,
            autoRefreshToken: true,
          },
        },
      );
      this.authMode = 'user_auth';
    }

    const { data, error } = await this.client.auth.signInWithPassword({
      email: this.config.mcpUserEmail,
      password: this.config.mcpUserPassword,
    });

    if (error || !data.user || !data.session) {
      throw new Error(
        `Falha ao autenticar usuário no Supabase Auth: ${error?.message || 'sessão inválida'}`,
      );
    }

    this.cachedEmail = data.user.email || this.config.mcpUserEmail;
    this.sessionExpiresAt = (data.session.expires_at ?? 0) * 1000;

    // Resolve owner_id for team/sub-user accounts (mirrors app authService behavior)
    let effectiveUserId = data.user.id;
    const { data: profile } = await this.client
      .from('profiles')
      .select('owner_id')
      .eq('id', data.user.id)
      .maybeSingle();

    if (profile && (profile as { owner_id?: string | null }).owner_id) {
      effectiveUserId = (profile as { owner_id: string }).owner_id;
    }

    this.cachedUserId = effectiveUserId;
    logStderr('INFO', `Autenticado via Supabase Auth (RLS ativo) como ${this.cachedEmail}`);
  }

  private initServiceRoleClient(): void {
    if (!this.config.supabaseServiceRoleKey) {
      throw new Error('SUPABASE_SERVICE_ROLE_KEY não configurada.');
    }

    if (!this.client || this.authMode !== 'service_role') {
      this.client = createClient(
        this.config.supabaseUrl,
        this.config.supabaseServiceRoleKey,
        {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
          },
        },
      );
      this.authMode = 'service_role';
      logStderr('INFO', 'Inicializado com SUPABASE_SERVICE_ROLE_KEY (modo fallback/admin)');
    }
  }

  public async getContext(overrideUserId?: string): Promise<SupabaseContext> {
    if (this.fixedContext) {
      if (overrideUserId && overrideUserId !== this.fixedContext.userId) {
        throw new Error(
          'Chave MCP de usuário não permite acessar dados de outro userId.',
        );
      }
      return this.fixedContext;
    }

    const hasUserCreds = Boolean(
      this.config.mcpUserEmail &&
        this.config.mcpUserPassword &&
        this.config.supabaseAnonKey,
    );

    if (hasUserCreds) {
      const now = Date.now();
      const needsLogin =
        !this.client ||
        !this.cachedUserId ||
        (this.sessionExpiresAt > 0 && now >= this.sessionExpiresAt - 60_000);

      if (needsLogin) {
        await this.authenticateWithUserCredentials();
      }

      if (overrideUserId && overrideUserId !== this.cachedUserId) {
        throw new Error(
          'No modo de autenticação por e-mail/senha (RLS), não é permitido sobrescrever userId.',
        );
      }

      return {
        client: this.client!,
        userId: this.cachedUserId!,
        authMode: 'user_auth',
        userEmail: this.cachedEmail,
      };
    }

    // Fallback: Service Role + User ID
    this.initServiceRoleClient();
    const resolvedUserId = overrideUserId || this.config.mcpUserId;
    if (!resolvedUserId) {
      throw new Error(
        'Em modo service_role, defina MCP_USER_ID no ambiente ou informe o parâmetro userId na chamada.',
      );
    }

    return {
      client: this.client!,
      userId: resolvedUserId,
      authMode: 'service_role',
    };
  }
}
