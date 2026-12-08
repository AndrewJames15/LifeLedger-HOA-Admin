create function lifeledger_internal.hoa_is_google_maps_url(p_url text)
returns boolean language sql immutable strict set search_path='' as $$
  select char_length(p_url) between 1 and 2048
    and p_url !~ '[[:space:][:cntrl:]]'
    and strpos(p_url,chr(92))=0
    and split_part(split_part(p_url,'?',1),'#',1) !~* $path$/(?:\.|%2e){1,2}(?:/|$)$path$
    and (
      p_url ~* $short$^https://(?:maps\.app\.goo\.gl/|goo\.gl/maps/)[a-z0-9_-]+/?(?:[?#].*)?$short$
      or p_url ~* $long$^https://(?:(?:www\.|maps\.)?google\.com(?:\.ph)?/maps(?:[/?#]|$)|maps\.google\.com(?:\.ph)?/\?[^#])$long$
    );
$$;
revoke all on function lifeledger_internal.hoa_is_google_maps_url(text) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_is_google_maps_url(text) to authenticated,service_role;

alter table public.hoa_community_property_settings add column google_maps_url text
  check (lifeledger_internal.hoa_is_google_maps_url(google_maps_url));
alter table public.hoa_facilities add column google_maps_url text
  check (lifeledger_internal.hoa_is_google_maps_url(google_maps_url));

create function lifeledger_internal.hoa_save_property_maps_url(p_property uuid,p_url text)
returns void language plpgsql security definer set search_path='' as $$
declare
  v_scope uuid;
  v_url text:=nullif(btrim(p_url),'');
begin
  select subdivision_id into v_scope
  from public.hoa_properties where id=p_property and archived_at is null for share;
  if not found or auth.uid() is null or not public.hoa_has_role(v_scope,array['admin']) then
    raise exception 'An HOA administrator and an active property are required';
  end if;
  if v_url is not null and not lifeledger_internal.hoa_is_google_maps_url(v_url) then
    raise exception 'Paste an HTTPS link copied from Google Maps' using errcode='22023';
  end if;

  insert into public.hoa_community_property_settings as settings(property_id,subdivision_id,google_maps_url)
  values(p_property,v_scope,v_url)
  on conflict(property_id) do update set google_maps_url=excluded.google_maps_url,updated_at=statement_timestamp()
    where settings.google_maps_url is distinct from excluded.google_maps_url;
  if found then
    insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
    values(v_scope,auth.uid(),'property_location_updated',p_property);
  end if;
end;
$$;

create function public.hoa_save_property_maps_url(p_property uuid,p_url text)
returns void language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_save_property_maps_url(p_property,p_url);
$$;
revoke all on function lifeledger_internal.hoa_save_property_maps_url(uuid,text) from public,anon,authenticated;
revoke all on function public.hoa_save_property_maps_url(uuid,text) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_save_property_maps_url(uuid,text) to authenticated;
grant execute on function public.hoa_save_property_maps_url(uuid,text) to authenticated;

create function lifeledger_internal.hoa_resident_property_maps_url(p_property uuid)
returns text language sql stable security definer set search_path='' as $$
  select s.google_maps_url
  from public.hoa_community_property_settings s
  join public.hoa_properties p on p.id=s.property_id and p.subdivision_id=s.subdivision_id
  where p.id=p_property and p.archived_at is null and auth.uid() is not null
    and public.hoa_is_property_resident(p.subdivision_id,p.id);
$$;

create function public.hoa_resident_property_maps_url(p_property uuid)
returns text language sql stable security invoker set search_path='' as $$
  select lifeledger_internal.hoa_resident_property_maps_url(p_property);
$$;
revoke all on function lifeledger_internal.hoa_resident_property_maps_url(uuid) from public,anon,authenticated;
revoke all on function public.hoa_resident_property_maps_url(uuid) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_resident_property_maps_url(uuid) to authenticated;
grant execute on function public.hoa_resident_property_maps_url(uuid) to authenticated;

create function lifeledger_internal.hoa_clear_previous_property_maps_url()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.hoa_community_property_settings
  set google_maps_url=null,updated_at=statement_timestamp()
  where property_id=new.id and subdivision_id=new.subdivision_id and google_maps_url is not null;
  return new;
end;
$$;
revoke all on function lifeledger_internal.hoa_clear_previous_property_maps_url() from public,anon,authenticated;

create trigger hoa_clear_previous_property_maps_url
after update of phase_id,block,lot on public.hoa_properties
for each row when ((old.phase_id,old.block,old.lot) is distinct from (new.phase_id,new.block,new.lot))
execute function lifeledger_internal.hoa_clear_previous_property_maps_url();

create or replace function lifeledger_internal.hoa_save_facility(p_subdivision uuid,p_facility uuid,p_values jsonb)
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
  v_url text:=nullif(btrim(p_values->>'google_maps_url'),'');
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
  if v_url is not null and not lifeledger_internal.hoa_is_google_maps_url(v_url) then
    raise exception 'Paste an HTTPS link copied from Google Maps' using errcode='22023';
  end if;
  if p_facility is null then
    insert into public.hoa_facilities(subdivision_id,name,description,short_description,rate_type,
      booking_fee,reservation_fee_percent,capacity,operating_hours,location,google_maps_url,amenities,rules,contact,active)
    values (p_subdivision,v_name,v_description,v_short,v_type,v_rate,v_percent,v_capacity,
      v_hours,v_location,v_url,v_amenities,v_rules,v_contact,v_active)
    returning id into v_id;
  else
    update public.hoa_facilities
    set name=v_name,description=v_description,short_description=v_short,rate_type=v_type,
        booking_fee=v_rate,reservation_fee_percent=v_percent,capacity=v_capacity,
        operating_hours=v_hours,location=v_location,amenities=v_amenities,rules=v_rules,
        google_maps_url=case when p_values?'google_maps_url' then v_url else google_maps_url end,
        contact=v_contact,active=v_active,catalog_updated_at=clock_timestamp()
    where id=p_facility and subdivision_id=p_subdivision returning id into v_id;
    if not found then raise exception 'Facility unavailable'; end if;
  end if;
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
  values(p_subdivision,auth.uid(),case when p_facility is null then 'facility_added' else 'facility_updated' end,v_id);
  return v_id;
end;
$$;
