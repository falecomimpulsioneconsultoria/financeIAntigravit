-- =====================================================
-- SCRIPT SINCRONIZADO COM A MIGRATION OFICIAL:
-- supabase/migrations/20261218_security_hardening_rls_rpcs.sql
-- =====================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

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
