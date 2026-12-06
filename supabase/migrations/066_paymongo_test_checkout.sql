-- A sandbox checkout reserves its dues charge through the existing pending state.
create table public.hoa_paymongo_checkouts (
  id uuid primary key default gen_random_uuid(),
  charge_id uuid not null references public.hoa_charges(id),
  subdivision_id uuid not null references public.hoa_subdivisions(id),
  property_id uuid not null references public.hoa_properties(id),
  resident_id uuid not null references auth.users(id),
  amount_minor bigint not null check (amount_minor > 0),
  state text not null default 'creating'
    check (state in ('creating', 'open', 'closed', 'paid', 'review')),
  checkout_id text unique,
  payment_id text unique,
  paid_at timestamptz,
  claim_id uuid unique references public.hoa_payment_claims(id),
  created_at timestamptz not null default now()
);

create unique index hoa_paymongo_one_active_checkout on public.hoa_paymongo_checkouts(charge_id)
  where state in ('creating', 'open', 'review');

alter table public.hoa_paymongo_checkouts enable row level security;
revoke all on public.hoa_paymongo_checkouts from public, anon, authenticated;
grant select, insert, update on public.hoa_paymongo_checkouts to service_role;
grant select (claim_id, paid_at) on public.hoa_paymongo_checkouts to authenticated;
create policy hoa_paymongo_paid_receipt_metadata on public.hoa_paymongo_checkouts
  for select to authenticated using (
    state = 'paid' and public.hoa_is_property_resident(subdivision_id, property_id)
  );

alter table public.hoa_payment_receipts
  alter column verified_by drop not null,
  add column verification_source text not null default 'staff',
  add constraint hoa_payment_receipts_verification_source_check check (
    (verification_source = 'staff' and verified_by is not null)
    or (verification_source = 'paymongo_test' and verified_by is null)
  );

-- An automated receipt has no staff verifier. Its origin comes from the
-- service-only checkout record that the settlement transaction linked.
create or replace function public.hoa_create_receipt_after_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  c public.hoa_charges%rowtype;
  receipt_id uuid := gen_random_uuid();
  sandbox boolean;
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    select * into c from public.hoa_charges where id = new.charge_id;
    if c.id is null or c.subdivision_id <> new.subdivision_id then
      raise exception 'Invalid charge for approved claim';
    end if;
    select exists (
      select 1 from public.hoa_paymongo_checkouts o
      where o.claim_id = new.id and o.state = 'paid' and o.charge_id = c.id
    ) into sandbox;
    insert into public.hoa_payment_receipts (
      id, subdivision_id, charge_id, claim_id, property_id, amount, receipt_number, verified_by, verification_source
    ) values (
      receipt_id, c.subdivision_id, c.id, new.id, c.property_id, c.amount,
      (case when sandbox then 'TEST-HOA-' else 'HOA-' end) ||
        upper(substr(replace(receipt_id::text, '-', ''), 1, 14)),
      new.reviewed_by, case when sandbox then 'paymongo_test' else 'staff' end
    );
  end if;
  return new;
end;
$$;

