-- Reuse the existing active flag so requests and their issued PDFs retain their type.
create function lifeledger_internal.hoa_set_document_type_active(p_type uuid, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_subdivision uuid;
  v_active boolean;
begin
  if p_active is null then
    raise exception 'Document availability is required';
  end if;

  select t.subdivision_id, t.active into v_subdivision, v_active
  from public.hoa_document_types t
  where t.id = p_type and public.hoa_has_role(t.subdivision_id, array['admin'])
  for update;

  if not found then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if v_active is not distinct from p_active then
    return;
  end if;

  update public.hoa_document_types set active = p_active where id = p_type;
  insert into public.hoa_audit_log(subdivision_id, actor_id, action, entity_id)
  values (v_subdivision, auth.uid(),
    case when p_active then 'document_type_restored' else 'document_type_archived' end, p_type);
end;
$$;

create function lifeledger_internal.hoa_delete_document_type(p_type uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_subdivision uuid;
  v_template_path text;
begin
  select t.subdivision_id, t.template_path into v_subdivision, v_template_path
  from public.hoa_document_types t
  where t.id = p_type and public.hoa_has_role(t.subdivision_id, array['admin'])
  for update;

  if not found then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.hoa_document_requests r
    where r.subdivision_id = v_subdivision and r.type_id = p_type
  ) then
    raise exception 'This document type has resident requests. Use Archive type.' using errcode = '23503';
  end if;

  delete from public.hoa_document_types where id = p_type;
  insert into public.hoa_audit_log(subdivision_id, actor_id, action, entity_id)
  values (v_subdivision, auth.uid(), 'document_type_deleted', p_type);
  return v_template_path;
end;
$$;

create function public.hoa_set_document_type_active(p_type uuid, p_active boolean)
returns void language sql security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_set_document_type_active(p_type, p_active);
$$;

create function public.hoa_delete_document_type(p_type uuid)
returns text language sql security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_delete_document_type(p_type);
$$;

revoke all on function lifeledger_internal.hoa_set_document_type_active(uuid, boolean) from public, anon, authenticated;
revoke all on function lifeledger_internal.hoa_delete_document_type(uuid) from public, anon, authenticated;
revoke all on function public.hoa_set_document_type_active(uuid, boolean) from public, anon, authenticated;
revoke all on function public.hoa_delete_document_type(uuid) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_set_document_type_active(uuid, boolean) to authenticated;
grant execute on function lifeledger_internal.hoa_delete_document_type(uuid) to authenticated;
grant execute on function public.hoa_set_document_type_active(uuid, boolean) to authenticated;
grant execute on function public.hoa_delete_document_type(uuid) to authenticated;

-- The Storage API needs to read and delete an unlinked object after its type is gone.
-- Authorize cleanup by the HOA folder, and keep referenced templates protected.
create or replace function public.hoa_can_delete_unused_document_template(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
    and cardinality(string_to_array(coalesce(p_path, ''), '/')) = 3
    and split_part(p_path, '/', 2) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    and split_part(p_path, '/', 3) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.pdf$'
    and exists (
      select 1 from public.hoa_subdivisions s
      where s.id::text = split_part(p_path, '/', 1)
        and public.hoa_has_role(s.id, array['admin'])
    )
    and not exists (select 1 from public.hoa_document_types t where t.template_path = p_path);
$$;

alter policy hoa_template_admin_manage_read on storage.objects using (
  bucket_id = 'hoa-document-templates'
  and (public.hoa_can_upload_document_template(name) or public.hoa_can_delete_unused_document_template(name))
);
