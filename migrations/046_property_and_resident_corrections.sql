-- Incremental migration after 045. Correct labels/profile data without moving properties or changing authorization.
BEGIN;
CREATE UNIQUE INDEX hoa_properties_normalized_address_uidx
 ON public.hoa_properties(subdivision_id,phase_id,lower(btrim(block)),lower(btrim(lot))) NULLS NOT DISTINCT;
CREATE TABLE public.hoa_property_address_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subdivision_id uuid NOT NULL,
 property_id uuid NOT NULL,
 old_block text NOT NULL,
 old_lot text NOT NULL,
 new_block text NOT NULL,
 new_lot text NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 1000),
 actor_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(property_id,subdivision_id) REFERENCES public.hoa_properties(id,subdivision_id) ON DELETE RESTRICT
);
CREATE INDEX hoa_property_address_history_scope_idx ON public.hoa_property_address_history(subdivision_id,property_id,created_at DESC,id);
CREATE TABLE public.hoa_resident_profile_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subdivision_id uuid NOT NULL REFERENCES public.hoa_subdivisions(id) ON DELETE RESTRICT,
 membership_id uuid NOT NULL REFERENCES public.hoa_memberships(id) ON DELETE RESTRICT,
 old_full_name text,
 old_phone text,
 new_full_name text NOT NULL,
 new_phone text,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 1000),
 actor_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hoa_resident_profile_history_scope_idx ON public.hoa_resident_profile_history(subdivision_id,membership_id,created_at DESC,id);
ALTER TABLE public.hoa_property_address_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hoa_resident_profile_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hoa_property_address_history,public.hoa_resident_profile_history FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.hoa_property_address_history,public.hoa_resident_profile_history TO authenticated;
CREATE POLICY property_address_history_staff_read ON public.hoa_property_address_history FOR SELECT TO authenticated USING(public.hoa_has_role(subdivision_id,ARRAY['admin','secretary']));
CREATE POLICY resident_profile_history_staff_read ON public.hoa_resident_profile_history FOR SELECT TO authenticated USING(public.hoa_has_role(subdivision_id,ARRAY['admin','secretary']));