create function public.hoa_paymongo_reserve_checkout(p_charge uuid, p_resident uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.hoa_charges%rowtype;
  attempt public.hoa_paymongo_checkouts%rowtype;
begin
  select * into c from public.hoa_charges where id = p_charge for update;
  if not found or not exists (
    select 1 from public.hoa_memberships m where m.user_id = p_resident
      and m.subdivision_id = c.subdivision_id and m.property_id = c.property_id
      and m.role = 'resident' and m.status = 'active'
  ) then
    raise exception 'A verified resident is required for this charge';
  end if;

  select * into attempt from public.hoa_paymongo_checkouts
    where charge_id = c.id and state in ('creating', 'open', 'review') for update;
  if found then
    if attempt.resident_id <> p_resident then
      raise exception 'An online checkout is already in progress for this charge';
    end if;
    return jsonb_build_object('created', false, 'attempt', to_jsonb(attempt));
  end if;

  if c.status <> 'unpaid' or c.amount <= 0 or exists (
    select 1 from public.hoa_payment_claims pc
    where pc.charge_id = c.id and pc.status in ('pending', 'approved')
  ) or exists (
    select 1 from public.hoa_online_payment_submissions s
    where s.charge_id = c.id and s.status in ('draft_upload', 'pending', 'needs_resubmission')
  ) then
    raise exception 'This charge is not available for online checkout';
  end if;

  insert into public.hoa_paymongo_checkouts(subdivision_id, property_id, charge_id, resident_id, amount_minor)
    values (c.subdivision_id, c.property_id, c.id, p_resident, (c.amount * 100)::bigint)
    returning * into attempt;
  update public.hoa_charges set status = 'pending_verification' where id = c.id;
  insert into public.hoa_audit_log(subdivision_id, actor_id, action, entity_id)
    values (c.subdivision_id, p_resident, 'paymongo_test_checkout_started', attempt.id);
  return jsonb_build_object('created', true, 'attempt', to_jsonb(attempt));
end;
$$;

-- The worker calls this only if no link was issued or PayMongo reports expiry.
create function public.hoa_paymongo_close_checkout(p_attempt uuid, p_checkout_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  bill uuid;
  attempt public.hoa_paymongo_checkouts%rowtype;
begin
  select charge_id into bill from public.hoa_paymongo_checkouts where id = p_attempt;
  perform 1 from public.hoa_charges where id = bill for update;
  select * into attempt from public.hoa_paymongo_checkouts where id = p_attempt for update;
  if not found then return 'unavailable'; end if;
  if attempt.state not in ('creating', 'open')
     or attempt.checkout_id is distinct from p_checkout_id then
    return attempt.state;
  end if;
  update public.hoa_paymongo_checkouts set state = 'closed' where id = p_attempt;
  update public.hoa_charges set status = 'unpaid' where id = bill and status = 'pending_verification'
    and not exists (
      select 1 from public.hoa_payment_claims pc where pc.charge_id = bill and pc.status in ('pending', 'approved')
    ) and not exists (
      select 1 from public.hoa_online_payment_submissions s
        where s.charge_id = bill and s.status in ('pending', 'needs_resubmission', 'approved')
    );
  return 'closed';
end;
$$;

create function public.hoa_paymongo_record_payment(
  p_checkout_id text, p_payment_id text, p_amount_minor bigint, p_currency text, p_paid_at timestamptz
) returns text language plpgsql security definer set search_path = '' as $$
declare
  bill uuid;
  c public.hoa_charges%rowtype;
  attempt public.hoa_paymongo_checkouts%rowtype;
  claim uuid;
begin
  select charge_id into bill from public.hoa_paymongo_checkouts where checkout_id = p_checkout_id;
  select * into c from public.hoa_charges where id = bill for update;
  select * into attempt from public.hoa_paymongo_checkouts where checkout_id = p_checkout_id for update;
  if not found then return 'unavailable'; end if;
  if attempt.state in ('paid', 'review') then return attempt.state; end if;
  if coalesce(p_payment_id, '') !~ '^pay_[A-Za-z0-9_-]{1,100}$' then
    raise exception 'Invalid PayMongo payment details';
  end if;

  if attempt.state <> 'open' or c.status <> 'pending_verification'
     or p_currency is distinct from 'PHP' or p_amount_minor is distinct from attempt.amount_minor
     or c.amount * 100 <> attempt.amount_minor or exists (
       select 1 from public.hoa_payment_claims pc where pc.charge_id = bill and pc.status in ('pending', 'approved')
     ) then
    update public.hoa_paymongo_checkouts set state = 'review', payment_id = p_payment_id, paid_at = p_paid_at
      where id = attempt.id;
    insert into public.hoa_audit_log(subdivision_id, action, entity_id)
      values (attempt.subdivision_id, 'paymongo_test_payment_requires_review', attempt.id);
    return 'review';
  end if;

  insert into public.hoa_payment_claims(subdivision_id, charge_id, submitted_by, reference, status)
    values (attempt.subdivision_id, bill, attempt.resident_id, 'PAYMONGO-TEST:' || p_payment_id, 'pending')
    returning id into claim;
  update public.hoa_paymongo_checkouts set state = 'paid', payment_id = p_payment_id,
    paid_at = p_paid_at, claim_id = claim where id = attempt.id;
  update public.hoa_payment_claims set status = 'approved', reviewed_at = now(),
    review_note = 'Automatically verified by PayMongo in test mode.' where id = claim;
  update public.hoa_charges set status = 'paid' where id = bill;
  perform public.hoa_online_notify(attempt.subdivision_id, attempt.resident_id, 'Test payment recorded',
    'PayMongo confirmed the test payment. Your sample receipt is available in Payment receipts.', attempt.id);
  insert into public.hoa_audit_log(subdivision_id, action, entity_id)
    values (attempt.subdivision_id, 'paymongo_test_payment_recorded', claim);
  return 'paid';
end;
$$;

revoke all on function public.hoa_paymongo_reserve_checkout(uuid,uuid) from public, anon, authenticated;
revoke all on function public.hoa_paymongo_close_checkout(uuid,text) from public, anon, authenticated;
revoke all on function public.hoa_paymongo_record_payment(text,text,bigint,text,timestamptz) from public, anon, authenticated;
grant execute on function public.hoa_paymongo_reserve_checkout(uuid,uuid) to service_role;
grant execute on function public.hoa_paymongo_close_checkout(uuid,text) to service_role;
grant execute on function public.hoa_paymongo_record_payment(text,text,bigint,text,timestamptz) to service_role;

-- Keep the existing billing and receipt APIs and label sandbox receipts.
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
$function$;

CREATE OR REPLACE FUNCTION public.hoa_resident_receipt_details(p_receipt uuid)
 RETURNS TABLE(receipt_number text, issued_at timestamp with time zone, amount numeric, hoa_name text, phase_name text, block text, lot text, description text, due_date date, paid_at timestamp with time zone, payment_method text, payment_reference text, member_name text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select r.receipt_number,r.issued_at,r.amount,h.name,ph.name,p.block,p.lot,
    coalesce(t.name,'HOA charge'),c.due_date,coalesce(g.paid_at,s.paid_at),
    case when r.verification_source='paymongo_test' then 'PayMongo Checkout (test)'
      else coalesce(nullif(btrim(s.method_snapshot->>'name'),''),pm.name) end,
    coalesce(nullif(s.bank_reference,''),cl.reference),
    (select m.full_name from public.hoa_memberships m
      where m.user_id=cl.submitted_by and m.subdivision_id=r.subdivision_id
        and m.property_id=r.property_id and m.role='resident' and m.status='active'
      order by m.created_at desc,m.id limit 1)
  from public.hoa_payment_receipts r
  join public.hoa_charges c on c.id=r.charge_id and c.subdivision_id=r.subdivision_id and c.property_id=r.property_id
  join public.hoa_properties p on p.id=r.property_id and p.subdivision_id=r.subdivision_id
  join public.hoa_subdivisions h on h.id=r.subdivision_id
  left join public.hoa_phases ph on ph.id=p.phase_id and ph.subdivision_id=p.subdivision_id
  left join public.hoa_fee_types t on t.id=c.fee_type_id and t.subdivision_id=r.subdivision_id
  left join public.hoa_payment_claims cl on cl.id=r.claim_id and cl.charge_id=r.charge_id
    and cl.subdivision_id=r.subdivision_id and cl.submitted_by=auth.uid() and cl.status='approved'
  left join public.hoa_online_payment_submissions s on s.canonical_claim_id=cl.id
    and s.subdivision_id=r.subdivision_id and s.property_id=r.property_id and s.charge_id=r.charge_id
    and s.submitted_by=auth.uid() and s.status='approved'
  left join public.hoa_online_payment_methods pm on pm.id=s.method_id and pm.subdivision_id=r.subdivision_id
  left join public.hoa_paymongo_checkouts g on g.claim_id=r.claim_id
  where r.id=p_receipt and nullif(btrim(r.receipt_number),'') is not null
    and public.hoa_is_property_resident(r.subdivision_id,r.property_id);
$function$;
