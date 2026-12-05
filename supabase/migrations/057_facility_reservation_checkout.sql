-- Existing facility prices become the daily rental rate. Historical reservations
-- retain null checkout fields and continue through their original review flow.
alter table public.hoa_facilities add column reservation_fee_percent numeric(5,2)
  not null default 20 check (reservation_fee_percent between 0 and 100);

alter table public.hoa_facility_bookings
  add column daily_rental_rate numeric(12,2),
  add column reservation_fee_percent numeric(5,2),
  add column reservation_fee numeric(12,2),
  add column hold_expires_at timestamptz,
  add column payment_method_id uuid references public.hoa_online_payment_methods(id),
  add column payment_method_name text,
  add column payment_reference text,
  add column payment_date date,
  add column payment_verified_at timestamptz,
  drop constraint hoa_facility_bookings_status_check,
  add constraint hoa_facility_bookings_status_check
    check (status in ('awaiting_payment','pending','approved','rejected','cancelled'));

create unique index hoa_facility_payment_reference_unique
  on public.hoa_facility_bookings (subdivision_id, lower(payment_reference))
  where payment_reference is not null;

create policy hoa_booking_admin_inbox on public.hoa_notification_inbox
for select to authenticated using (
  category = 'booking' and user_id = (select auth.uid())
  and public.hoa_has_role(subdivision_id, array['admin'])
);

create function lifeledger_internal.hoa_notify_booking_review(p_subdivision uuid, p_booking uuid)
returns void language sql set search_path = '' as $$
  insert into public.hoa_notification_inbox (subdivision_id,user_id,category,source_id,title,body)
  select p_subdivision,m.user_id,'booking',p_booking,'Facility reservation for review',
         'Open Facility reservation approvals to review the request and any reservation fee.'
  from public.hoa_memberships m
  where m.subdivision_id=p_subdivision and m.role='admin' and m.status='active'
  on conflict do nothing;
$$;
revoke all on function lifeledger_internal.hoa_notify_booking_review(uuid,uuid) from public, anon, authenticated;

create function lifeledger_internal.hoa_facility_unavailable_dates(p_facility uuid, p_month date)
returns table (booked_on date)
language plpgsql stable security definer set search_path = '' as $$
declare v_subdivision uuid;
begin
  select f.subdivision_id into v_subdivision from public.hoa_facilities f where f.id=p_facility and f.active;
  if auth.uid() is null or v_subdivision is null
     or not public.hoa_has_role(v_subdivision,array['resident']) then
    raise exception 'An active resident account is required';
  end if;
  if p_month is null or extract(day from p_month)<>1 then
    raise exception 'Choose a month to check availability';
  end if;

  -- Only calendar dates leave this function. Other applicants and payment details are private.
  return query
  select day_value::date
  from generate_series(p_month::timestamp, p_month+interval '1 month'-interval '1 day', interval '1 day') day_value
  where exists (
    select 1 from public.hoa_facility_bookings b
    where b.facility_id=p_facility
      and (b.status in ('pending','approved') or (b.status='awaiting_payment' and b.hold_expires_at>statement_timestamp()))
      and b.starts_at < (day_value+interval '1 day') at time zone 'Asia/Manila'
      and b.ends_at > day_value at time zone 'Asia/Manila'
  )
  order by day_value;
end
$$;

