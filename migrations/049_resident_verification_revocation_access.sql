-- Migration 049: staff-scoped access to resident verification revocations.
BEGIN;

ALTER TABLE public.hoa_resident_verification_revocations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.hoa_resident_verification_revocations
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON public.hoa_resident_verification_revocations TO authenticated;

DROP POLICY IF EXISTS resident_verification_revocations_staff_read
  ON public.hoa_resident_verification_revocations;

CREATE POLICY resident_verification_revocations_staff_read
  ON public.hoa_resident_verification_revocations
  FOR SELECT TO authenticated
  USING (public.hoa_has_role(subdivision_id, ARRAY['admin','secretary']));

CREATE INDEX IF NOT EXISTS hoa_resident_verification_revocations_scope_idx
  ON public.hoa_resident_verification_revocations(subdivision_id, membership_id, revoked_at DESC, id);

COMMIT;
