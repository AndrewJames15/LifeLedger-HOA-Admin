create table if not exists public.hoa_community_property_settings (
  property_id uuid primary key references public.hoa_properties(id),
  subdivision_id uuid not null references public.hoa_subdivisions(id),
  latitude double precision,
  longitude double precision,
  google_place_id text check (length(google_place_id)<=255),
  cover_photo uuid references public.hoa_secure_uploads(id),
  photo_order uuid[] not null default '{}',
  occupancy_limit integer check (occupancy_limit between 1 and 100),
  primary_contact uuid references public.hoa_household_members(id),
  updated_at timestamptz not null default statement_timestamp(),
  constraint hoa_property_settings_coordinate_pair check (
    (latitude is null and longitude is null)
    or (latitude is not null and longitude is not null and latitude between -90 and 90 and longitude between -180 and 180)
  )
);
alter table public.hoa_community_property_settings enable row level security;
revoke all on public.hoa_community_property_settings from public,anon,authenticated;
grant select on public.hoa_community_property_settings to authenticated;
drop policy if exists hoa_property_settings_staff_read on public.hoa_community_property_settings;
create policy hoa_property_settings_staff_read on public.hoa_community_property_settings for select to authenticated
using (public.hoa_has_role(subdivision_id,array['admin','secretary']));

alter table public.hoa_household_members add column if not exists occupancy_role text not null default 'other'
check (occupancy_role in ('owner','tenant','family','dependent','other'));

create function public.hoa_community_property_page(
  p_subdivision uuid,p_search text default null,p_lifecycle text default null,p_phase uuid default null,
  p_sort text default null,p_page integer default 0,p_direction text default 'asc'
) returns jsonb language sql stable security invoker set search_path='' as $$
  with properties as (
    select p.id,p.block,p.lot,p.phase_id,p.archived_at,p.lifecycle_revision,ph.name as phase,
      coalesce(o.occupancy_status,'unverified') as occupancy,o.updated_at as occupancy_updated_at,
      s.cover_photo
    from public.hoa_properties p
    left join public.hoa_phases ph on ph.id=p.phase_id and ph.subdivision_id=p.subdivision_id
    left join public.hoa_property_occupancy o on o.property_id=p.id and o.subdivision_id=p.subdivision_id
    left join public.hoa_community_property_settings s on s.property_id=p.id and s.subdivision_id=p.subdivision_id
    where p.subdivision_id=p_subdivision and public.hoa_has_role(p_subdivision,array['admin','secretary'])
      and (p_phase is null or p.phase_id=p_phase)
      and (p_lifecycle is null or (p_lifecycle='active' and p.archived_at is null)
        or (p_lifecycle='archived' and p.archived_at is not null))
      and (nullif(btrim(p_search),'') is null or strpos(lower(concat_ws(' ',ph.name,'Block',p.block,'Lot',p.lot,o.occupancy_status)),
          lower(left(btrim(p_search),120)))>0)
  ), page as (
    select * from properties order by
      case when p_sort='lot' and p_direction<>'desc' then lot end,
      case when p_sort='lot' and p_direction='desc' then lot end desc,
      case when p_sort='occupancy' and p_direction<>'desc' then occupancy end,
      case when p_sort='occupancy' and p_direction='desc' then occupancy end desc,
      case when p_direction<>'desc' then block end, case when p_direction='desc' then block end desc,
      lot,id
    limit 25 offset (greatest(0,least(coalesce(p_page,0),400000))::bigint*25)
  )
  select jsonb_build_object('total',(select count(*) from properties),
    'rows',coalesce((select jsonb_agg(to_jsonb(q)||jsonb_build_object('cover_path',
      case when q.cover_photo is not null then (
        select pic.approved_path from public.hoa_list_property_photos(p_subdivision,q.id) pic
        where pic.upload_id=q.cover_photo and pic.state='clean' and pic.approved_bucket='hoa-upload-approved'
        limit 1
      ) end)) from page q),'[]'::jsonb));
$$;
revoke all on function public.hoa_community_property_page(uuid,text,text,uuid,text,integer,text) from public,anon,authenticated;
grant execute on function public.hoa_community_property_page(uuid,text,text,uuid,text,integer,text) to authenticated;

