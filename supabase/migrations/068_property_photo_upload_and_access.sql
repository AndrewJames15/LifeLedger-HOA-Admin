create function lifeledger_internal.hoa_can_view_approved_property_photo(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.hoa_secure_uploads u
    join public.hoa_properties p on p.id = u.target_id and p.subdivision_id = u.subdivision_id
    where u.purpose = 'property_photo' and u.state = 'clean'
      and u.approved_bucket = 'hoa-upload-approved' and u.approved_path = p_path
      and u.approved_at is not null and u.removed_at is null
      and public.hoa_has_role(u.subdivision_id, array['admin','secretary'])
  );
$$;

revoke all on function lifeledger_internal.hoa_can_view_approved_property_photo(text) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_can_view_approved_property_photo(text) to authenticated;

create policy hoa_approved_property_photo_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'hoa-upload-approved'
    and lifeledger_internal.hoa_can_view_approved_property_photo(name)
  );

create or replace function public.hoa_guard_secure_image_scan_transition()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_processed public.hoa_secure_upload_processed_images%rowtype;
begin
  -- A completed scan clears its lease after recording the matching PNG.
  if new.state = 'scanning' and old.scanned_at is null and new.scanned_at is not null
    and new.detected_mime in ('image/jpeg','image/png','image/webp') then
    select * into v_processed from public.hoa_secure_upload_processed_images where upload_id = new.id;
    if not found then raise exception 'SANITIZED_PROCESSING_RECORD_REQUIRED'; end if;
    if new.sha256 is null or new.sha256 is distinct from v_processed.source_sha256 then
      raise exception 'ORIGINAL_SOURCE_HASH_MISMATCH';
    end if;
    if old.state <> 'scanning' or old.scan_lease_token is null or old.scan_worker_id is null
      or v_processed.lease_token is distinct from old.scan_lease_token
      or v_processed.worker_id is distinct from old.scan_worker_id
      or new.scan_lease_token is not null or new.scan_worker_id is not null or new.scan_lease_expires_at is not null then
      raise exception 'PROCESSING_RECORD_LEASE_MISMATCH';
    end if;
  elsif new.state = 'scanning'
    and (old.state is distinct from 'scanning' or new.scan_lease_token is distinct from old.scan_lease_token)
    and exists (select 1 from public.hoa_secure_upload_processed_images where upload_id = new.id) then
    raise exception 'IMMUTABLE_PROCESSING_RECORD_REQUIRES_REVIEW';
  end if;
  return new;
end;
$$;

-- The processing record and scan result must commit together. A retry can
-- acquire a new scan lease if recording either one fails.
create function public.hoa_complete_property_photo_scan(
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

revoke all on function public.hoa_complete_property_photo_scan(uuid,uuid,text,text,bigint,text,bigint,text,integer,integer)
  from public, anon, authenticated;
grant execute on function public.hoa_complete_property_photo_scan(uuid,uuid,text,text,bigint,text,bigint,text,integer,integer)
  to service_role;
