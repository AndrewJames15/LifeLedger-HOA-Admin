-- LifeLedger 043 Owner–tenant affiliation staging migration.
-- Prerequisite: hoa_properties(id,subdivision_id), hoa_memberships, hoa_has_role(), hoa_audit_log.
-- Does NOT transfer title, create logins, change billing, revoke passes, or grant voting.
BEGIN;
CREATE TABLE IF NOT EXISTS public.hoa_tenant_affiliations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subdivision_id uuid NOT NULL,
 property_id uuid NOT NULL,
 owner_name text NOT NULL CHECK(length(btrim(owner_name)) BETWEEN 2 AND 160),
 owner_user_id uuid,
 tenant_user_id uuid,
 tenant_name text NOT NULL CHECK(length(btrim(tenant_name)) BETWEEN 2 AND 160),
 tenant_phone text NOT NULL CHECK(length(btrim(tenant_phone)) BETWEEN 7 AND 40),
 tenant_email text CHECK(tenant_email IS NULL OR length(tenant_email)<=254),
 lease_start date NOT NULL,
 lease_end date,
 move_in_date date,
 move_out_date date,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','rejected','ended')),
 verification_note text NOT NULL CHECK(length(btrim(verification_note)) BETWEEN 10 AND 2000),
 ended_reason text,
 created_by uuid NOT NULL,
 updated_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT hoa_tenant_aff_scope FOREIGN KEY(property_id,subdivision_id)
  REFERENCES public.hoa_properties(id,subdivision_id) ON DELETE RESTRICT,
 CONSTRAINT hoa_tenant_dates CHECK(lease_end IS NULL OR lease_end>=lease_start),
 CONSTRAINT hoa_tenant_move_dates CHECK(move_out_date IS NULL OR move_out_date>=coalesce(move_in_date,lease_start)),
 CONSTRAINT hoa_tenant_move_in_dates CHECK(move_in_date IS NULL OR (move_in_date>=lease_start AND (lease_end IS NULL OR move_in_date<=lease_end))),
 CONSTRAINT hoa_tenant_distinct_accounts CHECK(owner_user_id IS NULL OR tenant_user_id IS NULL OR owner_user_id<>tenant_user_id),
 CONSTRAINT hoa_tenant_id_scope UNIQUE(id,subdivision_id)
);
CREATE INDEX IF NOT EXISTS hoa_tenant_aff_scope_idx ON public.hoa_tenant_affiliations(subdivision_id,property_id,status);
-- Prevent duplicate current/pending records while retaining completed lease history.
CREATE UNIQUE INDEX IF NOT EXISTS hoa_tenant_aff_current_account_idx ON public.hoa_tenant_affiliations(property_id,tenant_user_id) WHERE tenant_user_id IS NOT NULL AND status IN ('pending','active');
CREATE UNIQUE INDEX IF NOT EXISTS hoa_tenant_aff_current_identity_idx ON public.hoa_tenant_affiliations(property_id,lower(btrim(tenant_name)),btrim(tenant_phone)) WHERE status IN ('pending','active');
CREATE TABLE IF NOT EXISTS public.hoa_tenant_affiliation_history(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subdivision_id uuid NOT NULL,
 affiliation_id uuid NOT NULL,
 event_type text NOT NULL CHECK(event_type IN('created','updated','approved','rejected','ended')),
 snapshot jsonb NOT NULL,
 reason text NOT NULL,
 actor_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT hoa_tenant_history_scope FOREIGN KEY(affiliation_id,subdivision_id) REFERENCES public.hoa_tenant_affiliations(id,subdivision_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS hoa_tenant_aff_history_idx ON public.hoa_tenant_affiliation_history(subdivision_id,affiliation_id,created_at DESC);
ALTER TABLE public.hoa_tenant_affiliations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hoa_tenant_affiliation_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hoa_tenant_affiliations FROM public,anon,authenticated;
REVOKE ALL ON public.hoa_tenant_affiliation_history FROM public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.hoa_list_tenant_affiliations(p_subdivision uuid)
RETURNS TABLE(id uuid,property_id uuid,owner_name text,owner_user_id uuid,tenant_name text,tenant_user_id uuid,tenant_phone text,
 tenant_email text,lease_start date,lease_end date,move_in_date date,move_out_date date,
 status text,verification_note text,ended_reason text,created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.hoa_has_role(p_subdivision,array['admin','secretary']) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 RETURN QUERY SELECT a.id,a.property_id,a.owner_name,a.owner_user_id,a.tenant_name,a.tenant_user_id,a.tenant_phone,
  a.tenant_email,a.lease_start,a.lease_end,a.move_in_date,a.move_out_date,
  a.status,a.verification_note,a.ended_reason,a.created_at
 FROM public.hoa_tenant_affiliations a WHERE a.subdivision_id=p_subdivision ORDER BY a.created_at DESC LIMIT 1000;
END;
$$;

CREATE OR REPLACE FUNCTION public.hoa_upsert_tenant_affiliation(
 p_property uuid,p_owner_name text,p_tenant_name text,p_tenant_phone text,
 p_lease_start date,p_verification_note text,p_lease_end date DEFAULT NULL,
 p_move_in_date date DEFAULT NULL,p_tenant_email text DEFAULT NULL,
 p_affiliation uuid DEFAULT NULL,p_owner_user_id uuid DEFAULT NULL,p_tenant_user_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_sub uuid;v_id uuid;v_row public.hoa_tenant_affiliations%ROWTYPE;
BEGIN
 SELECT subdivision_id INTO v_sub FROM public.hoa_properties WHERE id=p_property;
 IF v_sub IS NULL OR NOT public.hoa_has_role(v_sub,array['admin']) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF length(btrim(coalesce(p_owner_name,''))) NOT BETWEEN 2 AND 160 OR
    length(btrim(coalesce(p_tenant_name,''))) NOT BETWEEN 2 AND 160 OR
    length(btrim(coalesce(p_tenant_phone,''))) NOT BETWEEN 7 AND 40 OR
    length(btrim(coalesce(p_verification_note,''))) NOT BETWEEN 10 AND 2000 OR
    p_lease_start IS NULL OR p_lease_end < p_lease_start OR
    p_move_in_date < p_lease_start OR p_move_in_date > p_lease_end OR length(coalesce(p_tenant_email,''))>254 THEN RAISE EXCEPTION 'Invalid lease or identity fields'; END IF;
 IF nullif(btrim(coalesce(p_tenant_email,'')),'') IS NOT NULL AND
   p_tenant_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN RAISE EXCEPTION 'Invalid tenant email'; END IF;
 IF p_owner_user_id IS NOT NULL AND p_owner_user_id=p_tenant_user_id THEN RAISE EXCEPTION 'Owner and tenant must be different accounts'; END IF;
 IF p_owner_user_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM public.hoa_memberships m WHERE m.user_id=p_owner_user_id
   AND m.subdivision_id=v_sub AND m.property_id=p_property AND m.status='active' AND m.role='resident'
 ) THEN RAISE EXCEPTION 'Owner account not an active member for this property'; END IF;
 IF p_tenant_user_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM public.hoa_memberships m WHERE m.user_id=p_tenant_user_id
   AND m.subdivision_id=v_sub AND m.property_id=p_property AND m.status='active' AND m.role='resident'
 ) THEN RAISE EXCEPTION 'Tenant account not an active resident for this property; leave unlinked pending membership verification'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(93043,pg_catalog.hashtext(p_property::text));
 IF p_affiliation IS NULL THEN
  INSERT INTO public.hoa_tenant_affiliations(subdivision_id,property_id,owner_name,owner_user_id,
   tenant_name,tenant_user_id,tenant_phone,tenant_email,lease_start,lease_end,move_in_date,
   verification_note,created_by,updated_by)
  VALUES(v_sub,p_property,btrim(p_owner_name),p_owner_user_id,btrim(p_tenant_name),p_tenant_user_id,btrim(p_tenant_phone),
   nullif(btrim(coalesce(p_tenant_email,'')),''),p_lease_start,p_lease_end,p_move_in_date,
   btrim(p_verification_note),auth.uid(),auth.uid()) RETURNING id INTO v_id;
 ELSE
  SELECT * INTO v_row FROM public.hoa_tenant_affiliations
   WHERE id=p_affiliation AND property_id=p_property AND subdivision_id=v_sub FOR UPDATE;
  IF v_row.id IS NULL OR v_row.status<>'pending' THEN RAISE EXCEPTION 'Only pending affiliations may be edited'; END IF;
  v_id:=v_row.id;
  UPDATE public.hoa_tenant_affiliations SET owner_name=btrim(p_owner_name),owner_user_id=p_owner_user_id,
   tenant_name=btrim(p_tenant_name),tenant_user_id=p_tenant_user_id,tenant_phone=btrim(p_tenant_phone),
   tenant_email=nullif(btrim(coalesce(p_tenant_email,'')),''),
   lease_start=p_lease_start,lease_end=p_lease_end,move_in_date=p_move_in_date,
   verification_note=btrim(p_verification_note),updated_by=auth.uid(),updated_at=now()
  WHERE id=v_id;
 END IF;
 SELECT * INTO v_row FROM public.hoa_tenant_affiliations WHERE id=v_id;
 INSERT INTO public.hoa_tenant_affiliation_history(subdivision_id,affiliation_id,event_type,snapshot,reason,actor_id)
 VALUES(v_sub,v_id,CASE WHEN p_affiliation IS NULL THEN 'created' ELSE 'updated' END,to_jsonb(v_row),btrim(p_verification_note),auth.uid());
 INSERT INTO public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
 VALUES(v_sub,auth.uid(),'tenant_affiliation_saved',v_id);
 RETURN v_id;
END;$$;

CREATE OR REPLACE FUNCTION public.hoa_review_tenant_affiliation(p_affiliation uuid,p_approve boolean,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_row public.hoa_tenant_affiliations%ROWTYPE;
BEGIN
 SELECT * INTO v_row FROM public.hoa_tenant_affiliations WHERE id=p_affiliation FOR UPDATE;
 IF v_row.id IS NULL OR NOT public.hoa_has_role(v_row.subdivision_id,array['admin']) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF v_row.status<>'pending' THEN RAISE EXCEPTION 'Only pending tenant links can be reviewed'; END IF;
 IF p_approve IS NULL THEN RAISE EXCEPTION 'Approval decision is required'; END IF;
 IF p_approve AND EXISTS (SELECT 1 FROM unnest(ARRAY[v_row.owner_user_id,v_row.tenant_user_id]) AS linked(user_id)
 WHERE linked.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.hoa_memberships m WHERE m.user_id=linked.user_id AND m.property_id=v_row.property_id AND m.subdivision_id=v_row.subdivision_id AND m.status='active' AND m.role='resident')) THEN RAISE EXCEPTION 'A linked account is no longer an active resident for this property'; END IF;
 IF length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Review reason must have 10-2000 characters'; END IF;
 UPDATE public.hoa_tenant_affiliations SET status=CASE WHEN p_approve THEN 'active' ELSE 'rejected' END,
  updated_by=auth.uid(),updated_at=now() WHERE id=v_row.id;
 SELECT * INTO v_row FROM public.hoa_tenant_affiliations WHERE id=p_affiliation;
 INSERT INTO public.hoa_tenant_affiliation_history(subdivision_id,affiliation_id,event_type,snapshot,reason,actor_id)
 VALUES(v_row.subdivision_id,v_row.id,CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,to_jsonb(v_row),btrim(p_reason),auth.uid());
 INSERT INTO public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
 VALUES(v_row.subdivision_id,auth.uid(),'tenant_affiliation_reviewed',v_row.id);
END;$$;

CREATE OR REPLACE FUNCTION public.hoa_end_tenant_affiliation(p_affiliation uuid,p_move_out_date date,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_row public.hoa_tenant_affiliations%ROWTYPE;
BEGIN
 SELECT * INTO v_row FROM public.hoa_tenant_affiliations WHERE id=p_affiliation FOR UPDATE;
 IF v_row.id IS NULL OR NOT public.hoa_has_role(v_row.subdivision_id,array['admin']) THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF v_row.status<>'active' THEN RAISE EXCEPTION 'Only active affiliations can end'; END IF;
 IF p_move_out_date IS NULL OR p_move_out_date<coalesce(v_row.move_in_date,v_row.lease_start) OR
 p_move_out_date>(now() AT TIME ZONE 'Asia/Manila')::date OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Move-out date and reason invalid'; END IF;
 UPDATE public.hoa_tenant_affiliations SET status='ended',move_out_date=p_move_out_date,
  ended_reason=btrim(p_reason),updated_by=auth.uid(),updated_at=now() WHERE id=v_row.id;
 SELECT * INTO v_row FROM public.hoa_tenant_affiliations WHERE id=p_affiliation;
 INSERT INTO public.hoa_tenant_affiliation_history(subdivision_id,affiliation_id,event_type,snapshot,reason,actor_id)
 VALUES(v_row.subdivision_id,v_row.id,'ended',to_jsonb(v_row),btrim(p_reason),auth.uid());
 INSERT INTO public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
 VALUES(v_row.subdivision_id,auth.uid(),'tenant_affiliation_ended',v_row.id);
END;$$;
REVOKE ALL ON FUNCTION public.hoa_list_tenant_affiliations(uuid) FROM public,anon;
REVOKE ALL ON FUNCTION public.hoa_upsert_tenant_affiliation(uuid,text,text,text,date,text,date,date,text,uuid,uuid,uuid) FROM public,anon;
REVOKE ALL ON FUNCTION public.hoa_review_tenant_affiliation(uuid,boolean,text) FROM public,anon;
REVOKE ALL ON FUNCTION public.hoa_end_tenant_affiliation(uuid,date,text) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.hoa_list_tenant_affiliations(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoa_upsert_tenant_affiliation(uuid,text,text,text,date,text,date,date,text,uuid,uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoa_review_tenant_affiliation(uuid,boolean,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoa_end_tenant_affiliation(uuid,date,text) TO authenticated;
COMMIT;