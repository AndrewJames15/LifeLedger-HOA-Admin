-- Retain all image records and objects under the pre-existing retention controls.
drop policy if exists hoa_operation_approved_image_read on storage.objects;
drop function if exists public.hoa_operation_images(uuid,text,uuid);
drop function if exists public.hoa_can_manage_operation_image(uuid,text,uuid);
drop function if exists public.hoa_guard_notices(uuid);
drop function if exists public.hoa_resident_household_summary(uuid);
drop function if exists public.hoa_ops_schema_ready();
drop function if exists lifeledger_internal.hoa_operation_images(uuid,text,uuid);
drop function if exists lifeledger_internal.hoa_operation_image_storage_read(text);
drop function if exists lifeledger_internal.hoa_operation_image_access(uuid,text,uuid,boolean);
drop function if exists lifeledger_internal.hoa_guard_notices(uuid);
drop function if exists lifeledger_internal.hoa_resident_household_summary(uuid);

CREATE OR REPLACE FUNCTION public.hoa_can_request_secure_upload(p_subdivision_id uuid, p_purpose text, p_target_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_is_staff boolean;
begin
  if v_user is null
     or p_subdivision_id is null
     or p_purpose is null
     or p_target_id is null then
    return false;
  end if;

  -- Uses the existing subdivision-scoped role helper.
  -- Its administrator/secretary MFA checks are preserved.
  v_is_staff := public.hoa_has_role(
    p_subdivision_id,
    array['admin','secretary']
  );

  case p_purpose

    when 'property_photo' then
      return v_is_staff and exists (
        select 1 from public.hoa_properties p
        where p.id = p_target_id
          and p.subdivision_id = p_subdivision_id
      );

    when 'facility_photo' then
      return v_is_staff and exists (
        select 1 from public.hoa_facilities f
        where f.id = p_target_id
          and f.subdivision_id = p_subdivision_id
      );

    when 'announcement_media' then
      return v_is_staff and exists (
        select 1 from public.hoa_announcements a
        where a.id = p_target_id
          and a.subdivision_id = p_subdivision_id
      );

    when 'residency_evidence' then
      return exists (
        select 1 from public.hoa_memberships m
        where m.id = p_target_id
          and m.subdivision_id = p_subdivision_id
          and m.user_id = v_user
          and m.role = 'resident'
          and m.status in (
            'pending','active','rejected'
          )
      );

    when 'document_attachment' then
      return exists (
        select 1 from public.hoa_document_requests r
        where r.id = p_target_id
          and r.subdivision_id = p_subdivision_id
          and r.resident_id = v_user
          and r.status in (
            'submitted','needs_info'
          )
      );

    when 'vehicle_evidence' then
      return exists (
        select 1 from public.hoa_vehicles v
        where v.id = p_target_id
          and v.subdivision_id = p_subdivision_id
          and v.resident_id = v_user
          and v.status = 'pending'
          and public.hoa_is_property_resident(
            v.subdivision_id, v.property_id
          )
      );

    when 'service_evidence' then
      return exists (
        select 1 from public.hoa_service_tickets t
        where t.id = p_target_id
          and t.subdivision_id = p_subdivision_id
          and (
            v_is_staff
            or (
              t.resident_id = v_user
              and t.status in (
                'submitted','in_progress'
              )
              and public.hoa_is_property_resident(
                t.subdivision_id, t.property_id
              )
            )
          )
      );

    when 'delivery_evidence' then
      return exists (
        select 1 from public.hoa_delivery_passes d
        where d.id = p_target_id
          and d.subdivision_id = p_subdivision_id
          and (
            d.requester_id = v_user
            or v_is_staff
          )
      );

    when 'payment_proof' then
      return exists (
        select 1
        from public.hoa_online_payment_submissions p
        where p.id = p_target_id
          and p.subdivision_id = p_subdivision_id
          and p.submitted_by = v_user
          and p.status in (
            'draft_upload',
            'needs_resubmission'
          )
      );

    else
      -- Unknown or not-yet-mapped purposes fail closed.
      return false;

  end case;
end;
$function$;

CREATE OR REPLACE FUNCTION public.hoa_register_secure_upload(p_subdivision_id uuid, p_purpose text, p_target_id uuid, p_original_name text, p_claimed_mime text, p_claimed_size_bytes bigint)
 RETURNS TABLE(upload_id uuid, quarantine_path text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_id uuid := gen_random_uuid();
  v_path text;
  v_max_bytes bigint;
  v_registered_count integer;
begin

  -- 1. Require an authenticated user.
  if v_user is null then
    raise exception 'Authentication required'
      using errcode = '42501';
  end if;

  -- 2. Validate required identifiers.
  if p_subdivision_id is null
     or p_target_id is null
     or p_purpose is null then
    raise exception 'Invalid upload target'
      using errcode = '22023';
  end if;

  -- 3. Validate the original filename.
  if p_original_name is null
     or length(btrim(p_original_name)) not between 1 and 255
     or p_original_name <> btrim(p_original_name)
     or position('/' in p_original_name) > 0
     or position(chr(92) in p_original_name) > 0
     or p_original_name ~ '[[:cntrl:]]' then
    raise exception 'Invalid filename'
      using errcode = '22023';
  end if;

  -- 4. Accept only purposes already mapped
  -- by Migration 037.
  if p_purpose not in (
    'property_photo',
    'facility_photo',
    'announcement_media',
    'residency_evidence',
    'document_attachment',
    'vehicle_evidence',
    'service_evidence',
    'delivery_evidence',
    'payment_proof'
  ) then
    raise exception 'Unsupported upload purpose'
      using errcode = '22023';
  end if;

  -- 5. Purpose-specific MIME and size limits.
  if p_purpose in (
    'property_photo',
    'facility_photo',
    'announcement_media'
  ) then

    v_max_bytes := 26214400;

    if p_claimed_mime not in (
      'image/jpeg',
      'image/png',
      'image/webp'
    ) then
      raise exception 'Invalid image type'
        using errcode = '22023';
    end if;

  else

    v_max_bytes := 10485760;

    if p_claimed_mime not in (
      'image/jpeg',
      'image/png',
      'application/pdf'
    ) then
      raise exception 'Invalid attachment type'
        using errcode = '22023';
    end if;

  end if;

  if p_claimed_size_bytes is null
     or p_claimed_size_bytes < 1
     or p_claimed_size_bytes > v_max_bytes then
    raise exception 'Invalid file size'
      using errcode = '22023';
  end if;

  -- 6. Confirm access to the actual HOA record.
  if not public.hoa_can_request_secure_upload(
    p_subdivision_id,
    p_purpose,
    p_target_id
  ) then
    raise exception 'Upload not authorized'
      using errcode = '42501';
  end if;

  -- 7. Serialize registrations from this user.
  -- This avoids concurrent requests bypassing
  -- the simple per-hour registration limit.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_user::text),
    37037
  );

  select count(*)
  into v_registered_count
  from public.hoa_secure_uploads u
  where u.uploaded_by = v_user
    and u.created_at >= now() - interval '1 hour';

  if v_registered_count >= 20 then
    raise exception 'Hourly upload registration limit reached'
      using errcode = 'P0001';
  end if;

  -- 8. Generate the path on the server.
  -- Never accept a user-supplied object path.
  v_path :=
    'incoming/' ||
    p_subdivision_id::text || '/' ||
    v_user::text || '/' ||
    v_id::text || '/upload';

  -- 9. Create a pending registration.
  insert into public.hoa_secure_uploads (
    id,
    subdivision_id,
    uploaded_by,
    purpose,
    target_id,
    original_name,
    claimed_mime,
    claimed_size_bytes,
    quarantine_path,
    state
  )
  values (
    v_id,
    p_subdivision_id,
    v_user,
    p_purpose,
    p_target_id,
    p_original_name,
    p_claimed_mime,
    p_claimed_size_bytes,
    v_path,
    'pending'
  );

  -- 10. Record registration atomically.
  insert into public.hoa_secure_upload_events (
    upload_id,
    event_type,
    actor_id,
    metadata
  )
  values (
    v_id,
    'registered',
    v_user,
    jsonb_build_object(
      'purpose', p_purpose,
      'claimed_size_bytes', p_claimed_size_bytes,
      'claimed_mime', p_claimed_mime
    )
  );

  return query
    select v_id, v_path;

end;
$function$;

create or replace function public.hoa_complete_property_photo_scan(
  p_upload_id uuid, p_lease_token uuid, p_worker_id text,
  p_source_sha256 text, p_source_size_bytes bigint, p_sanitized_sha256 text,
  p_sanitized_size_bytes bigint, p_sanitized_storage_path text,
  p_sanitized_width integer, p_sanitized_height integer
) returns text language plpgsql security invoker set search_path = '' as $$
begin
  if auth.role() is distinct from 'service_role' or not exists (
    select 1 from public.hoa_secure_uploads
    where id = p_upload_id and purpose = 'property_photo' and claimed_mime = 'image/jpeg'
  ) then
    raise exception 'Authorized property photo worker required' using errcode = '42501';
  end if;

  perform public.hoa_record_secure_image_processing(
    p_upload_id, p_lease_token, p_worker_id, p_source_sha256,
    p_sanitized_sha256, p_sanitized_size_bytes, p_sanitized_storage_path,
    p_sanitized_width, p_sanitized_height
  );
  return public.hoa_finish_secure_upload_scan(
    p_upload_id, p_lease_token, p_worker_id, 'passed', 'image/jpeg',
    p_source_size_bytes, p_source_sha256, null
  );
end;
$$;

