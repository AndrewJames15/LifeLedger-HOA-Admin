-- Migration 048: resident verification lifecycle and history.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.hoa_memberships'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%suspended%'
  ) THEN
    ALTER TABLE public.hoa_memberships
      ADD CONSTRAINT hoa_memberships_status_lifecycle_check
      CHECK (status IN ('pending','active','rejected','suspended'));
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS public.hoa_resident_verification_revocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subdivision_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  revoked_by uuid NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 10 AND 2000),
  previous_status text NOT NULL CHECK (previous_status IN ('active','suspended')),
  previous_verification_note text,
  revoked_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hoa_resident_revocations_membership_scope_fkey
    FOREIGN KEY (membership_id, subdivision_id)
    REFERENCES public.hoa_memberships(id, subdivision_id)
    ON DELETE RESTRICT
);

ALTER TABLE public.hoa_resident_verification_revocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hoa_resident_verification_revocations FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.hoa_resident_verification_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subdivision_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  previous_status text CHECK (previous_status IS NULL OR previous_status IN ('pending','active','rejected','suspended')),
  new_status text NOT NULL CHECK (new_status IN ('pending','active','rejected','suspended')),
  previous_verification_note text,
  new_verification_note text,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 10 AND 2000),
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hoa_resident_verification_history_membership_scope_fkey
    FOREIGN KEY (membership_id, subdivision_id)
    REFERENCES public.hoa_memberships(id, subdivision_id)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS hoa_resident_verification_history_scope_idx
  ON public.hoa_resident_verification_history(subdivision_id, membership_id, created_at DESC, id);

ALTER TABLE public.hoa_resident_verification_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hoa_resident_verification_history FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.hoa_resident_verification_history TO authenticated;

DROP POLICY IF EXISTS resident_verification_history_staff_read
  ON public.hoa_resident_verification_history;
CREATE POLICY resident_verification_history_staff_read
  ON public.hoa_resident_verification_history
  FOR SELECT TO authenticated
  USING (public.hoa_has_role(subdivision_id, ARRAY['admin','secretary']));

