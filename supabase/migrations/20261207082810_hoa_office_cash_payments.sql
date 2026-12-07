-- Store the payer separately from the authenticated cashier who recorded the payment.
alter table public.hoa_payment_claims
  add column office_payer_name text,
  add column office_cash_received numeric(12,2),
  add constraint hoa_office_cash_details_check check (
    (office_payer_name is null and office_cash_received is null)
    or (office_payer_name is not null and office_cash_received is not null
        and char_length(btrim(office_payer_name)) between 1 and 120 and office_cash_received > 0)
  );

create function lifeledger_internal.hoa_record_office_cash_payment(
  p_subdivision uuid,p_charge uuid,p_expected_amount numeric,p_cash_received numeric,p_payer_name text,p_reference text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  bill public.hoa_charges%rowtype;
  payment_id uuid;
  receipt public.hoa_payment_receipts%rowtype;
  payer text:=btrim(coalesce(p_payer_name,''));
  reference_text text:=btrim(coalesce(p_reference,''));
begin
  if actor is null or not public.hoa_has_role(p_subdivision,array['admin','secretary']) then
    raise exception 'Authorized HOA staff with MFA required' using errcode='42501';
  end if;

  select * into bill from public.hoa_charges
  where id=p_charge and subdivision_id=p_subdivision for update;
  if not found then raise exception 'This charge is unavailable'; end if;
  if p_expected_amount is distinct from bill.amount then
    raise exception 'The due amount changed. Refresh HOA Dues before recording payment' using errcode='40001';
  end if;
  if bill.amount<=0 or p_cash_received is null or p_cash_received not between bill.amount and 9999999999.99
     or p_cash_received<>round(p_cash_received,2) then
    raise exception 'Enter cash that covers the full due, with up to two decimal places' using errcode='22023';
  end if;
  if char_length(payer) not between 1 and 120 or char_length(reference_text) not between 1 and 200 then
    raise exception 'Enter the payer name and office payment reference' using errcode='22023';
  end if;

  -- Retry the same cash entry safely if its result was lost after commit.
  if bill.status='paid' then
    select r.* into receipt
    from public.hoa_payment_receipts r join public.hoa_payment_claims c
      on c.id=r.claim_id and c.charge_id=r.charge_id and c.subdivision_id=r.subdivision_id
    where r.charge_id=bill.id and r.subdivision_id=p_subdivision and r.verified_by=actor and c.status='approved'
      and c.office_payer_name=payer and c.office_cash_received=p_cash_received and c.reference=reference_text;
    if not found then raise exception 'This due is already paid. Find the receipt in Verified receipts & billing adjustments'; end if;
  else
    if bill.status<>'unpaid' or exists (
      select 1 from public.hoa_payment_claims c where c.charge_id=bill.id
      and c.subdivision_id=p_subdivision and c.status in ('pending','approved')
    ) then
      raise exception 'This due is unavailable for cash payment. Review any pending payment before recording cash';
    end if;

    insert into public.hoa_payment_claims(subdivision_id,charge_id,submitted_by,reference,office_payer_name,office_cash_received)
    values(p_subdivision,bill.id,actor,reference_text,payer,p_cash_received) returning id into payment_id;
    update public.hoa_charges set status='pending_verification' where id=bill.id;
    perform public.hoa_review_payment_claim(payment_id,true,'Cash accepted at the HOA office.');
    select * into receipt from public.hoa_payment_receipts where claim_id=payment_id and subdivision_id=p_subdivision;
    if not found then raise exception 'Receipt generation failed. The cash payment was not recorded'; end if;
  end if;

  return jsonb_build_object('receipt_id',receipt.id,'receipt_number',receipt.receipt_number,
    'amount',receipt.amount,'cash_received',p_cash_received,'change',p_cash_received-receipt.amount);
end;
$$;

create function public.hoa_record_office_cash_payment(
  p_subdivision uuid,p_charge uuid,p_expected_amount numeric,p_cash_received numeric,p_payer_name text,p_reference text
) returns jsonb language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_record_office_cash_payment(
    p_subdivision,p_charge,p_expected_amount,p_cash_received,p_payer_name,p_reference
  );
$$;
revoke all on function lifeledger_internal.hoa_record_office_cash_payment(uuid,uuid,numeric,numeric,text,text) from public,anon,authenticated;
revoke all on function public.hoa_record_office_cash_payment(uuid,uuid,numeric,numeric,text,text) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_record_office_cash_payment(uuid,uuid,numeric,numeric,text,text) to authenticated;
grant execute on function public.hoa_record_office_cash_payment(uuid,uuid,numeric,numeric,text,text) to authenticated;

-- Keep the existing receipt and billing readers compatible with cashier-recorded payments.
CREATE OR REPLACE FUNCTION public.hoa_resident_receipt_details(p_receipt uuid)
 RETURNS TABLE(receipt_number text, issued_at timestamp with time zone, amount numeric, hoa_name text, phase_name text, block text, lot text, description text, due_date date, paid_at timestamp with time zone, payment_method text, payment_reference text, member_name text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select r.receipt_number,r.issued_at,r.amount,h.name,ph.name,p.block,p.lot,
    coalesce(t.name,'HOA charge'),c.due_date,coalesce(case when cl.office_payer_name is not null then cl.reviewed_at end,g.paid_at,s.paid_at),
    case when cl.office_payer_name is not null then 'Cash at HOA office'
      when r.verification_source='paymongo_test' then 'PayMongo Checkout (test)'
      else coalesce(nullif(btrim(s.method_snapshot->>'name'),''),pm.name) end,
    coalesce(nullif(s.bank_reference,''),cl.reference),
    coalesce(cl.office_payer_name,(select m.full_name from public.hoa_memberships m
      where m.user_id=cl.submitted_by and m.subdivision_id=r.subdivision_id
        and m.property_id=r.property_id and m.role='resident' and m.status='active'
      order by m.created_at desc,m.id limit 1))
  from public.hoa_payment_receipts r
  join public.hoa_charges c on c.id=r.charge_id and c.subdivision_id=r.subdivision_id and c.property_id=r.property_id
  join public.hoa_properties p on p.id=r.property_id and p.subdivision_id=r.subdivision_id
  join public.hoa_subdivisions h on h.id=r.subdivision_id
  left join public.hoa_phases ph on ph.id=p.phase_id and ph.subdivision_id=p.subdivision_id
  left join public.hoa_fee_types t on t.id=c.fee_type_id and t.subdivision_id=r.subdivision_id
  left join public.hoa_payment_claims cl on cl.id=r.claim_id and cl.charge_id=r.charge_id
    and cl.subdivision_id=r.subdivision_id and cl.status='approved'
  left join public.hoa_online_payment_submissions s on s.canonical_claim_id=cl.id
    and s.subdivision_id=r.subdivision_id and s.property_id=r.property_id and s.charge_id=r.charge_id
    and s.submitted_by=cl.submitted_by and s.status='approved'
  left join public.hoa_online_payment_methods pm on pm.id=s.method_id and pm.subdivision_id=r.subdivision_id
  left join public.hoa_paymongo_checkouts g on g.claim_id=r.claim_id
  where r.id=p_receipt and nullif(btrim(r.receipt_number),'') is not null
    and (public.hoa_has_role(r.subdivision_id,array['admin','secretary'])
      or (cl.submitted_by=(select auth.uid()) and public.hoa_is_property_resident(r.subdivision_id,r.property_id)));
$function$;

create or replace function lifeledger_internal.hoa_billing_activity_page(
  p_subdivision uuid,p_search text,p_kind text,p_from date,p_through date,p_order text,p_page integer
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_search text:=lower(nullif(left(btrim(p_search),120),''));
  v_timezone text;
  v_from timestamptz;
  v_before timestamptz;
begin
  if auth.uid() is null or not public.hoa_has_role(p_subdivision,array['admin','secretary']) then
    return jsonb_build_object('rows','[]'::jsonb,'total',0);
  end if;
  if p_from>p_through then
    raise exception 'Recorded through must be on or after Recorded from' using errcode='22023';
  end if;

  select coalesce(nullif(timezone,''),'Asia/Manila') into v_timezone
  from public.hoa_subdivisions where id=p_subdivision;
  v_from:=p_from::timestamp at time zone v_timezone;
  v_before:=(p_through+1)::timestamp at time zone v_timezone;

  return (
    with matches as (
      select * from lifeledger_internal.hoa_matching_billing_residents(p_subdivision,v_search)
    ), events as (
      select r.id,'receipt'::text as kind,r.charge_id,r.property_id,r.claim_id,r.receipt_number,
        r.amount,null::numeric as old_amount,null::text as reason,r.issued_at as recorded_at,r.verification_source
      from public.hoa_payment_receipts r
      where r.subdivision_id=p_subdivision and (p_kind is null or p_kind='receipt')
        and (v_from is null or r.issued_at>=v_from) and (v_before is null or r.issued_at<v_before)
      union all
      select a.id,'adjustment',a.charge_id,c.property_id,null,null,a.new_amount,a.old_amount,a.reason,a.created_at,null
      from public.hoa_charge_adjustments a
      join public.hoa_charges c on c.id=a.charge_id and c.subdivision_id=a.subdivision_id
      where a.subdivision_id=p_subdivision and (p_kind is null or p_kind='adjustment')
        and (v_from is null or a.created_at>=v_from) and (v_before is null or a.created_at<v_before)
    ), details as (
      select e.*,p.block,p.lot,ph.name as phase,coalesce(f.name,'HOA charge') as fee,
        coalesce(payer.full_name,household.names) as resident_name,cl.submitted_by as payer_id,
        cl.office_payer_name,
        cl.office_cash_received as cash_received,
        case when cl.office_payer_name is not null then 'Cash at HOA office'
          when e.verification_source='paymongo_test' then 'PayMongo Checkout (test)'
          else payment.method end as payment_method,
        coalesce(payment.reference,cl.reference) as payment_reference,
        coalesce(case when cl.office_payer_name is not null then cl.reviewed_at end,gateway.paid_at,payment.paid_at) as paid_at
      from events e
      join public.hoa_charges c on c.id=e.charge_id and c.subdivision_id=p_subdivision and c.property_id=e.property_id
      join public.hoa_properties p on p.id=e.property_id and p.subdivision_id=p_subdivision
      left join public.hoa_phases ph on ph.id=p.phase_id and ph.subdivision_id=p_subdivision
      left join public.hoa_fee_types f on f.id=c.fee_type_id and f.subdivision_id=p_subdivision
      left join public.hoa_payment_claims cl on cl.id=e.claim_id and cl.charge_id=e.charge_id
        and cl.subdivision_id=p_subdivision and cl.status='approved'
      left join lateral (
        select nullif(btrim(m.full_name),'') as full_name
        from public.hoa_memberships m
        where m.subdivision_id=p_subdivision and m.user_id=cl.submitted_by and m.role='resident'
          and nullif(btrim(m.full_name),'') is not null
        order by (m.property_id=e.property_id) desc nulls last,(m.status='active') desc,m.created_at desc,m.id
        limit 1
      ) payer on true
      left join lateral (
        select string_agg(distinct btrim(m.full_name),', ' order by btrim(m.full_name)) as names
        from public.hoa_memberships m
        where (e.kind='adjustment' or cl.office_payer_name is not null)
          and m.subdivision_id=p_subdivision and m.property_id=e.property_id
          and m.role='resident' and m.status='active' and nullif(btrim(m.full_name),'') is not null
      ) household on true
      left join lateral (
        select coalesce(nullif(btrim(s.method_snapshot->>'name'),''),method.name) as method,
          nullif(btrim(s.bank_reference),'') as reference,s.paid_at
        from public.hoa_online_payment_submissions s
        left join public.hoa_online_payment_methods method on method.id=s.method_id and method.subdivision_id=p_subdivision
        where s.canonical_claim_id=cl.id and s.subdivision_id=p_subdivision and s.charge_id=e.charge_id
          and s.property_id=e.property_id and s.submitted_by=cl.submitted_by and s.status='approved'
        order by s.paid_at desc nulls last,s.id limit 1
      ) payment on true
      left join lateral (
        select max(g.paid_at) as paid_at from public.hoa_paymongo_checkouts g
        where e.verification_source='paymongo_test' and g.claim_id=cl.id and g.subdivision_id=p_subdivision
          and g.property_id=e.property_id and g.charge_id=e.charge_id and g.resident_id=cl.submitted_by and g.state='paid'
      ) gateway on true
    ), filtered as (
      select * from details d where v_search is null or
        strpos(lower(concat_ws(' ',d.resident_name,d.office_payer_name,d.receipt_number,d.payment_reference,d.payment_method,d.reason,
          d.fee,d.phase,'Block',d.block,'Lot',d.lot)),v_search)>0
        or exists (
          select 1 from matches m where (d.kind='receipt' and m.user_id=d.payer_id)
            or ((d.kind='adjustment' or d.cash_received is not null) and m.property_id=d.property_id)
        )
    ), ordered as (
      select f.*,row_number() over (order by
        case when p_order='oldest' then f.recorded_at end asc,
        case when p_order='highest' then f.amount end desc,
        case when p_order='lowest' then f.amount end asc,
        case when p_order='resident' then lower(f.resident_name) end asc nulls last,
        f.recorded_at desc,f.kind,f.id) as position from filtered f
    ), page as (
      select * from ordered order by position limit 25
      offset (greatest(0,least(coalesce(p_page,0),400000))::bigint*25)
    )
    select jsonb_build_object('total',(select count(*) from filtered),'rows',coalesce((
      select jsonb_agg(to_jsonb(r)-array['position','payer_id','claim_id','charge_id','property_id','verification_source']
        order by r.position) from page r
    ),'[]'::jsonb))
  );
end;
$$;
