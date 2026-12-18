-- ============================================================================
-- MIGRATION CONSOLIDADA DE ENDURECIMENTO SQL, RLS, RPCS E SCHEMA
-- Cobre: SEC-04, SEC-05 (SQL), SEC-08, SEC-09, SEC-10, SEC-11 (SQL),
--        SEC-18, SEC-21, BUG-01, BUG-04, BUG-15
-- 100% idempotente.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. RECONCILIAÇÃO DE SCHEMA, CONSTRAINTS E AUDITORIA ADMIN
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  interval text NOT NULL DEFAULT 'MONTHLY'
    CHECK (interval IN ('MONTHLY', 'QUARTERLY', 'SEMESTER', 'ANNUAL')),
  price numeric(12, 2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  description text,
  ai_key_policy text NOT NULL DEFAULT 'HYBRID'
    CHECK (ai_key_policy IN ('PLATFORM', 'USER_BYOK', 'HYBRID')),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.plans TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.plans TO authenticated;
GRANT ALL ON public.plans TO service_role;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS permissions jsonb DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS subscription_start_date timestamptz,
  ADD COLUMN IF NOT EXISTS billing_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_invoice_id uuid,
  ADD COLUMN IF NOT EXISTS photo_url text,
  ADD COLUMN IF NOT EXISTS plan_id uuid REFERENCES public.plans(id),
  ADD COLUMN IF NOT EXISTS payment_status text DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS expiration_date timestamptz,
  ADD COLUMN IF NOT EXISTS subscription_price numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ai_key_policy_override text;

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS initial_balance numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS icon text;

CREATE TABLE IF NOT EXISTS public.description_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_description_suggestions_user_text
  ON public.description_suggestions (user_id, text);

ALTER TABLE public.description_suggestions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.description_suggestions TO authenticated;
GRANT ALL ON public.description_suggestions TO service_role;

CREATE TABLE IF NOT EXISTS public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount numeric NOT NULL,
  status text NOT NULL,
  due_date timestamptz NOT NULL,
  paid_at timestamptz,
  reference_month text NOT NULL,
  pdf_url text,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.invoices TO authenticated;
GRANT ALL ON public.invoices TO service_role;

CREATE TABLE IF NOT EXISTS public.investment_assets (
  id uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  ticker text,
  name text NOT NULL,
  type text NOT NULL,
  current_price numeric DEFAULT 0,
  quantity numeric DEFAULT 0,
  average_price numeric DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.investment_assets ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.investment_assets TO authenticated;
GRANT ALL ON public.investment_assets TO service_role;

CREATE TABLE IF NOT EXISTS public.investment_transactions (
  id uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  asset_id uuid REFERENCES public.investment_assets(id) ON DELETE CASCADE NOT NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  type text NOT NULL,
  quantity numeric NOT NULL,
  price numeric NOT NULL,
  total_amount numeric NOT NULL,
  date date NOT NULL,
  fees numeric DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.investment_transactions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.investment_transactions TO authenticated;
GRANT ALL ON public.investment_transactions TO service_role;

-- Tabela de auditoria para ações administrativas sensíveis (SEC-18)
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  target_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created_at
  ON public.admin_audit_logs (created_at DESC);

ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.admin_audit_logs TO authenticated;
GRANT ALL ON public.admin_audit_logs TO service_role;

-- Constraints de domínio e FK condicional (NOT VALID para não quebrar legado)
DO $$
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_role_check') THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_role_check
      CHECK (role IN ('SUPER_ADMIN', 'ADMIN', 'USER', 'VIEWER')) NOT VALID;
  END IF;

  IF to_regclass('public.transactions') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_type_check') THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_type_check
      CHECK (type IN ('INCOME', 'EXPENSE', 'TRANSFER')) NOT VALID;
  END IF;

  IF to_regclass('public.transactions') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_status_check') THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_status_check
      CHECK (status IN ('PAID', 'PENDING')) NOT VALID;
  END IF;

  IF to_regclass('public.invoices') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_status_check') THEN
    ALTER TABLE public.invoices
      ADD CONSTRAINT invoices_status_check
      CHECK (status IN ('PAID', 'PENDING', 'OVERDUE', 'SUSPENDED')) NOT VALID;
  END IF;

  IF to_regclass('public.messaging_logs') IS NOT NULL
     AND to_regclass('public.transactions') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messaging_logs_transaction_id_fkey')
     AND EXISTS (
       SELECT 1
       FROM information_schema.columns c1
       JOIN information_schema.columns c2
         ON c1.table_schema = 'public' AND c1.table_name = 'messaging_logs' AND c1.column_name = 'transaction_id'
        AND c2.table_schema = 'public' AND c2.table_name = 'transactions' AND c2.column_name = 'id'
        AND c1.data_type = c2.data_type
     ) THEN
    ALTER TABLE public.messaging_logs
      ADD CONSTRAINT messaging_logs_transaction_id_fkey
      FOREIGN KEY (transaction_id) REFERENCES public.transactions(id) ON DELETE SET NULL NOT VALID;
  END IF;
END $$;

-- Garante trigger handle_new_user em auth.users
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, name, role, is_active, account_type)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data ->> 'name', NEW.raw_user_meta_data ->> 'full_name', split_part(COALESCE(NEW.email, ''), '@', 1)),
    'USER',
    true,
    COALESCE(NULLIF(NEW.raw_user_meta_data ->> 'account_type', ''), 'PERSONAL')
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 2. FUNÇÕES AUXILIARES SECURITY DEFINER COM SEARCH_PATH TRAVADO (SEC-08/SEC-09)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  RETURN COALESCE(
    (
      SELECT role IN ('ADMIN', 'SUPER_ADMIN') AND COALESCE(is_active, false) = true
      FROM public.profiles
      WHERE id = auth.uid()
    ),
    false
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  RETURN COALESCE(
    (
      SELECT role = 'SUPER_ADMIN' AND COALESCE(is_active, false) = true
      FROM public.profiles
      WHERE id = auth.uid()
    ),
    false
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.can_access_tenant(
  p_tenant_user_id uuid,
  p_permission text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid;
  v_profile record;
  v_owner record;
BEGIN
  IF p_tenant_user_id IS NULL THEN
    RETURN false;
  END IF;

  IF public.is_admin() THEN
    RETURN true;
  END IF;

  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT id, owner_id, is_active, payment_status, permissions
    INTO v_profile
    FROM public.profiles
   WHERE id = v_uid;

  IF NOT FOUND OR COALESCE(v_profile.is_active, false) = false THEN
    RETURN false;
  END IF;

  -- Dono acessando o próprio tenant
  IF v_uid = p_tenant_user_id THEN
    IF p_permission IS NOT NULL AND COALESCE(v_profile.payment_status, 'PAID') = 'SUSPENDED' THEN
      RETURN false;
    END IF;
    RETURN true;
  END IF;

  -- Membro de equipe acessando o tenant do owner_id
  IF v_profile.owner_id IS DISTINCT FROM p_tenant_user_id THEN
    RETURN false;
  END IF;

  SELECT id, is_active, payment_status
    INTO v_owner
    FROM public.profiles
   WHERE id = p_tenant_user_id;

  IF NOT FOUND OR COALESCE(v_owner.is_active, false) = false THEN
    RETURN false;
  END IF;

  IF p_permission IS NOT NULL THEN
    IF COALESCE(v_owner.payment_status, 'PAID') = 'SUSPENDED' THEN
      RETURN false;
    END IF;

    IF COALESCE((v_profile.permissions ->> p_permission)::boolean, false) = false THEN
      RETURN false;
    END IF;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.can_access_tenant(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_tenant(uuid, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. PROTEÇÃO DE COLUNAS SENSÍVEIS EM PUBLIC.PROFILES + RLS COM WITH CHECK (SEC-05)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.protect_profile_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_jwt_role text;
  v_uid uuid;
BEGIN
  v_jwt_role := COALESCE(current_setting('request.jwt.claim.role', true), '');
  IF current_user IN ('postgres', 'supabase_admin') OR v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Autenticação obrigatória para alterar perfil.';
  END IF;

  IF public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  IF public.is_admin() THEN
    IF OLD.role = 'SUPER_ADMIN' OR NEW.role = 'SUPER_ADMIN' THEN
      RAISE EXCEPTION 'Apenas Super Admin pode alterar ou atribuir o papel SUPER_ADMIN.';
    END IF;
    RETURN NEW;
  END IF;

  -- Dono alterando membro da própria equipe
  IF OLD.owner_id = v_uid THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
       OR NEW.expiration_date IS DISTINCT FROM OLD.expiration_date
       OR NEW.subscription_price IS DISTINCT FROM OLD.subscription_price
       OR NEW.plan_id IS DISTINCT FROM OLD.plan_id
       OR NEW.payment_status IS DISTINCT FROM OLD.payment_status
       OR NEW.ai_key_policy_override IS DISTINCT FROM OLD.ai_key_policy_override
       OR NEW.billing_attempts IS DISTINCT FROM OLD.billing_attempts
       OR NEW.last_invoice_id IS DISTINCT FROM OLD.last_invoice_id
       OR NEW.subscription_start_date IS DISTINCT FROM OLD.subscription_start_date THEN
      RAISE EXCEPTION 'Permissão negada para alterar campos privilegiados de membro da equipe.';
    END IF;
    RETURN NEW;
  END IF;

  -- Usuário comum alterando o próprio perfil
  IF OLD.id = v_uid THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.expiration_date IS DISTINCT FROM OLD.expiration_date
       OR NEW.subscription_price IS DISTINCT FROM OLD.subscription_price
       OR NEW.plan_id IS DISTINCT FROM OLD.plan_id
       OR NEW.payment_status IS DISTINCT FROM OLD.payment_status
       OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
       OR NEW.permissions IS DISTINCT FROM OLD.permissions
       OR NEW.ai_key_policy_override IS DISTINCT FROM OLD.ai_key_policy_override
       OR NEW.billing_attempts IS DISTINCT FROM OLD.billing_attempts
       OR NEW.last_invoice_id IS DISTINCT FROM OLD.last_invoice_id
       OR NEW.subscription_start_date IS DISTINCT FROM OLD.subscription_start_date THEN
      RAISE EXCEPTION 'Permissão negada para alterar campos administrativos ou de assinatura.';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Acesso negado ao atualizar perfil.';
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_sensitive_columns ON public.profiles;
CREATE TRIGGER trg_protect_profile_sensitive_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_sensitive_columns();

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE, DELETE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;

DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
CREATE POLICY "Admins can view all profiles"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins can update all profiles" ON public.profiles;
CREATE POLICY "Admins can update all profiles"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Owners can view their team members" ON public.profiles;
CREATE POLICY "Owners can view their team members"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid());

DROP POLICY IF EXISTS "Owners can update their team members" ON public.profiles;
CREATE POLICY "Owners can update their team members"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "Owners can delete their team members" ON public.profiles;
CREATE POLICY "Owners can delete their team members"
  ON public.profiles FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 4. ENDURECIMENTO DAS RPCS: create_team_member & admin_update_user_password
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.create_team_member(text, text, text, uuid, jsonb);
CREATE OR REPLACE FUNCTION public.create_team_member(
  p_email text,
  p_password text,
  p_full_name text,
  p_owner_uuid uuid,
  p_perms jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_catalog
AS $$
DECLARE
  v_caller_id uuid;
  v_caller record;
  v_effective_owner uuid;
  v_user_id uuid;
  v_encrypted_pw text;
  v_clean_email text;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Autenticação obrigatória para criar membro da equipe.';
  END IF;

  SELECT id, role, is_active, owner_id, payment_status
    INTO v_caller
    FROM public.profiles
   WHERE id = v_caller_id;

  IF NOT FOUND OR COALESCE(v_caller.is_active, false) = false THEN
    RAISE EXCEPTION 'Conta inativa ou não encontrada.';
  END IF;

  IF v_caller.owner_id IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Sub-usuários não podem criar outros membros da equipe.';
  END IF;

  IF COALESCE(v_caller.payment_status, 'PAID') = 'SUSPENDED' AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Conta suspensa não pode adicionar membros da equipe.';
  END IF;

  -- Nunca confia em p_owner_uuid para usuário comum: força o próprio chamador
  IF public.is_admin() AND p_owner_uuid IS NOT NULL THEN
    v_effective_owner := p_owner_uuid;
  ELSE
    IF p_owner_uuid IS NOT NULL AND p_owner_uuid <> v_caller_id THEN
      RAISE EXCEPTION 'Não autorizado a criar membros para outro proprietário.';
    END IF;
    v_effective_owner := v_caller_id;
  END IF;

  v_clean_email := lower(trim(COALESCE(p_email, '')));
  IF v_clean_email = '' OR position('@' in v_clean_email) = 0 THEN
    RAISE EXCEPTION 'E-mail inválido.';
  END IF;

  IF p_password IS NULL OR char_length(p_password) < 6 THEN
    RAISE EXCEPTION 'A senha deve ter no mínimo 6 caracteres.';
  END IF;

  IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_clean_email) THEN
    RAISE EXCEPTION 'Já existe um usuário cadastrado com este e-mail.';
  END IF;

  v_user_id := gen_random_uuid();
  v_encrypted_pw := extensions.crypt(p_password, extensions.gen_salt('bf'));

  INSERT INTO auth.users (
    id,
    instance_id,
    email,
    encrypted_password,
    email_confirmed_at,
    raw_user_meta_data,
    created_at,
    updated_at,
    role,
    aud
  )
  VALUES (
    v_user_id,
    '00000000-0000-0000-0000-000000000000',
    v_clean_email,
    v_encrypted_pw,
    now(),
    jsonb_build_object('name', COALESCE(NULLIF(trim(p_full_name), ''), split_part(v_clean_email, '@', 1))),
    now(),
    now(),
    'authenticated',
    'authenticated'
  )
  RETURNING id INTO v_user_id;

  INSERT INTO public.profiles (
    id,
    email,
    name,
    owner_id,
    permissions,
    role,
    is_active
  )
  VALUES (
    v_user_id,
    v_clean_email,
    COALESCE(NULLIF(trim(p_full_name), ''), split_part(v_clean_email, '@', 1)),
    v_effective_owner,
    COALESCE(p_perms, '{}'::jsonb),
    'VIEWER',
    true
  )
  ON CONFLICT (id) DO UPDATE
  SET
    name = EXCLUDED.name,
    owner_id = EXCLUDED.owner_id,
    permissions = EXCLUDED.permissions,
    role = 'VIEWER',
    is_active = true;
END;
$$;

REVOKE ALL ON FUNCTION public.create_team_member(text, text, text, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_team_member(text, text, text, uuid, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_update_user_password(
  p_target_user_id uuid,
  p_new_password text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_catalog
AS $$
DECLARE
  v_caller_id uuid;
  v_caller_role text;
  v_caller_active boolean;
  v_target_role text;
  v_encrypted_pw text;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  SELECT role, is_active
    INTO v_caller_role, v_caller_active
    FROM public.profiles
   WHERE id = v_caller_id;

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('SUPER_ADMIN', 'ADMIN') OR COALESCE(v_caller_active, false) = false THEN
    RAISE EXCEPTION 'Acesso negado. Apenas administradores autorizados podem alterar senhas.';
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuário alvo inválido.';
  END IF;

  IF p_new_password IS NULL OR char_length(p_new_password) < 6 THEN
    RAISE EXCEPTION 'A nova senha deve ter no mínimo 6 caracteres.';
  END IF;

  SELECT role
    INTO v_target_role
    FROM public.profiles
   WHERE id = p_target_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Perfil alvo não encontrado.';
  END IF;

  IF v_target_role IN ('SUPER_ADMIN', 'ADMIN') AND v_caller_role <> 'SUPER_ADMIN' THEN
    RAISE EXCEPTION 'Apenas um Super Admin pode alterar a senha de contas administrativas.';
  END IF;

  v_encrypted_pw := extensions.crypt(p_new_password, extensions.gen_salt('bf'));

  UPDATE auth.users
     SET encrypted_password = v_encrypted_pw,
         updated_at = now()
   WHERE id = p_target_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usuário não encontrado na base de autenticação.';
  END IF;

  INSERT INTO public.admin_audit_logs (actor_id, target_user_id, action, metadata)
  VALUES (
    v_caller_id,
    p_target_user_id,
    'ADMIN_PASSWORD_RESET',
    jsonb_build_object('target_role', v_target_role)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_user_password(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_user_password(uuid, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. POLÍTICAS RLS GRANULARES E VALIDAÇÃO DE FKS PARENTAIS (SEC-09/SEC-11/BUG-04)
-- ----------------------------------------------------------------------------

-- 5.1 PLANS
DROP POLICY IF EXISTS "plans_select_public" ON public.plans;
CREATE POLICY "plans_select_public"
  ON public.plans FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "plans_admin_insert" ON public.plans;
CREATE POLICY "plans_admin_insert"
  ON public.plans FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "plans_admin_update" ON public.plans;
CREATE POLICY "plans_admin_update"
  ON public.plans FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "plans_admin_delete" ON public.plans;
CREATE POLICY "plans_admin_delete"
  ON public.plans FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- 5.2 ACCOUNTS
ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.accounts TO authenticated;
GRANT ALL ON public.accounts TO service_role;

DROP POLICY IF EXISTS "Admins can view all accounts" ON public.accounts;
DROP POLICY IF EXISTS "accounts_select_policy" ON public.accounts;
CREATE POLICY "accounts_select_policy"
  ON public.accounts FOR SELECT
  TO authenticated
  USING (public.can_access_tenant(user_id, NULL));

DROP POLICY IF EXISTS "accounts_insert_policy" ON public.accounts;
CREATE POLICY "accounts_insert_policy"
  ON public.accounts FOR INSERT
  TO authenticated
  WITH CHECK (public.can_access_tenant(user_id, 'manageAccounts'));

DROP POLICY IF EXISTS "accounts_update_policy" ON public.accounts;
CREATE POLICY "accounts_update_policy"
  ON public.accounts FOR UPDATE
  TO authenticated
  USING (public.can_access_tenant(user_id, 'manageAccounts'))
  WITH CHECK (public.can_access_tenant(user_id, 'manageAccounts'));

DROP POLICY IF EXISTS "accounts_delete_policy" ON public.accounts;
CREATE POLICY "accounts_delete_policy"
  ON public.accounts FOR DELETE
  TO authenticated
  USING (public.can_access_tenant(user_id, 'manageAccounts'));

-- 5.3 CATEGORIES
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.categories TO authenticated;
GRANT ALL ON public.categories TO service_role;

DROP POLICY IF EXISTS "Admins can view all categories" ON public.categories;
DROP POLICY IF EXISTS "categories_select_policy" ON public.categories;
CREATE POLICY "categories_select_policy"
  ON public.categories FOR SELECT
  TO authenticated
  USING (public.can_access_tenant(user_id, NULL));

DROP POLICY IF EXISTS "categories_insert_policy" ON public.categories;
CREATE POLICY "categories_insert_policy"
  ON public.categories FOR INSERT
  TO authenticated
  WITH CHECK (
    public.can_access_tenant(user_id, 'manageCategories')
    AND (
      categories.parent_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.categories p
        WHERE p.id::text = categories.parent_id::text
          AND p.user_id::text = categories.user_id::text
      )
    )
  );

DROP POLICY IF EXISTS "categories_update_policy" ON public.categories;
CREATE POLICY "categories_update_policy"
  ON public.categories FOR UPDATE
  TO authenticated
  USING (public.can_access_tenant(user_id, 'manageCategories'))
  WITH CHECK (
    public.can_access_tenant(user_id, 'manageCategories')
    AND (
      categories.parent_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.categories p
        WHERE p.id::text = categories.parent_id::text
          AND p.user_id::text = categories.user_id::text
      )
    )
  );

DROP POLICY IF EXISTS "categories_delete_policy" ON public.categories;
CREATE POLICY "categories_delete_policy"
  ON public.categories FOR DELETE
  TO authenticated
  USING (public.can_access_tenant(user_id, 'manageCategories'));

-- 5.4 PAYMENT_METHODS
ALTER TABLE public.payment_methods ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payment_methods TO authenticated;
GRANT ALL ON public.payment_methods TO service_role;

DROP POLICY IF EXISTS "Admins can view all payment methods" ON public.payment_methods;
DROP POLICY IF EXISTS "payment_methods_select_policy" ON public.payment_methods;
CREATE POLICY "payment_methods_select_policy"
  ON public.payment_methods FOR SELECT
  TO authenticated
  USING (public.can_access_tenant(user_id, NULL));

DROP POLICY IF EXISTS "payment_methods_insert_policy" ON public.payment_methods;
CREATE POLICY "payment_methods_insert_policy"
  ON public.payment_methods FOR INSERT
  TO authenticated
  WITH CHECK (public.can_access_tenant(user_id, 'manageAccounts'));

DROP POLICY IF EXISTS "payment_methods_update_policy" ON public.payment_methods;
CREATE POLICY "payment_methods_update_policy"
  ON public.payment_methods FOR UPDATE
  TO authenticated
  USING (public.can_access_tenant(user_id, 'manageAccounts'))
  WITH CHECK (public.can_access_tenant(user_id, 'manageAccounts'));

DROP POLICY IF EXISTS "payment_methods_delete_policy" ON public.payment_methods;
CREATE POLICY "payment_methods_delete_policy"
  ON public.payment_methods FOR DELETE
  TO authenticated
  USING (public.can_access_tenant(user_id, 'manageAccounts'));

-- 5.5 TRANSACTIONS
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.transactions TO authenticated;
GRANT ALL ON public.transactions TO service_role;

DROP POLICY IF EXISTS "Admins can view all transactions" ON public.transactions;
DROP POLICY IF EXISTS "Users can manage company transactions" ON public.transactions;
DROP POLICY IF EXISTS "transactions_select_policy" ON public.transactions;
CREATE POLICY "transactions_select_policy"
  ON public.transactions FOR SELECT
  TO authenticated
  USING (public.can_access_tenant(user_id, NULL));

DROP POLICY IF EXISTS "transactions_insert_policy" ON public.transactions;
DROP POLICY IF EXISTS "transactions_update_policy" ON public.transactions;
DO $$
BEGIN
  IF to_regclass('public.contacts') IS NOT NULL
     AND to_regclass('public.credit_cards') IS NOT NULL
     AND to_regclass('public.assets') IS NOT NULL THEN
    CREATE POLICY "transactions_insert_policy"
      ON public.transactions FOR INSERT
      TO authenticated
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND (transactions.account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = transactions.account_id::text AND a.user_id::text = transactions.user_id::text))
        AND (transactions.to_account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = transactions.to_account_id::text AND a.user_id::text = transactions.user_id::text))
        AND (transactions.category_id IS NULL OR EXISTS (SELECT 1 FROM public.categories c WHERE c.id::text = transactions.category_id::text AND c.user_id::text = transactions.user_id::text))
        AND (transactions.contact_id IS NULL OR EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id::text = transactions.contact_id::text AND ct.user_id::text = transactions.user_id::text))
        AND (transactions.credit_card_id IS NULL OR EXISTS (SELECT 1 FROM public.credit_cards cc WHERE cc.id::text = transactions.credit_card_id::text AND cc.user_id::text = transactions.user_id::text))
        AND (transactions.asset_id IS NULL OR EXISTS (SELECT 1 FROM public.assets ast WHERE ast.id::text = transactions.asset_id::text AND ast.user_id::text = transactions.user_id::text))
      );

    CREATE POLICY "transactions_update_policy"
      ON public.transactions FOR UPDATE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'))
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND (transactions.account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = transactions.account_id::text AND a.user_id::text = transactions.user_id::text))
        AND (transactions.to_account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = transactions.to_account_id::text AND a.user_id::text = transactions.user_id::text))
        AND (transactions.category_id IS NULL OR EXISTS (SELECT 1 FROM public.categories c WHERE c.id::text = transactions.category_id::text AND c.user_id::text = transactions.user_id::text))
        AND (transactions.contact_id IS NULL OR EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id::text = transactions.contact_id::text AND ct.user_id::text = transactions.user_id::text))
        AND (transactions.credit_card_id IS NULL OR EXISTS (SELECT 1 FROM public.credit_cards cc WHERE cc.id::text = transactions.credit_card_id::text AND cc.user_id::text = transactions.user_id::text))
        AND (transactions.asset_id IS NULL OR EXISTS (SELECT 1 FROM public.assets ast WHERE ast.id::text = transactions.asset_id::text AND ast.user_id::text = transactions.user_id::text))
      );
  ELSE
    CREATE POLICY "transactions_insert_policy"
      ON public.transactions FOR INSERT
      TO authenticated
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND (transactions.account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = transactions.account_id::text AND a.user_id::text = transactions.user_id::text))
        AND (transactions.to_account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = transactions.to_account_id::text AND a.user_id::text = transactions.user_id::text))
        AND (transactions.category_id IS NULL OR EXISTS (SELECT 1 FROM public.categories c WHERE c.id::text = transactions.category_id::text AND c.user_id::text = transactions.user_id::text))
      );

    CREATE POLICY "transactions_update_policy"
      ON public.transactions FOR UPDATE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'))
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND (transactions.account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = transactions.account_id::text AND a.user_id::text = transactions.user_id::text))
        AND (transactions.to_account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = transactions.to_account_id::text AND a.user_id::text = transactions.user_id::text))
        AND (transactions.category_id IS NULL OR EXISTS (SELECT 1 FROM public.categories c WHERE c.id::text = transactions.category_id::text AND c.user_id::text = transactions.user_id::text))
      );
  END IF;
