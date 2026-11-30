-- Migration 051
-- Extend visitor QR validity from 48 hours to a maximum of 7 days.
-- Applied to Life Ledger Staging on 2026-12-01.

create or replace function public.hoa_issue_visitor_pass(
  p_membership uuid,
  p_visitor_name text,
  p_purpose text,
  p_vehicle_plate text,
  p_valid_from timestamptz,
  p_valid_until timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  m public.hoa_memberships%rowtype;
  v_id uuid;
  v_token text;
begin
  select * into m
  from public.hoa_memberships
  where id = p_membership;

  if m.id is null
     or m.user_id <> auth.uid()
     or m.role <> 'resident'
     or m.status <> 'active'
     or m.property_id is null
  then
    raise exception 'Verified resident membership required';
  end if;

  if length(btrim(coalesce(p_visitor_name, ''))) not between 2 and 120
     or length(btrim(coalesce(p_purpose, ''))) not between 3 and 250
     or length(btrim(coalesce(p_vehicle_plate, ''))) > 30
  then
    raise exception 'Invalid visitor details';
  end if;

  if p_valid_from is null
     or p_valid_until is null
     or p_valid_from < now() - interval '15 minutes'
     or p_valid_from > now() + interval '30 days'
     or p_valid_until <= greatest(now(), p_valid_from)
     or p_valid_until > p_valid_from + interval '7 days'
  then
    raise exception 'Select a valid visit between now and the next 30 days, lasting at most 7 days';
  end if;

  if (
    select count(*)
    from public.hoa_visitor_passes
    where subdivision_id = m.subdivision_id
      and resident_id = auth.uid()
      and created_at > now() - interval '24 hours'
  ) >= 30
  then
    raise exception 'Daily visitor pass limit reached';
  end if;

  v_token := 'LLVISIT-' ||
    replace(gen_random_uuid()::text, '-', '') ||
    replace(gen_random_uuid()::text, '-', '');

  insert into public.hoa_visitor_passes(
    subdivision_id,
    property_id,
    resident_id,
    visitor_name,
    purpose,
    vehicle_plate,
    valid_from,
    valid_until,
    token_hash
  )
  values(
    m.subdivision_id,
    m.property_id,
    auth.uid(),
    btrim(p_visitor_name),
    btrim(p_purpose),
    nullif(left(upper(btrim(coalesce(p_vehicle_plate, ''))), 30), ''),
    p_valid_from,
    p_valid_until,
    encode(extensions.digest(v_token, 'sha256'), 'hex')
  )
  returning id into v_id;

  insert into public.hoa_audit_log(subdivision_id, actor_id, action, entity_id)
  values(m.subdivision_id, auth.uid(), 'visitor_pass_issued', v_id);

  return jsonb_build_object(
    'id', v_id,
    'qr_token', v_token,
    'visitor_name', btrim(p_visitor_name),
    'valid_from', p_valid_from,
    'valid_until', p_valid_until
  );
end
$function$;