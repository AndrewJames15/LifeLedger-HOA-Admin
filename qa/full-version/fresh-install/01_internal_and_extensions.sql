-- Fresh disposable Supabase PostgreSQL 17 only. Never apply to staging or production.
-- Source: live Life Ledger Staging 2026-11-28, before public schema dump.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.hoa_properties') IS NOT NULL OR to_regnamespace('lifeledger_internal') IS NOT NULL THEN
  RAISE EXCEPTION 'Target is not a fresh LifeLedger installation';
 END IF;
END $$;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
CREATE SCHEMA lifeledger_internal AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA lifeledger_internal FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA lifeledger_internal TO authenticated;
SET LOCAL check_function_bodies = false;
CREATE OR REPLACE FUNCTION lifeledger_internal.hoa_announcement_change_impl(p_action text, p_subdivision uuid, p_announcement uuid DEFAULT NULL::uuid, p_title text DEFAULT NULL::text, p_body text DEFAULT NULL::text, p_publish_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_priority text DEFAULT 'normal'::text, p_reason text DEFAULT NULL::text, p_phase uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_action text := lower(btrim(coalesce(p_action,'')));
  v_actor uuid := auth.uid();
  v_row public.hoa_announcements%ROWTYPE;
  v_id uuid;
  v_phase uuid;
  v_source uuid := NULL;
  v_publish timestamptz;
  v_before_status text := NULL;
  v_after_status text := NULL;
  v_before_expires timestamptz := NULL;
  v_after_expires timestamptz := NULL;
  v_reason text;
BEGIN
  IF v_actor IS NULL OR p_subdivision IS NULL THEN
    RAISE EXCEPTION 'Authenticated subdivision context required';
  END IF;
  IF NOT public.hoa_has_role(p_subdivision,ARRAY['admin','secretary']) THEN
    RAISE EXCEPTION 'Authorized HOA staff required';
  END IF;
  IF v_action IN ('create','repost') THEN
    IF v_action='repost' THEN
      IF p_announcement IS NULL OR p_phase IS NOT NULL THEN
        RAISE EXCEPTION 'Repost requires an existing source and cannot change its phase';
      END IF;
      SELECT * INTO v_row FROM public.hoa_announcements
        WHERE id=p_announcement AND subdivision_id=p_subdivision;
      IF NOT FOUND THEN RAISE EXCEPTION 'Source announcement not found'; END IF;
      p_title := v_row.title;
      p_body := v_row.body;
      v_phase := v_row.phase_id;
      v_source := v_row.id;
    ELSE
      v_phase := p_phase;
    END IF;
    IF v_phase IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.hoa_phases
       WHERE id=v_phase AND subdivision_id=p_subdivision
    ) THEN
      RAISE EXCEPTION 'Phase does not belong to this subdivision';
    END IF;
    IF length(btrim(coalesce(p_title,''))) NOT BETWEEN 5 AND 150
       OR length(btrim(coalesce(p_body,''))) NOT BETWEEN 5 AND 6000 THEN
      RAISE EXCEPTION 'Title must contain 5-150 and message 5-6000 characters';
    END IF;
    IF p_priority IS NULL OR p_priority NOT IN ('normal','important','urgent') THEN
      RAISE EXCEPTION 'Invalid announcement priority';
    END IF;
    v_publish := coalesce(p_publish_at,statement_timestamp());
    IF p_expires_at IS NOT NULL AND p_expires_at <= v_publish THEN
      RAISE EXCEPTION 'Expiry must follow publication';
    END IF;
    INSERT INTO public.hoa_announcements
      (subdivision_id,phase_id,title,body,published_at,expires_at,priority,author_id)
    VALUES
      (p_subdivision,v_phase,btrim(p_title),btrim(p_body),v_publish,p_expires_at,p_priority,v_actor)
    RETURNING id,status,expires_at,phase_id INTO v_id,v_after_status,v_after_expires,v_phase;
    v_reason := CASE WHEN v_source IS NOT NULL
      THEN 'Reposted from announcement ' || v_source::text
      ELSE nullif(btrim(p_reason),'') END;
  ELSIF v_action IN ('archive','restore','extend') THEN
    IF p_announcement IS NULL THEN RAISE EXCEPTION 'Announcement ID required'; END IF;
    SELECT * INTO v_row FROM public.hoa_announcements
      WHERE id=p_announcement AND subdivision_id=p_subdivision FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Announcement not found'; END IF;
    v_reason := btrim(coalesce(p_reason,''));
    IF length(v_reason) NOT BETWEEN 10 AND 2000 THEN
      RAISE EXCEPTION 'Reason must contain 10-2000 characters';
    END IF;
    v_before_status := v_row.status;
    v_before_expires := v_row.expires_at;
    v_phase := v_row.phase_id;
    IF v_action='archive' THEN
      UPDATE public.hoa_announcements
       SET status='archived',archived_at=statement_timestamp(),pinned=false,updated_at=statement_timestamp()
       WHERE id=v_row.id RETURNING status,expires_at INTO v_after_status,v_after_expires;
    ELSIF v_action='restore' THEN
      IF v_row.expires_at IS NOT NULL AND v_row.expires_at <= statement_timestamp() THEN
        RAISE EXCEPTION 'Extend the expiry before restoring';
      END IF;
      UPDATE public.hoa_announcements
       SET status='published',archived_at=NULL,updated_at=statement_timestamp()
       WHERE id=v_row.id RETURNING status,expires_at INTO v_after_status,v_after_expires;
    ELSE
      IF p_expires_at IS NULL OR p_expires_at <= greatest(statement_timestamp(),v_row.published_at) THEN
        RAISE EXCEPTION 'Future expiry required';
      END IF;
      UPDATE public.hoa_announcements
       SET expires_at=p_expires_at,updated_at=statement_timestamp()
       WHERE id=v_row.id RETURNING status,expires_at INTO v_after_status,v_after_expires;
    END IF;
    v_id := v_row.id;
  ELSE
    RAISE EXCEPTION 'Unsupported announcement action';
  END IF;

  -- A failure in either audit insert rolls back the whole requested change.
  INSERT INTO public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
    VALUES(p_subdivision,v_actor,'announcement_'||v_action,v_id);
  INSERT INTO public.hoa_announcement_change_history
    (subdivision_id,announcement_id,actor_id,action,reason,source_announcement_id,
      phase_id,before_status,after_status,before_expires_at,after_expires_at)
    VALUES(p_subdivision,v_id,v_actor,v_action,v_reason,v_source,
      v_phase,v_before_status,v_after_status,v_before_expires,v_after_expires);
  RETURN v_id;
