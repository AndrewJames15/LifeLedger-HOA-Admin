alter table public.hoa_facility_bookings
  add column resident_cancelled_at timestamptz;

create index hoa_facility_recent_cancellations_idx
  on public.hoa_facility_bookings (facility_id, property_id, resident_cancelled_at desc)
  where resident_cancelled_at is not null;

alter table public.hoa_paymongo_checkouts
  alter column charge_id drop not null,
  add column facility_booking_id uuid references public.hoa_facility_bookings(id),
  add constraint hoa_paymongo_checkout_target_check check (
    (charge_id is not null and facility_booking_id is null)
    or (charge_id is null and facility_booking_id is not null and claim_id is null)
  );

create unique index hoa_paymongo_one_open_facility_checkout
  on public.hoa_paymongo_checkouts (facility_booking_id)
  where facility_booking_id is not null and state in ('creating', 'open');

create index hoa_paymongo_facility_checkout_history
  on public.hoa_paymongo_checkouts (facility_booking_id, created_at desc)
  where facility_booking_id is not null;

alter policy hoa_paymongo_paid_receipt_metadata on public.hoa_paymongo_checkouts using (
  facility_booking_id is null and state = 'paid'
  and public.hoa_is_property_resident(subdivision_id, property_id)
);

-- Keep the existing booking endpoints and price calculations. Check every new
-- reservation under the same facility lock used for availability and payment.
create function lifeledger_internal.hoa_guard_facility_booking()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  checked_at timestamptz;
  blocked_until timestamptz;
  wait_minutes integer;
begin
  if tg_op = 'INSERT' then
    perform 1 from public.hoa_facilities where id = new.facility_id for update;
    checked_at := clock_timestamp();
    select max(b.resident_cancelled_at) + interval '30 minutes' into blocked_until
    from public.hoa_facility_bookings b
    where b.facility_id = new.facility_id and b.property_id = new.property_id
      and b.resident_cancelled_at > checked_at - interval '30 minutes';

    if blocked_until > checked_at then
      wait_minutes := ceil(extract(epoch from (blocked_until - checked_at)) / 60);
      raise exception 'Your household can book this facility again in % min after cancelling a reservation.', wait_minutes;
    end if;

    if new.status = 'awaiting_payment' and exists (
      select 1 from public.hoa_facility_bookings b
      where b.facility_id = new.facility_id and b.property_id = new.property_id
        and b.status = 'awaiting_payment' and b.hold_expires_at > checked_at
    ) then
      raise exception 'Your household already has a payment hold for this facility. Open My Reservations to continue or release it.';
    end if;
    return new;
  end if;

  if old.status = 'awaiting_payment' and new.status in ('pending', 'cancelled') and exists (
    select 1 from public.hoa_paymongo_checkouts c
    where c.facility_booking_id = old.id and c.state in ('creating', 'open', 'review')
  ) then
    raise exception 'Resolve the PayMongo checkout before submitting payment details or releasing these dates.';
  end if;

  -- A booking decision does not change the verification of a payment on file.
  if old.payment_verified_at is not null then
    new.payment_verified_at := old.payment_verified_at;
  end if;
  return new;
end
$$;

revoke all on function lifeledger_internal.hoa_guard_facility_booking() from public, anon, authenticated;
create trigger hoa_facility_booking_guard
before insert or update of status on public.hoa_facility_bookings
for each row execute function lifeledger_internal.hoa_guard_facility_booking();