create function lifeledger_internal.hoa_save_community_property_location(
  p_property uuid,p_latitude double precision,p_longitude double precision,p_place text
) returns void language plpgsql security definer set search_path='' as $$
declare s uuid;
begin
  select subdivision_id into s from public.hoa_properties where id=p_property and archived_at is null for share;
  if not found or not public.hoa_has_role(s,array['admin','secretary']) then
    raise exception 'Authorized HOA staff and an active property are required';
  end if;
  if (p_latitude is null)<>(p_longitude is null)
     or p_latitude not between -90 and 90 or p_longitude not between -180 and 180
     or length(p_place)>255 then raise exception 'Enter a valid latitude and longitude'; end if;
  insert into public.hoa_community_property_settings(property_id,subdivision_id,latitude,longitude,google_place_id)
  values(p_property,s,p_latitude,p_longitude,nullif(btrim(p_place),''))
  on conflict(property_id) do update set latitude=excluded.latitude,longitude=excluded.longitude,
    google_place_id=excluded.google_place_id,updated_at=statement_timestamp();
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
  values(s,auth.uid(),'property_location_updated',p_property);
end;
$$;
revoke all on function lifeledger_internal.hoa_save_community_property_location(uuid,double precision,double precision,text) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_save_community_property_location(uuid,double precision,double precision,text) to authenticated;

create function public.hoa_save_community_property_location(
  p_property uuid,p_latitude double precision,p_longitude double precision,p_place text default null
) returns void language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_save_community_property_location(p_property,p_latitude,p_longitude,p_place);
$$;
revoke all on function public.hoa_save_community_property_location(uuid,double precision,double precision,text) from public,anon,authenticated;
grant execute on function public.hoa_save_community_property_location(uuid,double precision,double precision,text) to authenticated;

create function lifeledger_internal.hoa_resident_community_property(p_property uuid)
returns table(property_id uuid,block text,lot text,phase text,latitude double precision,longitude double precision)
language sql stable security definer set search_path='' as $$
  select p.id,p.block,p.lot,ph.name,s.latitude,s.longitude
  from public.hoa_properties p
  left join public.hoa_phases ph on ph.id=p.phase_id and ph.subdivision_id=p.subdivision_id
  left join public.hoa_community_property_settings s on s.property_id=p.id and s.subdivision_id=p.subdivision_id
  where p.id=p_property and p.archived_at is null and public.hoa_is_property_resident(p.subdivision_id,p.id);
$$;
revoke all on function lifeledger_internal.hoa_resident_community_property(uuid) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_resident_community_property(uuid) to authenticated;

create function public.hoa_resident_community_property(p_property uuid)
returns table(property_id uuid,block text,lot text,phase text,latitude double precision,longitude double precision)
language sql stable security invoker set search_path='' as $$
  select * from lifeledger_internal.hoa_resident_community_property(p_property);
$$;
revoke all on function public.hoa_resident_community_property(uuid) from public,anon,authenticated;
grant execute on function public.hoa_resident_community_property(uuid) to authenticated;

create function lifeledger_internal.hoa_set_community_property_gallery(
  p_property uuid,p_cover uuid,p_order uuid[],p_expected timestamptz
) returns void language plpgsql security definer set search_path='' as $$
declare s uuid; actual timestamptz;
begin
  select subdivision_id into s from public.hoa_properties where id=p_property and archived_at is null for update;
  if not found or not public.hoa_has_role(s,array['admin']) then raise exception 'Administrator access required'; end if;
  select updated_at into actual from public.hoa_community_property_settings where property_id=p_property for update;
  if actual is distinct from p_expected then raise exception 'The property changed. Refresh before saving' using errcode='40001'; end if;
  if p_order is null or cardinality(p_order)>100 or cardinality(p_order)<>(select count(distinct x) from unnest(p_order) x)
      or (p_cover is not null and not (p_cover=any(p_order)))
      or exists (select 1 from unnest(p_order) x where not exists (
        select 1 from public.hoa_secure_uploads u where u.id=x and u.target_id=p_property
          and u.subdivision_id=s and u.purpose='property_photo' and u.state='clean'
          and u.approved_bucket='hoa-upload-approved' and u.approved_path is not null
      )) then raise exception 'Use approved photos from this property'; end if;
  insert into public.hoa_community_property_settings(property_id,subdivision_id,cover_photo,photo_order)
  values(p_property,s,p_cover,p_order) on conflict(property_id) do update
  set cover_photo=excluded.cover_photo,photo_order=excluded.photo_order,updated_at=statement_timestamp();
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
  values(s,auth.uid(),'property_gallery_updated',p_property);
