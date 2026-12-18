-- =====================================================
-- FIX RLS FOR PUBLIC.TRANSACTIONS & PUBLIC.IS_ADMIN()
-- Permite que proprietário, membros da equipe (owner_id) e ADMIN/SUPER_ADMIN
-- (inclusive em modo Impersonation) gerenciem lançamentos sem violação de RLS.
-- =====================================================

-- 1. Atualiza is_admin() para reconhecer ADMIN e SUPER_ADMIN com segurança
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
BEGIN
  RETURN COALESCE(
    (
      SELECT role IN ('ADMIN', 'SUPER_ADMIN')
      FROM public.profiles
      WHERE id = auth.uid()
    ),
    false
  );
END;
$function$;

-- 2. Garante RLS habilitado e permissões de Data API em public.transactions
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.transactions TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.transactions TO authenticated;
GRANT ALL ON public.transactions TO service_role;

-- 3. Recria política FOR ALL de public.transactions com USING e WITH CHECK explícitos
DROP POLICY IF EXISTS "Users can manage company transactions" ON public.transactions;
CREATE POLICY "Users can manage company transactions"
  ON public.transactions
  FOR ALL
  USING (
    (user_id = auth.uid())
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  )
  WITH CHECK (
    (user_id = auth.uid())
    OR (user_id = (SELECT profiles.owner_id FROM public.profiles WHERE profiles.id = auth.uid()))
    OR public.is_admin()
  );
