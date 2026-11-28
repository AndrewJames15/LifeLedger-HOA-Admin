-- Restricted lifecycle: only unused records can be archived. No hard delete.
BEGIN;
ALTER TABLE public.hoa_properties ADD COLUMN archived_at timestamptz, ADD COLUMN lifecycle_revision integer NOT NULL DEFAULT 1 CHECK(lifecycle_revision>0);
CREATE TABLE public.hoa_property_lifecycle_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), subdivision_id uuid NOT NULL, property_id uuid NOT NULL,
 revision integer NOT NULL, action text NOT NULL CHECK(action IN ('archive','restore')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 1000),
 actor_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(property_id,revision), FOREIGN KEY(property_id,subdivision_id) REFERENCES public.hoa_properties(id,subdivision_id) ON DELETE RESTRICT
);
ALTER TABLE public.hoa_property_lifecycle_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hoa_property_lifecycle_history FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.hoa_property_lifecycle_history TO authenticated;
CREATE POLICY property_lifecycle_staff_read ON public.hoa_property_lifecycle_history FOR SELECT TO authenticated USING(public.hoa_has_role(subdivision_id,ARRAY['admin','secretary']));
-- Existing grants allow only SELECT; this trigger is defense in depth.
CREATE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid; v_archived timestamptz;
BEGIN
 IF TG_TABLE_NAME='hoa_secure_uploads' THEN
  IF NEW.purpose<>'property_photo' THEN RETURN NEW; END IF;
  v_id:=NEW.target_id;
 ELSE
  v_id:=NEW.property_id;
 END IF;
 IF v_id IS NULL THEN RETURN NEW; END IF;
 SELECT archived_at INTO v_archived FROM public.hoa_properties WHERE id=v_id AND subdivision_id=NEW.subdivision_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Property unavailable'; END IF;
 IF v_archived IS NOT NULL THEN RAISE EXCEPTION 'Archived property cannot receive new operational records'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lifeledger_internal.hoa_guard_archived_property_reference() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_charges FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_delivery_invoices FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_delivery_passes FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_facility_bookings FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_household_members FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_memberships FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_online_payment_submissions FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_payment_receipts FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_property_occupancy FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_property_occupancy_history FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_property_owners FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_service_tickets FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_tenant_affiliations FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_vehicles FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_reference BEFORE INSERT OR UPDATE OF property_id,subdivision_id ON public.hoa_visitor_passes FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE TRIGGER guard_archived_property_photo BEFORE INSERT OR UPDATE OF purpose,target_id,subdivision_id ON public.hoa_secure_uploads FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_reference();
CREATE FUNCTION lifeledger_internal.hoa_guard_archived_property_address() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.archived_at IS NOT NULL AND (NEW.block IS DISTINCT FROM OLD.block OR NEW.lot IS DISTINCT FROM OLD.lot OR NEW.phase_id IS DISTINCT FROM OLD.phase_id) THEN RAISE EXCEPTION 'Restore property before correcting its address'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION lifeledger_internal.hoa_guard_archived_property_address() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_archived_property_address BEFORE UPDATE OF block,lot,phase_id ON public.hoa_properties FOR EACH ROW EXECUTE FUNCTION lifeledger_internal.hoa_guard_archived_property_address();