end;
$$;
revoke all on function lifeledger_internal.hoa_set_community_property_gallery(uuid,uuid,uuid[],timestamptz) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_set_community_property_gallery(uuid,uuid,uuid[],timestamptz) to authenticated;

create function public.hoa_set_community_property_gallery(p_property uuid,p_cover uuid,p_order uuid[],p_expected timestamptz)
returns void language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_set_community_property_gallery(p_property,p_cover,p_order,p_expected);
$$;
revoke all on function public.hoa_set_community_property_gallery(uuid,uuid,uuid[],timestamptz) from public,anon,authenticated;
grant execute on function public.hoa_set_community_property_gallery(uuid,uuid,uuid[],timestamptz) to authenticated;

create function lifeledger_internal.hoa_set_community_household(
  p_property uuid,p_primary uuid,p_limit integer,p_expected timestamptz
) returns void language plpgsql security definer set search_path='' as $$
declare s uuid; actual timestamptz; members bigint;
begin
  select subdivision_id into s from public.hoa_properties where id=p_property and archived_at is null for update;
  if not found or not public.hoa_has_role(s,array['admin']) then raise exception 'Administrator access required'; end if;
  select updated_at into actual from public.hoa_community_property_settings where property_id=p_property for update;
  if actual is distinct from p_expected then raise exception 'The property changed. Refresh before saving' using errcode='40001'; end if;
  select count(*) into members from public.hoa_household_members where property_id=p_property and status='current';
  if p_limit is not null and (p_limit<1 or p_limit>100 or p_limit<members) then
    raise exception 'The limit must cover the current household and be at most 100';
  end if;
  if p_primary is not null and not exists(select 1 from public.hoa_household_members
    where id=p_primary and property_id=p_property and subdivision_id=s and status='current') then
    raise exception 'Select a current member of this household';
  end if;
  insert into public.hoa_community_property_settings(property_id,subdivision_id,primary_contact,occupancy_limit)
  values(p_property,s,p_primary,p_limit) on conflict(property_id) do update
  set primary_contact=excluded.primary_contact,occupancy_limit=excluded.occupancy_limit,updated_at=statement_timestamp();
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
  values(s,auth.uid(),'property_household_settings_updated',p_property);
end;
$$;
revoke all on function lifeledger_internal.hoa_set_community_household(uuid,uuid,integer,timestamptz) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_set_community_household(uuid,uuid,integer,timestamptz) to authenticated;

create function public.hoa_set_community_household(p_property uuid,p_primary uuid,p_limit integer,p_expected timestamptz)
returns void language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_set_community_household(p_property,p_primary,p_limit,p_expected);
$$;
revoke all on function public.hoa_set_community_household(uuid,uuid,integer,timestamptz) from public,anon,authenticated;
grant execute on function public.hoa_set_community_household(uuid,uuid,integer,timestamptz) to authenticated;

create function lifeledger_internal.hoa_community_household_member_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare capacity integer;
begin
  if new.status='current' and (tg_op='INSERT' or old.status<>'current') then
    perform 1 from public.hoa_properties p where p.id=new.property_id for update;
    select occupancy_limit into capacity from public.hoa_community_property_settings where property_id=new.property_id;
    if capacity is not null and capacity <= (select count(*) from public.hoa_household_members
         where property_id=new.property_id and status='current') then
      raise exception 'The household has reached its occupancy limit';
    end if;
  end if;
  if new.status<>'current' then
    update public.hoa_community_property_settings set primary_contact=null,updated_at=statement_timestamp()
      where property_id=new.property_id and primary_contact=new.id;
  end if;
  return new;
