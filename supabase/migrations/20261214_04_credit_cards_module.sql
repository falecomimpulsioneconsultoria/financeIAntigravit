-- =====================================================
-- MÓDULO DE CARTÕES DE CRÉDITO, FATURAS E RATEIO POR PESSOA
-- SAFE MIGRATION: Sem alterações destrutivas nos dados existentes
-- =====================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- -----------------------------------------------
-- 1. TABELA CREDIT_CARDS (Cartões de Crédito)
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS public.credit_cards (
  id                         uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id                    uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  name                       text NOT NULL,
  brand                      text NOT NULL DEFAULT 'VISA' CHECK (
    brand IN ('VISA', 'MASTERCARD', 'ELO', 'AMEX', 'HIPERCARD', 'OTHER')
  ),
  last_four_digits           text,
  credit_limit               numeric(14, 2) NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
  closing_day                integer NOT NULL CHECK (closing_day >= 1 AND closing_day <= 31),
  due_day                    integer NOT NULL CHECK (due_day >= 1 AND due_day <= 31),
  color                      text DEFAULT '#0F172A',
  default_payment_account_id uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  is_active                  boolean NOT NULL DEFAULT true,
  notes                      text,
  created_at                 timestamptz DEFAULT now(),
  updated_at                 timestamptz DEFAULT now()
);

-- -----------------------------------------------
-- 2. TABELA CREDIT_CARD_INVOICE_PAYMENTS (Pagamentos de Fatura)
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS public.credit_card_invoice_payments (
  id             uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  credit_card_id uuid REFERENCES public.credit_cards(id) ON DELETE CASCADE NOT NULL,
  user_id        uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  invoice_month  text NOT NULL,
  amount         numeric(14, 2) NOT NULL CHECK (amount > 0),
  payment_date   date NOT NULL,
  account_id     uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  transaction_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
  notes          text,
  created_at     timestamptz DEFAULT now()
);

-- -----------------------------------------------
-- 3. TABELA TRANSACTION_SPLITS (Rateio entre Terceiros)
-- -----------------------------------------------
CREATE TABLE IF NOT EXISTS public.transaction_splits (
  id                        uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id                   uuid REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  source_transaction_id     uuid REFERENCES public.transactions(id) ON DELETE CASCADE NOT NULL,
  receivable_transaction_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
  contact_id                uuid REFERENCES public.contacts(id) ON DELETE CASCADE NOT NULL,
  split_mode                text NOT NULL CHECK (split_mode IN ('PERCENTAGE', 'AMOUNT')),
  split_value               numeric(14, 4) NOT NULL CHECK (split_value >= 0),
  amount                    numeric(14, 2) NOT NULL CHECK (amount > 0),
  created_at                timestamptz DEFAULT now()
);

-- -----------------------------------------------
-- 4. COLUNAS DE CARTÃO EM PUBLIC.TRANSACTIONS
-- -----------------------------------------------
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS credit_card_id uuid REFERENCES public.credit_cards(id) ON DELETE SET NULL;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS card_purchase_format text CHECK (
    card_purchase_format IS NULL OR card_purchase_format IN ('FULL', 'THIRD_PARTY', 'MIXED')
  );

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS card_invoice_month text;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS purchase_date date;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS owner_amount numeric(14, 2);

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS third_party_amount numeric(14, 2);

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS is_card_invoice_payment boolean NOT NULL DEFAULT false;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS is_third_party_reimbursement boolean NOT NULL DEFAULT false;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS source_card_transaction_id uuid REFERENCES public.transactions(id) ON DELETE CASCADE;

