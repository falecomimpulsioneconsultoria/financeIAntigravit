-- ============================================================================
-- MÓDULO CANAIS DE MENSAGERIA (TELEGRAM + BASE MULTICANAL PARA WHATSAPP)
-- + POLÍTICA DE CHAVE DE IA (PLATAFORMA / BYOK / HÍBRIDO)
-- ============================================================================

-- 1. Canais vinculados por usuário (Telegram hoje, WhatsApp amanhã)
CREATE TABLE IF NOT EXISTS public.messaging_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('telegram', 'whatsapp')),
  external_chat_id TEXT,
  external_username TEXT,
  linking_code TEXT,
  linking_code_expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT false,
  last_interaction_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, provider)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_messaging_channels_provider_chat_unique
  ON public.messaging_channels (provider, external_chat_id)
  WHERE external_chat_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_messaging_channels_linking_code
  ON public.messaging_channels (provider, linking_code)
  WHERE linking_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_messaging_channels_user_id
  ON public.messaging_channels (user_id);

-- 2. Configurações de Chave de IA por usuário (BYOK criptografada no servidor)
CREATE TABLE IF NOT EXISTS public.user_ai_settings (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  ai_key_mode TEXT NOT NULL DEFAULT 'PLATFORM' CHECK (ai_key_mode IN ('PLATFORM', 'USER_BYOK')),
  encrypted_gemini_key TEXT,
  key_last4 TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Rascunhos pendentes de confirmação (Resumo -> Confirmar / Cancelar)
CREATE TABLE IF NOT EXISTS public.messaging_pending_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES public.messaging_channels(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  action_type TEXT NOT NULL DEFAULT 'CREATE_TRANSACTION',
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED')),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '15 minutes'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_messaging_pending_actions_channel_status
  ON public.messaging_pending_actions (channel_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_messaging_pending_actions_user_id
  ON public.messaging_pending_actions (user_id);

-- 4. Auditoria e histórico de interações via canais
CREATE TABLE IF NOT EXISTS public.messaging_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID REFERENCES public.messaging_channels(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('telegram', 'whatsapp')),
  message_type TEXT NOT NULL CHECK (message_type IN ('text', 'audio', 'image', 'pdf', 'command')),
  intent TEXT NOT NULL,
  transaction_id UUID,
  summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_messaging_logs_user_created
  ON public.messaging_logs (user_id, created_at DESC);

-- 5. Política de chave de IA por Plano e Override individual por Usuário (Admin)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'plans'
  ) THEN
    ALTER TABLE public.plans
      ADD COLUMN IF NOT EXISTS ai_key_policy TEXT NOT NULL DEFAULT 'HYBRID'
      CHECK (ai_key_policy IN ('PLATFORM', 'USER_BYOK', 'HYBRID'));
  END IF;
END $$;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS ai_key_policy_override TEXT
  CHECK (ai_key_policy_override IS NULL OR ai_key_policy_override IN ('PLATFORM', 'USER_BYOK', 'HYBRID'));

-- ============================================================================
-- SEGURANÇA: ROW LEVEL SECURITY + GRANTS EXPLÍCITOS DA DATA API (SUPABASE)
-- ============================================================================

-- messaging_channels
ALTER TABLE public.messaging_channels ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.messaging_channels TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.messaging_channels TO authenticated;
GRANT ALL ON public.messaging_channels TO service_role;

DROP POLICY IF EXISTS "Users can view own messaging_channels" ON public.messaging_channels;
CREATE POLICY "Users can view own messaging_channels"
  ON public.messaging_channels
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('ADMIN', 'SUPER_ADMIN')
    )
  );

DROP POLICY IF EXISTS "Users can insert own messaging_channels" ON public.messaging_channels;
CREATE POLICY "Users can insert own messaging_channels"
  ON public.messaging_channels
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('ADMIN', 'SUPER_ADMIN')
    )
  );

DROP POLICY IF EXISTS "Users can update own messaging_channels" ON public.messaging_channels;
CREATE POLICY "Users can update own messaging_channels"
  ON public.messaging_channels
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

DROP POLICY IF EXISTS "Users can delete own messaging_channels" ON public.messaging_channels;
CREATE POLICY "Users can delete own messaging_channels"
  ON public.messaging_channels
  FOR DELETE
  TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('ADMIN', 'SUPER_ADMIN')
    )
  );

-- user_ai_settings
ALTER TABLE public.user_ai_settings ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.user_ai_settings TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_ai_settings TO authenticated;
GRANT ALL ON public.user_ai_settings TO service_role;

DROP POLICY IF EXISTS "Users can view own user_ai_settings" ON public.user_ai_settings;
CREATE POLICY "Users can view own user_ai_settings"
  ON public.user_ai_settings
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('ADMIN', 'SUPER_ADMIN')
    )
  );

DROP POLICY IF EXISTS "Users can upsert own user_ai_settings" ON public.user_ai_settings;
CREATE POLICY "Users can upsert own user_ai_settings"
  ON public.user_ai_settings
  FOR ALL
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

-- messaging_pending_actions
ALTER TABLE public.messaging_pending_actions ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.messaging_pending_actions TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.messaging_pending_actions TO authenticated;
GRANT ALL ON public.messaging_pending_actions TO service_role;

DROP POLICY IF EXISTS "Users can view own messaging_pending_actions" ON public.messaging_pending_actions;
CREATE POLICY "Users can view own messaging_pending_actions"
  ON public.messaging_pending_actions
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('ADMIN', 'SUPER_ADMIN')
    )
  );

-- messaging_logs
ALTER TABLE public.messaging_logs ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.messaging_logs TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.messaging_logs TO authenticated;
GRANT ALL ON public.messaging_logs TO service_role;

DROP POLICY IF EXISTS "Users can view own messaging_logs" ON public.messaging_logs;
CREATE POLICY "Users can view own messaging_logs"
  ON public.messaging_logs
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('ADMIN', 'SUPER_ADMIN')
    )
  );