END $$;

DROP POLICY IF EXISTS "transactions_delete_policy" ON public.transactions;
CREATE POLICY "transactions_delete_policy"
  ON public.transactions FOR DELETE
  TO authenticated
  USING (public.can_access_tenant(user_id, 'manageTransactions'));

-- 5.6 CONTACTS
DO $$
BEGIN
  IF to_regclass('public.contacts') IS NOT NULL THEN
    DROP POLICY IF EXISTS "contacts_select_policy" ON public.contacts;
    CREATE POLICY "contacts_select_policy"
      ON public.contacts FOR SELECT
      TO authenticated
      USING (public.can_access_tenant(user_id, NULL));

    DROP POLICY IF EXISTS "contacts_insert_policy" ON public.contacts;
    CREATE POLICY "contacts_insert_policy"
      ON public.contacts FOR INSERT
      TO authenticated
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND (contacts.banker_id IS NULL OR EXISTS (SELECT 1 FROM public.contacts b WHERE b.id::text = contacts.banker_id::text AND b.user_id::text = contacts.user_id::text))
      );

    DROP POLICY IF EXISTS "contacts_update_policy" ON public.contacts;
    CREATE POLICY "contacts_update_policy"
      ON public.contacts FOR UPDATE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'))
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND (contacts.banker_id IS NULL OR EXISTS (SELECT 1 FROM public.contacts b WHERE b.id::text = contacts.banker_id::text AND b.user_id::text = contacts.user_id::text))
      );

    DROP POLICY IF EXISTS "contacts_delete_policy" ON public.contacts;
    CREATE POLICY "contacts_delete_policy"
      ON public.contacts FOR DELETE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'));
  END IF;
