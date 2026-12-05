-- New submissions attach a complete set of private documents atomically.
-- Existing vehicles and documents retain their original review and access rules.
alter table public.hoa_vehicles
  add column registration_ownership text check (registration_ownership in ('resident','authorized','company')),
  add column evidence_batch_id uuid unique;

alter table public.hoa_private_attachments add column document_type text check (
  document_type is null or (kind='vehicle' and document_type in (
    'official_receipt','registration_certificate','driver_license','resident_id',
    'residency_proof','vehicle_photo','authorization_letter','owner_id','company_authorization'
  ))
);

-- Typed attachments are registered by the submission transaction after looking
-- up every object. Legacy attachment inserts can continue without a document type.
create policy hoa_vehicle_typed_attachment_insert on public.hoa_private_attachments
as restrictive for insert to authenticated with check (document_type is null);

create policy hoa_vehicle_typed_attachment_read on public.hoa_private_attachments
for select to authenticated using (
  kind='vehicle' and document_type is not null and exists (
    select 1 from public.hoa_vehicles v
    where v.id=reference_id and v.subdivision_id=hoa_private_attachments.subdivision_id
  )
);

-- Unsubmitted uploads are scoped to the uploader. Reviewers get access only
-- after a typed attachment has been associated with a submitted vehicle.
create policy hoa_vehicle_application_upload on storage.objects
for insert to authenticated with check (
  bucket_id='hoa-private'
  and name ~ '^vehicle-application/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/(official_receipt|registration_certificate|driver_license|resident_id|residency_proof|vehicle_photo|authorization_letter|owner_id|company_authorization)-[a-z0-9]{8,40}\.(jpg|png|pdf)$'
  and split_part(name,'/',3)=(select auth.uid())::text
  and exists (
    select 1 from public.hoa_memberships m where m.user_id=(select auth.uid())
      and m.subdivision_id::text=split_part(name,'/',2)
      and m.role='resident' and m.status='active'
  )
);

create policy hoa_vehicle_application_read on storage.objects
for select to authenticated using (
  bucket_id='hoa-private' and split_part(name,'/',1)='vehicle-application'
  and exists (
    select 1 from public.hoa_private_attachments a where a.object_path=name and a.document_type is not null
  )
);

