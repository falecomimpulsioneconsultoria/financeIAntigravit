-- =====================================================
-- MÓDULO DE CONTAS: ÍCONE DE BANCO / INSTITUIÇÃO
-- SAFE MIGRATION: Sem alterações destrutivas nos dados existentes
-- =====================================================

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS icon text;

-- Atribuição automática do ícone nas contas existentes conforme o nome
UPDATE public.accounts
SET icon = CASE
  WHEN lower(name) ~ '(nubank|\ynu\y)' THEN 'nubank'
  WHEN lower(name) ~ '(ita[uú])' THEN 'itau'
  WHEN lower(name) ~ '(\yinter\y|inter\s*-)' THEN 'inter'
  WHEN lower(name) ~ '(\yc6\y|c6\s*bank)' THEN 'c6'
  WHEN lower(name) ~ 'santander' THEN 'santander'
  WHEN lower(name) ~ '(mercado\s*pago|marcado\s*pago)' THEN 'mercadopago'
  WHEN lower(name) ~ '(infinite\s*pay|infinity\s*pay|infinitepay|cloudwalk)' THEN 'infinitepay'
  WHEN lower(name) ~ 'bradesco' THEN 'bradesco'
  WHEN lower(name) ~ '(banco\s*do\s*brasil|\ybb\y)' THEN 'bb'
  WHEN lower(name) ~ '(caixa|\ycef\y)' THEN 'caixa'
  WHEN lower(name) ~ 'btg' THEN 'btg'
  WHEN lower(name) ~ '(\yxp\y|xp\s*invest)' THEN 'xp'
  WHEN lower(name) ~ 'sicredi' THEN 'sicredi'
  WHEN lower(name) ~ 'sicoob' THEN 'sicoob'
  WHEN lower(name) ~ '(pagbank|pagseguro)' THEN 'pagbank'
  WHEN lower(name) ~ 'picpay' THEN 'picpay'
  WHEN lower(name) ~ 'neon' THEN 'neon'
  WHEN lower(name) ~ 'cora' THEN 'cora'
  WHEN lower(name) ~ 'stone' THEN 'stone'
  WHEN lower(name) ~ 'safra' THEN 'safra'
  WHEN lower(name) ~ 'original' THEN 'original'
  WHEN lower(name) ~ 'asaas' THEN 'asaas'
  WHEN lower(name) ~ 'banrisul' THEN 'banrisul'
  ELSE NULL
END
WHERE icon IS NULL;