END $$;

-- 5.7 LOANS & LOAN_PAYMENTS
DO $$
BEGIN
  IF to_regclass('public.loans') IS NOT NULL THEN
    DROP POLICY IF EXISTS "loans_select_policy" ON public.loans;
    CREATE POLICY "loans_select_policy"
      ON public.loans FOR SELECT
      TO authenticated
      USING (public.can_access_tenant(user_id, NULL));

    DROP POLICY IF EXISTS "loans_insert_policy" ON public.loans;
    DROP POLICY IF EXISTS "loans_update_policy" ON public.loans;
    IF to_regclass('public.contacts') IS NOT NULL THEN
      CREATE POLICY "loans_insert_policy"
        ON public.loans FOR INSERT
        TO authenticated
        WITH CHECK (
          public.can_access_tenant(user_id, 'manageTransactions')
          AND (loans.contact_id IS NULL OR EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id::text = loans.contact_id::text AND ct.user_id::text = loans.user_id::text))
          AND (loans.banker_id IS NULL OR EXISTS (SELECT 1 FROM public.contacts bk WHERE bk.id::text = loans.banker_id::text AND bk.user_id::text = loans.user_id::text))
          AND (loans.account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = loans.account_id::text AND a.user_id::text = loans.user_id::text))
        );

      CREATE POLICY "loans_update_policy"
        ON public.loans FOR UPDATE
        TO authenticated
        USING (public.can_access_tenant(user_id, 'manageTransactions'))
        WITH CHECK (
          public.can_access_tenant(user_id, 'manageTransactions')
          AND (loans.contact_id IS NULL OR EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id::text = loans.contact_id::text AND ct.user_id::text = loans.user_id::text))
          AND (loans.banker_id IS NULL OR EXISTS (SELECT 1 FROM public.contacts bk WHERE bk.id::text = loans.banker_id::text AND bk.user_id::text = loans.user_id::text))
          AND (loans.account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = loans.account_id::text AND a.user_id::text = loans.user_id::text))
        );
    ELSE
      CREATE POLICY "loans_insert_policy"
        ON public.loans FOR INSERT
        TO authenticated
        WITH CHECK (
          public.can_access_tenant(user_id, 'manageTransactions')
          AND (loans.account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = loans.account_id::text AND a.user_id::text = loans.user_id::text))
        );

      CREATE POLICY "loans_update_policy"
        ON public.loans FOR UPDATE
        TO authenticated
        USING (public.can_access_tenant(user_id, 'manageTransactions'))
        WITH CHECK (
          public.can_access_tenant(user_id, 'manageTransactions')
          AND (loans.account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = loans.account_id::text AND a.user_id::text = loans.user_id::text))
        );
    END IF;

    DROP POLICY IF EXISTS "loans_delete_policy" ON public.loans;
    CREATE POLICY "loans_delete_policy"
      ON public.loans FOR DELETE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'));
  END IF;

  IF to_regclass('public.loan_payments') IS NOT NULL AND to_regclass('public.loans') IS NOT NULL THEN
    DROP POLICY IF EXISTS "loan_payments_select_policy" ON public.loan_payments;
    CREATE POLICY "loan_payments_select_policy"
      ON public.loan_payments FOR SELECT
      TO authenticated
      USING (public.can_access_tenant(user_id, NULL));

    DROP POLICY IF EXISTS "loan_payments_insert_policy" ON public.loan_payments;
    CREATE POLICY "loan_payments_insert_policy"
      ON public.loan_payments FOR INSERT
      TO authenticated
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND EXISTS (SELECT 1 FROM public.loans l WHERE l.id::text = loan_payments.loan_id::text AND l.user_id::text = loan_payments.user_id::text)
        AND (loan_payments.account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = loan_payments.account_id::text AND a.user_id::text = loan_payments.user_id::text))
      );

    DROP POLICY IF EXISTS "loan_payments_update_policy" ON public.loan_payments;
    CREATE POLICY "loan_payments_update_policy"
      ON public.loan_payments FOR UPDATE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'))
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND EXISTS (SELECT 1 FROM public.loans l WHERE l.id::text = loan_payments.loan_id::text AND l.user_id::text = loan_payments.user_id::text)
        AND (loan_payments.account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = loan_payments.account_id::text AND a.user_id::text = loan_payments.user_id::text))
      );

    DROP POLICY IF EXISTS "loan_payments_delete_policy" ON public.loan_payments;
    CREATE POLICY "loan_payments_delete_policy"
      ON public.loan_payments FOR DELETE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'));
  END IF;