create function lifeledger_internal.hoa_begin_vehicle_evidence(p_property uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_subdivision uuid;
begin
  select subdivision_id into v_subdivision from public.hoa_properties where id=p_property;
  if auth.uid() is null or v_subdivision is null or not public.hoa_is_property_resident(v_subdivision,p_property)
  then raise exception 'A verified resident address is required'; end if;
  return gen_random_uuid();
end
$$;

create function lifeledger_internal.hoa_submit_vehicle_application(
  p_property uuid, p_vehicle uuid, p_plate text, p_type text, p_make text, p_model text,
  p_color text, p_ownership text, p_batch uuid, p_documents jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_subdivision uuid;
  v_id uuid;
  v_prefix text;
  v_kind text;
  v_path text;
  v_file text;
  v_metainfo jsonb;
  v_mime text;
  v_size integer;
  v_required text[] := array['official_receipt','registration_certificate','driver_license','resident_id','residency_proof','vehicle_photo'];
  v_labels jsonb := '{
    "official_receipt":"Official Receipt",
    "registration_certificate":"Certificate of Registration",
    "driver_license":"Driver license",
    "resident_id":"Resident government-issued ID",
    "residency_proof":"Proof of residency",
    "vehicle_photo":"Vehicle and plate photo",
    "authorization_letter":"Owner authorization letter",
    "owner_id":"Vehicle owner ID",
    "company_authorization":"Company authorization or certificate"
  }';
begin
  select subdivision_id into v_subdivision from public.hoa_properties where id=p_property;
  if v_user is null or v_subdivision is null or not public.hoa_is_property_resident(v_subdivision,p_property)
  then raise exception 'A verified resident address is required'; end if;
  if p_batch is null or p_ownership is null or p_ownership not in ('resident','authorized','company')
     or jsonb_typeof(p_documents) is distinct from 'object'
  then raise exception 'Choose the registration ownership and upload all required documents'; end if;

  -- Repeating a successful submission with the same evidence batch is harmless.
  select id into v_id from public.hoa_vehicles
  where evidence_batch_id=p_batch and resident_id=v_user and property_id=p_property;
  if found then return v_id; end if;

  if p_ownership='authorized' then
    v_required := v_required || array['authorization_letter','owner_id'];
  elsif p_ownership='company' then
    v_required := v_required || array['company_authorization'];
  end if;
  if exists (select 1 from jsonb_object_keys(p_documents) k where not k=any(v_required))
  then raise exception 'Attach only the documents listed for this vehicle ownership'; end if;

  v_prefix := 'vehicle-application/'||v_subdivision::text||'/'||v_user::text||'/'||p_batch::text||'/';
  foreach v_kind in array v_required loop
    v_path := p_documents->>v_kind;
    v_file := split_part(v_path,'/',5);
    if v_path is null or v_path<>(v_prefix||v_file)
       or v_file !~ ('^'||v_kind||'-[a-z0-9]{8,40}\.(jpg|png|pdf)$')
    then raise exception 'Upload the required document: %',v_labels->>v_kind; end if;

    select o.metadata into v_metainfo from storage.objects o
    where o.bucket_id='hoa-private' and o.name=v_path and o.owner_id=v_user::text
      and o.archived_at is null and not coalesce(o.is_delete_marker,false);
    v_size := case when (v_metainfo->>'size') ~ '^[0-9]{1,8}$' then (v_metainfo->>'size')::integer else 0 end;
    v_mime := case
      when v_file like '%.jpg' then 'image/jpeg'
      when v_file like '%.png' then 'image/png'
      else 'application/pdf'
    end;
    if v_size not between 1 and 10485760
       or (v_metainfo->>'mimetype') is distinct from v_mime
       or (v_kind='vehicle_photo' and v_mime='application/pdf')
    then raise exception 'Upload a supported file up to 10 MB for %',v_labels->>v_kind; end if;
  end loop;

  if p_vehicle is null then
    v_id := public.hoa_apply_vehicle(p_property,p_plate,p_type,p_make,p_model,p_color);
  else
    perform 1 from public.hoa_vehicles
    where id=p_vehicle and property_id=p_property and resident_id=v_user for update;
    if not found then raise exception 'You can only correct your own vehicle application'; end if;
    perform public.hoa_resubmit_vehicle(p_vehicle,p_plate,p_type,p_make,p_model,p_color);
    v_id := p_vehicle;
  end if;

  update public.hoa_vehicles set registration_ownership=p_ownership,evidence_batch_id=p_batch where id=v_id;
  insert into public.hoa_private_attachments (
    subdivision_id,uploader_id,kind,reference_id,object_path,display_name,document_type
  )
  select v_subdivision,v_user,'vehicle',v_id,p_documents->>kind,v_labels->>kind,kind
  from unnest(v_required) kind;
  return v_id;
end
$$;

create function public.hoa_begin_vehicle_evidence(p_property uuid)
returns uuid language sql security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_begin_vehicle_evidence(p_property);
$$;
create function public.hoa_submit_vehicle_application(
  p_property uuid, p_vehicle uuid, p_plate text, p_type text, p_make text, p_model text,
  p_color text, p_ownership text, p_batch uuid, p_documents jsonb
) returns uuid language sql security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_submit_vehicle_application(
    p_property,p_vehicle,p_plate,p_type,p_make,p_model,p_color,p_ownership,p_batch,p_documents
  );
$$;

-- Keep the existing validation and audit logic callable by the internal
-- submission transaction. Retire the resident RPCs that omit required evidence.
revoke execute on function public.hoa_apply_vehicle(uuid,text,text,text,text,text) from public, anon, authenticated;
revoke execute on function public.hoa_resubmit_vehicle(uuid,text,text,text,text,text) from public, anon, authenticated;

revoke all on function lifeledger_internal.hoa_begin_vehicle_evidence(uuid) from public, anon, authenticated;
revoke all on function public.hoa_begin_vehicle_evidence(uuid) from public, anon, authenticated;
revoke all on function lifeledger_internal.hoa_submit_vehicle_application(uuid,uuid,text,text,text,text,text,text,uuid,jsonb) from public, anon, authenticated;
revoke all on function public.hoa_submit_vehicle_application(uuid,uuid,text,text,text,text,text,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_begin_vehicle_evidence(uuid) to authenticated;
grant execute on function public.hoa_begin_vehicle_evidence(uuid) to authenticated;
grant execute on function lifeledger_internal.hoa_submit_vehicle_application(uuid,uuid,text,text,text,text,text,text,uuid,jsonb) to authenticated;
grant execute on function public.hoa_submit_vehicle_application(uuid,uuid,text,text,text,text,text,text,uuid,jsonb) to authenticated;
