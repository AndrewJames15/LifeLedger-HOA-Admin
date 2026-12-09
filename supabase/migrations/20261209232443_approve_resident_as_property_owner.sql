begin;

create function lifeledger_internal.hoa_approve_resident_as_owner(
  p_membership uuid, p_property uuid, p_evidence uuid, p_verification_note text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  application public.hoa_memberships%rowtype;
  scope uuid;
  property uuid;
  proof text;
  existing_owner uuid;
  note text := btrim(coalesce(p_verification_note, ''));
begin
  select m.subdivision_id, m.property_id into scope, property
  from public.hoa_memberships m
  where m.id = p_membership and m.role = 'resident';
  if not found or public.hoa_has_role(scope, array['admin']) is not true then
    raise exception 'Administrator access required';
  end if;
  if property is distinct from p_property then
    raise exception 'The linked property changed. Reload the resident application before approving it';
  end if;
  if length(note) not between 10 and 1000 then
    raise exception 'Provide an ownership verification reason (10–1000 characters)';
  end if;

  perform 1 from public.hoa_properties p
  where p.id = property and p.subdivision_id = scope and p.archived_at is null
  for update;
  if not found then
    raise exception 'The linked property must be active';
  end if;

  select m.* into application from public.hoa_memberships m
  where m.id = p_membership and m.subdivision_id = scope and m.property_id = property
    and m.role = 'resident' and m.status = 'pending'
  for update;
  if not found then
    raise exception 'Reload the resident application before approving it';
  end if;

  select a.object_path into proof
  from public.hoa_private_attachments a
  join storage.objects o on o.bucket_id = 'hoa-private' and o.name = a.object_path
  where a.id = p_evidence and a.subdivision_id = scope and a.kind = 'residency'
    and a.reference_id = application.id and a.uploader_id = application.user_id
    and cardinality(string_to_array(a.object_path, '/')) = 5
    and split_part(a.object_path, '/', 1) = 'residency'
    and split_part(a.object_path, '/', 2) = scope::text
    and split_part(a.object_path, '/', 3) = application.user_id::text
    and split_part(a.object_path, '/', 4) = application.id::text
    and split_part(a.object_path, '/', 5) not like 'photo-id-%';
  if proof is null then
    raise exception 'Select an uploaded ownership document from this resident application';
  end if;

  -- The existing review and owner procedures record both audit events in this transaction.
  perform public.hoa_review_resident(application.id, 'active', note);

  select o.id into existing_owner from public.hoa_property_owners o
  where o.subdivision_id = scope and o.property_id = property and o.status = 'verified'
    and lower(btrim(o.owner_name)) = lower(btrim(application.full_name))
  for update;
  if found then
    return existing_owner;
  end if;

  return public.hoa_change_property_owner(
    'create', property, null, null, application.full_name, application.phone, proof, note
  );
end;
$$;

revoke all on function lifeledger_internal.hoa_approve_resident_as_owner(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_approve_resident_as_owner(uuid,uuid,uuid,text) to authenticated;

create function public.hoa_approve_resident_as_owner(
  p_membership uuid, p_property uuid, p_evidence uuid, p_verification_note text
) returns uuid language sql security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_approve_resident_as_owner(p_membership, p_property, p_evidence, p_verification_note);
$$;

revoke all on function public.hoa_approve_resident_as_owner(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.hoa_approve_resident_as_owner(uuid,uuid,uuid,text) to authenticated;

create or replace function public.hoa_save_community_owner(
  p_action text,p_property uuid,p_owner uuid,p_revision integer,p_name text,p_phone text,p_evidence uuid,p_reason text
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare proof text; scope uuid;
begin
  select subdivision_id into scope from public.hoa_properties where id=p_property and archived_at is null;
  if not found or not public.hoa_has_role(scope,array['admin']) then raise exception 'Administrator access required'; end if;
  if p_action='archive' then
    return public.hoa_change_property_owner('archive',p_property,p_owner,p_revision,null,null,null,p_reason);
  end if;
  if p_action is null or p_action not in ('create','edit','transfer','restore') then raise exception 'Choose an owner action'; end if;
  select a.object_path into proof from public.hoa_private_attachments a
  where a.id=p_evidence and a.subdivision_id=scope and (
    (a.kind='owner_proof' and a.reference_id=p_property)
    or (p_action in ('edit','restore') and a.kind='residency' and exists (
      select 1 from public.hoa_property_owners o
      where o.id=p_owner and o.subdivision_id=scope and o.property_id=p_property
        and o.evidence_reference=a.object_path
    ))
  );
  if proof is null then raise exception 'Attach ownership evidence for this property'; end if;
  if p_action='transfer' then
    perform public.hoa_change_property_owner('archive',p_property,p_owner,p_revision,null,null,null,p_reason);
    return public.hoa_change_property_owner('create',p_property,null,null,p_name,p_phone,proof,p_reason);
  end if;
  return public.hoa_change_property_owner(p_action,p_property,p_owner,p_revision,p_name,p_phone,proof,p_reason);
end;
$$;

commit;
