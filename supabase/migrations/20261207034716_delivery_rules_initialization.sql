-- Use the rule table's existing defaults for subdivisions with no saved rules.
insert into public.hoa_delivery_rules(subdivision_id)
select id from public.hoa_subdivisions
on conflict(subdivision_id) do nothing;

create function lifeledger_internal.hoa_initialize_delivery_rules(p_subdivision uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.hoa_has_role(p_subdivision,array['admin']) then
    raise exception 'Admin MFA required';
  end if;

  insert into public.hoa_delivery_rules(subdivision_id,updated_by)
  values(p_subdivision,auth.uid())
  on conflict(subdivision_id) do nothing;
  if not found then return false; end if;

  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
  values(p_subdivision,auth.uid(),'delivery_rules_initialized',p_subdivision);
  return true;
end;
$$;

create function public.hoa_initialize_delivery_rules(p_subdivision uuid)
returns boolean language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_initialize_delivery_rules(p_subdivision);
$$;
revoke all on function lifeledger_internal.hoa_initialize_delivery_rules(uuid) from public,anon,authenticated;
revoke all on function public.hoa_initialize_delivery_rules(uuid) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_initialize_delivery_rules(uuid) to authenticated;
grant execute on function public.hoa_initialize_delivery_rules(uuid) to authenticated;