create function lifeledger_internal.hoa_start_facility_reservation(
  p_facility uuid, p_property uuid, p_start timestamptz, p_end timestamptz, p_purpose text, p_expected_fee numeric
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  f public.hoa_facilities%rowtype;
  v_day date;
  v_start_of_day timestamptz;
  v_end_of_day timestamptz;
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

  v_day := (p_start at time zone 'Asia/Manila')::date;
  v_start_of_day := v_day::timestamp at time zone 'Asia/Manila';
  v_end_of_day := (v_day+1)::timestamp at time zone 'Asia/Manila';
  if p_start is null or p_end is null or p_start<=clock_timestamp() or p_end<=p_start
     or p_end>v_end_of_day or length(btrim(coalesce(p_purpose,''))) not between 5 and 400 then
    raise exception 'Choose a future reservation time and an end on the same date, and enter a reason';
  end if;
  v_fee := round(f.booking_fee*f.reservation_fee_percent/100,2);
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
      and b.starts_at<v_end_of_day and b.ends_at>v_start_of_day
  ) then
    raise exception 'This facility date is unavailable. Choose another date';
  end if;

  insert into public.hoa_facility_bookings (
    subdivision_id,facility_id,property_id,resident_id,starts_at,ends_at,purpose,status,
    daily_rental_rate,reservation_fee_percent,reservation_fee,hold_expires_at
  ) values (
    f.subdivision_id,f.id,p_property,auth.uid(),p_start,p_end,btrim(p_purpose),
    case when v_fee>0 then 'awaiting_payment' else 'pending' end,
    f.booking_fee,f.reservation_fee_percent,v_fee,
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

create function lifeledger_internal.hoa_submit_facility_fee(
  p_booking uuid, p_method uuid, p_reference text, p_paid_on date
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  b public.hoa_facility_bookings%rowtype;
  m public.hoa_online_payment_methods%rowtype;
  v_reference text := btrim(coalesce(p_reference,''));
begin
  select * into b from public.hoa_facility_bookings where id=p_booking;
  if auth.uid() is null or b.id is null or b.resident_id<>auth.uid()
     or not public.hoa_is_property_resident(b.subdivision_id,b.property_id) then
    raise exception 'You can only submit payment for your own reservation';
  end if;
  perform 1 from public.hoa_facilities where id=b.facility_id for update;
  select * into b from public.hoa_facility_bookings where id=p_booking for update;
  if b.status='pending' and b.payment_method_id=p_method and b.payment_reference=v_reference and b.payment_date=p_paid_on then
    return;
  end if;
  if b.status<>'awaiting_payment' or b.hold_expires_at<=clock_timestamp() then
    raise exception 'This date hold expired. Contact the HOA office if you already paid';
  end if;
  if length(v_reference) not between 5 and 120 or p_paid_on is null
     or p_paid_on > (now() at time zone 'Asia/Manila')::date then
    raise exception 'Enter the payment reference and the date you paid';
  end if;
  select * into m from public.hoa_online_payment_methods
  where id=p_method and subdivision_id=b.subdivision_id and active and archived_at is null;
  if m.id is null or (m.min_amount is not null and b.reservation_fee<m.min_amount)
     or (m.max_amount is not null and b.reservation_fee>m.max_amount) then
    raise exception 'Choose an active HOA payment method that accepts this amount';
  end if;

  update public.hoa_facility_bookings set status='pending',payment_method_id=m.id,
    payment_method_name=m.name,payment_reference=v_reference,payment_date=p_paid_on,hold_expires_at=null
  where id=b.id;
  perform lifeledger_internal.hoa_notify_booking_review(b.subdivision_id,b.id);
  insert into public.hoa_audit_log (subdivision_id,actor_id,action,entity_id)
  values (b.subdivision_id,auth.uid(),'facility_booking_requested',b.id);
exception when unique_violation then
  raise exception 'This payment reference is already attached to a reservation';
end
$$;

create function lifeledger_internal.hoa_review_facility_request(
  p_booking uuid, p_status text, p_note text, p_payment_verified boolean
) returns void
language plpgsql security definer set search_path = '' as $$
declare b public.hoa_facility_bookings%rowtype;
begin
  select * into b from public.hoa_facility_bookings where id=p_booking;
  if auth.uid() is null or b.id is null or not public.hoa_has_role(
    b.subdivision_id,case when coalesce(b.reservation_fee,0)>0 then array['admin'] else array['admin','secretary'] end
  ) then raise exception 'An authorized HOA reviewer is required'; end if;
  perform 1 from public.hoa_facilities where id=b.facility_id for update;
  select * into b from public.hoa_facility_bookings where id=p_booking for update;
  if b.status<>'pending' or p_status is null or p_status not in ('approved','rejected')
     or length(btrim(coalesce(p_note,''))) not between 5 and 1000 then
    raise exception 'Choose an approval or rejection and enter a review note';
  end if;
  if p_status='approved' then
    if coalesce(b.reservation_fee,0)>0 and (p_payment_verified is not true or b.payment_reference is null) then
      raise exception 'Verify the reservation fee payment before approving';
    end if;
    -- Historical requests can span midnight. Check every Manila date they touch.
    if exists (
      select 1 from public.hoa_facility_bookings other where other.facility_id=b.facility_id
        and other.status='approved' and other.id<>b.id
        and other.starts_at<(((b.ends_at-interval '1 microsecond') at time zone 'Asia/Manila')::date+1)::timestamp at time zone 'Asia/Manila'
        and other.ends_at>((b.starts_at at time zone 'Asia/Manila')::date::timestamp at time zone 'Asia/Manila')
    ) then raise exception 'This facility date has already been confirmed'; end if;
  end if;
  update public.hoa_facility_bookings set status=p_status,review_note=btrim(p_note),
    reviewed_by=auth.uid(),reviewed_at=now(),
    payment_verified_at=case when p_status='approved' and coalesce(b.reservation_fee,0)>0 then now() end
  where id=b.id;
  insert into public.hoa_audit_log (subdivision_id,actor_id,action,entity_id)
  values (b.subdivision_id,auth.uid(),'facility_booking_'||p_status,b.id);
end
$$;

create function lifeledger_internal.hoa_set_facility_reservation_percent(p_facility uuid,p_percent numeric)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_subdivision uuid;
begin
  select subdivision_id into v_subdivision from public.hoa_facilities where id=p_facility;
  if auth.uid() is null or v_subdivision is null or not public.hoa_has_role(v_subdivision,array['admin'])
  then raise exception 'An HOA administrator is required'; end if;
  if p_percent is null or p_percent<0 or p_percent>100 or round(p_percent,2)<>p_percent
  then raise exception 'Enter a percentage from 0 to 100 with up to two decimal places'; end if;
  update public.hoa_facilities set reservation_fee_percent=p_percent where id=p_facility;
  insert into public.hoa_audit_log (subdivision_id,actor_id,action,entity_id)
  values (v_subdivision,auth.uid(),'facility_reservation_percent_updated',p_facility);
end
$$;

create function lifeledger_internal.hoa_resident_payment_history(p_property uuid,p_offset integer)
returns table (id uuid, issued_at timestamptz, description text, amount numeric, payment_method text, receipt_number text, reference_number text)
language plpgsql stable security definer set search_path = '' as $$
declare v_subdivision uuid;
begin
  select subdivision_id into v_subdivision from public.hoa_properties where hoa_properties.id=p_property;
  if auth.uid() is null or v_subdivision is null or not public.hoa_is_property_resident(v_subdivision,p_property)
  then raise exception 'A verified resident address is required'; end if;
  return query
  select h.* from (
    select r.id,r.issued_at,coalesce(t.name,'HOA charge')::text,r.amount,
      coalesce(nullif(s.method_snapshot->>'name',''),nullif(m.name,''),'Not recorded')::text,
      r.receipt_number,null::text
    from public.hoa_payment_receipts r
    join public.hoa_charges c on c.id=r.charge_id and c.subdivision_id=r.subdivision_id
    left join public.hoa_fee_types t on t.id=c.fee_type_id and t.subdivision_id=r.subdivision_id
    left join public.hoa_online_payment_submissions s on s.canonical_claim_id=r.claim_id and s.subdivision_id=r.subdivision_id
    left join public.hoa_online_payment_methods m on m.id=s.method_id and m.subdivision_id=r.subdivision_id
    where r.subdivision_id=v_subdivision and r.property_id=p_property
    union all
    select b.id,b.payment_verified_at,(f.name||' reservation fee')::text,b.reservation_fee,
      b.payment_method_name,null::text,b.payment_reference
    from public.hoa_facility_bookings b
    join public.hoa_facilities f on f.id=b.facility_id and f.subdivision_id=b.subdivision_id
    where b.subdivision_id=v_subdivision and b.property_id=p_property
      and b.resident_id=auth.uid() and b.payment_verified_at is not null
  ) h(id,issued_at,description,amount,payment_method,receipt_number,reference_number)
  order by h.issued_at desc,h.id desc limit 50 offset greatest(coalesce(p_offset,0),0);
end
$$;

-- Preserve existing endpoint signatures. A fee-bearing request requires the
-- checkout flow, and a paid approval requires an explicit verification.
create or replace function public.hoa_book_facility(
  p_facility uuid, p_property uuid, p_start timestamptz, p_end timestamptz, p_purpose text
) returns uuid language sql security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_start_facility_reservation(p_facility,p_property,p_start,p_end,p_purpose,0);
$$;
create or replace function public.hoa_review_facility_booking(p_booking uuid,p_status text,p_note text)
returns void language sql security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_review_facility_request(p_booking,p_status,p_note,false);
$$;

create or replace function public.hoa_cancel_facility_booking(p_booking uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.hoa_facility_bookings%rowtype;
begin
  select * into b from public.hoa_facility_bookings where id=p_booking for update;
  if auth.uid() is null or b.id is null or b.resident_id<>auth.uid()
     or not public.hoa_is_property_resident(b.subdivision_id,b.property_id)
     or b.status not in ('awaiting_payment','pending','approved') or b.starts_at<=now()
  then raise exception 'Cannot cancel this reservation'; end if;
  update public.hoa_facility_bookings set status='cancelled',hold_expires_at=null where id=b.id;
  insert into public.hoa_audit_log (subdivision_id,actor_id,action,entity_id)
  values (b.subdivision_id,auth.uid(),'facility_booking_cancelled',b.id);
end
$$;

create or replace function public.hoa_inbox_booking_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status<>old.status then
    insert into public.hoa_notification_inbox (subdivision_id,user_id,category,source_id,title,body)
    values(new.subdivision_id,new.resident_id,'booking',new.id,'Facility reservation update',
      case new.status
        when 'pending' then 'The HOA received your reservation request for review.'
        when 'approved' then 'The HOA confirmed your reservation.'
        when 'rejected' then 'The HOA declined your reservation. Check My Reservations for the reason.'
        when 'cancelled' then 'Your facility reservation was cancelled.'
        else 'Check My Reservations for your current status.'
      end)
    on conflict (category,source_id,user_id)
    do update set title=excluded.title,body=excluded.body,created_at=now(),read_at=null;
  end if;
  return new;
end
$$;

create function public.hoa_facility_unavailable_dates(p_facility uuid, p_month date)
returns table (booked_on date)
language sql stable security invoker set search_path = '' as $$
  select * from lifeledger_internal.hoa_facility_unavailable_dates(p_facility,p_month);
$$;
revoke all on function lifeledger_internal.hoa_facility_unavailable_dates(uuid,date) from public, anon, authenticated;
revoke all on function public.hoa_facility_unavailable_dates(uuid,date) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_facility_unavailable_dates(uuid,date) to authenticated;
grant execute on function public.hoa_facility_unavailable_dates(uuid,date) to authenticated;

create function public.hoa_start_facility_reservation(p_facility uuid, p_property uuid, p_start timestamptz, p_end timestamptz, p_purpose text, p_expected_fee numeric)
returns uuid
language sql security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_start_facility_reservation(p_facility,p_property,p_start,p_end,p_purpose,p_expected_fee);
$$;
revoke all on function lifeledger_internal.hoa_start_facility_reservation(uuid,uuid,timestamptz,timestamptz,text,numeric) from public, anon, authenticated;
revoke all on function public.hoa_start_facility_reservation(uuid,uuid,timestamptz,timestamptz,text,numeric) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_start_facility_reservation(uuid,uuid,timestamptz,timestamptz,text,numeric) to authenticated;
grant execute on function public.hoa_start_facility_reservation(uuid,uuid,timestamptz,timestamptz,text,numeric) to authenticated;

create function public.hoa_submit_facility_fee(p_booking uuid, p_method uuid, p_reference text, p_paid_on date)
returns void
language sql security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_submit_facility_fee(p_booking,p_method,p_reference,p_paid_on);
$$;
revoke all on function lifeledger_internal.hoa_submit_facility_fee(uuid,uuid,text,date) from public, anon, authenticated;
revoke all on function public.hoa_submit_facility_fee(uuid,uuid,text,date) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_submit_facility_fee(uuid,uuid,text,date) to authenticated;
grant execute on function public.hoa_submit_facility_fee(uuid,uuid,text,date) to authenticated;

create function public.hoa_review_facility_request(p_booking uuid, p_status text, p_note text, p_payment_verified boolean)
returns void
language sql security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_review_facility_request(p_booking,p_status,p_note,p_payment_verified);
$$;
revoke all on function lifeledger_internal.hoa_review_facility_request(uuid,text,text,boolean) from public, anon, authenticated;
revoke all on function public.hoa_review_facility_request(uuid,text,text,boolean) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_review_facility_request(uuid,text,text,boolean) to authenticated;
grant execute on function public.hoa_review_facility_request(uuid,text,text,boolean) to authenticated;

create function public.hoa_set_facility_reservation_percent(p_facility uuid,p_percent numeric)
returns void
language sql security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_set_facility_reservation_percent(p_facility,p_percent);
$$;
revoke all on function lifeledger_internal.hoa_set_facility_reservation_percent(uuid,numeric) from public, anon, authenticated;
revoke all on function public.hoa_set_facility_reservation_percent(uuid,numeric) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_set_facility_reservation_percent(uuid,numeric) to authenticated;
grant execute on function public.hoa_set_facility_reservation_percent(uuid,numeric) to authenticated;

create function public.hoa_resident_payment_history(p_property uuid,p_offset integer default 0)
returns table (id uuid, issued_at timestamptz, description text, amount numeric, payment_method text, receipt_number text, reference_number text)
language sql stable security invoker set search_path = '' as $$
  select * from lifeledger_internal.hoa_resident_payment_history(p_property,p_offset);
$$;
revoke all on function lifeledger_internal.hoa_resident_payment_history(uuid,integer) from public, anon, authenticated;
revoke all on function public.hoa_resident_payment_history(uuid,integer) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_resident_payment_history(uuid,integer) to authenticated;
grant execute on function public.hoa_resident_payment_history(uuid,integer) to authenticated;
