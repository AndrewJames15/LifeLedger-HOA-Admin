alter table public.hoa_document_requests
  add column fee_property_id uuid references public.hoa_properties(id),
  add column fee_amount numeric(12,2) check (fee_amount >= 0),
  add column fee_paid_at timestamptz,
  add column fee_payment_reference text;

-- Freeze the fee when the request is filed. Existing requests retain their
-- original payment arrangements.
create function lifeledger_internal.hoa_quote_document_fee()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select t.fee, m.property_id into new.fee_amount, new.fee_property_id
  from public.hoa_document_types t
  join public.hoa_memberships m on m.subdivision_id = t.subdivision_id
    and m.user_id = new.resident_id and m.role = 'resident' and m.status = 'active'
  where t.id = new.type_id and t.subdivision_id = new.subdivision_id and m.property_id is not null
  order by m.created_at desc, m.id desc limit 1;
  new.fee_paid_at := null;
  new.fee_payment_reference := null;
  return new;
end
$$;
revoke all on function lifeledger_internal.hoa_quote_document_fee() from public, anon, authenticated;
create trigger hoa_document_request_fee_quote before insert on public.hoa_document_requests
for each row execute function lifeledger_internal.hoa_quote_document_fee();

alter table public.hoa_paymongo_checkouts
  add column vehicle_id uuid references public.hoa_vehicles(id),
  add column delivery_pass_id uuid references public.hoa_delivery_passes(id),
  add column document_request_id uuid references public.hoa_document_requests(id),
  add column review_resolved_at timestamptz,
  add column review_resolved_by uuid references auth.users(id),
  add column review_resolution_note text,
  drop constraint hoa_paymongo_checkout_target_check,
  add constraint hoa_paymongo_checkout_target_check check (
    num_nonnulls(charge_id, facility_booking_id, vehicle_id, delivery_pass_id, document_request_id) = 1
    and (charge_id is not null or claim_id is null)
  );

create unique index hoa_paymongo_open_service_checkout_idx
  on public.hoa_paymongo_checkouts (vehicle_id, delivery_pass_id, document_request_id) nulls not distinct
  where coalesce(vehicle_id, delivery_pass_id, document_request_id) is not null and state in ('creating', 'open');
create index hoa_paymongo_service_checkout_history_idx
  on public.hoa_paymongo_checkouts ((coalesce(vehicle_id, delivery_pass_id, document_request_id)), resident_id, created_at desc)
  where coalesce(vehicle_id, delivery_pass_id, document_request_id) is not null;

alter policy hoa_paymongo_paid_receipt_metadata on public.hoa_paymongo_checkouts using (
  charge_id is not null and state = 'paid'
  and public.hoa_is_property_resident(subdivision_id, property_id)
);

alter table public.hoa_delivery_payment_claims
  drop constraint hoa_delivery_payment_claims_method_check,
  add constraint hoa_delivery_payment_claims_method_check
    check (method in ('cash', 'bank', 'gcash', 'maya', 'paymongo_test'));

alter table public.hoa_delivery_deposit_events
  alter column actor_id drop not null,
  add column paymongo_checkout_id uuid unique references public.hoa_paymongo_checkouts(id),
  add constraint hoa_delivery_deposit_verifier_check check (
    (actor_id is not null and paymongo_checkout_id is null)
    or (actor_id is null and paymongo_checkout_id is not null and event_type = 'held')
  );

create view lifeledger_internal.hoa_paymongo_service_fees with (security_invoker = true) as
  select 'vehicle'::text as kind, v.id as target_id, v.subdivision_id, v.property_id, v.resident_id,
    v.fee_amount as amount, v.plate_number as service_reference,
    v.status = 'approved' and v.payment_status in ('unpaid', 'rejected') as payable,
    null::timestamptz as expires_at
  from public.hoa_vehicles v
  union all
  select 'delivery', p.id, p.subdivision_id, p.property_id, p.requester_id, p.total_amount, p.pass_no,
    p.status = 'approved' and p.payment_state = 'unpaid' and i.status = 'unpaid' and i.amount = p.total_amount,
    p.valid_until
  from public.hoa_delivery_passes p
  join public.hoa_delivery_invoices i
    on i.pass_id = p.id and i.property_id = p.property_id and i.subdivision_id = p.subdivision_id
  union all
  select 'document', r.id, r.subdivision_id, r.fee_property_id, r.resident_id, r.fee_amount,
    t.name, r.status in ('approved', 'ready') and r.fee_paid_at is null, null::timestamptz
  from public.hoa_document_requests r
  join public.hoa_document_types t on t.id = r.type_id and t.subdivision_id = r.subdivision_id;

