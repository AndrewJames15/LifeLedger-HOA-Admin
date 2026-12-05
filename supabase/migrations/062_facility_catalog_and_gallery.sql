-- Existing facilities and reservations keep their daily rate and payment snapshots.
alter table public.hoa_facilities
  add column short_description text not null default '',
  add column rate_type text not null default 'daily' check (rate_type in ('hourly','daily','event')),
  add column capacity integer check (capacity > 0),
  add column operating_hours text not null default '',
  add column location text not null default '',
  add column amenities text not null default '',
  add column rules text not null default '',
  add column contact text not null default '',
  add column catalog_updated_at timestamptz not null default now();

comment on column public.hoa_facilities.booking_fee is 'Configured rental rate in PHP per rate_type unit.';

alter table public.hoa_facility_bookings
  add column rate_type text not null default 'daily' check (rate_type in ('hourly','daily','event')),
  add column rental_total numeric(12,2) check (rental_total >= 0);

comment on column public.hoa_facility_bookings.daily_rental_rate is
  'Original quoted unit rate in PHP. The legacy column name is retained for existing clients.';
comment on column public.hoa_facility_bookings.rental_total is
  'Total rental price quoted at checkout. Older daily bookings retain their unit rate and rental_days.';

create table public.hoa_facility_photos (
  id uuid primary key,
  facility_id uuid not null references public.hoa_facilities(id),
  object_path text not null unique,
  sort_order integer not null check (sort_order >= 0),
  created_at timestamptz not null default now(),
  archived_at timestamptz
);

create index hoa_facility_photos_order on public.hoa_facility_photos(facility_id,sort_order,id)
  where archived_at is null;
alter table public.hoa_facilities add column cover_photo_id uuid references public.hoa_facility_photos(id);

alter table public.hoa_facility_photos enable row level security;
revoke all on public.hoa_facility_photos from public, anon, authenticated;
grant select on public.hoa_facility_photos to authenticated;

create policy hoa_facility_photo_catalog_read on public.hoa_facility_photos
  for select to authenticated using (
    archived_at is null and exists (
      select 1 from public.hoa_facilities f where f.id=facility_id
        and (f.active or public.hoa_has_role(f.subdivision_id,array['admin','secretary']))
    )
  );

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('hoa-facility-gallery','hoa-facility-gallery',false,2097152,array['image/jpeg']);

create policy hoa_facility_gallery_read on storage.objects
  for select to authenticated using (
    bucket_id='hoa-facility-gallery' and exists (
      select 1 from public.hoa_facility_photos p where p.object_path=objects.name
    )
  );