create or replace function public.hoa_cancel_facility_booking(p_booking uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b public.hoa_facility_bookings%rowtype;
  actor uuid := auth.uid();
  cancelled_at timestamptz;
begin
  select * into b from public.hoa_facility_bookings where id = p_booking;
  if actor is null or b.id is null or b.resident_id <> actor
     or not public.hoa_is_property_resident(b.subdivision_id, b.property_id) then
    raise exception 'You can only cancel your own reservation.';
  end if;

  perform 1 from public.hoa_facilities where id = b.facility_id for update;
  select * into b from public.hoa_facility_bookings where id = p_booking for update;
  if b.id is null then raise exception 'The reservation is unavailable.'; end if;
  if b.status = 'cancelled' then return; end if;

  cancelled_at := clock_timestamp();
  if b.status not in ('awaiting_payment', 'pending', 'approved') or b.starts_at <= cancelled_at then
    raise exception 'This reservation can only be cancelled before it starts. Contact the HOA office for help.';
  end if;

  update public.hoa_facility_bookings
  set status = 'cancelled', hold_expires_at = null, resident_cancelled_at = cancelled_at
  where id = b.id;
  insert into public.hoa_audit_log (subdivision_id, actor_id, action, entity_id)
  values (b.subdivision_id, actor, 'facility_booking_cancelled', b.id);
end
$$;

revoke all on function public.hoa_cancel_facility_booking(uuid) from public, anon, authenticated;
grant execute on function public.hoa_cancel_facility_booking(uuid) to authenticated;

create function public.hoa_paymongo_reserve_facility_checkout(p_booking uuid, p_resident uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  b public.hoa_facility_bookings%rowtype;
  attempt public.hoa_paymongo_checkouts%rowtype;
begin
  select * into b from public.hoa_facility_bookings where id = p_booking;
  if b.id is null or b.resident_id is distinct from p_resident then
    raise exception 'This reservation is unavailable.';
  end if;
  perform 1 from public.hoa_facilities where id = b.facility_id for update;
  select * into b from public.hoa_facility_bookings where id = p_booking for update;
  if b.id is null or not exists (
    select 1 from public.hoa_memberships m
    where m.user_id = p_resident and m.subdivision_id = b.subdivision_id
      and m.property_id = b.property_id and m.role = 'resident' and m.status = 'active'
  ) then
    raise exception 'An active resident account is required for this reservation.';
  end if;

  select * into attempt from public.hoa_paymongo_checkouts
  where facility_booking_id = b.id and state in ('creating', 'open', 'review', 'paid')
  order by created_at desc, id desc limit 1 for update;
  if found then
    return jsonb_build_object('created', false, 'attempt', to_jsonb(attempt));
  end if;
  if b.status <> 'awaiting_payment' or b.hold_expires_at is null
     or b.hold_expires_at <= clock_timestamp() or coalesce(b.reservation_fee, 0) < 1
     or b.payment_reference is not null then
    raise exception 'This reservation fee is unavailable for checkout.';
  end if;

  insert into public.hoa_paymongo_checkouts (
    subdivision_id, property_id, facility_booking_id, resident_id, amount_minor
  ) values (
    b.subdivision_id, b.property_id, b.id, p_resident, (b.reservation_fee * 100)::bigint
  ) returning * into attempt;
  insert into public.hoa_audit_log (subdivision_id, actor_id, action, entity_id)
  values (b.subdivision_id, p_resident, 'facility_paymongo_checkout_started', b.id);
  return jsonb_build_object('created', true, 'attempt', to_jsonb(attempt));
end
$$;

create function public.hoa_paymongo_record_facility_payment(
  p_checkout_id text, p_payment_id text, p_amount_minor bigint, p_currency text, p_paid_at timestamptz
)
returns text language plpgsql security definer set search_path = '' as $$
declare
  booking_id uuid;
  b public.hoa_facility_bookings%rowtype;
  attempt public.hoa_paymongo_checkouts%rowtype;
  first_day timestamptz;
  next_day timestamptz;
  checked_at timestamptz;
begin
  select facility_booking_id into booking_id from public.hoa_paymongo_checkouts
  where checkout_id = p_checkout_id;
  if booking_id is null then return 'unavailable'; end if;

  select * into b from public.hoa_facility_bookings where id = booking_id;
  perform 1 from public.hoa_facilities where id = b.facility_id for update;
  select * into b from public.hoa_facility_bookings where id = booking_id for update;
  select * into attempt from public.hoa_paymongo_checkouts where checkout_id = p_checkout_id for update;
  if attempt.state in ('paid', 'review') then return attempt.state; end if;
  if coalesce(p_payment_id, '') !~ '^pay_[A-Za-z0-9_-]{1,100}$' then
    raise exception 'Invalid PayMongo payment details';
  end if;

  checked_at := clock_timestamp();
  first_day := ((b.starts_at at time zone 'Asia/Manila')::date::timestamp at time zone 'Asia/Manila');
  next_day := ((((b.ends_at - interval '1 microsecond') at time zone 'Asia/Manila')::date + 1)::timestamp at time zone 'Asia/Manila');
  if attempt.state <> 'open' or b.status <> 'awaiting_payment' or b.starts_at <= checked_at
     or b.hold_expires_at is null or p_paid_at is null or p_paid_at > b.hold_expires_at
     or b.reservation_fee * 100 is distinct from attempt.amount_minor
     or p_amount_minor is distinct from attempt.amount_minor or p_currency is distinct from 'PHP'
     or not exists (
       select 1 from public.hoa_memberships m
       where m.user_id = b.resident_id and m.subdivision_id = b.subdivision_id
         and m.property_id = b.property_id and m.role = 'resident' and m.status = 'active'
     )
     or exists (
       select 1 from public.hoa_paymongo_checkouts other
       where other.facility_booking_id = b.id and other.id <> attempt.id and other.state = 'review'
     )
     or exists (
       select 1 from public.hoa_facility_bookings other
       where other.facility_id = b.facility_id and other.id <> b.id
         and other.starts_at < next_day and other.ends_at > first_day
         and (other.status in ('pending', 'approved')
           or (other.status = 'awaiting_payment' and other.hold_expires_at > checked_at))
     ) then
    update public.hoa_paymongo_checkouts set state = 'review', payment_id = p_payment_id,
      paid_at = p_paid_at where id = attempt.id;
    perform lifeledger_internal.hoa_notify_booking_review(b.subdivision_id, b.id);
    perform public.hoa_online_notify(b.subdivision_id, b.resident_id, 'Facility payment needs review',
      'Contact the HOA office with your reservation reference so they can reconcile the PayMongo test payment.', attempt.id);
    insert into public.hoa_audit_log (subdivision_id, action, entity_id)
    values (b.subdivision_id, 'facility_paymongo_payment_requires_review', b.id);
    return 'review';
  end if;

  update public.hoa_paymongo_checkouts set state = 'paid', payment_id = p_payment_id,
    paid_at = p_paid_at where id = attempt.id;
  update public.hoa_facility_bookings set status = 'pending', hold_expires_at = null,
    payment_method_name = 'PayMongo Checkout (test)', payment_reference = 'PAYMONGO-TEST:' || p_payment_id,
    payment_date = (p_paid_at at time zone 'Asia/Manila')::date, payment_verified_at = p_paid_at
  where id = b.id;
  perform lifeledger_internal.hoa_notify_booking_review(b.subdivision_id, b.id);
  insert into public.hoa_audit_log (subdivision_id, action, entity_id)
  values (b.subdivision_id, 'facility_paymongo_payment_recorded', b.id);
  return 'paid';
end
$$;

revoke all on function public.hoa_paymongo_reserve_facility_checkout(uuid, uuid) from public, anon, authenticated;
revoke all on function public.hoa_paymongo_record_facility_payment(text, text, bigint, text, timestamptz) from public, anon, authenticated;
grant execute on function public.hoa_paymongo_reserve_facility_checkout(uuid, uuid) to service_role;
grant execute on function public.hoa_paymongo_record_facility_payment(text, text, bigint, text, timestamptz) to service_role;

create function lifeledger_internal.hoa_facility_paymongo_reviews(p_subdivision uuid)
returns table (reservation_reference text, payment_id text, expected_fee numeric, paid_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select b.reservation_reference, c.payment_id, c.amount_minor / 100.0, c.paid_at
  from public.hoa_paymongo_checkouts c
  join public.hoa_facility_bookings b on b.id = c.facility_booking_id
  where c.subdivision_id = p_subdivision and c.state = 'review'
    and auth.uid() is not null and public.hoa_has_role(p_subdivision, array['admin'])
  order by c.created_at desc, c.id desc limit 100;
$$;

create function public.hoa_facility_paymongo_reviews(p_subdivision uuid)
returns table (reservation_reference text, payment_id text, expected_fee numeric, paid_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select * from lifeledger_internal.hoa_facility_paymongo_reviews(p_subdivision);
$$;

revoke all on function lifeledger_internal.hoa_facility_paymongo_reviews(uuid) from public, anon, authenticated;
revoke all on function public.hoa_facility_paymongo_reviews(uuid) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_facility_paymongo_reviews(uuid) to authenticated;
grant execute on function public.hoa_facility_paymongo_reviews(uuid) to authenticated;
