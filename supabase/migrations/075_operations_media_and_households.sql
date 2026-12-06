-- Preserve the existing upload permissions and add a reporter-scoped incident target.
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

    when 'incident_evidence' then
      return public.hoa_has_role(p_subdivision_id,array['guard']) and exists (
        select 1 from public.hoa_guard_incidents i
        where i.id=p_target_id and i.subdivision_id=p_subdivision_id and i.reported_by=v_user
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
    'incident_evidence',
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
  p_upload_id uuid,p_lease_token uuid,p_worker_id text,
  p_source_sha256 text,p_source_size_bytes bigint,p_sanitized_sha256 text,
  p_sanitized_size_bytes bigint,p_sanitized_storage_path text,
  p_sanitized_width integer,p_sanitized_height integer
) returns text language plpgsql security invoker set search_path='' as $$
begin
  if auth.role() is distinct from 'service_role' or not exists (
    select 1 from public.hoa_secure_uploads
    where id=p_upload_id and purpose in ('property_photo','announcement_media','incident_evidence')
      and claimed_mime='image/jpeg'
  ) then raise exception 'Authorized image processor required' using errcode='42501'; end if;

  perform public.hoa_record_secure_image_processing(
    p_upload_id,p_lease_token,p_worker_id,p_source_sha256,p_sanitized_sha256,
    p_sanitized_size_bytes,p_sanitized_storage_path,p_sanitized_width,p_sanitized_height
  );
  return public.hoa_finish_secure_upload_scan(
    p_upload_id,p_lease_token,p_worker_id,'passed','image/jpeg',p_source_size_bytes,p_source_sha256,null
  );
end;
$$;

create function lifeledger_internal.hoa_operation_image_access(
  p_scope uuid,p_purpose text,p_target uuid,p_manage boolean default false
) returns boolean language sql stable security definer set search_path='' as $$
  select case p_purpose
    when 'incident_evidence' then exists (
      select 1 from public.hoa_guard_incidents i where i.id=p_target and i.subdivision_id=p_scope
        and ((i.reported_by=auth.uid() and public.hoa_has_role(p_scope,array['guard']))
          or (not p_manage and public.hoa_has_role(p_scope,array['admin','secretary'])))
    )
    when 'property_photo' then exists (
      select 1 from public.hoa_properties p where p.id=p_target and p.subdivision_id=p_scope
        and (case when p_manage then p.archived_at is null and public.hoa_has_role(p_scope,array['admin'])
          else public.hoa_has_role(p_scope,array['admin','secretary'])
            or (p.archived_at is null and public.hoa_is_property_resident(p_scope,p.id)) end)
    )
    when 'announcement_media' then exists (
      select 1 from public.hoa_announcements a where a.id=p_target and a.subdivision_id=p_scope
        and (case when p_manage then a.archived_at is null and public.hoa_has_role(p_scope,array['admin','secretary'])
          else public.hoa_has_role(p_scope,array['admin','secretary'])
            or (a.status='published' and a.archived_at is null and a.published_at<=statement_timestamp()
              and (a.expires_at is null or a.expires_at>statement_timestamp())
              and ((a.category in ('safety','maintenance') and public.hoa_has_role(p_scope,array['guard']))
                or exists(select 1 from public.hoa_memberships m
                  join public.hoa_properties p on p.id=m.property_id and p.subdivision_id=m.subdivision_id
                  where m.subdivision_id=a.subdivision_id and m.user_id=auth.uid() and m.status='active'
                    and m.role='resident' and p.archived_at is null and (a.phase_id is null or p.phase_id=a.phase_id)))) end)
    )
    else false
  end;
$$;

create function lifeledger_internal.hoa_operation_image_storage_read(p_path text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.hoa_secure_uploads u where u.approved_bucket='hoa-upload-approved' and u.approved_path=p_path
      and u.state='clean' and u.approved_at is not null and u.removed_at is null
      and lifeledger_internal.hoa_operation_image_access(u.subdivision_id,u.purpose,u.target_id,false)
  );
$$;

create policy hoa_operation_approved_image_read on storage.objects for select to authenticated
using (bucket_id='hoa-upload-approved' and lifeledger_internal.hoa_operation_image_storage_read(name));

create function lifeledger_internal.hoa_operation_images(p_scope uuid,p_purpose text,p_target uuid)
returns table(upload_id uuid,original_name text,state text,approved_path text)
language sql stable security definer set search_path='' as $$
  select u.id,
    case when public.hoa_has_role(p_scope,array['admin','secretary']) or u.uploaded_by=auth.uid() then u.original_name
      else 'HOA photo' end,
    u.state,case when u.state='clean' and u.approved_bucket='hoa-upload-approved' and u.approved_at is not null
      and u.removed_at is null then u.approved_path end
  from public.hoa_secure_uploads u
  left join public.hoa_community_property_settings s
    on p_purpose='property_photo' and s.property_id=p_target and s.subdivision_id=p_scope
  where u.purpose=p_purpose and u.subdivision_id=p_scope and u.target_id=p_target and u.removed_at is null
    and lifeledger_internal.hoa_operation_image_access(p_scope,p_purpose,p_target,false)
    and ((u.state='clean' and u.approved_bucket='hoa-upload-approved' and u.approved_path is not null and u.approved_at is not null)
      or u.uploaded_by=auth.uid() or public.hoa_has_role(p_scope,array['admin','secretary']))
  order by coalesce(s.cover_photo=u.id,false) desc,array_position(s.photo_order,u.id),u.created_at desc,u.id
  limit 100;