create function lifeledger_internal.hoa_save_facility(p_subdivision uuid,p_facility uuid,p_values jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_id uuid;
  v_name text:=btrim(coalesce(p_values->>'name',''));
  v_description text:=btrim(coalesce(p_values->>'description',''));
  v_short text:=btrim(coalesce(p_values->>'short_description',''));
  v_type text:=p_values->>'rate_type';
  v_rate numeric:=(p_values->>'booking_fee')::numeric;
  v_percent numeric:=(p_values->>'reservation_fee_percent')::numeric;
  v_capacity integer:=(p_values->>'capacity')::integer;
  v_hours text:=btrim(coalesce(p_values->>'operating_hours',''));
  v_location text:=btrim(coalesce(p_values->>'location',''));
  v_amenities text:=btrim(coalesce(p_values->>'amenities',''));
  v_rules text:=btrim(coalesce(p_values->>'rules',''));
  v_contact text:=btrim(coalesce(p_values->>'contact',''));
  v_active boolean:=(p_values->>'active')::boolean;
begin
  if auth.uid() is null or p_subdivision is null
     or not public.hoa_has_role(p_subdivision,array['admin']) then
    raise exception 'An HOA administrator is required';
  end if;
  if char_length(v_name) not between 2 and 120 or char_length(v_short)>200
     or char_length(v_description)>4000 or char_length(v_hours)>300 or char_length(v_location)>300
     or char_length(v_amenities)>2000 or char_length(v_rules)>4000 or char_length(v_contact)>300
     or (v_capacity is not null and v_capacity<=0) then
    raise exception 'Check the facility name, capacity and description lengths';
  end if;
  if v_type is null or v_type not in ('hourly','daily','event') or v_active is null
     or v_rate is null or v_rate not between 0 and 1000000 or round(v_rate,2)<>v_rate
     or v_percent is null or v_percent not between 0 and 100 or round(v_percent,2)<>v_percent then
    raise exception 'Enter a rental rate and a reservation fee percentage with up to two decimal places';
  end if;
  if p_facility is null then
    insert into public.hoa_facilities(subdivision_id,name,description,short_description,rate_type,
      booking_fee,reservation_fee_percent,capacity,operating_hours,location,amenities,rules,contact,active)
    values (p_subdivision,v_name,v_description,v_short,v_type,v_rate,v_percent,v_capacity,
      v_hours,v_location,v_amenities,v_rules,v_contact,v_active)
    returning id into v_id;
  else
    update public.hoa_facilities
    set name=v_name,description=v_description,short_description=v_short,rate_type=v_type,
        booking_fee=v_rate,reservation_fee_percent=v_percent,capacity=v_capacity,
        operating_hours=v_hours,location=v_location,amenities=v_amenities,rules=v_rules,
        contact=v_contact,active=v_active,catalog_updated_at=clock_timestamp()
    where id=p_facility and subdivision_id=p_subdivision returning id into v_id;
    if not found then raise exception 'Facility unavailable'; end if;
  end if;
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
  values(p_subdivision,auth.uid(),case when p_facility is null then 'facility_added' else 'facility_updated' end,v_id);
  return v_id;
end
$$;

create function lifeledger_internal.hoa_set_facility_catalog_visibility(p_facility uuid,p_active boolean)
returns void language plpgsql security definer set search_path='' as $$
declare v_subdivision uuid;
begin
  select subdivision_id into v_subdivision from public.hoa_facilities where id=p_facility;
  if auth.uid() is null or v_subdivision is null or p_active is null
     or not public.hoa_has_role(v_subdivision,array['admin']) then
    raise exception 'An HOA administrator is required';
  end if;
  update public.hoa_facilities set active=p_active,catalog_updated_at=clock_timestamp()
    where id=p_facility and subdivision_id=v_subdivision and active is distinct from p_active;
  if found then
    insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
    values(v_subdivision,auth.uid(),case when p_active then 'facility_published' else 'facility_unpublished' end,p_facility);
  end if;
end
$$;

create function public.hoa_set_facility_catalog_visibility(p_facility uuid,p_active boolean)
returns void language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_set_facility_catalog_visibility(p_facility,p_active);
$$;
revoke all on function lifeledger_internal.hoa_set_facility_catalog_visibility(uuid,boolean) from public, anon, authenticated;
revoke all on function public.hoa_set_facility_catalog_visibility(uuid,boolean) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_set_facility_catalog_visibility(uuid,boolean) to authenticated;
grant execute on function public.hoa_set_facility_catalog_visibility(uuid,boolean) to authenticated;

create function lifeledger_internal.hoa_facility_photo_scope(p_facility uuid)
returns uuid language plpgsql stable security definer set search_path='' as $$
declare v_subdivision uuid;
begin
  select subdivision_id into v_subdivision from public.hoa_facilities where id=p_facility;
  if auth.uid() is null or v_subdivision is null
     or not public.hoa_has_role(v_subdivision,array['admin']) then
    raise exception 'An HOA administrator is required';
  end if;
  return v_subdivision;
end
$$;

create function lifeledger_internal.hoa_register_facility_photo(p_facility uuid,p_photo uuid)
returns void language plpgsql security definer set search_path='' as $$
declare
  v_subdivision uuid:=lifeledger_internal.hoa_facility_photo_scope(p_facility);
  v_path text:=v_subdivision::text||'/'||p_facility::text||'/'||p_photo::text||'.jpg';
  v_count integer;
  v_position integer;
begin
  perform 1 from public.hoa_facilities where id=p_facility for update;
  select count(*),coalesce(max(sort_order),-1)+1 into v_count,v_position
    from public.hoa_facility_photos where facility_id=p_facility and archived_at is null;
  if v_count>=12 then raise exception 'Remove a photo before adding another. Each facility can have up to 12 photos'; end if;
  if not exists (
    select 1 from storage.objects
    where bucket_id='hoa-facility-gallery' and name=v_path and metadata->>'mimetype'='image/jpeg'
  ) then raise exception 'The verified photo could not be found'; end if;
  insert into public.hoa_facility_photos(id,facility_id,object_path,sort_order)
  values(p_photo,p_facility,v_path,v_position);
  update public.hoa_facilities set catalog_updated_at=clock_timestamp() where id=p_facility;
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
  values(v_subdivision,auth.uid(),'facility_photo_added',p_facility);
end
$$;

create function lifeledger_internal.hoa_manage_facility_photo(p_facility uuid,p_photo uuid,p_action text)
returns void language plpgsql security definer set search_path='' as $$
declare
  v_subdivision uuid:=lifeledger_internal.hoa_facility_photo_scope(p_facility);
  v_photo public.hoa_facility_photos%rowtype;
  v_neighbor public.hoa_facility_photos%rowtype;
begin
  if p_action is null or p_action not in ('cover','up','down','remove') then raise exception 'Choose a photo action'; end if;
  perform 1 from public.hoa_facilities where id=p_facility for update;
  select * into v_photo from public.hoa_facility_photos
    where id=p_photo and facility_id=p_facility and archived_at is null;
  if not found then raise exception 'Photo unavailable'; end if;
  if p_action='cover' then
    update public.hoa_facilities set cover_photo_id=p_photo where id=p_facility;
  elsif p_action='remove' then
    update public.hoa_facility_photos set archived_at=clock_timestamp() where id=p_photo;
    update public.hoa_facilities set cover_photo_id=null where id=p_facility and cover_photo_id=p_photo;
  else
    select * into v_neighbor from public.hoa_facility_photos
      where facility_id=p_facility and archived_at is null
        and ((p_action='up' and sort_order<v_photo.sort_order) or (p_action='down' and sort_order>v_photo.sort_order))
      order by abs(sort_order-v_photo.sort_order),id limit 1;
    if v_neighbor.id is null then return; end if;
    update public.hoa_facility_photos set sort_order=case when id=p_photo then v_neighbor.sort_order else v_photo.sort_order end
      where id in (p_photo,v_neighbor.id);
  end if;
  update public.hoa_facilities set catalog_updated_at=clock_timestamp() where id=p_facility;
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
  values(v_subdivision,auth.uid(),'facility_photo_'||p_action,p_facility);
end
$$;

create function lifeledger_internal.hoa_facility_catalog_availability(p_subdivision uuid)
returns table(facility_id uuid,available_today boolean)
language plpgsql stable security definer set search_path='' as $$
declare
  v_today date:=(now() at time zone 'Asia/Manila')::date;
  v_start timestamptz:=v_today::timestamp at time zone 'Asia/Manila';
  v_end timestamptz:=(v_today+1)::timestamp at time zone 'Asia/Manila';
begin
  if auth.uid() is null or p_subdivision is null
     or not public.hoa_has_role(p_subdivision,array['resident']) then
    raise exception 'An approved HOA membership is required';
  end if;
  return query
    select f.id,not exists (
      select 1 from public.hoa_facility_bookings b where b.facility_id=f.id
        and b.starts_at<v_end and b.ends_at>v_start
        and (b.status in ('pending','approved') or (b.status='awaiting_payment' and b.hold_expires_at>now()))
    ) from public.hoa_facilities f where f.subdivision_id=p_subdivision and f.active;
end
$$;

create function public.hoa_save_facility(p_subdivision uuid,p_facility uuid,p_values jsonb)
returns uuid language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_save_facility(p_subdivision,p_facility,p_values);
$$;
revoke all on function lifeledger_internal.hoa_save_facility(uuid,uuid,jsonb) from public, anon, authenticated;
revoke all on function public.hoa_save_facility(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_save_facility(uuid,uuid,jsonb) to authenticated;
grant execute on function public.hoa_save_facility(uuid,uuid,jsonb) to authenticated;

create function public.hoa_facility_photo_scope(p_facility uuid)
returns uuid language sql stable security invoker set search_path='' as $$
  select lifeledger_internal.hoa_facility_photo_scope(p_facility);
$$;
revoke all on function lifeledger_internal.hoa_facility_photo_scope(uuid) from public, anon, authenticated;
revoke all on function public.hoa_facility_photo_scope(uuid) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_facility_photo_scope(uuid) to authenticated;
grant execute on function public.hoa_facility_photo_scope(uuid) to authenticated;

create function public.hoa_register_facility_photo(p_facility uuid,p_photo uuid)
returns void language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_register_facility_photo(p_facility,p_photo);
$$;
revoke all on function lifeledger_internal.hoa_register_facility_photo(uuid,uuid) from public, anon, authenticated;
revoke all on function public.hoa_register_facility_photo(uuid,uuid) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_register_facility_photo(uuid,uuid) to authenticated;
grant execute on function public.hoa_register_facility_photo(uuid,uuid) to authenticated;

create function public.hoa_manage_facility_photo(p_facility uuid,p_photo uuid,p_action text)
returns void language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_manage_facility_photo(p_facility,p_photo,p_action);
$$;
revoke all on function lifeledger_internal.hoa_manage_facility_photo(uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.hoa_manage_facility_photo(uuid,uuid,text) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_manage_facility_photo(uuid,uuid,text) to authenticated;
grant execute on function public.hoa_manage_facility_photo(uuid,uuid,text) to authenticated;

create function public.hoa_facility_catalog_availability(p_subdivision uuid)
returns table(facility_id uuid,available_today boolean) language sql stable security invoker set search_path='' as $$
  select * from lifeledger_internal.hoa_facility_catalog_availability(p_subdivision);
$$;
revoke all on function lifeledger_internal.hoa_facility_catalog_availability(uuid) from public, anon, authenticated;
revoke all on function public.hoa_facility_catalog_availability(uuid) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_facility_catalog_availability(uuid) to authenticated;
grant execute on function public.hoa_facility_catalog_availability(uuid) to authenticated;

create or replace function lifeledger_internal.hoa_start_facility_reservation(
  p_facility uuid, p_property uuid, p_start timestamptz, p_end timestamptz, p_purpose text, p_expected_fee numeric
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  f public.hoa_facilities%rowtype;
  v_first_day date;
  v_last_day date;
  v_days integer;
  v_range_start timestamptz;
  v_range_end timestamptz;
  v_total numeric;
  v_fee numeric;
  v_result uuid;
begin
  select * into f from public.hoa_facilities where id=p_facility for update;
  if auth.uid() is null or f.id is null or not f.active
     or not public.hoa_is_property_resident(f.subdivision_id,p_property) then
    raise exception 'Choose an active facility with your verified HOA account';
  end if;

  -- Keep the checkout idempotent when a connection drops after creating the hold.
  select b.id into v_result from public.hoa_facility_bookings b
  where b.facility_id=f.id and b.property_id=p_property and b.resident_id=auth.uid()
    and b.starts_at=p_start and b.ends_at=p_end and b.purpose=btrim(p_purpose)
    and b.reservation_fee=p_expected_fee
    and (b.status='pending' or (b.status='awaiting_payment' and b.hold_expires_at>now()))
  limit 1;
  if found then return v_result; end if;

  if p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
     or p_start<=clock_timestamp() or p_end<=p_start
     or length(btrim(coalesce(p_purpose,''))) not between 5 and 400 then
    raise exception 'Choose a future reservation start and an end after it, and enter a reason';
  end if;

  -- Keep the Manila calendar blackout for every rate type. An end
  -- at midnight releases the following day for another reservation.
  v_first_day := (p_start at time zone 'Asia/Manila')::date;
  v_last_day := ((p_end-interval '1 microsecond') at time zone 'Asia/Manila')::date;
  v_days := v_last_day-v_first_day+1;
  v_range_start := v_first_day::timestamp at time zone 'Asia/Manila';
  v_range_end := (v_last_day+1)::timestamp at time zone 'Asia/Manila';
  v_total := round(case f.rate_type
    when 'hourly' then f.booking_fee*extract(epoch from (p_end-p_start))/3600
    when 'event' then f.booking_fee
    else f.booking_fee*v_days end,2);
  v_fee := round(v_total*f.reservation_fee_percent/100,2);
  if v_total>9999999999.99 then
    raise exception 'The rental price exceeds the supported amount. Choose a shorter reservation';
  end if;
  if p_expected_fee is distinct from v_fee then
    raise exception 'The reservation fee changed. Refresh the app and check the current fee before continuing';
  end if;
  if v_fee>0 and not exists (
    select 1 from public.hoa_online_payment_methods m where m.subdivision_id=f.subdivision_id
      and m.active and m.archived_at is null
      and (m.min_amount is null or v_fee>=m.min_amount)
      and (m.max_amount is null or v_fee<=m.max_amount)
  ) then
    raise exception 'The HOA has no payment method for this fee. Contact the HOA office';
  end if;

  -- Checkout and reviews acquire this facility lock before evaluating day availability.
  if exists (
    select 1 from public.hoa_facility_bookings b where b.facility_id=f.id
      and (b.status in ('pending','approved') or (b.status='awaiting_payment' and b.hold_expires_at>clock_timestamp()))
      and b.starts_at<v_range_end and b.ends_at>v_range_start
  ) then
    raise exception 'The selected date range is unavailable. Choose dates without any existing reservations';
  end if;

  insert into public.hoa_facility_bookings (
    subdivision_id,facility_id,property_id,resident_id,starts_at,ends_at,purpose,status,
    daily_rental_rate,rental_days,reservation_fee_percent,reservation_fee,hold_expires_at,rate_type,rental_total
  ) values (
    f.subdivision_id,f.id,p_property,auth.uid(),p_start,p_end,btrim(p_purpose),
    case when v_fee>0 then 'awaiting_payment' else 'pending' end,
    f.booking_fee,v_days,f.reservation_fee_percent,v_fee,
    case when v_fee>0 then least(clock_timestamp()+interval '30 minutes',p_start) end,
    f.rate_type,v_total
  ) returning id into v_result;

  if v_fee=0 then
    perform lifeledger_internal.hoa_notify_booking_review(f.subdivision_id,v_result);
    insert into public.hoa_audit_log (subdivision_id,actor_id,action,entity_id)
    values (f.subdivision_id,auth.uid(),'facility_booking_requested',v_result);
  end if;
  return v_result;
end
$$;

-- Gallery edits touch the parent row so catalog subscriptions receive one update.
do $$
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname='supabase_realtime'
       and schemaname='public' and tablename='hoa_facilities') then
    alter publication supabase_realtime add table public.hoa_facilities;
  end if;
end
$$;
