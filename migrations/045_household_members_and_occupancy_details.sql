-- Incremental migration after 044. Household roster is NOT an account/access registry.
BEGIN;
CREATE TABLE public.hoa_household_members (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subdivision_id uuid NOT NULL,
 property_id uuid NOT NULL,
 membership_id uuid REFERENCES public.hoa_memberships(id) ON DELETE RESTRICT,
 full_name text NOT NULL CHECK (length(btrim(full_name)) BETWEEN 2 AND 160),
 relationship text NOT NULL CHECK (relationship IN ('household_head','spouse_partner','child','parent','relative','other_occupant')),
 moved_in_on date,
 moved_out_on date,
 status text NOT NULL DEFAULT 'current' CHECK (status IN ('current','departed','archived')),
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK (moved_out_on IS NULL OR moved_in_on IS NULL OR moved_out_on>=moved_in_on),
 CHECK (status<>'current' OR moved_out_on IS NULL),
 CHECK (status<>'departed' OR moved_out_on IS NOT NULL),
 UNIQUE(id,subdivision_id),
 FOREIGN KEY(property_id,subdivision_id) REFERENCES public.hoa_properties(id,subdivision_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX hoa_household_members_current_account_idx ON public.hoa_household_members(membership_id) WHERE status='current' AND membership_id IS NOT NULL;
CREATE INDEX hoa_household_members_scope_idx ON public.hoa_household_members(subdivision_id,property_id,status,id);
CREATE TABLE public.hoa_household_member_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subdivision_id uuid NOT NULL,
 member_id uuid NOT NULL,
 revision integer NOT NULL,
 action text NOT NULL CHECK(action IN ('create','edit','depart','archive','restore')),
 previous_values jsonb,
 new_values jsonb NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 1000),
 actor_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(member_id,revision),
 FOREIGN KEY(member_id,subdivision_id) REFERENCES public.hoa_household_members(id,subdivision_id) ON DELETE RESTRICT
);
ALTER TABLE public.hoa_household_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hoa_household_member_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hoa_household_members,public.hoa_household_member_history FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.hoa_household_members,public.hoa_household_member_history TO authenticated;
CREATE POLICY household_staff_read ON public.hoa_household_members FOR SELECT TO authenticated USING (public.hoa_has_role(subdivision_id,ARRAY['admin','secretary']));
CREATE POLICY household_history_staff_read ON public.hoa_household_member_history FOR SELECT TO authenticated USING (public.hoa_has_role(subdivision_id,ARRAY['admin','secretary']));
-- Expose existing occupancy metadata only to MFA-authorized subdivision staff.
GRANT SELECT ON public.hoa_property_occupancy,public.hoa_property_occupancy_history TO authenticated;
CREATE POLICY occupancy_details_staff_read ON public.hoa_property_occupancy FOR SELECT TO authenticated USING (public.hoa_has_role(subdivision_id,ARRAY['admin','secretary']));
CREATE POLICY occupancy_history_staff_read ON public.hoa_property_occupancy_history FOR SELECT TO authenticated USING (public.hoa_has_role(subdivision_id,ARRAY['admin','secretary']));
CREATE INDEX hoa_occupancy_history_scope_time_idx ON public.hoa_property_occupancy_history(subdivision_id,property_id,created_at DESC,id);