END $$;

-- 5.8 CREDIT_CARDS, CREDIT_CARD_INVOICE_PAYMENTS & TRANSACTION_SPLITS
DO $$
BEGIN
  IF to_regclass('public.credit_cards') IS NOT NULL THEN
    DROP POLICY IF EXISTS "credit_cards_select_policy" ON public.credit_cards;
    CREATE POLICY "credit_cards_select_policy"
      ON public.credit_cards FOR SELECT
      TO authenticated
      USING (public.can_access_tenant(user_id, NULL));

    DROP POLICY IF EXISTS "credit_cards_insert_policy" ON public.credit_cards;
    CREATE POLICY "credit_cards_insert_policy"
      ON public.credit_cards FOR INSERT
      TO authenticated
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND (credit_cards.default_payment_account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = credit_cards.default_payment_account_id::text AND a.user_id::text = credit_cards.user_id::text))
      );

    DROP POLICY IF EXISTS "credit_cards_update_policy" ON public.credit_cards;
    CREATE POLICY "credit_cards_update_policy"
      ON public.credit_cards FOR UPDATE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'))
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND (credit_cards.default_payment_account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = credit_cards.default_payment_account_id::text AND a.user_id::text = credit_cards.user_id::text))
      );

    DROP POLICY IF EXISTS "credit_cards_delete_policy" ON public.credit_cards;
    CREATE POLICY "credit_cards_delete_policy"
      ON public.credit_cards FOR DELETE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'));
  END IF;

  IF to_regclass('public.credit_card_invoice_payments') IS NOT NULL AND to_regclass('public.credit_cards') IS NOT NULL THEN
    DROP POLICY IF EXISTS "credit_card_invoice_payments_select_policy" ON public.credit_card_invoice_payments;
    CREATE POLICY "credit_card_invoice_payments_select_policy"
      ON public.credit_card_invoice_payments FOR SELECT
      TO authenticated
      USING (public.can_access_tenant(user_id, NULL));

    DROP POLICY IF EXISTS "credit_card_invoice_payments_insert_policy" ON public.credit_card_invoice_payments;
    CREATE POLICY "credit_card_invoice_payments_insert_policy"
      ON public.credit_card_invoice_payments FOR INSERT
      TO authenticated
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND EXISTS (SELECT 1 FROM public.credit_cards cc WHERE cc.id::text = credit_card_invoice_payments.credit_card_id::text AND cc.user_id::text = credit_card_invoice_payments.user_id::text)
        AND (credit_card_invoice_payments.account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = credit_card_invoice_payments.account_id::text AND a.user_id::text = credit_card_invoice_payments.user_id::text))
      );

    DROP POLICY IF EXISTS "credit_card_invoice_payments_update_policy" ON public.credit_card_invoice_payments;
    CREATE POLICY "credit_card_invoice_payments_update_policy"
      ON public.credit_card_invoice_payments FOR UPDATE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'))
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND EXISTS (SELECT 1 FROM public.credit_cards cc WHERE cc.id::text = credit_card_invoice_payments.credit_card_id::text AND cc.user_id::text = credit_card_invoice_payments.user_id::text)
        AND (credit_card_invoice_payments.account_id IS NULL OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id::text = credit_card_invoice_payments.account_id::text AND a.user_id::text = credit_card_invoice_payments.user_id::text))
      );

    DROP POLICY IF EXISTS "credit_card_invoice_payments_delete_policy" ON public.credit_card_invoice_payments;
    CREATE POLICY "credit_card_invoice_payments_delete_policy"
      ON public.credit_card_invoice_payments FOR DELETE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'));
  END IF;

  IF to_regclass('public.transaction_splits') IS NOT NULL AND to_regclass('public.contacts') IS NOT NULL THEN
    DROP POLICY IF EXISTS "transaction_splits_select_policy" ON public.transaction_splits;
    CREATE POLICY "transaction_splits_select_policy"
      ON public.transaction_splits FOR SELECT
      TO authenticated
      USING (public.can_access_tenant(user_id, NULL));

    DROP POLICY IF EXISTS "transaction_splits_insert_policy" ON public.transaction_splits;
    CREATE POLICY "transaction_splits_insert_policy"
      ON public.transaction_splits FOR INSERT
      TO authenticated
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND EXISTS (SELECT 1 FROM public.transactions st WHERE st.id::text = transaction_splits.source_transaction_id::text AND st.user_id::text = transaction_splits.user_id::text)
        AND (transaction_splits.receivable_transaction_id IS NULL OR EXISTS (SELECT 1 FROM public.transactions rt WHERE rt.id::text = transaction_splits.receivable_transaction_id::text AND rt.user_id::text = transaction_splits.user_id::text))
        AND EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id::text = transaction_splits.contact_id::text AND ct.user_id::text = transaction_splits.user_id::text)
      );

    DROP POLICY IF EXISTS "transaction_splits_update_policy" ON public.transaction_splits;
    CREATE POLICY "transaction_splits_update_policy"
      ON public.transaction_splits FOR UPDATE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'))
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND EXISTS (SELECT 1 FROM public.transactions st WHERE st.id::text = transaction_splits.source_transaction_id::text AND st.user_id::text = transaction_splits.user_id::text)
        AND (transaction_splits.receivable_transaction_id IS NULL OR EXISTS (SELECT 1 FROM public.transactions rt WHERE rt.id::text = transaction_splits.receivable_transaction_id::text AND rt.user_id::text = transaction_splits.user_id::text))
        AND EXISTS (SELECT 1 FROM public.contacts ct WHERE ct.id::text = transaction_splits.contact_id::text AND ct.user_id::text = transaction_splits.user_id::text)
      );

    DROP POLICY IF EXISTS "transaction_splits_delete_policy" ON public.transaction_splits;
    CREATE POLICY "transaction_splits_delete_policy"
      ON public.transaction_splits FOR DELETE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'));
  END IF;
