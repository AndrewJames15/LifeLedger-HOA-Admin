-- Remove the all-phases command and restore the previous phase function.
-- Issued dues, notifications and audit history remain in place.
begin;

drop function public.hoa_issue_all_phase_charges(uuid,uuid,numeric,date);

CREATE OR REPLACE FUNCTION public.hoa_issue_phase_charges(p_subdivision uuid, p_phase uuid, p_fee_type uuid, p_amount numeric, p_due_date date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_count integer;
begin
  if not public.hoa_has_role(
    p_subdivision, array['admin','secretary']
  ) then
    raise exception 'Not authorized';
  end if;

  if not exists (
    select 1 from public.hoa_phases
    where id = p_phase and subdivision_id = p_subdivision
  )
  or not exists (
    select 1 from public.hoa_fee_types
    where id = p_fee_type
      and subdivision_id = p_subdivision
      and active = true
  ) then
    raise exception 'Phase or fee type does not belong to this HOA';
  end if;

  if p_amount is null or p_amount < 0
     or p_amount > 1000000
     or p_due_date is null then
    raise exception 'Invalid amount or due date';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    93034,
    pg_catalog.hashtext(p_subdivision::text)
  );

  insert into public.hoa_charges (
    subdivision_id, property_id, fee_type_id,
    amount, due_date
  )
  select
    p_subdivision, p.id, p_fee_type,
    p_amount, p_due_date
  from public.hoa_properties p
  join public.hoa_property_occupancy o
    on o.property_id = p.id
   and o.subdivision_id = p.subdivision_id
   and o.occupancy_status = 'occupied'
  where p.subdivision_id = p_subdivision
    and p.phase_id = p_phase
  on conflict (property_id, fee_type_id, due_date)
    do nothing;

  get diagnostics v_count = row_count;

  insert into public.hoa_audit_log (
    subdivision_id, actor_id, action
  )
  values (
    p_subdivision, auth.uid(), 'phase_charges_issued'
  );

  return v_count;
end;
$function$;

commit;