CREATE FUNCTION lifeledger_internal.hoa_change_household_member_impl(
 p_action text,p_property uuid,p_member uuid,p_expected_revision integer,
 p_full_name text,p_relationship text,p_membership uuid,p_moved_in date,p_moved_out date,p_reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_actor uuid := auth.uid();
 v_scope uuid;
 v_old public.hoa_household_members%ROWTYPE;
 v_new public.hoa_household_members%ROWTYPE;
 v_reason text := btrim(coalesce(p_reason,''));
 v_name text := btrim(coalesce(p_full_name,''));
 v_today date := (now() AT TIME ZONE 'Asia/Manila')::date;
BEGIN
 IF v_actor IS NULL OR p_action IS NULL OR p_action NOT IN ('create','edit','depart','archive','restore') THEN RAISE EXCEPTION 'Invalid household operation or authorization'; END IF;
 SELECT subdivision_id INTO v_scope FROM public.hoa_properties WHERE id=p_property;
 IF v_scope IS NULL OR NOT public.hoa_has_role(v_scope,ARRAY['admin']) THEN RAISE EXCEPTION 'Administrator authorization required'; END IF;
 IF length(v_reason) NOT BETWEEN 10 AND 1000 THEN RAISE EXCEPTION 'Provide a change reason (10–1000 characters)'; END IF;
 IF p_action IN ('create','edit','restore') THEN
  IF length(v_name) NOT BETWEEN 2 AND 160 OR p_relationship IS NULL OR p_relationship NOT IN ('household_head','spouse_partner','child','parent','relative','other_occupant') OR p_moved_in>v_today OR p_moved_out IS NOT NULL THEN RAISE EXCEPTION 'Invalid name, relationship or move-in date'; END IF;
  IF p_membership IS NOT NULL THEN
   PERFORM 1 FROM public.hoa_memberships WHERE id=p_membership AND subdivision_id=v_scope AND property_id=p_property AND role='resident' AND status='active' FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Linked account must be an active resident of this property'; END IF;
  END IF;
 END IF;
 IF p_action='create' THEN
  IF p_member IS NOT NULL OR p_expected_revision IS NOT NULL THEN RAISE EXCEPTION 'Invalid create parameters'; END IF;
  INSERT INTO public.hoa_household_members(subdivision_id,property_id,membership_id,full_name,relationship,moved_in_on,created_by,updated_by)
  VALUES(v_scope,p_property,p_membership,v_name,p_relationship,p_moved_in,v_actor,v_actor) RETURNING * INTO v_new;
 ELSE
  SELECT * INTO v_old FROM public.hoa_household_members WHERE id=p_member AND property_id=p_property AND subdivision_id=v_scope FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household record not found'; END IF;
  IF p_expected_revision IS DISTINCT FROM v_old.revision THEN RAISE EXCEPTION 'Record changed; reload before saving' USING ERRCODE='40001'; END IF;
  IF (p_action IN ('edit','depart') AND v_old.status<>'current') OR (p_action='archive' AND v_old.status='archived') OR (p_action='restore' AND v_old.status NOT IN ('archived','departed')) THEN RAISE EXCEPTION 'Invalid household status for action'; END IF;
  IF p_action='archive' THEN
   UPDATE public.hoa_household_members SET status='archived',revision=revision+1,updated_by=v_actor,updated_at=now() WHERE id=v_old.id RETURNING * INTO v_new;
  ELSIF p_action='depart' THEN
   IF p_moved_out IS NULL OR p_moved_out>v_today OR (v_old.moved_in_on IS NOT NULL AND p_moved_out<v_old.moved_in_on) THEN RAISE EXCEPTION 'Invalid move-out date'; END IF;
   UPDATE public.hoa_household_members SET status='departed',moved_out_on=p_moved_out,revision=revision+1,updated_by=v_actor,updated_at=now() WHERE id=v_old.id RETURNING * INTO v_new;
  ELSE
   UPDATE public.hoa_household_members SET full_name=v_name,relationship=p_relationship,membership_id=p_membership,moved_in_on=p_moved_in,moved_out_on=NULL,status='current',revision=revision+1,updated_by=v_actor,updated_at=now() WHERE id=v_old.id RETURNING * INTO v_new;
  END IF;
 END IF;
 INSERT INTO public.hoa_household_member_history(subdivision_id,member_id,revision,action,previous_values,new_values,reason,actor_id)
 VALUES(v_scope,v_new.id,v_new.revision,p_action,CASE WHEN p_action='create' THEN NULL ELSE to_jsonb(v_old) END,to_jsonb(v_new),v_reason,v_actor);
 INSERT INTO public.hoa_audit_log(subdivision_id,actor_id,action,entity_id) VALUES(v_scope,v_actor,'household_member_'||p_action,v_new.id);
 RETURN v_new.id;
END $$;
REVOKE ALL ON FUNCTION lifeledger_internal.hoa_change_household_member_impl(text,uuid,uuid,integer,text,text,uuid,date,date,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION lifeledger_internal.hoa_change_household_member_impl(text,uuid,uuid,integer,text,text,uuid,date,date,text) TO authenticated;
CREATE FUNCTION public.hoa_change_household_member(p_action text,p_property uuid,p_member uuid,p_expected_revision integer,p_full_name text,p_relationship text,p_membership uuid,p_moved_in date,p_moved_out date,p_reason text)
 RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT lifeledger_internal.hoa_change_household_member_impl(p_action,p_property,p_member,p_expected_revision,p_full_name,p_relationship,p_membership,p_moved_in,p_moved_out,p_reason);
$$;
REVOKE ALL ON FUNCTION public.hoa_change_household_member(text,uuid,uuid,integer,text,text,uuid,date,date,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hoa_change_household_member(text,uuid,uuid,integer,text,text,uuid,date,date,text) TO authenticated;
-- Compare observed timestamp under the SAME subdivision lock as migration 034;
-- delegate to original function to preserve billing coordination and audit behavior.
CREATE FUNCTION lifeledger_internal.hoa_change_occupancy_checked_impl(p_property uuid,p_status text,p_expected_updated_at timestamptz,p_reason text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_scope uuid; v_updated_at timestamptz;
BEGIN
 SELECT subdivision_id INTO v_scope FROM public.hoa_properties WHERE id=p_property;
 IF auth.uid() IS NULL OR v_scope IS NULL OR NOT public.hoa_has_role(v_scope,ARRAY['admin']) THEN RAISE EXCEPTION 'Administrator authorization required'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(93034,pg_catalog.hashtext(v_scope::text));
 SELECT updated_at INTO v_updated_at FROM public.hoa_property_occupancy WHERE property_id=p_property FOR UPDATE;
 IF v_updated_at IS DISTINCT FROM p_expected_updated_at THEN RAISE EXCEPTION 'Occupancy changed; reload before saving' USING ERRCODE='40001'; END IF;
 PERFORM public.hoa_set_property_occupancy(p_property,p_status,p_reason);
END $$;
REVOKE ALL ON FUNCTION lifeledger_internal.hoa_change_occupancy_checked_impl(uuid,text,timestamptz,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION lifeledger_internal.hoa_change_occupancy_checked_impl(uuid,text,timestamptz,text) TO authenticated;
CREATE FUNCTION public.hoa_change_occupancy_checked(p_property uuid,p_status text,p_expected_updated_at timestamptz,p_reason text)
 RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT lifeledger_internal.hoa_change_occupancy_checked_impl(p_property,p_status,p_expected_updated_at,p_reason);
$$;
REVOKE ALL ON FUNCTION public.hoa_change_occupancy_checked(uuid,text,timestamptz,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hoa_change_occupancy_checked(uuid,text,timestamptz,text) TO authenticated;
COMMIT;