END;
$function$;
ALTER FUNCTION lifeledger_internal."hoa_announcement_change_impl"(p_action text, p_subdivision uuid, p_announcement uuid, p_title text, p_body text, p_publish_at timestamp with time zone, p_expires_at timestamp with time zone, p_priority text, p_reason text, p_phase uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION lifeledger_internal."hoa_announcement_change_impl"(p_action text, p_subdivision uuid, p_announcement uuid, p_title text, p_body text, p_publish_at timestamp with time zone, p_expires_at timestamp with time zone, p_priority text, p_reason text, p_phase uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION lifeledger_internal."hoa_announcement_change_impl"(p_action text, p_subdivision uuid, p_announcement uuid, p_title text, p_body text, p_publish_at timestamp with time zone, p_expires_at timestamp with time zone, p_priority text, p_reason text, p_phase uuid) TO authenticated;

CREATE OR REPLACE FUNCTION lifeledger_internal.hoa_archive_expired_announcements()
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_item record;
  v_count bigint := 0;
BEGIN
  FOR v_item IN
    UPDATE public.hoa_announcements
       SET status='archived',archived_at=statement_timestamp(),pinned=false,
           updated_at=statement_timestamp()
     WHERE status='published' AND expires_at IS NOT NULL
       AND expires_at <= statement_timestamp()
     RETURNING id,subdivision_id,phase_id,expires_at
  LOOP
    INSERT INTO public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
      VALUES(v_item.subdivision_id,NULL,'announcement_auto_archived',v_item.id);
    INSERT INTO public.hoa_announcement_change_history
      (subdivision_id,announcement_id,actor_id,action,reason,phase_id,
       before_status,after_status,before_expires_at,after_expires_at)
      VALUES(v_item.subdivision_id,v_item.id,NULL,'auto_archive',
       'Expired automatically at the end of its publication window',v_item.phase_id,
       'published','archived',v_item.expires_at,v_item.expires_at);
    v_count := v_count+1;
  END LOOP;
  RETURN v_count;
END;
$function$;
ALTER FUNCTION lifeledger_internal."hoa_archive_expired_announcements"() OWNER TO postgres;
REVOKE ALL ON FUNCTION lifeledger_internal."hoa_archive_expired_announcements"() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION lifeledger_internal.hoa_resident_in_announcement_phase(p_subdivision uuid, p_phase uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT p_phase IS NOT NULL AND EXISTS (
   SELECT 1 FROM public.hoa_memberships m
     JOIN public.hoa_properties p
       ON p.id = m.property_id AND p.subdivision_id = m.subdivision_id
   WHERE m.subdivision_id = p_subdivision
     AND m.user_id = (SELECT auth.uid())
     AND m.role = 'resident' AND m.status = 'active'
     AND p.phase_id = p_phase
 );
$function$;
ALTER FUNCTION lifeledger_internal."hoa_resident_in_announcement_phase"(p_subdivision uuid, p_phase uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION lifeledger_internal."hoa_resident_in_announcement_phase"(p_subdivision uuid, p_phase uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION lifeledger_internal."hoa_resident_in_announcement_phase"(p_subdivision uuid, p_phase uuid) TO authenticated;

COMMIT;
