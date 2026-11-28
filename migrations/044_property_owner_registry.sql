-- Additive ownership registry. Does not infer ownership from residency or tenancy.
-- Admin attestation is an HOA record, not a legal determination of title.
BEGIN;
CREATE TABLE public.hoa_property_owners (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subdivision_id uuid NOT NULL,
 property_id uuid NOT NULL,
 owner_name text NOT NULL CHECK (length(btrim(owner_name)) BETWEEN 2 AND 160),
 contact_phone text CHECK (contact_phone IS NULL OR length(contact_phone) BETWEEN 7 AND 30),
 evidence_reference text NOT NULL CHECK (length(btrim(evidence_reference)) BETWEEN 3 AND 250),
 verification_note text NOT NULL CHECK (length(btrim(verification_note)) BETWEEN 10 AND 1000),
 verified_by uuid NOT NULL,
 verified_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'verified' CHECK (status IN ('verified','archived')),
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,subdivision_id),
 FOREIGN KEY(property_id,subdivision_id) REFERENCES public.hoa_properties(id,subdivision_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX hoa_property_owners_active_name_idx ON public.hoa_property_owners(property_id,lower(btrim(owner_name))) WHERE status='verified';
CREATE INDEX hoa_property_owners_scope_idx ON public.hoa_property_owners(subdivision_id,property_id,status,id);
CREATE TABLE public.hoa_property_owner_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subdivision_id uuid NOT NULL,
 owner_id uuid NOT NULL,
 revision integer NOT NULL,
 action text NOT NULL CHECK (action IN ('create','edit','archive','restore')),
 previous_values jsonb,
 new_values jsonb NOT NULL,
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 10 AND 1000),
 actor_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,revision),
 FOREIGN KEY(owner_id,subdivision_id) REFERENCES public.hoa_property_owners(id,subdivision_id) ON DELETE RESTRICT
);
ALTER TABLE public.hoa_property_owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hoa_property_owner_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hoa_property_owners,public.hoa_property_owner_history FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.hoa_property_owners,public.hoa_property_owner_history TO authenticated;
CREATE POLICY owner_registry_staff_read ON public.hoa_property_owners FOR SELECT TO authenticated USING (public.hoa_has_role(subdivision_id,ARRAY['admin','secretary']));
CREATE POLICY owner_registry_history_staff_read ON public.hoa_property_owner_history FOR SELECT TO authenticated USING (public.hoa_has_role(subdivision_id,ARRAY['admin','secretary']));

CREATE FUNCTION lifeledger_internal.hoa_change_property_owner_impl(
 p_action text,p_property uuid,p_owner uuid,p_expected_revision integer,
 p_owner_name text,p_contact_phone text,p_evidence_reference text,p_reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_actor uuid := auth.uid();
 v_scope uuid;
 v_old public.hoa_property_owners%ROWTYPE;
 v_new public.hoa_property_owners%ROWTYPE;
 v_reason text := btrim(coalesce(p_reason,''));
 v_name text := btrim(coalesce(p_owner_name,''));
 v_phone text := nullif(btrim(coalesce(p_contact_phone,'')),'');
 v_evidence text := btrim(coalesce(p_evidence_reference,''));
BEGIN
 IF v_actor IS NULL OR p_action IS NULL OR p_action NOT IN ('create','edit','archive','restore') THEN RAISE EXCEPTION 'Invalid owner operation or authorization'; END IF;
 SELECT subdivision_id INTO v_scope FROM public.hoa_properties WHERE id=p_property;
 IF v_scope IS NULL OR NOT public.hoa_has_role(v_scope,ARRAY['admin']) THEN RAISE EXCEPTION 'Administrator authorization required'; END IF;
 IF length(v_reason) NOT BETWEEN 10 AND 1000 THEN RAISE EXCEPTION 'Provide a verification or change reason (10–1000 characters)'; END IF;
 IF p_action IN ('create','edit','restore') THEN
  IF length(v_name) NOT BETWEEN 2 AND 160 OR length(v_evidence) NOT BETWEEN 3 AND 250 OR (v_phone IS NOT NULL AND (length(v_phone) NOT BETWEEN 7 AND 30 OR v_phone !~ '^[+0-9 ()-]+$')) THEN RAISE EXCEPTION 'Invalid owner name, phone or evidence reference'; END IF;
 END IF;
 IF p_action='create' THEN
  IF p_owner IS NOT NULL OR p_expected_revision IS NOT NULL THEN RAISE EXCEPTION 'Invalid create parameters'; END IF;
  INSERT INTO public.hoa_property_owners(subdivision_id,property_id,owner_name,contact_phone,evidence_reference,verification_note,verified_by,created_by,updated_by)
  VALUES(v_scope,p_property,v_name,v_phone,v_evidence,v_reason,v_actor,v_actor,v_actor) RETURNING * INTO v_new;
 ELSE
  SELECT * INTO v_old FROM public.hoa_property_owners WHERE id=p_owner AND property_id=p_property AND subdivision_id=v_scope FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Owner record not found'; END IF;
  IF p_expected_revision IS DISTINCT FROM v_old.revision THEN RAISE EXCEPTION 'Record changed; reload before saving' USING ERRCODE='40001'; END IF;
  IF (p_action IN ('edit','archive') AND v_old.status<>'verified') OR (p_action='restore' AND v_old.status<>'archived') THEN RAISE EXCEPTION 'Invalid owner status for action'; END IF;
  IF p_action='archive' THEN
   UPDATE public.hoa_property_owners SET status='archived',revision=revision+1,updated_by=v_actor,updated_at=now() WHERE id=v_old.id RETURNING * INTO v_new;
  ELSE
   UPDATE public.hoa_property_owners SET owner_name=v_name,contact_phone=v_phone,evidence_reference=v_evidence,verification_note=v_reason,verified_by=v_actor,verified_at=now(),status='verified',revision=revision+1,updated_by=v_actor,updated_at=now()
   WHERE id=v_old.id RETURNING * INTO v_new;
  END IF;
 END IF;
 INSERT INTO public.hoa_property_owner_history(subdivision_id,owner_id,revision,action,previous_values,new_values,reason,actor_id)
 VALUES(v_scope,v_new.id,v_new.revision,p_action,CASE WHEN p_action='create' THEN NULL ELSE to_jsonb(v_old) END,to_jsonb(v_new),v_reason,v_actor);
 INSERT INTO public.hoa_audit_log(subdivision_id,actor_id,action,entity_id) VALUES(v_scope,v_actor,'property_owner_'||p_action,v_new.id);
 RETURN v_new.id;
END $$;
REVOKE ALL ON FUNCTION lifeledger_internal.hoa_change_property_owner_impl(text,uuid,uuid,integer,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION lifeledger_internal.hoa_change_property_owner_impl(text,uuid,uuid,integer,text,text,text,text) TO authenticated;
CREATE FUNCTION public.hoa_change_property_owner(
 p_action text,p_property uuid,p_owner uuid,p_expected_revision integer,
 p_owner_name text,p_contact_phone text,p_evidence_reference text,p_reason text
) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT lifeledger_internal.hoa_change_property_owner_impl(p_action,p_property,p_owner,p_expected_revision,p_owner_name,p_contact_phone,p_evidence_reference,p_reason);
$$;
REVOKE ALL ON FUNCTION public.hoa_change_property_owner(text,uuid,uuid,integer,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hoa_change_property_owner(text,uuid,uuid,integer,text,text,text,text) TO authenticated;
COMMIT;
