-- =====================================================
-- SCRIPT DE CRIAÇÃO DO USUÁRIO ADMIN
-- Execute este script no SQL Editor do Supabase
-- =====================================================

-- IMPORTANTE: Nunca comite senhas ou e-mails reais neste arquivo.
-- Primeiro, crie o usuário via Dashboard:
-- 1. Acesse Supabase Dashboard > Authentication > Users > Add User
-- 2. Email: <ADMIN_EMAIL>
-- 3. Password: <SENHA_FORTE_DEFINIDA_NO_DASHBOARD>
-- 4. Depois substitua <ADMIN_EMAIL> abaixo e execute no SQL Editor:

-- Atualizar o perfil para ADMIN com licença permanente
UPDATE public.profiles 
SET 
  role = 'ADMIN',
  name = 'Administrador',
  is_active = true,
  account_type = 'BUSINESS',
  subscription_price = 0,
  expiration_date = '2099-12-31T23:59:59Z'
WHERE email = '<ADMIN_EMAIL>';

-- Verificar se foi atualizado corretamente
SELECT id, email, name, role, is_active, expiration_date 
FROM public.profiles 
WHERE email = '<ADMIN_EMAIL>';

-- =====================================================
-- ALTERNATIVA: Criar usuário via SQL (se tiver acesso)
-- Nota: Isso requer service_role key, não funciona com anon key
-- =====================================================

-- Se você tiver acesso à função auth.admin_create_user, use:
-- SELECT auth.admin_create_user(
--   '{"email": "<ADMIN_EMAIL>", "password": "<SENHA_FORTE_DEFINIDA_NO_DASHBOARD>", "email_confirm": true}'::jsonb
-- );