revoke all on lifeledger_internal.hoa_paymongo_service_fees from public, anon, authenticated;

create function lifeledger_internal.hoa_lock_paymongo_service_fee(p_kind text, p_target uuid)
returns lifeledger_internal.hoa_paymongo_service_fees
language plpgsql set search_path = '' as $$
declare fee lifeledger_internal.hoa_paymongo_service_fees%rowtype;
begin
  case p_kind
    when 'vehicle' then
      perform 1 from public.hoa_vehicles where id = p_target for update;
    when 'delivery' then
      perform 1 from public.hoa_delivery_passes where id = p_target for update;
      perform 1 from public.hoa_delivery_invoices where pass_id = p_target for update;
    when 'document' then
      perform 1 from public.hoa_document_requests where id = p_target for update;
    else raise exception 'Unknown HOA service';
  end case;
  select * into fee from lifeledger_internal.hoa_paymongo_service_fees
  where kind = p_kind and target_id = p_target;
  return fee;
end
$$;
revoke all on function lifeledger_internal.hoa_lock_paymongo_service_fee(text, uuid) from public, anon, authenticated;

create function public.hoa_paymongo_service_options(p_kind text, p_targets uuid[], p_resident uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(f.target_id, jsonb_build_object(
    'eligible', f.payable and f.amount >= 1 and (f.expires_at is null or f.expires_at > statement_timestamp()),
    'amount', f.amount, 'state', coalesce(a.state, 'unavailable')
  )), '{}'::jsonb)
  from lifeledger_internal.hoa_paymongo_service_fees f
  left join lateral (
    select c.state from public.hoa_paymongo_checkouts c
    where coalesce(c.vehicle_id,c.delivery_pass_id,c.document_request_id) = f.target_id
      and case f.kind when 'vehicle' then c.vehicle_id is not null
                      when 'delivery' then c.delivery_pass_id is not null
                      else c.document_request_id is not null end
      and c.resident_id = p_resident and c.state in ('creating','open','paid','review')
      and c.review_resolved_at is null
    order by c.created_at desc, c.id desc limit 1
  ) a on true
  where f.kind = p_kind and f.target_id = any(p_targets) and cardinality(p_targets) <= 50
    and f.resident_id = p_resident and f.amount > 0
    and exists (
      select 1 from public.hoa_memberships m where m.user_id = p_resident
        and m.subdivision_id = f.subdivision_id and m.property_id = f.property_id
        and m.role = 'resident' and m.status = 'active'
    );
$$;

