create function lifeledger_internal.hoa_set_facility_daily_rate(p_facility uuid, p_daily_rate numeric)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_subdivision uuid;
begin
  select f.subdivision_id into v_subdivision from public.hoa_facilities f where f.id=p_facility;
  if auth.uid() is null or v_subdivision is null
     or not public.hoa_has_role(v_subdivision,array['admin']) then
    raise exception 'An HOA administrator is required';
  end if;
  if p_daily_rate is null or p_daily_rate<0 or p_daily_rate>1000000
     or round(p_daily_rate,2)<>p_daily_rate then
    raise exception 'Enter a daily rental rate from 0 to 1,000,000 pesos with up to two decimal places';
  end if;

  -- The update locks the facility row used to quote new reservations.
  -- Existing reservations already carry their own booked rate and fee.
  update public.hoa_facilities
  set booking_fee=p_daily_rate
  where id=p_facility and subdivision_id=v_subdivision;
  if not found then raise exception 'Facility unavailable'; end if;

  insert into public.hoa_audit_log (subdivision_id,actor_id,action,entity_id)
  values (v_subdivision,auth.uid(),'facility_daily_rate_updated',p_facility);
end
$$;

create function public.hoa_set_facility_daily_rate(p_facility uuid, p_daily_rate numeric)
returns void
language sql security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_set_facility_daily_rate(p_facility,p_daily_rate);
$$;

revoke all on function lifeledger_internal.hoa_set_facility_daily_rate(uuid,numeric) from public, anon, authenticated;
revoke all on function public.hoa_set_facility_daily_rate(uuid,numeric) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_set_facility_daily_rate(uuid,numeric) to authenticated;
grant execute on function public.hoa_set_facility_daily_rate(uuid,numeric) to authenticated;
