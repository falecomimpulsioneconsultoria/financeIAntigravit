-- =====================================================
-- MÓDULO DE GESTÃO DE PATRIMÔNIO E BENS (ASSETS)
-- SAFE MIGRATION: Sem alterações destrutivas nos dados existentes
-- =====================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- -----------------------------------------------
-- 1. TABELA ASSETS (Bens e Ativos Patrimoniais)
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS public.assets (
  id                     uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id                uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  name                   text NOT NULL,
  category               text NOT NULL CHECK (
    category IN (
      'REAL_ESTATE',
      'VEHICLE',
      'INVESTMENT',
      'CRYPTO_CURRENCY',
      'BUSINESS_EQUITY',
      'EQUIPMENT_GOODS',
      'RIGHTS_OTHER'
    )
  ),
  subcategory            text,
  liquidity              text NOT NULL DEFAULT 'LOW' CHECK (liquidity IN ('HIGH', 'MEDIUM', 'LOW')),
  status                 text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SOLD')),
  acquisition_date       date,
  acquisition_value      numeric(14, 2) CHECK (acquisition_value IS NULL OR acquisition_value >= 0),
  market_value           numeric(14, 2) NOT NULL DEFAULT 0 CHECK (market_value >= 0),
  last_valuation_date    date DEFAULT CURRENT_DATE,
  is_paid_off            boolean NOT NULL DEFAULT true,
  financing_label        text,
  institution            text,
  location_or_identifier text,
  color                  text DEFAULT '#2563EB',
  notes                  text,
  sold_date              date,
  sold_value             numeric(14, 2) CHECK (sold_value IS NULL OR sold_value >= 0),
  created_at             timestamptz DEFAULT now(),
  updated_at             timestamptz DEFAULT now()
);

-- -----------------------------------------------
-- 2. TABELA ASSET_VALUATIONS (Histórico de Avaliações)
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS public.asset_valuations (
  id             uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  asset_id       uuid REFERENCES public.assets(id) ON DELETE CASCADE NOT NULL,
  user_id        uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  valuation_date date NOT NULL DEFAULT CURRENT_DATE,
  market_value   numeric(14, 2) NOT NULL CHECK (market_value >= 0),
  notes          text,
  created_at     timestamptz DEFAULT now()
);

-- -----------------------------------------------
-- 3. COLUNAS DE PATRIMÔNIO EM PUBLIC.TRANSACTIONS
-- -----------------------------------------------
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS asset_id uuid REFERENCES public.assets(id) ON DELETE SET NULL;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS asset_payment_kind text CHECK (
    asset_payment_kind IS NULL OR asset_payment_kind IN ('INSTALLMENT', 'DOWN_PAYMENT', 'BALLOON', 'CONTRIBUTION')
  );

-- -----------------------------------------------
-- 4. RLS - Row Level Security para public.assets
-- -----------------------------------------------
ALTER TABLE public.assets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "assets_select_policy" ON public.assets;
CREATE POLICY "assets_select_policy"
  ON public.assets FOR SELECT
  USING (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "assets_insert_policy" ON public.assets;
CREATE POLICY "assets_insert_policy"
  ON public.assets FOR INSERT
  WITH CHECK (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "assets_update_policy" ON public.assets;
CREATE POLICY "assets_update_policy"
  ON public.assets FOR UPDATE
  USING (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  )
  WITH CHECK (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "assets_delete_policy" ON public.assets;
CREATE POLICY "assets_delete_policy"
  ON public.assets FOR DELETE
  USING (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

-- -----------------------------------------------
-- 5. RLS - Row Level Security para public.asset_valuations
-- -----------------------------------------------
ALTER TABLE public.asset_valuations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "asset_valuations_select_policy" ON public.asset_valuations;
CREATE POLICY "asset_valuations_select_policy"
  ON public.asset_valuations FOR SELECT
  USING (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "asset_valuations_insert_policy" ON public.asset_valuations;
CREATE POLICY "asset_valuations_insert_policy"
  ON public.asset_valuations FOR INSERT
  WITH CHECK (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "asset_valuations_update_policy" ON public.asset_valuations;
CREATE POLICY "asset_valuations_update_policy"
  ON public.asset_valuations FOR UPDATE
  USING (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  )
  WITH CHECK (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "asset_valuations_delete_policy" ON public.asset_valuations;
CREATE POLICY "asset_valuations_delete_policy"
  ON public.asset_valuations FOR DELETE
  USING (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

-- -----------------------------------------------
-- 6. PERMISSÕES / GRANTS (Supabase Data API)
-- -----------------------------------------------
GRANT SELECT ON public.assets TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assets TO authenticated;
GRANT ALL ON public.assets TO service_role;

GRANT SELECT ON public.asset_valuations TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.asset_valuations TO authenticated;
GRANT ALL ON public.asset_valuations TO service_role;

-- -----------------------------------------------
-- 7. ÍNDICES DE PERFORMANCE
-- -----------------------------------------------
CREATE INDEX IF NOT EXISTS idx_assets_user_id
  ON public.assets(user_id);

CREATE INDEX IF NOT EXISTS idx_assets_user_status
  ON public.assets(user_id, status);

CREATE INDEX IF NOT EXISTS idx_assets_user_category
  ON public.assets(user_id, category);

CREATE INDEX IF NOT EXISTS idx_asset_valuations_asset_id
  ON public.asset_valuations(asset_id, valuation_date DESC);

CREATE INDEX IF NOT EXISTS idx_asset_valuations_user_id
  ON public.asset_valuations(user_id);

CREATE INDEX IF NOT EXISTS idx_transactions_asset_id
  ON public.transactions(asset_id)
  WHERE asset_id IS NOT NULL;
