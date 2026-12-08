create table if not exists public.hoa_community_requests (
  id uuid primary key default gen_random_uuid(),
  subdivision_id uuid not null references public.hoa_subdivisions(id),
  membership_id uuid not null references public.hoa_memberships(id),
  property_id uuid not null references public.hoa_properties(id),
  resident_id uuid not null references auth.users(id),
  kind text not null check (kind in ('verification_evidence','resident_profile','property_address')),
  status text not null check (status in ('needs_info','submitted','approved','rejected')),
  before_values jsonb not null,
  proposed_values jsonb not null default '{}',
  reason text not null check (length(reason) between 10 and 1000),
  staff_note text,
  submitted_at timestamptz not null default statement_timestamp(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id)
);
create unique index if not exists hoa_community_requests_one_open_idx on public.hoa_community_requests(membership_id,kind)
  where status in ('needs_info','submitted');
create index if not exists hoa_community_requests_review_idx on public.hoa_community_requests(subdivision_id,status,submitted_at desc,id);
alter table public.hoa_community_requests enable row level security;
revoke all on public.hoa_community_requests from public,anon,authenticated;
grant select on public.hoa_community_requests to authenticated;
drop policy if exists hoa_community_requests_read on public.hoa_community_requests;
create policy hoa_community_requests_read on public.hoa_community_requests for select to authenticated
using (resident_id=(select auth.uid()) or public.hoa_has_role(subdivision_id,array['admin','secretary']));

create table if not exists public.hoa_community_request_history (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.hoa_community_requests(id),
  actor_id uuid not null references auth.users(id),
  action text not null,
  reason text not null,
  occurred_at timestamptz not null default statement_timestamp()
);
alter table public.hoa_community_request_history enable row level security;
revoke all on public.hoa_community_request_history from public,anon,authenticated;
grant select on public.hoa_community_request_history to authenticated;
drop policy if exists hoa_community_request_history_read on public.hoa_community_request_history;
create policy hoa_community_request_history_read on public.hoa_community_request_history for select to authenticated
using (exists(select 1 from public.hoa_community_requests r where r.id=hoa_community_request_history.request_id));

alter table public.hoa_private_attachments drop constraint hoa_private_attachments_kind_check;
alter table public.hoa_private_attachments add constraint hoa_private_attachments_kind_check
check (kind in ('residency','document','vehicle','service','community_request','owner_proof'));

create or replace function lifeledger_internal.hoa_community_evidence_allowed(p_path text,p_upload boolean)
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null
    and p_path ~ '^(community_request|owner_proof)/[a-f0-9-]{36}/[a-f0-9-]{36}/[a-f0-9-]{36}/[a-zA-Z0-9-]{8,80}\.(jpg|png|pdf)$'
    and (not p_upload or split_part(p_path,'/',3)=(select auth.uid())::text)
    and (
      (split_part(p_path,'/',1)='community_request' and exists (
        select 1 from public.hoa_community_requests r join public.hoa_memberships m on m.id=r.membership_id
        where r.id::text=split_part(p_path,'/',4) and r.subdivision_id::text=split_part(p_path,'/',2)
          and ((r.resident_id=(select auth.uid()) and (not p_upload
                or (m.status in ('pending','active') and r.status in ('needs_info','submitted'))))
           or (not p_upload and public.hoa_has_role(r.subdivision_id,array['admin','secretary'])))
      )) or (split_part(p_path,'/',1)='owner_proof' and exists (
        select 1 from public.hoa_properties p
        where p.id::text=split_part(p_path,'/',4) and p.subdivision_id::text=split_part(p_path,'/',2)
          and (not p_upload or p.archived_at is null)
          and public.hoa_has_role(p.subdivision_id,case when p_upload then array['admin'] else array['admin','secretary'] end)
      ))
    );
$$;
revoke all on function lifeledger_internal.hoa_community_evidence_allowed(text,boolean) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_community_evidence_allowed(text,boolean) to authenticated;

create policy hoa_community_evidence_insert on public.hoa_private_attachments for insert to authenticated
with check (kind in ('community_request','owner_proof') and uploader_id=(select auth.uid())
  and split_part(object_path,'/',1)=kind and split_part(object_path,'/',2)=subdivision_id::text
  and split_part(object_path,'/',4)=reference_id::text
  and length(display_name) between 1 and 200
  and lifeledger_internal.hoa_community_evidence_allowed(object_path,true)
  and exists (select 1 from storage.objects o where o.bucket_id='hoa-private'
    and o.name=hoa_private_attachments.object_path));