END $$;

-- 5.9 ASSETS & ASSET_VALUATIONS
DO $$
BEGIN
  IF to_regclass('public.assets') IS NOT NULL THEN
    DROP POLICY IF EXISTS "assets_select_policy" ON public.assets;
    CREATE POLICY "assets_select_policy"
      ON public.assets FOR SELECT
      TO authenticated
      USING (public.can_access_tenant(user_id, NULL));

    DROP POLICY IF EXISTS "assets_insert_policy" ON public.assets;
    CREATE POLICY "assets_insert_policy"
      ON public.assets FOR INSERT
      TO authenticated
      WITH CHECK (public.can_access_tenant(user_id, 'manageTransactions'));

    DROP POLICY IF EXISTS "assets_update_policy" ON public.assets;
    CREATE POLICY "assets_update_policy"
      ON public.assets FOR UPDATE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'))
      WITH CHECK (public.can_access_tenant(user_id, 'manageTransactions'));

    DROP POLICY IF EXISTS "assets_delete_policy" ON public.assets;
    CREATE POLICY "assets_delete_policy"
      ON public.assets FOR DELETE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'));
  END IF;

  IF to_regclass('public.asset_valuations') IS NOT NULL AND to_regclass('public.assets') IS NOT NULL THEN
    DROP POLICY IF EXISTS "asset_valuations_select_policy" ON public.asset_valuations;
    CREATE POLICY "asset_valuations_select_policy"
      ON public.asset_valuations FOR SELECT
      TO authenticated
      USING (public.can_access_tenant(user_id, NULL));

    DROP POLICY IF EXISTS "asset_valuations_insert_policy" ON public.asset_valuations;
    CREATE POLICY "asset_valuations_insert_policy"
      ON public.asset_valuations FOR INSERT
      TO authenticated
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND EXISTS (SELECT 1 FROM public.assets a WHERE a.id::text = asset_valuations.asset_id::text AND a.user_id::text = asset_valuations.user_id::text)
      );

    DROP POLICY IF EXISTS "asset_valuations_update_policy" ON public.asset_valuations;
    CREATE POLICY "asset_valuations_update_policy"
      ON public.asset_valuations FOR UPDATE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'))
      WITH CHECK (
        public.can_access_tenant(user_id, 'manageTransactions')
        AND EXISTS (SELECT 1 FROM public.assets a WHERE a.id::text = asset_valuations.asset_id::text AND a.user_id::text = asset_valuations.user_id::text)
      );

    DROP POLICY IF EXISTS "asset_valuations_delete_policy" ON public.asset_valuations;
    CREATE POLICY "asset_valuations_delete_policy"
      ON public.asset_valuations FOR DELETE
      TO authenticated
      USING (public.can_access_tenant(user_id, 'manageTransactions'));
  END IF;
