-- Read the same verified property receipt the resident sees in Payment Receipts.
-- Personal transaction details follow the original claimant's access rules.
create function public.hoa_resident_receipt_details(p_receipt uuid)
returns table (
  receipt_number text,
  issued_at timestamptz,
  amount numeric,
  hoa_name text,
  phase_name text,
  block text,
  lot text,
  description text,
  due_date date,
  paid_at timestamptz,
  payment_method text,
  payment_reference text,
  member_name text
)
language sql stable security invoker set search_path = '' as $$
  select r.receipt_number,r.issued_at,r.amount,h.name,ph.name,p.block,p.lot,
    coalesce(t.name,'HOA charge'),c.due_date,s.paid_at,
    coalesce(nullif(btrim(s.method_snapshot->>'name'),''),pm.name),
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
  where r.id=p_receipt and nullif(btrim(r.receipt_number),'') is not null
    and public.hoa_is_property_resident(r.subdivision_id,r.property_id);
$$;

revoke all on function public.hoa_resident_receipt_details(uuid) from public, anon, authenticated;
grant execute on function public.hoa_resident_receipt_details(uuid) to authenticated;