CREATE FUNCTION lifeledger_internal.hoa_correct_property_address_impl(
 p_property uuid,p_expected_phase uuid,p_expected_block text,p_expected_lot text,
 p_block text,p_lot text,p_reason text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_actor uuid:=auth.uid();
 v_scope uuid;
 v_old public.hoa_properties%ROWTYPE;
 v_block text:=btrim(coalesce(p_block,''));
 v_lot text:=btrim(coalesce(p_lot,''));
 v_reason text:=btrim(coalesce(p_reason,''));
BEGIN
 SELECT subdivision_id INTO v_scope FROM public.hoa_properties WHERE id=p_property;
 IF v_actor IS NULL OR v_scope IS NULL OR NOT public.hoa_has_role(v_scope,ARRAY['admin']) THEN RAISE EXCEPTION 'Administrator authorization required'; END IF;
 IF length(v_block) NOT BETWEEN 1 AND 40 OR length(v_lot) NOT BETWEEN 1 AND 40 OR length(v_reason) NOT BETWEEN 10 AND 1000 THEN RAISE EXCEPTION 'Invalid block, lot or change reason'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(93034,pg_catalog.hashtext(v_scope::text));
 SELECT * INTO v_old FROM public.hoa_properties WHERE id=p_property AND subdivision_id=v_scope FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Property not found'; END IF;
 IF v_old.phase_id IS DISTINCT FROM p_expected_phase OR v_old.block IS DISTINCT FROM p_expected_block OR v_old.lot IS DISTINCT FROM p_expected_lot THEN RAISE EXCEPTION 'Property changed; reload before saving' USING ERRCODE='40001'; END IF;
 IF v_old.block=v_block AND v_old.lot=v_lot THEN RAISE EXCEPTION 'No address correction supplied'; END IF;
 UPDATE public.hoa_properties SET block=v_block,lot=v_lot WHERE id=p_property;
 INSERT INTO public.hoa_property_address_history(subdivision_id,property_id,old_block,old_lot,new_block,new_lot,reason,actor_id)
 VALUES(v_scope,p_property,v_old.block,v_old.lot,v_block,v_lot,v_reason,v_actor);
 INSERT INTO public.hoa_audit_log(subdivision_id,actor_id,action,entity_id) VALUES(v_scope,v_actor,'property_address_corrected',p_property);
END $$;
REVOKE ALL ON FUNCTION lifeledger_internal.hoa_correct_property_address_impl(uuid,uuid,text,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION lifeledger_internal.hoa_correct_property_address_impl(uuid,uuid,text,text,text,text,text) TO authenticated;
CREATE FUNCTION public.hoa_correct_property_address(p_property uuid,p_expected_phase uuid,p_expected_block text,p_expected_lot text,p_block text,p_lot text,p_reason text)
 RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT lifeledger_internal.hoa_correct_property_address_impl(p_property,p_expected_phase,p_expected_block,p_expected_lot,p_block,p_lot,p_reason);
$$;
REVOKE ALL ON FUNCTION public.hoa_correct_property_address(uuid,uuid,text,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hoa_correct_property_address(uuid,uuid,text,text,text,text,text) TO authenticated;

CREATE FUNCTION lifeledger_internal.hoa_correct_resident_profile_impl(
 p_membership uuid,p_expected_property uuid,p_expected_status text,p_expected_full_name text,p_expected_phone text,
 p_full_name text,p_phone text,p_reason text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_actor uuid:=auth.uid();
 v_scope uuid;
 v_old public.hoa_memberships%ROWTYPE;
 v_name text:=btrim(coalesce(p_full_name,''));
 v_phone text:=nullif(btrim(coalesce(p_phone,'')),'');
 v_reason text:=btrim(coalesce(p_reason,''));
BEGIN
 SELECT subdivision_id INTO v_scope FROM public.hoa_memberships WHERE id=p_membership;
 IF v_actor IS NULL OR v_scope IS NULL OR NOT public.hoa_has_role(v_scope,ARRAY['admin']) THEN RAISE EXCEPTION 'Administrator authorization required'; END IF;
 IF length(v_name) NOT BETWEEN 2 AND 160 OR length(v_reason) NOT BETWEEN 10 AND 1000 OR (v_phone IS NOT NULL AND (length(v_phone) NOT BETWEEN 7 AND 30 OR v_phone !~ '^[+0-9 ()-]+$')) THEN RAISE EXCEPTION 'Invalid name, contact number or change reason'; END IF;
 SELECT * INTO v_old FROM public.hoa_memberships WHERE id=p_membership AND subdivision_id=v_scope FOR UPDATE;
 IF NOT FOUND OR v_old.role<>'resident' OR v_old.status NOT IN ('active','pending') THEN RAISE EXCEPTION 'Only active or pending resident profiles can be corrected'; END IF;
 IF v_old.property_id IS DISTINCT FROM p_expected_property OR v_old.status IS DISTINCT FROM p_expected_status OR v_old.full_name IS DISTINCT FROM p_expected_full_name OR v_old.phone IS DISTINCT FROM p_expected_phone THEN RAISE EXCEPTION 'Resident record changed; reload before saving' USING ERRCODE='40001'; END IF;
 IF v_old.full_name IS NOT DISTINCT FROM v_name AND v_old.phone IS NOT DISTINCT FROM v_phone THEN RAISE EXCEPTION 'No profile correction supplied'; END IF;
 UPDATE public.hoa_memberships SET full_name=v_name,phone=v_phone WHERE id=p_membership;
 INSERT INTO public.hoa_resident_profile_history(subdivision_id,membership_id,old_full_name,old_phone,new_full_name,new_phone,reason,actor_id)
 VALUES(v_scope,p_membership,v_old.full_name,v_old.phone,v_name,v_phone,v_reason,v_actor);
 INSERT INTO public.hoa_audit_log(subdivision_id,actor_id,action,entity_id) VALUES(v_scope,v_actor,'resident_profile_corrected',p_membership);
END $$;
REVOKE ALL ON FUNCTION lifeledger_internal.hoa_correct_resident_profile_impl(uuid,uuid,text,text,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION lifeledger_internal.hoa_correct_resident_profile_impl(uuid,uuid,text,text,text,text,text,text) TO authenticated;
CREATE FUNCTION public.hoa_correct_resident_profile(p_membership uuid,p_expected_property uuid,p_expected_status text,p_expected_full_name text,p_expected_phone text,p_full_name text,p_phone text,p_reason text)
 RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT lifeledger_internal.hoa_correct_resident_profile_impl(p_membership,p_expected_property,p_expected_status,p_expected_full_name,p_expected_phone,p_full_name,p_phone,p_reason);
$$;
REVOKE ALL ON FUNCTION public.hoa_correct_resident_profile(uuid,uuid,text,text,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hoa_correct_resident_profile(uuid,uuid,text,text,text,text,text,text) TO authenticated;
COMMIT;
