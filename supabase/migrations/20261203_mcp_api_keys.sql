-- =====================================================
-- MÓDULO MCP MULTI-TENANT: CHAVES DE ACESSO POR USUÁRIO
-- =====================================================

CREATE TABLE IF NOT EXISTS public.mcp_api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'Chave MCP',
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mcp_api_keys_user_id
  ON public.mcp_api_keys (user_id);

CREATE INDEX IF NOT EXISTS idx_mcp_api_keys_hash_active
  ON public.mcp_api_keys (key_hash)
  WHERE is_active = true;

-- Segurança: Row Level Security + Permissões explícitas da Data API
ALTER TABLE public.mcp_api_keys ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.mcp_api_keys TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mcp_api_keys TO authenticated;
GRANT ALL ON public.mcp_api_keys TO service_role;

DROP POLICY IF EXISTS "Users can view own mcp_api_keys" ON public.mcp_api_keys;
CREATE POLICY "Users can view own mcp_api_keys"
  ON public.mcp_api_keys
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('ADMIN', 'SUPER_ADMIN')
    )
  );

DROP POLICY IF EXISTS "Users can insert own mcp_api_keys" ON public.mcp_api_keys;
CREATE POLICY "Users can insert own mcp_api_keys"
  ON public.mcp_api_keys
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('ADMIN', 'SUPER_ADMIN')
    )
  );

DROP POLICY IF EXISTS "Users can update own mcp_api_keys" ON public.mcp_api_keys;
CREATE POLICY "Users can update own mcp_api_keys"
  ON public.mcp_api_keys
  FOR UPDATE
  TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('ADMIN', 'SUPER_ADMIN')
    )
  )
  WITH CHECK (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('ADMIN', 'SUPER_ADMIN')
    )
  );

DROP POLICY IF EXISTS "Users can delete own mcp_api_keys" ON public.mcp_api_keys;
CREATE POLICY "Users can delete own mcp_api_keys"
  ON public.mcp_api_keys
  FOR DELETE
  TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('ADMIN', 'SUPER_ADMIN')
    )
  );