END $$;

-- 5.10 INVESTMENT_ASSETS & INVESTMENT_TRANSACTIONS
ALTER TABLE public.investment_assets ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.investment_assets TO authenticated;
GRANT ALL ON public.investment_assets TO service_role;

DROP POLICY IF EXISTS "investment_assets_select_policy" ON public.investment_assets;
CREATE POLICY "investment_assets_select_policy"
  ON public.investment_assets FOR SELECT
  TO authenticated
  USING (public.can_access_tenant(user_id, NULL));

DROP POLICY IF EXISTS "investment_assets_insert_policy" ON public.investment_assets;
CREATE POLICY "investment_assets_insert_policy"
  ON public.investment_assets FOR INSERT
  TO authenticated
  WITH CHECK (public.can_access_tenant(user_id, 'manageTransactions'));

DROP POLICY IF EXISTS "investment_assets_update_policy" ON public.investment_assets;
CREATE POLICY "investment_assets_update_policy"
  ON public.investment_assets FOR UPDATE
  TO authenticated
  USING (public.can_access_tenant(user_id, 'manageTransactions'))
  WITH CHECK (public.can_access_tenant(user_id, 'manageTransactions'));

DROP POLICY IF EXISTS "investment_assets_delete_policy" ON public.investment_assets;
CREATE POLICY "investment_assets_delete_policy"
  ON public.investment_assets FOR DELETE
  TO authenticated
  USING (public.can_access_tenant(user_id, 'manageTransactions'));

