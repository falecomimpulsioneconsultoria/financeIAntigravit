-- =====================================================
-- SCRIPT SINCRONIZADO COM A MIGRATION OFICIAL:
-- supabase/migrations/20261218_security_hardening_rls_rpcs.sql
-- =====================================================

DROP POLICY IF EXISTS "Owners can view their team members" ON public.profiles;
CREATE POLICY "Owners can view their team members"
  ON public.profiles FOR SELECT TO authenticated
  USING (owner_id = auth.uid());

DROP POLICY IF EXISTS "Owners can update their team members" ON public.profiles;
CREATE POLICY "Owners can update their team members"
  ON public.profiles FOR UPDATE TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "Owners can delete their team members" ON public.profiles;
CREATE POLICY "Owners can delete their team members"
  ON public.profiles FOR DELETE TO authenticated
  USING (owner_id = auth.uid());