create function public.hoa_paymongo_reserve_service_fee(p_kind text, p_target uuid, p_resident uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  fee lifeledger_internal.hoa_paymongo_service_fees%rowtype;
  attempt public.hoa_paymongo_checkouts%rowtype;
begin
  fee := lifeledger_internal.hoa_lock_paymongo_service_fee(p_kind,p_target);
  if fee.resident_id is distinct from p_resident or not exists (
    select 1 from public.hoa_memberships m where m.user_id = p_resident
      and m.subdivision_id = fee.subdivision_id and m.property_id = fee.property_id
      and m.role = 'resident' and m.status = 'active'
  ) then raise exception 'This fee is unavailable for your account'; end if;

  select * into attempt from public.hoa_paymongo_checkouts c
    where c.state in ('creating','open','review','paid')
      and c.review_resolved_at is null
      and case p_kind when 'vehicle' then c.vehicle_id = p_target
                      when 'delivery' then c.delivery_pass_id = p_target
                      else c.document_request_id = p_target end
    order by c.created_at desc, c.id desc limit 1 for update;
  if found then
    if attempt.state in ('paid','review') or
       (fee.payable and (fee.expires_at is null or fee.expires_at > clock_timestamp())) then
      return jsonb_build_object('created',false,'attempt',to_jsonb(attempt));
    end if;
    raise exception 'This fee is no longer available. Check the status of the existing checkout.';
  end if;
  if fee.payable is not true or coalesce(fee.amount,0) < 1
     or (fee.expires_at is not null and fee.expires_at <= clock_timestamp()) then
    raise exception 'This fee is unavailable for checkout';
  end if;

  insert into public.hoa_paymongo_checkouts (
    subdivision_id,property_id,resident_id,amount_minor,vehicle_id,delivery_pass_id,document_request_id
  ) values (
    fee.subdivision_id,fee.property_id,p_resident,(fee.amount * 100)::bigint,
    case when p_kind = 'vehicle' then p_target end,
    case when p_kind = 'delivery' then p_target end,
    case when p_kind = 'document' then p_target end
  ) returning * into attempt;
  return jsonb_build_object('created',true,'attempt',to_jsonb(attempt));
end
$$;

-- Manual claims and final document release coordinate with checkout through
-- the same locked service row used to reserve and verify a payment.
create function lifeledger_internal.hoa_guard_service_checkout()
returns trigger language plpgsql security definer set search_path = '' as $$
declare blocking boolean;
begin
  if tg_table_name = 'hoa_vehicles' then
    blocking := new.payment_status is distinct from old.payment_status;
  elsif tg_table_name = 'hoa_delivery_passes' then
    blocking := new.payment_state is distinct from old.payment_state;
  else
    blocking := new.status = 'released' and old.status <> 'released';
  end if;
  if blocking and exists (
    select 1 from public.hoa_paymongo_checkouts c
    where c.state in ('creating','open','review')
      and c.review_resolved_at is null
      and case tg_table_name when 'hoa_vehicles' then c.vehicle_id = old.id
                             when 'hoa_delivery_passes' then c.delivery_pass_id = old.id
                             else c.document_request_id = old.id end
  ) then
    raise exception 'Resolve the PayMongo checkout before continuing.';
  end if;
  return new;
end
$$;
revoke all on function lifeledger_internal.hoa_guard_service_checkout() from public, anon, authenticated;
create trigger hoa_vehicle_checkout_guard before update of payment_status on public.hoa_vehicles
for each row execute function lifeledger_internal.hoa_guard_service_checkout();
create trigger hoa_delivery_checkout_guard before update of payment_state on public.hoa_delivery_passes
for each row execute function lifeledger_internal.hoa_guard_service_checkout();
create trigger hoa_document_checkout_guard before update of status on public.hoa_document_requests
for each row execute function lifeledger_internal.hoa_guard_service_checkout();

create function public.hoa_paymongo_record_service_fee(
  p_checkout_id text,p_payment_id text,p_amount_minor bigint,p_currency text,p_paid_at timestamptz
) returns text language plpgsql security definer set search_path = '' as $$
declare
  attempt public.hoa_paymongo_checkouts%rowtype;
  fee lifeledger_internal.hoa_paymongo_service_fees%rowtype;
  service_kind text;
  target_id uuid;
  verified_reference text;
begin
  select * into attempt from public.hoa_paymongo_checkouts where checkout_id = p_checkout_id;
  target_id := coalesce(attempt.vehicle_id,attempt.delivery_pass_id,attempt.document_request_id);
  if target_id is null then return 'unavailable'; end if;
  service_kind := case when attempt.vehicle_id is not null then 'vehicle'
                       when attempt.delivery_pass_id is not null then 'delivery' else 'document' end;
  fee := lifeledger_internal.hoa_lock_paymongo_service_fee(service_kind,target_id);
  select * into attempt from public.hoa_paymongo_checkouts where checkout_id = p_checkout_id for update;
  if attempt.state in ('paid','review') then return attempt.state; end if;
  if coalesce(p_payment_id,'') !~ '^pay_[A-Za-z0-9_-]{1,100}$' then
    raise exception 'Invalid PayMongo payment details';
  end if;

  if attempt.state <> 'open' or fee.payable is not true
     or p_paid_at is null or (fee.expires_at is not null and p_paid_at > fee.expires_at)
     or p_currency is distinct from 'PHP' or p_amount_minor is distinct from attempt.amount_minor
     or fee.amount * 100 is distinct from attempt.amount_minor
     or fee.subdivision_id is distinct from attempt.subdivision_id
     or fee.property_id is distinct from attempt.property_id
     or fee.resident_id is distinct from attempt.resident_id
     or not exists (
       select 1 from public.hoa_memberships m where m.user_id = attempt.resident_id
         and m.subdivision_id = attempt.subdivision_id and m.property_id = attempt.property_id
         and m.role = 'resident' and m.status = 'active'
     )
     or exists (
       select 1 from public.hoa_paymongo_checkouts c
       where c.id <> attempt.id and c.state = 'review'
         and c.review_resolved_at is null
         and case service_kind when 'vehicle' then c.vehicle_id = target_id
                               when 'delivery' then c.delivery_pass_id = target_id
                               else c.document_request_id = target_id end
     ) then
    update public.hoa_paymongo_checkouts set state = 'review', payment_id = p_payment_id, paid_at = p_paid_at
    where id = attempt.id;
    perform public.hoa_online_notify(attempt.subdivision_id, attempt.resident_id, 'HOA fee payment needs review',
      'Ask the HOA office to confirm the PayMongo test payment before paying again.', attempt.id);
    insert into public.hoa_notification_inbox(subdivision_id,user_id,category,source_id,title,body)
    select attempt.subdivision_id,m.user_id,'payment',attempt.id,'PayMongo test fee needs review',
      'Open HOA Dues to review the test payment and its service reference.'
    from public.hoa_memberships m where m.subdivision_id = attempt.subdivision_id
      and m.role = 'admin' and m.status = 'active' on conflict do nothing;
    insert into public.hoa_audit_log(subdivision_id,action,entity_id)
    values(attempt.subdivision_id,'service_paymongo_payment_requires_review',attempt.id);
    return 'review';
  end if;

  verified_reference := 'PAYMONGO-TEST:' || p_payment_id;
  update public.hoa_paymongo_checkouts set state = 'paid', payment_id = p_payment_id, paid_at = p_paid_at
  where id = attempt.id;
  case service_kind
    when 'vehicle' then
      update public.hoa_vehicles set payment_status = 'verified', payment_reference = verified_reference,
        payment_submitted_at = p_paid_at, payment_reviewed_at = p_paid_at, payment_reviewed_by = null,
        payment_note = 'Verified by PayMongo in test mode.', updated_at = now()
      where id = target_id;
    when 'delivery' then
      insert into public.hoa_delivery_payment_claims(
        pass_id,subdivision_id,method,reference,submitted_by,status,review_note,reviewed_at
      ) values (
        target_id,fee.subdivision_id,'paymongo_test',verified_reference,fee.resident_id,
        'approved','Verified by PayMongo in test mode.',p_paid_at
      );
      update public.hoa_delivery_passes set status = 'paid', payment_state = 'verified', updated_at = now()
      where id = target_id;
      update public.hoa_delivery_invoices set status = 'paid', paid_at = p_paid_at, verified_by = null,
        receipt_no = 'TEST-DLR-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,16))
      where pass_id = target_id;
      insert into public.hoa_delivery_deposit_events (pass_id,subdivision_id,event_type,amount,paymongo_checkout_id,reason)
      select p.id,p.subdivision_id,'held',p.deposit_amount,attempt.id,'PayMongo test deposit'
      from public.hoa_delivery_passes p where p.id = target_id and p.deposit_amount > 0;
      perform public.hoa_delivery_event(target_id,'payment_verified','PayMongo confirmed the test payment.');
    when 'document' then
      update public.hoa_document_requests set fee_paid_at = p_paid_at, fee_payment_reference = verified_reference, updated_at = now()
      where id = target_id;
  end case;
  perform public.hoa_online_notify(attempt.subdivision_id,attempt.resident_id,'HOA test payment verified',
    'PayMongo confirmed the service fee. Open Payment receipts for the reference.',attempt.id);
  insert into public.hoa_audit_log(subdivision_id,action,entity_id)
  values(attempt.subdivision_id,'service_paymongo_payment_recorded',attempt.id);
  return 'paid';
end
$$;

revoke all on function public.hoa_paymongo_service_options(text,uuid[],uuid) from public,anon,authenticated;
revoke all on function public.hoa_paymongo_reserve_service_fee(text,uuid,uuid) from public,anon,authenticated;
revoke all on function public.hoa_paymongo_record_service_fee(text,text,bigint,text,timestamptz) from public,anon,authenticated;
grant execute on function public.hoa_paymongo_service_options(text,uuid[],uuid) to service_role;
grant execute on function public.hoa_paymongo_reserve_service_fee(text,uuid,uuid) to service_role;
grant execute on function public.hoa_paymongo_record_service_fee(text,text,bigint,text,timestamptz) to service_role;

create function lifeledger_internal.hoa_paymongo_service_reviews(p_subdivision uuid)
returns table (attempt_id uuid,service_kind text,service_reference text,payment_id text,quoted_fee numeric,paid_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.id, f.kind, f.service_reference, c.payment_id, c.amount_minor / 100.0, c.paid_at
  from public.hoa_paymongo_checkouts c
  join lifeledger_internal.hoa_paymongo_service_fees f on f.subdivision_id = c.subdivision_id
    and case f.kind when 'vehicle' then c.vehicle_id = f.target_id
                    when 'delivery' then c.delivery_pass_id = f.target_id
                    else c.document_request_id = f.target_id end
  where c.subdivision_id = p_subdivision and c.state = 'review'
    and c.review_resolved_at is null
    and auth.uid() is not null and public.hoa_has_role(p_subdivision,array['admin'])
  order by c.created_at desc,c.id desc limit 100;
$$;

create function public.hoa_paymongo_service_reviews(p_subdivision uuid)
returns table (attempt_id uuid,service_kind text,service_reference text,payment_id text,quoted_fee numeric,paid_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select * from lifeledger_internal.hoa_paymongo_service_reviews(p_subdivision);
$$;

revoke all on function lifeledger_internal.hoa_paymongo_service_reviews(uuid) from public,anon,authenticated;
revoke all on function public.hoa_paymongo_service_reviews(uuid) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_paymongo_service_reviews(uuid) to authenticated;
grant execute on function public.hoa_paymongo_service_reviews(uuid) to authenticated;

create function lifeledger_internal.hoa_resolve_paymongo_service_review(p_attempt uuid,p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  attempt public.hoa_paymongo_checkouts%rowtype;
  service_kind text;
  target_id uuid;
begin
  select * into attempt from public.hoa_paymongo_checkouts where id = p_attempt;
  target_id := coalesce(attempt.vehicle_id,attempt.delivery_pass_id,attempt.document_request_id);
  if target_id is null or not public.hoa_has_role(attempt.subdivision_id,array['admin']) then
    raise exception 'Authorized HOA administrator required';
  end if;
  if length(btrim(coalesce(p_note,''))) not between 10 and 1000 then
    raise exception 'Record how the test payment was reconciled (10–1000 characters)';
  end if;
  service_kind := case when attempt.vehicle_id is not null then 'vehicle'
                       when attempt.delivery_pass_id is not null then 'delivery' else 'document' end;
  perform lifeledger_internal.hoa_lock_paymongo_service_fee(service_kind,target_id);
  select * into attempt from public.hoa_paymongo_checkouts where id = p_attempt for update;
  if attempt.state <> 'review' then raise exception 'This test payment is unavailable for review'; end if;
  if attempt.review_resolved_at is not null then return; end if;

  update public.hoa_paymongo_checkouts set review_resolved_at = now(), review_resolved_by = auth.uid(),
    review_resolution_note = btrim(p_note) where id = p_attempt;
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
  values(attempt.subdivision_id,auth.uid(),'service_paymongo_payment_reconciled',p_attempt);
end
$$;

create function public.hoa_resolve_paymongo_service_review(p_attempt uuid,p_note text)
returns void language sql security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_resolve_paymongo_service_review(p_attempt,p_note);
$$;

revoke all on function lifeledger_internal.hoa_resolve_paymongo_service_review(uuid,text) from public,anon,authenticated;
revoke all on function public.hoa_resolve_paymongo_service_review(uuid,text) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_resolve_paymongo_service_review(uuid,text) to authenticated;
grant execute on function public.hoa_resolve_paymongo_service_review(uuid,text) to authenticated;

CREATE OR REPLACE FUNCTION lifeledger_internal.hoa_resident_payment_history(p_property uuid, p_offset integer)
 RETURNS TABLE(id uuid, issued_at timestamp with time zone, description text, amount numeric, payment_method text, receipt_number text, reference_number text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_subdivision uuid;
begin
  select subdivision_id into v_subdivision from public.hoa_properties where hoa_properties.id=p_property;
  if auth.uid() is null or v_subdivision is null or not public.hoa_is_property_resident(v_subdivision,p_property)
  then raise exception 'A verified resident address is required'; end if;
  return query
  select h.* from (
    select r.id,r.issued_at,coalesce(t.name,'HOA charge')::text,r.amount,
      case when r.verification_source='paymongo_test' then 'PayMongo Checkout (test)'
        else coalesce(nullif(s.method_snapshot->>'name',''),nullif(m.name,''),'Not recorded') end::text,
      r.receipt_number,null::text
    from public.hoa_payment_receipts r
    join public.hoa_charges c on c.id=r.charge_id and c.subdivision_id=r.subdivision_id
    left join public.hoa_fee_types t on t.id=c.fee_type_id and t.subdivision_id=r.subdivision_id
    left join public.hoa_online_payment_submissions s on s.canonical_claim_id=r.claim_id and s.subdivision_id=r.subdivision_id
    left join public.hoa_online_payment_methods m on m.id=s.method_id and m.subdivision_id=r.subdivision_id
    join public.hoa_payment_claims pc on pc.id=r.claim_id and pc.charge_id=r.charge_id
      and pc.subdivision_id=r.subdivision_id and pc.status='approved' and pc.submitted_by=(select auth.uid())
    where r.subdivision_id=v_subdivision and r.property_id=p_property
    union all
    select b.id,b.payment_verified_at,(f.name||' reservation fee')::text,b.reservation_fee,
      b.payment_method_name,null::text,b.payment_reference
    from public.hoa_facility_bookings b
    join public.hoa_facilities f on f.id=b.facility_id and f.subdivision_id=b.subdivision_id
    where b.subdivision_id=v_subdivision and b.property_id=p_property
      and b.resident_id=auth.uid() and b.payment_verified_at is not null
    union all
    select checkout.id,checkout.paid_at,
      case when checkout.vehicle_id is not null then 'Vehicle sticker fee'
        when checkout.delivery_pass_id is not null then 'Delivery or construction gate pass fee'
        else 'HOA document fee' end,
      checkout.amount_minor / 100.0,'PayMongo Checkout (test)',null::text,'PAYMONGO-TEST:' || checkout.payment_id
    from public.hoa_paymongo_checkouts checkout
    where checkout.subdivision_id=v_subdivision and checkout.property_id=p_property
      and checkout.resident_id=(select auth.uid()) and checkout.state='paid'
      and coalesce(checkout.vehicle_id,checkout.delivery_pass_id,checkout.document_request_id) is not null
  ) h(id,issued_at,description,amount,payment_method,receipt_number,reference_number)
  order by h.issued_at desc,h.id desc limit 50 offset greatest(coalesce(p_offset,0),0);
end
$function$;
