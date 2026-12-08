-- Match resident records within a staff member's subdivision without returning contact data.
create function lifeledger_internal.hoa_matching_billing_residents(p_subdivision uuid,p_search text)
returns table(property_id uuid,user_id uuid)
language sql stable security definer set search_path='' as $$
  with search as (
    select lower(nullif(left(btrim(p_search),120),'')) as term
  ), terms as (
    select term,case when term ~ '^[+0-9() .-]+$' then
      regexp_replace(regexp_replace(term,'[^0-9]','','g'),'^63(9[0-9]{9})$','0\1')
    end as phone from search
  )
  select distinct m.property_id,m.user_id
  from public.hoa_memberships m left join auth.users u on u.id=m.user_id
  cross join terms q
  where m.subdivision_id=p_subdivision and m.role='resident'
    and auth.uid() is not null and public.hoa_has_role(p_subdivision,array['admin','secretary'])
    and (
      strpos(lower(concat_ws(' ',m.full_name,u.email,m.phone)),q.term)>0
      or (length(q.phone)>=3 and strpos(
        regexp_replace(regexp_replace(coalesce(m.phone,''),'[^0-9]','','g'),'^63(9[0-9]{9})$','0\1'),q.phone
      )>0)
    );
$$;
revoke all on function lifeledger_internal.hoa_matching_billing_residents(uuid,text) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_matching_billing_residents(uuid,text) to authenticated;

create or replace function public.hoa_community_charge_page(
  p_subdivision uuid,p_bucket text default null,p_search text default null,p_phase uuid default null,p_page integer default 0
) returns jsonb language sql stable security invoker set search_path='' as $$
  with community as (
    select (statement_timestamp() at time zone coalesce(nullif(timezone,''),'Asia/Manila'))::date as today
    from public.hoa_subdivisions where id=p_subdivision
  ), charges as (
    select c.id,c.amount,c.due_date,c.status,c.property_id,p.phase_id,p.block,p.lot,f.name as fee,ph.name as phase,
      greatest(0,d.today-c.due_date) as days_overdue,
      case
        when c.status in ('paid','waived') then c.status
        when c.due_date>d.today+7 then 'upcoming'
        when c.due_date>=d.today then 'due_soon'
        when c.due_date>=d.today-30 then 'overdue_30'
        when c.due_date>=d.today-60 then 'overdue_60'
        else 'overdue_61'
      end as severity,
      case when c.status in ('paid','waived') then 0 else c.amount end as outstanding
    from public.hoa_charges c
    join public.hoa_properties p on p.id=c.property_id and p.subdivision_id=c.subdivision_id
    join public.hoa_fee_types f on f.id=c.fee_type_id and f.subdivision_id=c.subdivision_id
    left join public.hoa_phases ph on ph.id=p.phase_id and ph.subdivision_id=c.subdivision_id
    cross join community d
    where c.subdivision_id=p_subdivision and public.hoa_has_role(p_subdivision,array['admin','secretary'])
      and (p_phase is null or p.phase_id=p_phase)
      and (nullif(btrim(p_search),'') is null or
        strpos(lower(concat_ws(' ',f.name,ph.name,'Block',p.block,'Lot',p.lot)),
          lower(left(btrim(p_search),120)))>0
        or c.property_id in (
          select matched.property_id from lifeledger_internal.hoa_matching_billing_residents(p_subdivision,p_search) matched
        ))
  ), filtered as (
    select * from charges where p_bucket is null or severity=p_bucket
  ), page as (
    select * from filtered order by due_date,id limit 25
    offset (greatest(0,least(coalesce(p_page,0),400000))::bigint*25)
  )
  select jsonb_build_object(
    'as_of',(select today from community),
    'total',(select count(*) from filtered),
    'outstanding',(select coalesce(sum(outstanding),0) from filtered),
    'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.due_date,r.id) from page r),'[]'::jsonb));
$$;
revoke all on function public.hoa_community_charge_page(uuid,text,text,uuid,integer) from public,anon,authenticated;
grant execute on function public.hoa_community_charge_page(uuid,text,text,uuid,integer) to authenticated;

create index if not exists hoa_receipts_subdivision_activity_idx
  on public.hoa_payment_receipts(subdivision_id,issued_at desc,id);
create index if not exists hoa_adjustments_subdivision_activity_idx
  on public.hoa_charge_adjustments(subdivision_id,created_at desc,id);

-- Read verified payment metadata for the staff ledger while leaving the source-table
-- and resident receipt policies in place.
create function lifeledger_internal.hoa_billing_activity_page(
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
        case when e.verification_source='paymongo_test' then 'PayMongo Checkout (test)'
          else payment.method end as payment_method,
        coalesce(payment.reference,cl.reference) as payment_reference,
        coalesce(gateway.paid_at,payment.paid_at) as paid_at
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
        where e.kind='adjustment' and m.subdivision_id=p_subdivision and m.property_id=e.property_id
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
        strpos(lower(concat_ws(' ',d.resident_name,d.receipt_number,d.payment_reference,d.payment_method,d.reason,
          d.fee,d.phase,'Block',d.block,'Lot',d.lot)),v_search)>0
        or exists (
          select 1 from matches m where (d.kind='receipt' and m.user_id=d.payer_id)
            or (d.kind='adjustment' and m.property_id=d.property_id)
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

create function public.hoa_billing_activity_page(
  p_subdivision uuid,p_search text default null,p_kind text default null,p_from date default null,
  p_through date default null,p_order text default 'newest',p_page integer default 0
) returns jsonb language sql stable security invoker set search_path='' as $$
  select lifeledger_internal.hoa_billing_activity_page(p_subdivision,p_search,p_kind,p_from,p_through,p_order,p_page);
$$;
revoke all on function lifeledger_internal.hoa_billing_activity_page(uuid,text,text,date,date,text,integer) from public,anon,authenticated;
revoke all on function public.hoa_billing_activity_page(uuid,text,text,date,date,text,integer) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_billing_activity_page(uuid,text,text,date,date,text,integer) to authenticated;
grant execute on function public.hoa_billing_activity_page(uuid,text,text,date,date,text,integer) to authenticated;
