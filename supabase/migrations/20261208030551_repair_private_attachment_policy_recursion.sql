-- A Storage read policy looks up vehicle attachment metadata. Check that an
-- evidence object exists without re-entering Storage RLS from attachment RLS.
create or replace function lifeledger_internal.hoa_community_evidence_uploaded(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when auth.uid() is not null
      and lifeledger_internal.hoa_community_evidence_allowed(p_path, true)
    then exists (
      select 1
      from storage.objects o
      where o.bucket_id = 'hoa-private' and o.name = p_path
    )
    else false
  end;
$$;

revoke all on function lifeledger_internal.hoa_community_evidence_uploaded(text)
  from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_community_evidence_uploaded(text)
  to authenticated;

alter policy hoa_community_evidence_insert on public.hoa_private_attachments
  with check (
    kind in ('community_request', 'owner_proof')
    and uploader_id = (select auth.uid())
    and split_part(object_path, '/', 1) = kind
    and split_part(object_path, '/', 2) = subdivision_id::text
    and split_part(object_path, '/', 4) = reference_id::text
    and length(display_name) between 1 and 200
    and lifeledger_internal.hoa_community_evidence_uploaded(object_path)
  );