ALTER TABLE public.investment_transactions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.investment_transactions TO authenticated;
GRANT ALL ON public.investment_transactions TO service_role;

DROP POLICY IF EXISTS "investment_transactions_select_policy" ON public.investment_transactions;
CREATE POLICY "investment_transactions_select_policy"
  ON public.investment_transactions FOR SELECT
  TO authenticated
  USING (public.can_access_tenant(user_id, NULL));

DROP POLICY IF EXISTS "investment_transactions_insert_policy" ON public.investment_transactions;
CREATE POLICY "investment_transactions_insert_policy"
  ON public.investment_transactions FOR INSERT
  TO authenticated
  WITH CHECK (
    public.can_access_tenant(user_id, 'manageTransactions')
    AND EXISTS (SELECT 1 FROM public.investment_assets ia WHERE ia.id::text = investment_transactions.asset_id::text AND ia.user_id::text = investment_transactions.user_id::text)
  );

DROP POLICY IF EXISTS "investment_transactions_update_policy" ON public.investment_transactions;
CREATE POLICY "investment_transactions_update_policy"
  ON public.investment_transactions FOR UPDATE
  TO authenticated
  USING (public.can_access_tenant(user_id, 'manageTransactions'))
  WITH CHECK (
    public.can_access_tenant(user_id, 'manageTransactions')
    AND EXISTS (SELECT 1 FROM public.investment_assets ia WHERE ia.id::text = investment_transactions.asset_id::text AND ia.user_id::text = investment_transactions.user_id::text)
  );

DROP POLICY IF EXISTS "investment_transactions_delete_policy" ON public.investment_transactions;
CREATE POLICY "investment_transactions_delete_policy"
  ON public.investment_transactions FOR DELETE
  TO authenticated
  USING (public.can_access_tenant(user_id, 'manageTransactions'));

-- 5.11 DESCRIPTION_SUGGESTIONS
DROP POLICY IF EXISTS "description_suggestions_select_policy" ON public.description_suggestions;
CREATE POLICY "description_suggestions_select_policy"
  ON public.description_suggestions FOR SELECT
  TO authenticated
  USING (public.can_access_tenant(user_id, NULL));

DROP POLICY IF EXISTS "description_suggestions_insert_policy" ON public.description_suggestions;
CREATE POLICY "description_suggestions_insert_policy"
  ON public.description_suggestions FOR INSERT
  TO authenticated
  WITH CHECK (public.can_access_tenant(user_id, 'manageTransactions'));

DROP POLICY IF EXISTS "description_suggestions_update_policy" ON public.description_suggestions;
CREATE POLICY "description_suggestions_update_policy"
  ON public.description_suggestions FOR UPDATE
  TO authenticated
  USING (public.can_access_tenant(user_id, 'manageTransactions'))
  WITH CHECK (public.can_access_tenant(user_id, 'manageTransactions'));

DROP POLICY IF EXISTS "description_suggestions_delete_policy" ON public.description_suggestions;
CREATE POLICY "description_suggestions_delete_policy"
  ON public.description_suggestions FOR DELETE
  TO authenticated
  USING (public.can_access_tenant(user_id, 'manageTransactions'));

-- 5.12 INVOICES (somente admins/backend escrevem faturas)
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.invoices TO authenticated;
GRANT ALL ON public.invoices TO service_role;

DROP POLICY IF EXISTS "Users can view their own invoices" ON public.invoices;
CREATE POLICY "Users can view their own invoices"
  ON public.invoices FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin());

DROP POLICY IF EXISTS "Admins can manage invoices" ON public.invoices;
CREATE POLICY "Admins can manage invoices"
  ON public.invoices FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 5.13 ADMIN_AUDIT_LOGS
DROP POLICY IF EXISTS "Super admins can view admin_audit_logs" ON public.admin_audit_logs;
CREATE POLICY "Super admins can view admin_audit_logs"
  ON public.admin_audit_logs FOR SELECT
  TO authenticated
  USING (public.is_super_admin());