end;
$$;
revoke all on function lifeledger_internal.hoa_community_household_member_guard() from public,anon,authenticated;
create trigger hoa_community_household_member_guard before insert or update of status
on public.hoa_household_members for each row execute function lifeledger_internal.hoa_community_household_member_guard();

create function lifeledger_internal.hoa_save_community_household_member(
  p_action text,p_property uuid,p_member uuid,p_revision integer,p_name text,p_relationship text,
  p_role text,p_membership uuid,p_moved_in date,p_moved_out date,p_reason text
) returns uuid language plpgsql security definer set search_path='' as $$
declare result_id uuid; scope uuid;
begin
  select subdivision_id into scope from public.hoa_properties where id=p_property and archived_at is null;
  if not found or not public.hoa_has_role(scope,array['admin']) then raise exception 'Administrator access required'; end if;
  if p_action in ('create','edit','restore') and (p_role is null or p_role not in ('owner','tenant','family','dependent','other')) then
    raise exception 'Select an occupancy role';
  end if;
  result_id:=public.hoa_change_household_member(p_action,p_property,p_member,p_revision,p_name,p_relationship,
    p_membership,p_moved_in,p_moved_out,p_reason);
  if p_action in ('create','edit','restore') then
    update public.hoa_household_members set occupancy_role=p_role where id=result_id;
    update public.hoa_household_member_history h
      set new_values=jsonb_set(h.new_values,'{occupancy_role}',to_jsonb(p_role))
    from public.hoa_household_members m where m.id=result_id and h.member_id=m.id and h.revision=m.revision;
  end if;
  return result_id;
end;
$$;
revoke all on function lifeledger_internal.hoa_save_community_household_member(text,uuid,uuid,integer,text,text,text,uuid,date,date,text) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_save_community_household_member(text,uuid,uuid,integer,text,text,text,uuid,date,date,text) to authenticated;

create function public.hoa_save_community_household_member(
  p_action text,p_property uuid,p_member uuid,p_revision integer,p_name text,p_relationship text,
  p_role text,p_membership uuid,p_moved_in date,p_moved_out date,p_reason text
) returns uuid language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_save_community_household_member(p_action,p_property,p_member,p_revision,p_name,
    p_relationship,p_role,p_membership,p_moved_in,p_moved_out,p_reason);
$$;
revoke all on function public.hoa_save_community_household_member(text,uuid,uuid,integer,text,text,text,uuid,date,date,text) from public,anon,authenticated;
grant execute on function public.hoa_save_community_household_member(text,uuid,uuid,integer,text,text,text,uuid,date,date,text) to authenticated;

create function public.hoa_save_community_owner(
  p_action text,p_property uuid,p_owner uuid,p_revision integer,p_name text,p_phone text,p_evidence uuid,p_reason text
) returns uuid language plpgsql security invoker set search_path='' as $$
declare proof text; scope uuid;
begin
  select subdivision_id into scope from public.hoa_properties where id=p_property and archived_at is null;
  if not found or not public.hoa_has_role(scope,array['admin']) then raise exception 'Administrator access required'; end if;
  if p_action='archive' then
    return public.hoa_change_property_owner('archive',p_property,p_owner,p_revision,null,null,null,p_reason);
  end if;
  if p_action is null or p_action not in ('create','edit','transfer','restore') then raise exception 'Choose an owner action'; end if;
  select a.object_path into proof from public.hoa_private_attachments a
  where a.id=p_evidence and a.kind='owner_proof' and a.reference_id=p_property and a.subdivision_id=scope;
  if proof is null then raise exception 'Attach ownership evidence for this property'; end if;
  if p_action='transfer' then
    perform public.hoa_change_property_owner('archive',p_property,p_owner,p_revision,null,null,null,p_reason);
    return public.hoa_change_property_owner('create',p_property,null,null,p_name,p_phone,proof,p_reason);
  end if;
  return public.hoa_change_property_owner(p_action,p_property,p_owner,p_revision,p_name,p_phone,proof,p_reason);
end;
$$;
revoke all on function public.hoa_save_community_owner(text,uuid,uuid,integer,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.hoa_save_community_owner(text,uuid,uuid,integer,text,text,uuid,text) to authenticated;