drop policy if exists hoa_community_evidence_read on public.hoa_private_attachments;
create policy hoa_community_evidence_read on public.hoa_private_attachments for select to authenticated
using (kind in ('community_request','owner_proof')
  and lifeledger_internal.hoa_community_evidence_allowed(object_path,false));
create policy hoa_community_evidence_storage_insert on storage.objects for insert to authenticated
with check (bucket_id='hoa-private' and lifeledger_internal.hoa_community_evidence_allowed(name,true));
drop policy if exists hoa_community_evidence_storage_read on storage.objects;
create policy hoa_community_evidence_storage_read on storage.objects for select to authenticated
using (bucket_id='hoa-private' and lifeledger_internal.hoa_community_evidence_allowed(name,false));

alter table public.hoa_notification_inbox drop constraint hoa_notification_inbox_category_check;
alter table public.hoa_notification_inbox add constraint hoa_notification_inbox_category_check
check (category in ('announcement','collection','payment','document','service','booking','election','visitor','delivery','shuttle','community_request'));

create or replace function lifeledger_internal.hoa_open_community_request(
  p_membership uuid,p_kind text,p_reason text,p_name text,p_phone text,p_block text,p_lot text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  m public.hoa_memberships%rowtype;
  prop public.hoa_properties%rowtype;
  reason text:=btrim(coalesce(p_reason,''));
  profile_name text:=nullif(btrim(p_name),'');
  profile_phone text:=nullif(btrim(p_phone),'');
  block_name text:=nullif(btrim(p_block),'');
  lot_name text:=nullif(btrim(p_lot),'');
  proposed jsonb;
  previous jsonb;
  request_id uuid;
begin
  if auth.uid() is null or length(reason) not between 10 and 1000
     or p_kind is null or p_kind not in ('verification_evidence','resident_profile','property_address') then
    raise exception 'Choose a request type and enter a reason of 10 to 1000 characters';
  end if;
  select * into m from public.hoa_memberships where id=p_membership and role='resident' for update;
  if not found then raise exception 'Resident membership unavailable'; end if;
  if p_kind='verification_evidence' then
    if m.status<>'pending' or not public.hoa_has_role(m.subdivision_id,array['admin','secretary']) then
      raise exception 'Staff may request evidence for a pending application';
    end if;
    previous:=jsonb_build_object('status',m.status);
  elsif m.user_id<>auth.uid() or m.status<>'active' then
    raise exception 'Verified resident account required';
  elsif p_kind='resident_profile' then
    if coalesce(length(profile_name),0) not between 2 and 160
       or (profile_phone is not null and (length(profile_phone) not between 7 and 30 or profile_phone !~ '^[+0-9 ()-]+$')) then
      raise exception 'Enter a name and valid contact number';
    end if;
    if profile_name is not distinct from m.full_name and profile_phone is not distinct from m.phone then
      raise exception 'Enter a change to your recorded name or contact number';
    end if;
    previous:=jsonb_build_object('full_name',m.full_name,'phone',m.phone,'status',m.status);
    proposed:=jsonb_build_object('full_name',profile_name,'phone',profile_phone);
  else
    select * into prop from public.hoa_properties where id=m.property_id and subdivision_id=m.subdivision_id and archived_at is null;
    if not found or coalesce(length(block_name),0) not between 1 and 40 or coalesce(length(lot_name),0) not between 1 and 40 then
      raise exception 'Enter the corrected block and lot for your property';
    end if;
    if block_name=prop.block and lot_name=prop.lot then raise exception 'Enter a change to the block or lot'; end if;
    previous:=jsonb_build_object('phase_id',prop.phase_id,'block',prop.block,'lot',prop.lot);
    proposed:=jsonb_build_object('block',block_name,'lot',lot_name);
  end if;

  insert into public.hoa_community_requests(subdivision_id,membership_id,property_id,resident_id,kind,status,before_values,proposed_values,reason)
  values(m.subdivision_id,m.id,m.property_id,m.user_id,p_kind,
    case when p_kind='verification_evidence' then 'needs_info' else 'submitted' end,previous,coalesce(proposed,'{}'),reason)
  returning id into request_id;
  insert into public.hoa_community_request_history(request_id,actor_id,action,reason)
  values(request_id,auth.uid(),'opened',reason);
  if p_kind='verification_evidence' then
    insert into public.hoa_notification_inbox(subdivision_id,user_id,category,source_id,title,body)
    values(m.subdivision_id,m.user_id,'community_request',request_id,'HOA requested verification evidence',
      'Open your verification application to read the request.');
  end if;
  return request_id;
exception when unique_violation then
  raise exception 'An open request of this type already exists';
end;
$$;
revoke all on function lifeledger_internal.hoa_open_community_request(uuid,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_open_community_request(uuid,text,text,text,text,text,text) to authenticated;

create function public.hoa_open_community_request(
  p_membership uuid,p_kind text,p_reason text,p_name text default null,p_phone text default null,
  p_block text default null,p_lot text default null
) returns uuid language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_open_community_request(p_membership,p_kind,p_reason,p_name,p_phone,p_block,p_lot);
$$;
revoke all on function public.hoa_open_community_request(uuid,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.hoa_open_community_request(uuid,text,text,text,text,text,text) to authenticated;

create function lifeledger_internal.hoa_review_community_request(
  p_request uuid,p_action text,p_note text,p_latitude double precision,p_longitude double precision,p_place text
) returns void language plpgsql security definer set search_path='' as $$
declare
  r public.hoa_community_requests%rowtype;
  m public.hoa_memberships%rowtype;
  note text:=btrim(coalesce(p_note,''));
  next_status text;
begin
  if auth.uid() is null or p_action is null or p_action not in ('submit_evidence','needs_info','approve','reject')
     or length(note) not between 10 and 1000 then
    raise exception 'Choose a decision and enter a note of 10 to 1000 characters';
  end if;
  select * into r from public.hoa_community_requests where id=p_request for update;
  if not found or r.status not in ('submitted','needs_info') then raise exception 'The request is unavailable or closed'; end if;
  select * into m from public.hoa_memberships where id=r.membership_id and user_id=r.resident_id
    and property_id=r.property_id and subdivision_id=r.subdivision_id and role='resident';
  if not found then raise exception 'The resident assignment has changed'; end if;

  if p_action='submit_evidence' then
    if auth.uid()<>r.resident_id or r.status<>'needs_info' or m.status not in ('pending','active') then
      raise exception 'Your request does not accept a response right now';
    end if;
    if not exists (
      select 1 from public.hoa_private_attachments a
      where a.kind='community_request' and a.reference_id=r.id and a.subdivision_id=r.subdivision_id
        and a.uploader_id=r.resident_id and a.uploaded_at>=coalesce(
          (select max(h.occurred_at) from public.hoa_community_request_history h where h.request_id=r.id and h.action='needs_info'),
          r.submitted_at)
    ) then raise exception 'Attach the requested evidence first'; end if;
    next_status:='submitted';
  else
    if not public.hoa_has_role(r.subdivision_id,array['admin','secretary']) then raise exception 'Authorized HOA staff required'; end if;
    next_status:=case p_action when 'approve' then 'approved' when 'reject' then 'rejected' else 'needs_info' end;
    if p_action='approve' and r.status<>'submitted' then raise exception 'Wait for the resident to respond'; end if;
    if p_action='approve' and r.kind in ('resident_profile','property_address')
        and not public.hoa_has_role(r.subdivision_id,array['admin']) then
      raise exception 'Administrator approval is required for this correction';
    end if;
    if p_action='approve' and r.kind='resident_profile' then
      perform public.hoa_correct_resident_profile(r.membership_id,r.property_id,r.before_values->>'status',
        r.before_values->>'full_name',r.before_values->>'phone',r.proposed_values->>'full_name',r.proposed_values->>'phone',note);
    elsif p_action='approve' and r.kind='property_address' then
      if m.status<>'active' then raise exception 'Verified resident account required'; end if;
      perform public.hoa_correct_property_address(r.property_id,(r.before_values->>'phase_id')::uuid,
        r.before_values->>'block',r.before_values->>'lot',r.proposed_values->>'block',r.proposed_values->>'lot',note);
      perform public.hoa_save_community_property_location(r.property_id,p_latitude,p_longitude,p_place);
    end if;
  end if;

  update public.hoa_community_requests
  set status=next_status,
      staff_note=case when p_action='submit_evidence' then staff_note else note end,
      decided_at=case when next_status in ('approved','rejected') then statement_timestamp() end,
      decided_by=case when next_status in ('approved','rejected') then auth.uid() end
  where id=r.id;
  insert into public.hoa_community_request_history(request_id,actor_id,action,reason)
  values(r.id,auth.uid(),p_action,note);
  if p_action<>'submit_evidence' then
    insert into public.hoa_notification_inbox(subdivision_id,user_id,category,source_id,title,body)
    values(r.subdivision_id,r.resident_id,'community_request',r.id,
      case when p_action='needs_info' then 'HOA requested more information' else 'HOA request '||next_status end,
      'Open your Community requests to read the decision.')
    on conflict (category,source_id,user_id) do update set title=excluded.title,body=excluded.body,
      read_at=null,created_at=statement_timestamp();
  end if;
end;
$$;
revoke all on function lifeledger_internal.hoa_review_community_request(uuid,text,text,double precision,double precision,text) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_review_community_request(uuid,text,text,double precision,double precision,text) to authenticated;

create function public.hoa_review_community_request(
  p_request uuid,p_action text,p_note text,p_latitude double precision default null,
  p_longitude double precision default null,p_place text default null
) returns void language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_review_community_request(p_request,p_action,p_note,p_latitude,p_longitude,p_place);
$$;
revoke all on function public.hoa_review_community_request(uuid,text,text,double precision,double precision,text) from public,anon,authenticated;
grant execute on function public.hoa_review_community_request(uuid,text,text,double precision,double precision,text) to authenticated;

create function lifeledger_internal.hoa_community_resident_page(
  p_subdivision uuid,p_search text,p_status text,p_sort text,p_page integer
) returns jsonb language sql stable security definer set search_path='' as $$
  with residents as (
    select m.id,m.user_id,m.full_name,m.phone,m.status,m.property_id,m.created_at,m.reviewed_at,m.verification_note,
      u.email,p.archived_at,concat_ws(' · ',ph.name,'Block '||p.block||', Lot '||p.lot) as property_label
    from public.hoa_memberships m join auth.users u on u.id=m.user_id
    join public.hoa_properties p on p.id=m.property_id and p.subdivision_id=m.subdivision_id
    left join public.hoa_phases ph on ph.id=p.phase_id and ph.subdivision_id=m.subdivision_id
    where m.subdivision_id=p_subdivision and m.role='resident' and public.hoa_has_role(p_subdivision,array['admin','secretary'])
      and (p_status is null or m.status=p_status)
      and (nullif(btrim(p_search),'') is null or
        strpos(lower(concat_ws(' ',m.full_name,m.phone,u.email,ph.name,'Block',p.block,'Lot',p.lot)),
          lower(left(btrim(p_search),120)))>0)
  ), page as (
    select * from residents
    order by case when p_sort='name' then lower(full_name) end,
      case when p_sort='status' then status end,
      case when p_sort='property' then property_label end,
      case when p_sort='oldest' then created_at end asc,created_at desc,id desc
    limit 25 offset (greatest(0,least(coalesce(p_page,0),400000))::bigint*25)
  )
  select jsonb_build_object('total',(select count(*) from residents),
    'rows',coalesce((select jsonb_agg(to_jsonb(q)) from page q),'[]'::jsonb));
$$;
revoke all on function lifeledger_internal.hoa_community_resident_page(uuid,text,text,text,integer) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_community_resident_page(uuid,text,text,text,integer) to authenticated;

create function public.hoa_community_resident_page(
  p_subdivision uuid,p_search text default null,p_status text default null,p_sort text default null,p_page integer default 0
) returns jsonb language sql stable security invoker set search_path='' as $$
  select lifeledger_internal.hoa_community_resident_page(p_subdivision,p_search,p_status,p_sort,p_page);
$$;
revoke all on function public.hoa_community_resident_page(uuid,text,text,text,integer) from public,anon,authenticated;
grant execute on function public.hoa_community_resident_page(uuid,text,text,text,integer) to authenticated;

create function lifeledger_internal.hoa_community_verification_history(
  p_subdivision uuid,p_search text,p_status text,p_reviewer uuid,p_from date,p_to date,
  p_file text,p_sort text,p_page integer,p_as_of timestamptz
) returns jsonb language sql stable security definer set search_path='' as $$
  with config as (
    select coalesce(nullif(timezone,''),'Asia/Manila') as tz,least(coalesce(p_as_of,statement_timestamp()),statement_timestamp()) as as_of
    from public.hoa_subdivisions where id=p_subdivision
  ), records as (
    select h.id,h.membership_id,h.created_at,h.previous_status,h.new_status,h.reason,h.actor_id,
      m.created_at as applied_at,m.full_name as resident,u.email,
      coalesce(reviewer.full_name,actor.email) as reviewer,
      concat_ws(' · ',ph.name,'Block '||p.block||', Lot '||p.lot) as property,
      coalesce(e.kinds,array[]::text[]) as file_types
    from public.hoa_resident_verification_history h
    join public.hoa_memberships m on m.id=h.membership_id and m.subdivision_id=h.subdivision_id
    join public.hoa_properties p on p.id=m.property_id and p.subdivision_id=h.subdivision_id
    left join public.hoa_phases ph on ph.id=p.phase_id and ph.subdivision_id=h.subdivision_id
    left join auth.users u on u.id=m.user_id
    left join auth.users actor on actor.id=h.actor_id
    left join lateral (select a.full_name from public.hoa_memberships a
      where a.user_id=h.actor_id and a.subdivision_id=h.subdivision_id and a.role in ('admin','secretary')
      order by a.created_at desc,a.id limit 1) reviewer on true
    left join lateral (select array_agg(distinct case
        when lower(a.object_path) like '%.pdf' then 'pdf'
        when lower(a.object_path) ~ '\.(jpg|jpeg|png|webp)$' then 'image' else 'other' end) as kinds
      from public.hoa_private_attachments a
      where a.subdivision_id=h.subdivision_id and a.uploaded_at<=h.created_at and (
        (a.kind='residency' and a.reference_id=h.membership_id) or
        (a.kind='community_request' and exists(select 1 from public.hoa_community_requests r
          where r.id=a.reference_id and r.membership_id=h.membership_id and r.kind='verification_evidence'))
      )) e on true
    cross join config
    where h.subdivision_id=p_subdivision and h.created_at<=config.as_of
      and public.hoa_has_role(p_subdivision,array['admin','secretary'])
      and (p_status is null or h.new_status=p_status) and (p_reviewer is null or h.actor_id=p_reviewer)
      and (p_file is null or p_file=any(e.kinds))
      and (p_from is null or h.created_at>=(p_from::timestamp at time zone config.tz))
      and (p_to is null or h.created_at<((p_to+1)::timestamp at time zone config.tz))
      and (nullif(btrim(p_search),'') is null or
        strpos(lower(concat_ws(' ',m.full_name,u.email,ph.name,'Block',p.block,'Lot',p.lot,
          reviewer.full_name,actor.email)),lower(left(btrim(p_search),120)))>0)
  ), page as (
    select * from records order by case when p_sort='name' then lower(resident) end,
      case when p_sort='status' then new_status end,
      case when p_sort='submitted' then applied_at end desc,
      case when p_sort='oldest' then created_at end asc,created_at desc,id desc
    limit 25 offset (greatest(0,least(coalesce(p_page,0),400000))::bigint*25)
  )
  select jsonb_build_object('as_of',(select as_of from config),'total',(select count(*) from records),
    'rows',coalesce((select jsonb_agg(to_jsonb(q)) from page q),'[]'::jsonb));
$$;
revoke all on function lifeledger_internal.hoa_community_verification_history(uuid,text,text,uuid,date,date,text,text,integer,timestamptz) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_community_verification_history(uuid,text,text,uuid,date,date,text,text,integer,timestamptz) to authenticated;

create function public.hoa_community_verification_history(
  p_subdivision uuid,p_search text default null,p_status text default null,p_reviewer uuid default null,
  p_from date default null,p_to date default null,p_file text default null,p_sort text default null,
  p_page integer default 0,p_as_of timestamptz default null
) returns jsonb language sql stable security invoker set search_path='' as $$
  select lifeledger_internal.hoa_community_verification_history(
    p_subdivision,p_search,p_status,p_reviewer,p_from,p_to,p_file,p_sort,p_page,p_as_of);
$$;
revoke all on function public.hoa_community_verification_history(uuid,text,text,uuid,date,date,text,text,integer,timestamptz) from public,anon,authenticated;
grant execute on function public.hoa_community_verification_history(uuid,text,text,uuid,date,date,text,text,integer,timestamptz) to authenticated;

create index if not exists hoa_resident_verification_history_scope_idx
on public.hoa_resident_verification_history(subdivision_id,created_at desc,id);
create index if not exists hoa_private_attachments_evidence_idx
on public.hoa_private_attachments(subdivision_id,kind,reference_id,uploaded_at);