$$;

create function public.hoa_can_manage_operation_image(p_scope uuid,p_purpose text,p_target uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select lifeledger_internal.hoa_operation_image_access(p_scope,p_purpose,p_target,true);
$$;

create function public.hoa_operation_images(p_scope uuid,p_purpose text,p_target uuid)
returns table(upload_id uuid,original_name text,state text,approved_path text)
language sql stable security invoker set search_path='' as $$
  select * from lifeledger_internal.hoa_operation_images(p_scope,p_purpose,p_target);
$$;

create function lifeledger_internal.hoa_guard_notices(p_scope uuid)
returns table(id uuid,title text,body text,category text,published_at timestamptz,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
  select a.id,a.title,a.body,a.category,a.published_at,a.expires_at
  from public.hoa_announcements a
  where a.subdivision_id=p_scope and public.hoa_has_role(p_scope,array['guard'])
    and a.category in ('safety','maintenance') and a.status='published' and a.archived_at is null
    and a.published_at<=statement_timestamp() and (a.expires_at is null or a.expires_at>statement_timestamp())
  order by a.pinned desc,a.published_at desc,a.id limit 30;
$$;

create function public.hoa_guard_notices(p_scope uuid)
returns table(id uuid,title text,body text,category text,published_at timestamptz,expires_at timestamptz)
language sql stable security invoker set search_path='' as $$
  select * from lifeledger_internal.hoa_guard_notices(p_scope);
$$;

create function lifeledger_internal.hoa_resident_household_summary(p_property uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('occupancy',o.occupancy_status,'capacity',s.occupancy_limit,
    'members',coalesce((
      select jsonb_agg(jsonb_build_object('name',h.full_name,'role',h.occupancy_role,'relationship',h.relationship,
        'primary',h.id=s.primary_contact) order by h.full_name,h.id)
      from public.hoa_household_members h
      where h.property_id=p.id and h.subdivision_id=p.subdivision_id and h.status='active'
    ),'[]'::jsonb),
    'owners',coalesce((
      select jsonb_agg(r.owner_name order by r.owner_name,r.id)
      from public.hoa_property_owners r
      where r.property_id=p.id and r.subdivision_id=p.subdivision_id and r.status='verified'
    ),'[]'::jsonb),
    'affiliation',(select case when a.tenant_user_id=auth.uid() then 'tenant' else 'owner' end
      from public.hoa_tenant_affiliations a where a.subdivision_id=p.subdivision_id and a.property_id=p.id
        and a.status in ('active','verified') and auth.uid() in (a.tenant_user_id,a.owner_user_id)
      order by a.updated_at desc limit 1))
  from public.hoa_properties p
  left join public.hoa_property_occupancy o on o.property_id=p.id and o.subdivision_id=p.subdivision_id
  left join public.hoa_community_property_settings s on s.property_id=p.id and s.subdivision_id=p.subdivision_id
  where p.id=p_property and p.archived_at is null and public.hoa_is_property_resident(p.subdivision_id,p.id);
$$;

create function public.hoa_resident_household_summary(p_property uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select lifeledger_internal.hoa_resident_household_summary(p_property);
$$;

create function public.hoa_ops_schema_ready()
returns boolean language sql stable security invoker set search_path='' as $$
  select to_regclass('public.hoa_service_work_orders') is not null
    and to_regclass('public.hoa_election_certifications') is not null
    and to_regprocedure('public.hoa_facility_unavailable_dates(uuid,date)') is not null
    and to_regprocedure('public.hoa_community_charge_page(uuid,text,text,uuid,integer)') is not null;
$$;

revoke all on function lifeledger_internal.hoa_operation_image_access(uuid,text,uuid,boolean),
  lifeledger_internal.hoa_operation_image_storage_read(text),lifeledger_internal.hoa_operation_images(uuid,text,uuid),
  public.hoa_can_manage_operation_image(uuid,text,uuid),public.hoa_operation_images(uuid,text,uuid),
  lifeledger_internal.hoa_guard_notices(uuid),public.hoa_guard_notices(uuid),
  lifeledger_internal.hoa_resident_household_summary(uuid),public.hoa_resident_household_summary(uuid),
  public.hoa_ops_schema_ready() from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_operation_image_access(uuid,text,uuid,boolean),
  lifeledger_internal.hoa_operation_image_storage_read(text),lifeledger_internal.hoa_operation_images(uuid,text,uuid),
  public.hoa_can_manage_operation_image(uuid,text,uuid),public.hoa_operation_images(uuid,text,uuid),
  lifeledger_internal.hoa_guard_notices(uuid),public.hoa_guard_notices(uuid),
  lifeledger_internal.hoa_resident_household_summary(uuid),public.hoa_resident_household_summary(uuid) to authenticated;
grant execute on function public.hoa_ops_schema_ready() to anon,authenticated;