CREATE FUNCTION lifeledger_internal.hoa_change_property_lifecycle_impl(p_property uuid,p_action text,p_expected_revision integer,p_reason text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=auth.uid(); v_scope uuid; v_old public.hoa_properties%ROWTYPE; v_reason text:=btrim(coalesce(p_reason,'')); v_blockers text[]:=ARRAY[]::text[];
BEGIN
 SELECT subdivision_id INTO v_scope FROM public.hoa_properties WHERE id=p_property;
 IF v_actor IS NULL OR v_scope IS NULL OR NOT public.hoa_has_role(v_scope,ARRAY['admin']) THEN RAISE EXCEPTION 'Administrator authorization required'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('archive','restore') OR length(v_reason) NOT BETWEEN 10 AND 1000 THEN RAISE EXCEPTION 'Invalid lifecycle action or reason'; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Lifecycle change requires read committed transaction isolation'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(93034,pg_catalog.hashtext(v_scope::text));
 SELECT * INTO v_old FROM public.hoa_properties WHERE id=p_property AND subdivision_id=v_scope FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Property unavailable'; END IF;
 IF v_old.lifecycle_revision IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'Property lifecycle changed; reload before saving' USING ERRCODE='40001'; END IF;
 IF p_action='archive' THEN
  IF v_old.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Property already archived'; END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_charges WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_charges'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_delivery_invoices WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_delivery_invoices'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_delivery_passes WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_delivery_passes'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_facility_bookings WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_facility_bookings'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_household_members WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_household_members'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_memberships WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_memberships'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_online_payment_submissions WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_online_payment_submissions'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_payment_receipts WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_payment_receipts'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_property_occupancy WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_property_occupancy'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_property_occupancy_history WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_property_occupancy_history'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_property_owners WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_property_owners'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_service_tickets WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_service_tickets'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_tenant_affiliations WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_tenant_affiliations'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_vehicles WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_vehicles'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_visitor_passes WHERE property_id=p_property) THEN v_blockers:=array_append(v_blockers,'hoa_visitor_passes'); END IF;
  IF EXISTS(SELECT 1 FROM public.hoa_secure_uploads WHERE target_id=p_property AND purpose='property_photo') THEN v_blockers:=array_append(v_blockers,'property photos'); END IF;
  IF cardinality(v_blockers)>0 THEN RAISE EXCEPTION 'Archive blocked: existing operational records (%)',array_to_string(v_blockers,', '); END IF;
 ELSE
  IF v_old.archived_at IS NULL THEN RAISE EXCEPTION 'Property is not archived'; END IF;
 END IF;
 UPDATE public.hoa_properties SET archived_at=CASE WHEN p_action='archive' THEN now() ELSE NULL END,lifecycle_revision=lifecycle_revision+1 WHERE id=p_property;
 INSERT INTO public.hoa_property_lifecycle_history(subdivision_id,property_id,revision,action,reason,actor_id) VALUES(v_scope,p_property,v_old.lifecycle_revision+1,p_action,v_reason,v_actor);
 INSERT INTO public.hoa_audit_log(subdivision_id,actor_id,action,entity_id) VALUES(v_scope,v_actor,'property_'||p_action,p_property);
END $$;
REVOKE ALL ON FUNCTION lifeledger_internal.hoa_change_property_lifecycle_impl(uuid,text,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION lifeledger_internal.hoa_change_property_lifecycle_impl(uuid,text,integer,text) TO authenticated;
CREATE FUNCTION public.hoa_change_property_lifecycle(p_property uuid,p_action text,p_expected_revision integer,p_reason text)
 RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT lifeledger_internal.hoa_change_property_lifecycle_impl(p_property,p_action,p_expected_revision,p_reason);
$$;
REVOKE ALL ON FUNCTION public.hoa_change_property_lifecycle(uuid,text,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hoa_change_property_lifecycle(uuid,text,integer,text) TO authenticated;
-- Preserve existing throttling and confirmed-account requirements; exclude archived addresses.
CREATE OR REPLACE FUNCTION public.hoa_find_property_for_application(p_subdivision_name text, p_phase_name text, p_block text, p_lot text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_user uuid := auth.uid(); v_count integer; v_address record; v_matches integer := 0; v_result jsonb;
begin
 if v_user is null then raise exception 'Sign in before looking up an address'; end if;
 if not exists (select 1 from auth.users u where u.id=v_user and u.email_confirmed_at is not null)
 then raise exception 'Confirm your account email before requesting HOA membership'; end if;
 if length(btrim(coalesce(p_subdivision_name,''))) not between 3 and 120
  or length(btrim(coalesce(p_phase_name,''))) not between 1 and 80
  or length(btrim(coalesce(p_block,''))) not between 1 and 40
  or length(btrim(coalesce(p_lot,''))) not between 1 and 40
 then raise exception 'Enter the complete registered subdivision, phase, block and lot'; end if;

 -- Serializes the per-user throttle even for concurrent requests from two devices.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_user::text)::bigint);
 select count(*) into v_count from public.hoa_property_lookup_attempts
  where user_id=v_user and attempted_at>now()-interval '1 hour';
 if v_count >= 20 then raise exception 'Too many address lookups. Contact your HOA office for help'; end if;
 insert into public.hoa_property_lookup_attempts(user_id) values(v_user);

 for v_address in
  select p.id as property_id,s.name as subdivision_name,ph.name as phase_name,
         p.block,p.lot
  from public.hoa_properties p
  join public.hoa_subdivisions s on s.id=p.subdivision_id
  join public.hoa_phases ph on ph.id=p.phase_id
  where lower(btrim(s.name))=lower(btrim(p_subdivision_name))
    and lower(btrim(ph.name))=lower(btrim(p_phase_name))
    and lower(btrim(p.block))=lower(btrim(p_block))
    and lower(btrim(p.lot))=lower(btrim(p_lot))
    and p.archived_at is null
  limit 2
 loop
  v_matches:=v_matches+1;
  v_result:=jsonb_build_object('property_id',v_address.property_id,
   'subdivision_name',v_address.subdivision_name,'phase_name',v_address.phase_name,
   'block',v_address.block,'lot',v_address.lot);
 end loop;
 -- Normal return paths commit the throttle attempt, including unsuccessful lookups.
 if v_matches=0 then return jsonb_build_object('found',false); end if;
 if v_matches>1 then return jsonb_build_object('found',false,'reason','ambiguous'); end if;
 return v_result;
end $function$
;
COMMIT;
