create or replace function public.hoa_issue_phase_charges(
  p_subdivision uuid, p_phase uuid, p_fee_type uuid, p_amount numeric, p_due_date date
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  if not public.hoa_has_role(p_subdivision, array['admin','secretary']) then
    raise exception 'Not authorized';
  end if;

  if not exists (
    select 1 from public.hoa_phases
    where id = p_phase and subdivision_id = p_subdivision
  ) or not exists (
    select 1 from public.hoa_fee_types
    where id = p_fee_type and subdivision_id = p_subdivision and active = true
  ) then
    raise exception 'Phase or fee type does not belong to this HOA';
  end if;

  if p_amount is null or p_amount < 0 or p_amount > 1000000 or p_due_date is null then
    raise exception 'Invalid amount or due date';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(93034, pg_catalog.hashtext(p_subdivision::text));

  insert into public.hoa_charges(subdivision_id, property_id, fee_type_id, amount, due_date)
  select p_subdivision, p.id, p_fee_type, p_amount, p_due_date
  from public.hoa_properties p
  join public.hoa_property_occupancy o on o.property_id = p.id
    and o.subdivision_id = p.subdivision_id and o.occupancy_status = 'occupied'
  where p.subdivision_id = p_subdivision and p.phase_id = p_phase
    and p.archived_at is null
  on conflict (property_id, fee_type_id, due_date) do nothing;

  get diagnostics v_count = row_count;
  insert into public.hoa_audit_log(subdivision_id, actor_id, action)
  values (p_subdivision, auth.uid(), 'phase_charges_issued');
  return v_count;
end;
$$;

-- A single transaction uses the same eligibility checks, notifications and audit logging as one-phase billing.
create function public.hoa_issue_all_phase_charges(
  p_subdivision uuid, p_fee_type uuid, p_amount numeric, p_due_date date
) returns integer language plpgsql security invoker set search_path = '' as $$
declare
  v_count integer;
begin
  if not public.hoa_has_role(p_subdivision, array['admin','secretary']) then
    raise exception 'Not authorized';
  end if;

  select sum(public.hoa_issue_phase_charges(p_subdivision, p.id, p_fee_type, p_amount, p_due_date))::integer
  into v_count
  from public.hoa_phases p
  where p.subdivision_id = p_subdivision;

  if v_count is null then
    raise exception 'Register at least one phase before issuing dues';
  end if;
  return v_count;
end;
$$;

revoke all on function public.hoa_issue_all_phase_charges(uuid,uuid,numeric,date) from public, anon, authenticated, service_role;
grant execute on function public.hoa_issue_all_phase_charges(uuid,uuid,numeric,date) to authenticated;