-- -----------------------------------------------
-- 5. RLS - Row Level Security para public.credit_cards
-- -----------------------------------------------
ALTER TABLE public.credit_cards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "credit_cards_select_policy" ON public.credit_cards;
CREATE POLICY "credit_cards_select_policy"
  ON public.credit_cards FOR SELECT
  USING (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "credit_cards_insert_policy" ON public.credit_cards;
CREATE POLICY "credit_cards_insert_policy"
  ON public.credit_cards FOR INSERT
  WITH CHECK (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "credit_cards_update_policy" ON public.credit_cards;
CREATE POLICY "credit_cards_update_policy"
  ON public.credit_cards FOR UPDATE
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

DROP POLICY IF EXISTS "credit_cards_delete_policy" ON public.credit_cards;
CREATE POLICY "credit_cards_delete_policy"
  ON public.credit_cards FOR DELETE
  USING (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

-- -----------------------------------------------
-- 6. RLS - Row Level Security para public.credit_card_invoice_payments
-- -----------------------------------------------
ALTER TABLE public.credit_card_invoice_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "credit_card_invoice_payments_select_policy" ON public.credit_card_invoice_payments;
CREATE POLICY "credit_card_invoice_payments_select_policy"
  ON public.credit_card_invoice_payments FOR SELECT
  USING (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "credit_card_invoice_payments_insert_policy" ON public.credit_card_invoice_payments;
CREATE POLICY "credit_card_invoice_payments_insert_policy"
  ON public.credit_card_invoice_payments FOR INSERT
  WITH CHECK (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "credit_card_invoice_payments_update_policy" ON public.credit_card_invoice_payments;
CREATE POLICY "credit_card_invoice_payments_update_policy"
  ON public.credit_card_invoice_payments FOR UPDATE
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

DROP POLICY IF EXISTS "credit_card_invoice_payments_delete_policy" ON public.credit_card_invoice_payments;
CREATE POLICY "credit_card_invoice_payments_delete_policy"
  ON public.credit_card_invoice_payments FOR DELETE
  USING (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

-- -----------------------------------------------
-- 7. RLS - Row Level Security para public.transaction_splits
-- -----------------------------------------------
ALTER TABLE public.transaction_splits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "transaction_splits_select_policy" ON public.transaction_splits;
CREATE POLICY "transaction_splits_select_policy"
  ON public.transaction_splits FOR SELECT
  USING (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "transaction_splits_insert_policy" ON public.transaction_splits;
CREATE POLICY "transaction_splits_insert_policy"
  ON public.transaction_splits FOR INSERT
  WITH CHECK (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "transaction_splits_update_policy" ON public.transaction_splits;
CREATE POLICY "transaction_splits_update_policy"
  ON public.transaction_splits FOR UPDATE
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

DROP POLICY IF EXISTS "transaction_splits_delete_policy" ON public.transaction_splits;
CREATE POLICY "transaction_splits_delete_policy"
  ON public.transaction_splits FOR DELETE
  USING (
    (auth.uid() = user_id)
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );

-- -----------------------------------------------
-- 8. PERMISSÕES / GRANTS (Supabase Data API)
-- -----------------------------------------------
GRANT SELECT ON public.credit_cards TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.credit_cards TO authenticated;
GRANT ALL ON public.credit_cards TO service_role;

GRANT SELECT ON public.credit_card_invoice_payments TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.credit_card_invoice_payments TO authenticated;
GRANT ALL ON public.credit_card_invoice_payments TO service_role;

GRANT SELECT ON public.transaction_splits TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.transaction_splits TO authenticated;
GRANT ALL ON public.transaction_splits TO service_role;

-- -----------------------------------------------
-- 9. ÍNDICES DE PERFORMANCE
-- -----------------------------------------------
CREATE INDEX IF NOT EXISTS idx_credit_cards_user_id
  ON public.credit_cards(user_id);

CREATE INDEX IF NOT EXISTS idx_credit_cards_user_active
  ON public.credit_cards(user_id, is_active);

CREATE INDEX IF NOT EXISTS idx_cc_invoice_payments_card_month
  ON public.credit_card_invoice_payments(credit_card_id, invoice_month);

CREATE INDEX IF NOT EXISTS idx_cc_invoice_payments_user_id
  ON public.credit_card_invoice_payments(user_id);

CREATE INDEX IF NOT EXISTS idx_cc_invoice_payments_tx_id
  ON public.credit_card_invoice_payments(transaction_id)
  WHERE transaction_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transaction_splits_user_id
  ON public.transaction_splits(user_id);

CREATE INDEX IF NOT EXISTS idx_transaction_splits_source_tx
  ON public.transaction_splits(source_transaction_id);

CREATE INDEX IF NOT EXISTS idx_transaction_splits_receivable_tx
  ON public.transaction_splits(receivable_transaction_id)
  WHERE receivable_transaction_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transaction_splits_contact_id
  ON public.transaction_splits(contact_id);

CREATE INDEX IF NOT EXISTS idx_transactions_credit_card_id
  ON public.transactions(credit_card_id)
  WHERE credit_card_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_card_invoice_month
  ON public.transactions(credit_card_id, card_invoice_month)
  WHERE credit_card_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_source_card_tx_id
  ON public.transactions(source_card_transaction_id)
  WHERE source_card_transaction_id IS NOT NULL;
