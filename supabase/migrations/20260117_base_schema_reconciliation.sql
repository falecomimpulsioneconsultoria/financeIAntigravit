-- ============================================================================
-- MIGRATION BASE DE RECONCILIAÇÃO (PRÉ-ASSINATURA / BANCO LIMPO)
-- Garante que tabelas base, public.plans, colunas de profiles,
-- description_suggestions, trigger handle_new_user e is_admin() existam
-- antes das migrations subsequentes. 100% idempotente.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Tabela public.profiles (caso o ambiente seja inicializado apenas via migrations/)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL PRIMARY KEY,
  name text,
  email text,
  role text DEFAULT 'USER',
  is_active boolean DEFAULT true,
  created_at timestamptz DEFAULT now(),
  expiration_date timestamptz,
  subscription_price numeric,
  account_type text DEFAULT 'PERSONAL',
  document text,
  sub_users jsonb DEFAULT '[]'::jsonb
);

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS permissions jsonb DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS subscription_start_date timestamptz,
  ADD COLUMN IF NOT EXISTS billing_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_invoice_id uuid,
  ADD COLUMN IF NOT EXISTS photo_url text;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- 2. Tabela public.plans (referenciada por 20260118_subscription_schema.sql)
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

-- 3. Tabelas financeiras base (caso banco limpo)
CREATE TABLE IF NOT EXISTS public.accounts (
  id uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  name text NOT NULL,
  balance numeric DEFAULT 0,
  initial_balance numeric DEFAULT 0,
  color text,
  type text DEFAULT 'CHECKING',
  icon text,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.categories (
  id uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  name text NOT NULL,
  type text NOT NULL,
  color text,
  parent_id uuid REFERENCES public.categories(id) ON DELETE CASCADE,
  dre_category text,
  budget_limit numeric DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.payment_methods (
  id uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  name text NOT NULL,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.payment_methods ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.transactions (
  id uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  description text NOT NULL,
  amount numeric NOT NULL,
  date date NOT NULL,
  payment_date date,
  type text NOT NULL,
  category_id uuid REFERENCES public.categories(id) ON DELETE SET NULL,
  account_id uuid REFERENCES public.accounts(id) ON DELETE CASCADE,
  to_account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  payment_method_id uuid REFERENCES public.payment_methods(id) ON DELETE SET NULL,
  status text DEFAULT 'PENDING',
  observation text,
  is_recurring boolean DEFAULT false,
  recurring_type text,
  installment_current integer,
  installment_total integer,
  parent_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
  tags text[] DEFAULT '{}',
  receipt_url text,
  group_id uuid,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS tags text[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS receipt_url text,
  ADD COLUMN IF NOT EXISTS group_id uuid;

ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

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

-- 4. Tabela public.description_suggestions (utilizada em services/dataService.ts)
CREATE TABLE IF NOT EXISTS public.description_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_description_suggestions_user_text
  ON public.description_suggestions (user_id, text);

ALTER TABLE public.description_suggestions ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.description_suggestions TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.description_suggestions TO authenticated;
GRANT ALL ON public.description_suggestions TO service_role;

-- 5. Função/Trigger handle_new_user para sincronizar auth.users -> public.profiles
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

-- 6. Função auxiliar segura public.is_admin() para migrations dependentes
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

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