CREATE FUNCTION lifeledger_internal.hoa_record_resident_verification_event(
  p_subdivision uuid,
  p_membership uuid,
  p_previous_status text,
  p_new_status text,
  p_previous_note text,
  p_new_note text,
  p_reason text,
  p_actor uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
  IF p_actor IS NULL
     OR p_subdivision IS NULL
     OR p_membership IS NULL
     OR p_new_status NOT IN ('pending','active','rejected','suspended')
     OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 2000
  THEN
    RAISE EXCEPTION 'Invalid resident verification history event';
  END IF;

  INSERT INTO public.hoa_resident_verification_history(
    subdivision_id, membership_id, previous_status, new_status,
    previous_verification_note, new_verification_note, reason, actor_id
  ) VALUES (
    p_subdivision, p_membership, p_previous_status, p_new_status,
    p_previous_note, p_new_note, btrim(p_reason), p_actor
  );
END
$$;

REVOKE ALL ON FUNCTION lifeledger_internal.hoa_record_resident_verification_event(uuid,uuid,text,text,text,text,text,uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.hoa_apply_resident(
  p_property uuid,
  p_name text,
  p_phone text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_subdivision uuid;
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT subdivision_id
  INTO v_subdivision
  FROM public.hoa_properties
  WHERE id = p_property
    AND archived_at IS NULL;

  IF v_subdivision IS NULL THEN
    RAISE EXCEPTION 'Unknown or archived property';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.hoa_memberships
    WHERE subdivision_id = v_subdivision
      AND user_id = auth.uid()
      AND role = 'resident'
  ) THEN
    RAISE EXCEPTION 'Application already exists';
  END IF;

  INSERT INTO public.hoa_memberships(
    subdivision_id, user_id, role, status, property_id, full_name, phone
  ) VALUES (
    v_subdivision, auth.uid(), 'resident', 'pending', p_property, p_name, p_phone
  )
  RETURNING id INTO v_id;

  PERFORM lifeledger_internal.hoa_record_resident_verification_event(
    v_subdivision, v_id, NULL, 'pending', NULL, NULL,
    'Resident application submitted', auth.uid()
  );

  RETURN v_id;
END
$$;

CREATE OR REPLACE FUNCTION public.hoa_review_resident(
  p_membership uuid,
  p_status text,
  p_verification_note text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_membership public.hoa_memberships%ROWTYPE;
  v_property_archived timestamptz;
  v_note text := btrim(coalesce(p_verification_note,''));
BEGIN
  SELECT *
  INTO v_membership
  FROM public.hoa_memberships
  WHERE id = p_membership
  FOR UPDATE;

  IF v_membership.id IS NULL
     OR NOT public.hoa_has_role(v_membership.subdivision_id, ARRAY['admin','secretary'])
  THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  IF v_membership.role <> 'resident'
     OR v_membership.status <> 'pending'
     OR p_status NOT IN ('active','rejected')
     OR length(v_note) NOT BETWEEN 10 AND 2000
  THEN
    RAISE EXCEPTION 'Invalid resident review';
  END IF;

  IF p_status = 'active' THEN
    SELECT archived_at
    INTO v_property_archived
    FROM public.hoa_properties
    WHERE id = v_membership.property_id
      AND subdivision_id = v_membership.subdivision_id;

    IF v_membership.property_id IS NULL
       OR NOT FOUND
       OR v_property_archived IS NOT NULL
    THEN
      RAISE EXCEPTION 'An active resident must have an active property';
    END IF;
  END IF;

  UPDATE public.hoa_memberships
  SET status = p_status,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      verification_note = left(v_note, 2000)
  WHERE id = v_membership.id;

  PERFORM lifeledger_internal.hoa_record_resident_verification_event(
    v_membership.subdivision_id, v_membership.id, v_membership.status,
    p_status, v_membership.verification_note, left(v_note, 2000),
    v_note, auth.uid()
  );

  INSERT INTO public.hoa_audit_log(subdivision_id, actor_id, action, entity_id)
  VALUES(v_membership.subdivision_id, auth.uid(), 'resident_' || p_status, v_membership.id);
END
$$;

CREATE OR REPLACE FUNCTION public.hoa_reconsider_resident(
  p_membership uuid,
  p_reason text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_membership public.hoa_memberships%ROWTYPE;
  v_reason text := btrim(coalesce(p_reason,''));
  v_note text;
BEGIN
  SELECT *
  INTO v_membership
  FROM public.hoa_memberships
  WHERE id = p_membership
  FOR UPDATE;

  IF v_membership.id IS NULL
     OR NOT public.hoa_has_role(v_membership.subdivision_id, ARRAY['admin','secretary'])
  THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  IF v_membership.role <> 'resident'
     OR v_membership.status <> 'rejected'
     OR length(v_reason) NOT BETWEEN 10 AND 2000
  THEN
    RAISE EXCEPTION 'Only rejected resident applications can be reconsidered';
  END IF;

  v_note := left('Reconsideration requested: ' || v_reason, 2000);

  UPDATE public.hoa_memberships
  SET status = 'pending',
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      verification_note = v_note
  WHERE id = v_membership.id;

  PERFORM lifeledger_internal.hoa_record_resident_verification_event(
    v_membership.subdivision_id, v_membership.id, v_membership.status,
    'pending', v_membership.verification_note, v_note, v_reason, auth.uid()
  );

  INSERT INTO public.hoa_audit_log(subdivision_id, actor_id, action, entity_id)
  VALUES(v_membership.subdivision_id, auth.uid(), 'resident_reconsidered', v_membership.id);
END
$$;

CREATE OR REPLACE FUNCTION public.hoa_suspend_resident(
  p_membership uuid,
  p_reason text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_membership public.hoa_memberships%ROWTYPE;
  v_reason text := btrim(coalesce(p_reason,''));
  v_note text;
BEGIN
  SELECT *
  INTO v_membership
  FROM public.hoa_memberships
  WHERE id = p_membership
  FOR UPDATE;

  IF v_membership.id IS NULL
     OR NOT public.hoa_has_role(v_membership.subdivision_id, ARRAY['admin'])
  THEN
    RAISE EXCEPTION 'Administrator authorization required';
  END IF;

  IF v_membership.role <> 'resident'
     OR v_membership.status <> 'active'
     OR length(v_reason) NOT BETWEEN 10 AND 2000
  THEN
    RAISE EXCEPTION 'Only active resident verification can be suspended';
  END IF;

  v_note := left('Verification suspended: ' || v_reason, 2000);

  INSERT INTO public.hoa_resident_verification_revocations(
    subdivision_id, membership_id, revoked_by, reason,
    previous_status, previous_verification_note
  ) VALUES (
    v_membership.subdivision_id, v_membership.id, auth.uid(), v_reason,
    v_membership.status, v_membership.verification_note
  );

  UPDATE public.hoa_memberships
  SET status = 'suspended',
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      verification_note = v_note
  WHERE id = v_membership.id;

  PERFORM lifeledger_internal.hoa_record_resident_verification_event(
    v_membership.subdivision_id, v_membership.id, v_membership.status,
    'suspended', v_membership.verification_note, v_note, v_reason, auth.uid()
  );

  INSERT INTO public.hoa_audit_log(subdivision_id, actor_id, action, entity_id)
  VALUES(v_membership.subdivision_id, auth.uid(), 'resident_suspended', v_membership.id);
END
$$;

CREATE OR REPLACE FUNCTION public.hoa_reactivate_resident(
  p_membership uuid,
  p_reason text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
  v_membership public.hoa_memberships%ROWTYPE;
  v_property_archived timestamptz;
  v_reason text := btrim(coalesce(p_reason,''));
  v_note text;
BEGIN
  SELECT *
  INTO v_membership
  FROM public.hoa_memberships
  WHERE id = p_membership
  FOR UPDATE;

  IF v_membership.id IS NULL
     OR NOT public.hoa_has_role(v_membership.subdivision_id, ARRAY['admin'])
  THEN
    RAISE EXCEPTION 'Administrator authorization required';
  END IF;

  IF v_membership.role <> 'resident'
     OR v_membership.status <> 'suspended'
     OR length(v_reason) NOT BETWEEN 10 AND 2000
  THEN
    RAISE EXCEPTION 'Only suspended resident verification can be reactivated';
  END IF;

  SELECT archived_at
  INTO v_property_archived
  FROM public.hoa_properties
  WHERE id = v_membership.property_id
    AND subdivision_id = v_membership.subdivision_id;

  IF v_membership.property_id IS NULL
     OR NOT FOUND
     OR v_property_archived IS NOT NULL
  THEN
    RAISE EXCEPTION 'A resident can only be reactivated on an active property';
  END IF;

  v_note := left('Verification reactivated: ' || v_reason, 2000);

  UPDATE public.hoa_memberships
  SET status = 'active',
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      verification_note = v_note
  WHERE id = v_membership.id;

  PERFORM lifeledger_internal.hoa_record_resident_verification_event(
    v_membership.subdivision_id, v_membership.id, v_membership.status,
    'active', v_membership.verification_note, v_note, v_reason, auth.uid()
  );

  INSERT INTO public.hoa_audit_log(subdivision_id, actor_id, action, entity_id)
  VALUES(v_membership.subdivision_id, auth.uid(), 'resident_reactivated', v_membership.id);
END
$$;

CREATE OR REPLACE FUNCTION public.hoa_revoke_resident_verification(
  p_membership uuid,
  p_reason text
) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=''
AS $$
  SELECT public.hoa_suspend_resident(p_membership, p_reason);
$$;

REVOKE ALL ON FUNCTION public.hoa_apply_resident(uuid,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hoa_review_resident(uuid,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hoa_reconsider_resident(uuid,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hoa_suspend_resident(uuid,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hoa_reactivate_resident(uuid,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hoa_revoke_resident_verification(uuid,text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.hoa_apply_resident(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoa_review_resident(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoa_reconsider_resident(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoa_suspend_resident(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoa_reactivate_resident(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoa_revoke_resident_verification(uuid,text) TO authenticated;

COMMIT;