-- 5.14 MESSAGING_CHANNELS, USER_AI_SETTINGS, MESSAGING_PENDING_ACTIONS, MESSAGING_LOGS, MCP_API_KEYS
CREATE OR REPLACE FUNCTION public.protect_messaging_channel_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_jwt_role text;
BEGIN
  v_jwt_role := COALESCE(current_setting('request.jwt.claim.role', true), '');
  IF current_user IN ('postgres', 'supabase_admin') OR v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  -- Permite ao cliente apenas gerar/atualizar linking_code (desativado) ou desconectar (external_chat_id = NULL, is_active = false)
  IF NEW.is_active = true OR NEW.external_chat_id IS NOT NULL OR NEW.external_username IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'Vinculação direta de external_chat_id/is_active só é permitida pelo servidor.';
    END IF;

    IF NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.external_chat_id IS DISTINCT FROM OLD.external_chat_id
       OR NEW.external_username IS DISTINCT FROM OLD.external_username THEN
      RAISE EXCEPTION 'Alteração direta de vínculo de canal não permitida.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.messaging_channels') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_protect_messaging_channel_fields ON public.messaging_channels;
    CREATE TRIGGER trg_protect_messaging_channel_fields
      BEFORE INSERT OR UPDATE ON public.messaging_channels
      FOR EACH ROW
      EXECUTE FUNCTION public.protect_messaging_channel_fields();

    DROP POLICY IF EXISTS "Users can view own messaging_channels" ON public.messaging_channels;
    CREATE POLICY "Users can view own messaging_channels"
      ON public.messaging_channels FOR SELECT
      TO authenticated
      USING (auth.uid() = user_id OR public.is_admin());

    DROP POLICY IF EXISTS "Users can insert own messaging_channels" ON public.messaging_channels;
    CREATE POLICY "Users can insert own messaging_channels"
      ON public.messaging_channels FOR INSERT
      TO authenticated
      WITH CHECK (auth.uid() = user_id OR public.is_admin());

    DROP POLICY IF EXISTS "Users can update own messaging_channels" ON public.messaging_channels;
    CREATE POLICY "Users can update own messaging_channels"
      ON public.messaging_channels FOR UPDATE
      TO authenticated
      USING (auth.uid() = user_id OR public.is_admin())
      WITH CHECK (auth.uid() = user_id OR public.is_admin());

    DROP POLICY IF EXISTS "Users can delete own messaging_channels" ON public.messaging_channels;
    CREATE POLICY "Users can delete own messaging_channels"
      ON public.messaging_channels FOR DELETE
      TO authenticated
      USING (auth.uid() = user_id OR public.is_admin());
  END IF;

  IF to_regclass('public.user_ai_settings') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can upsert own user_ai_settings" ON public.user_ai_settings;
    DROP POLICY IF EXISTS "Users can view own user_ai_settings" ON public.user_ai_settings;
    CREATE POLICY "Users can view own user_ai_settings"
      ON public.user_ai_settings FOR SELECT
      TO authenticated
      USING (auth.uid() = user_id OR public.is_admin());
  END IF;

  IF to_regclass('public.messaging_pending_actions') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can view own messaging_pending_actions" ON public.messaging_pending_actions;
    CREATE POLICY "Users can view own messaging_pending_actions"
      ON public.messaging_pending_actions FOR SELECT
      TO authenticated
      USING (auth.uid() = user_id OR public.is_admin());
  END IF;

  IF to_regclass('public.messaging_logs') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can view own messaging_logs" ON public.messaging_logs;
    CREATE POLICY "Users can view own messaging_logs"
      ON public.messaging_logs FOR SELECT
      TO authenticated
      USING (auth.uid() = user_id OR public.is_admin());
  END IF;

  IF to_regclass('public.mcp_api_keys') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can view own mcp_api_keys" ON public.mcp_api_keys;
    CREATE POLICY "Users can view own mcp_api_keys"
      ON public.mcp_api_keys FOR SELECT
      TO authenticated
      USING (auth.uid() = user_id OR public.is_admin());

    DROP POLICY IF EXISTS "Users can insert own mcp_api_keys" ON public.mcp_api_keys;
    CREATE POLICY "Users can insert own mcp_api_keys"
      ON public.mcp_api_keys FOR INSERT
      TO authenticated
      WITH CHECK (auth.uid() = user_id OR public.is_admin());

    DROP POLICY IF EXISTS "Users can update own mcp_api_keys" ON public.mcp_api_keys;
    CREATE POLICY "Users can update own mcp_api_keys"
      ON public.mcp_api_keys FOR UPDATE
      TO authenticated
      USING (auth.uid() = user_id OR public.is_admin())
      WITH CHECK (auth.uid() = user_id OR public.is_admin());

    DROP POLICY IF EXISTS "Users can delete own mcp_api_keys" ON public.mcp_api_keys;
    CREATE POLICY "Users can delete own mcp_api_keys"
      ON public.mcp_api_keys FOR DELETE
      TO authenticated
      USING (auth.uid() = user_id OR public.is_admin());
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 6. STORAGE BUCKET 'receipts' PRIVADO E ISOLADO POR PASTA DO USUÁRIO (SEC-10)
-- ----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public)
VALUES ('receipts', 'receipts', false)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "Authenticated users can upload receipts" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can view receipts" ON storage.objects;
DROP POLICY IF EXISTS "receipts_select_own" ON storage.objects;
DROP POLICY IF EXISTS "receipts_insert_own" ON storage.objects;
DROP POLICY IF EXISTS "receipts_update_own" ON storage.objects;
DROP POLICY IF EXISTS "receipts_delete_own" ON storage.objects;

CREATE POLICY "receipts_select_own"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    AND public.can_access_tenant(((storage.foldername(name))[1])::uuid, NULL)
  );

CREATE POLICY "receipts_insert_own"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    AND public.can_access_tenant(((storage.foldername(name))[1])::uuid, 'manageTransactions')
  );

CREATE POLICY "receipts_update_own"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    AND public.can_access_tenant(((storage.foldername(name))[1])::uuid, 'manageTransactions')
  )
  WITH CHECK (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    AND public.can_access_tenant(((storage.foldername(name))[1])::uuid, 'manageTransactions')
  );

CREATE POLICY "receipts_delete_own"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    AND public.can_access_tenant(((storage.foldername(name))[1])::uuid, 'manageTransactions')
  );

-- ----------------------------------------------------------------------------
-- 7. MENOR PRIVILÉGIO E PROTEÇÃO DE COLUNAS SECRETAS (SEC-21)
-- ----------------------------------------------------------------------------

DO $$
DECLARE
  v_table text;
  v_private_tables text[] := ARRAY[
    'profiles',
    'accounts',
    'categories',
    'payment_methods',
    'transactions',
    'contacts',
    'loans',
    'loan_payments',
    'credit_cards',
    'credit_card_invoice_payments',
    'transaction_splits',
    'assets',
    'asset_valuations',
    'invoices',
    'investment_assets',
    'investment_transactions',
    'description_suggestions',
    'mcp_api_keys',
    'messaging_channels',
    'user_ai_settings',
    'messaging_pending_actions',
    'messaging_logs',
    'admin_audit_logs'
  ];
BEGIN
  -- Oculta key_hash e encrypted_gemini_key da role authenticated na Data API
  IF to_regclass('public.mcp_api_keys') IS NOT NULL THEN
    REVOKE SELECT ON public.mcp_api_keys FROM authenticated;
    GRANT SELECT (id, user_id, name, key_prefix, is_active, last_used_at, created_at)
      ON public.mcp_api_keys TO authenticated;
    GRANT INSERT, UPDATE, DELETE ON public.mcp_api_keys TO authenticated;
  END IF;

  IF to_regclass('public.user_ai_settings') IS NOT NULL THEN
    REVOKE SELECT, INSERT, UPDATE, DELETE ON public.user_ai_settings FROM authenticated;
    GRANT SELECT (user_id, ai_key_mode, key_last4, created_at, updated_at)
      ON public.user_ai_settings TO authenticated;
  END IF;

  IF to_regclass('public.messaging_pending_actions') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE ON public.messaging_pending_actions FROM authenticated;
  END IF;

  IF to_regclass('public.messaging_logs') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE ON public.messaging_logs FROM authenticated;
  END IF;

  -- Remove privilégios desnecessários de anon em tabelas estritamente privadas
  FOREACH v_table IN ARRAY v_private_tables LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon', v_table);
    END IF;
  END LOOP;
END $$;

-- Mantém leitura pública de planos
GRANT SELECT ON public.plans TO anon;
