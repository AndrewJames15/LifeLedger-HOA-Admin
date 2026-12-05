-- Issue a separate HOA booking reference. Keep historical rates, fees, and
-- resident-supplied transfer references as recorded.
create sequence lifeledger_internal.hoa_facility_reservation_reference_seq;
revoke all on sequence lifeledger_internal.hoa_facility_reservation_reference_seq from public, anon, authenticated;

alter table public.hoa_facility_bookings
  add column reservation_reference text not null unique
    default ('FAC-' || nextval('lifeledger_internal.hoa_facility_reservation_reference_seq'::regclass)::text),
  add column rental_days integer not null default 1 check (rental_days > 0);

create function lifeledger_internal.hoa_facility_next_unavailable_date(p_facility uuid, p_start_date date)
returns date
language plpgsql stable security definer set search_path = '' as $$
declare v_subdivision uuid;
begin
  select f.subdivision_id into v_subdivision from public.hoa_facilities f where f.id=p_facility and f.active;
  if auth.uid() is null or v_subdivision is null
     or not public.hoa_has_role(v_subdivision,array['resident']) then
    raise exception 'An active resident account is required';
  end if;
  if p_start_date is null or not isfinite(p_start_date) then
    raise exception 'Choose a valid reservation start date';
  end if;

  -- Any date at or past this boundary would include a reserved day in the
  -- selected range. Return the date only, without exposing a booking record.
  return (
    select min(greatest(p_start_date,(b.starts_at at time zone 'Asia/Manila')::date))
    from public.hoa_facility_bookings b
    where b.facility_id=p_facility
      and b.ends_at > (p_start_date::timestamp at time zone 'Asia/Manila')
      and (b.status in ('pending','approved')
        or (b.status='awaiting_payment' and b.hold_expires_at>statement_timestamp()))
  );
end
$$;

create function public.hoa_facility_next_unavailable_date(p_facility uuid, p_start_date date)
returns date language sql stable security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_facility_next_unavailable_date(p_facility,p_start_date);
$$;

revoke all on function lifeledger_internal.hoa_facility_next_unavailable_date(uuid,date) from public, anon, authenticated;
revoke all on function public.hoa_facility_next_unavailable_date(uuid,date) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_facility_next_unavailable_date(uuid,date) to authenticated;
grant execute on function public.hoa_facility_next_unavailable_date(uuid,date) to authenticated;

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

  -- Price every Manila calendar date touched by the reservation. An end
  -- at midnight releases the following day for another reservation.
  v_first_day := (p_start at time zone 'Asia/Manila')::date;
  v_last_day := ((p_end-interval '1 microsecond') at time zone 'Asia/Manila')::date;
  v_days := v_last_day-v_first_day+1;
  v_range_start := v_first_day::timestamp at time zone 'Asia/Manila';
  v_range_end := (v_last_day+1)::timestamp at time zone 'Asia/Manila';
  v_fee := round(f.booking_fee*v_days*f.reservation_fee_percent/100,2);
  if v_fee>9999999999.99 then
    raise exception 'The fee exceeds the supported amount. Choose fewer days';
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
    daily_rental_rate,rental_days,reservation_fee_percent,reservation_fee,hold_expires_at
  ) values (
    f.subdivision_id,f.id,p_property,auth.uid(),p_start,p_end,btrim(p_purpose),
    case when v_fee>0 then 'awaiting_payment' else 'pending' end,
    f.booking_fee,v_days,f.reservation_fee_percent,v_fee,
    case when v_fee>0 then least(clock_timestamp()+interval '30 minutes',p_start) end
  ) returning id into v_result;

  if v_fee=0 then
    perform lifeledger_internal.hoa_notify_booking_review(f.subdivision_id,v_result);
    insert into public.hoa_audit_log (subdivision_id,actor_id,action,entity_id)
    values (f.subdivision_id,auth.uid(),'facility_booking_requested',v_result);
  end if;
  return v_result;
end
$$;

-- Staff check the generated booking reference against the server's clock.
-- Table-level RLS also applies to the booking and applicant details.
create function public.hoa_verify_facility_reservation(p_subdivision uuid,p_reference text)
returns table (
  reservation_reference text, facility_name text, resident_name text, block text, lot text,
  starts_at timestamptz, ends_at timestamptz, rental_days integer, reservation_fee numeric,
  payment_verified_at timestamptz, verification_status text
)
language sql stable security invoker set search_path = '' as $$
  select b.reservation_reference,f.name::text,m.full_name::text,p.block::text,p.lot::text,
    b.starts_at,b.ends_at,b.rental_days,b.reservation_fee,b.payment_verified_at,
    case
      when b.status='awaiting_payment' and b.hold_expires_at<=statement_timestamp() then 'hold_expired'
      when b.status<>'approved' then b.status
      when b.reservation_fee>0 and b.payment_verified_at is null then 'payment_unverified'
      when b.starts_at>statement_timestamp() then 'upcoming'
      when b.ends_at<=statement_timestamp() then 'expired'
      else 'valid'
    end
  from public.hoa_facility_bookings b
  join public.hoa_facilities f on f.id=b.facility_id and f.subdivision_id=b.subdivision_id
  join public.hoa_properties p on p.id=b.property_id and p.subdivision_id=b.subdivision_id
  left join lateral (
    select resident.full_name from public.hoa_memberships resident
    where resident.subdivision_id=b.subdivision_id and resident.user_id=b.resident_id
      and resident.property_id=b.property_id and resident.role='resident'
    limit 1
  ) m on true
  where b.subdivision_id=p_subdivision
    and b.reservation_reference=upper(btrim(p_reference))
    and public.hoa_has_role(p_subdivision,array['admin','secretary']);
$$;

revoke all on function public.hoa_verify_facility_reservation(uuid,text) from public, anon, authenticated;
grant execute on function public.hoa_verify_facility_reservation(uuid,text) to authenticated;
