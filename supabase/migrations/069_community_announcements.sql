-- Deliver announcements when they become visible to residents.
alter table public.hoa_announcements
  add column if not exists category text not null default 'general'
    check (category in ('general','maintenance','billing','safety','event')),
  add column if not exists delivery_queued_at timestamptz;

-- The previous insert triggers already handled existing published announcements.
update public.hoa_announcements
set delivery_queued_at = published_at
where status = 'published' and published_at <= statement_timestamp() and delivery_queued_at is null;

create index hoa_announcements_delivery_pending_idx
  on public.hoa_announcements (published_at, id)
  where status = 'published' and archived_at is null and delivery_queued_at is null;

create function lifeledger_internal.hoa_dispatch_community_announcement(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  post public.hoa_announcements%rowtype;
begin
  select * into post from public.hoa_announcements a where a.id = p_id for update;
  if not found or post.status <> 'published' or post.archived_at is not null
     or post.delivery_queued_at is not null or post.published_at > statement_timestamp()
     or (post.expires_at is not null and post.expires_at <= statement_timestamp()) then
    return false;
  end if;

  with audience as (
    select distinct m.user_id
    from public.hoa_memberships m
    join public.hoa_properties p on p.id=m.property_id and p.subdivision_id=m.subdivision_id
    left join public.hoa_notification_preferences n on n.user_id=m.user_id and n.subdivision_id=m.subdivision_id
    where m.subdivision_id=post.subdivision_id and m.role='resident' and m.status='active'
      and p.archived_at is null and (post.phase_id is null or p.phase_id=post.phase_id)
      and coalesce(n.announcement_enabled,true)
  ), inbox as (
    insert into public.hoa_notification_inbox(subdivision_id,user_id,category,source_id,title,body)
    select post.subdivision_id,v.user_id,'announcement',post.id,left(post.title,150),left(post.body,1000)
    from audience v
    on conflict (category,source_id,user_id) do update
      set title=excluded.title,body=excluded.body,created_at=excluded.created_at
    returning id
  )
  insert into public.hoa_push_jobs(subdivision_id,user_id,source_type,source_id,title,body)
  select post.subdivision_id,v.user_id,'announcement',post.id,left(post.title,150),left(post.body,1000)
  from audience v
  on conflict (source_type,source_id,user_id) do update
    set title=excluded.title,body=excluded.body,created_at=excluded.created_at
    where public.hoa_push_jobs.status='pending';

  update public.hoa_announcements set delivery_queued_at=statement_timestamp() where id=post.id;
  return true;
end;
$$;
revoke all on function lifeledger_internal.hoa_dispatch_community_announcement(uuid) from public, anon, authenticated;

create function lifeledger_internal.hoa_community_announcement_after_save()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform lifeledger_internal.hoa_dispatch_community_announcement(new.id);
  return new;
end;
$$;
revoke all on function lifeledger_internal.hoa_community_announcement_after_save() from public, anon, authenticated;

drop trigger hoa_announcement_push_trigger on public.hoa_announcements;
drop trigger hoa_inbox_announcement_trigger on public.hoa_announcements;
create trigger hoa_community_announcement_after_save
after insert or update of status,published_at,expires_at,archived_at
on public.hoa_announcements
for each row execute function lifeledger_internal.hoa_community_announcement_after_save();

create function lifeledger_internal.hoa_dispatch_due_community_announcements()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  item record;
  dispatched integer := 0;
begin
  for item in
    select a.id from public.hoa_announcements a
    where a.status='published' and a.archived_at is null and a.delivery_queued_at is null
      and a.published_at<=statement_timestamp() and (a.expires_at is null or a.expires_at>statement_timestamp())
    order by a.published_at,a.id limit 100 for update skip locked
  loop
    if lifeledger_internal.hoa_dispatch_community_announcement(item.id) then
      dispatched := dispatched + 1;
    end if;
  end loop;
  return dispatched;
end;
$$;
revoke all on function lifeledger_internal.hoa_dispatch_due_community_announcements() from public, anon, authenticated;

-- The same row policy used by the resident feed also governs old inbox items.
alter policy hoa_notification_inbox_self on public.hoa_notification_inbox
using (
  user_id=(select auth.uid()) and public.hoa_has_role(subdivision_id,array['resident'])
  and (category<>'announcement' or exists (
    select 1 from public.hoa_announcements a
    where a.id=hoa_notification_inbox.source_id and a.subdivision_id=hoa_notification_inbox.subdivision_id
  ))
);

create function public.hoa_community_announcements(
  p_subdivision uuid, p_state text default null, p_category text default null,
  p_search text default null, p_order text default 'newest', p_page integer default 0
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with classified as (
    select a.id,a.title,a.body,a.phase_id,a.published_at,a.expires_at,a.pinned,a.priority,a.category,a.updated_at,
      case when a.status='archived' or a.archived_at is not null then 'archived'
           when a.status='draft' then 'draft'
           when a.published_at>statement_timestamp() then 'scheduled'
           when a.expires_at<=statement_timestamp() then 'expired'
           else 'active' end as state
    from public.hoa_announcements a
    where a.subdivision_id=p_subdivision and public.hoa_has_role(p_subdivision,array['admin','secretary'])
      and (p_category is null or a.category=p_category)
      and (nullif(btrim(p_search),'') is null
        or strpos(lower(a.title||' '||a.body),lower(left(btrim(p_search),120)))>0)
  ), filtered as (
    select * from classified where p_state is null or state=p_state
  ), page as (
    select * from filtered
    order by case when p_order='oldest' then published_at end asc,
             case when p_order='expiry' then expires_at end asc nulls last,
             published_at desc,id desc
    limit 25 offset (greatest(0,least(coalesce(p_page,0),400000))::bigint*25)
  )
  select jsonb_build_object('total',(select count(*) from filtered),
    'rows',coalesce((select jsonb_agg(to_jsonb(q)) from page q),'[]'::jsonb));
$$;
revoke all on function public.hoa_community_announcements(uuid,text,text,text,text,integer) from public, anon, authenticated;
grant execute on function public.hoa_community_announcements(uuid,text,text,text,text,integer) to authenticated;

create function lifeledger_internal.hoa_manage_community_announcement(
  p_subdivision uuid, p_action text, p_id uuid, p_expected timestamptz,
  p_title text, p_body text, p_phase uuid, p_category text, p_priority text,
  p_published_at timestamptz, p_expires_at timestamptz, p_pinned boolean, p_reason text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  previous public.hoa_announcements%rowtype;
  saved public.hoa_announcements%rowtype;
  start_at timestamptz := coalesce(p_published_at,statement_timestamp());
  reason text := nullif(btrim(p_reason),'');
  next_status text;
begin
  if not public.hoa_has_role(p_subdivision,array['admin','secretary']) then
    raise exception 'Authorized HOA staff required';
  end if;
  if p_action is null or p_action not in ('draft','publish','edit','duplicate','archive','restore','pin','extend') then
    raise exception 'Invalid announcement action';
  end if;
  if p_id is not null then
    select * into previous from public.hoa_announcements
    where id=p_id and subdivision_id=p_subdivision for update;
    if not found then raise exception 'Announcement unavailable'; end if;
    if previous.updated_at is distinct from p_expected then
      raise exception 'This announcement changed. Refresh it before saving' using errcode='40001';
    end if;
  elsif p_action not in ('draft','publish') then
    raise exception 'Select an announcement';
  end if;

  if p_action='duplicate' then
    insert into public.hoa_announcements(subdivision_id,phase_id,title,body,published_at,category,priority,author_id,status)
    values(p_subdivision,previous.phase_id,'Copy of '||left(previous.title,142),previous.body,start_at,
      previous.category,previous.priority,auth.uid(),'draft') returning * into saved;
  elsif p_action in ('archive','restore','pin','extend') then
    if p_action in ('archive','restore') and length(coalesce(reason,'')) not between 10 and 2000 then
      raise exception 'Enter a reason of 10 to 2000 characters';
    end if;
    if p_action='restore' and (previous.status<>'archived' or previous.expires_at<=statement_timestamp()) then
      raise exception 'Extend an expired announcement before restoring it';
    end if;
    if p_action='extend' and (p_expires_at is null or p_expires_at<=greatest(previous.published_at,statement_timestamp())
        or (previous.expires_at is not null and p_expires_at<=previous.expires_at)) then
      raise exception 'Choose an expiry after the current expiry and publication time';
    end if;
    if p_action='pin' and previous.status<>'published' then raise exception 'Publish this announcement before pinning'; end if;
    update public.hoa_announcements
    set status=case p_action when 'archive' then 'archived' when 'restore' then 'published' else status end,
        archived_at=case p_action when 'archive' then statement_timestamp() when 'restore' then null else archived_at end,
        expires_at=case when p_action='extend' then p_expires_at else expires_at end,
        pinned=case p_action when 'archive' then false when 'pin' then coalesce(p_pinned,false) else pinned end,
        updated_at=statement_timestamp()
    where id=previous.id returning * into saved;
  else
    if previous.status='archived' then raise exception 'Restore this announcement before editing'; end if;
    if length(btrim(coalesce(p_title,''))) not between 5 and 150
       or length(btrim(coalesce(p_body,''))) not between 5 and 6000 then
      raise exception 'Enter a title of 5 to 150 characters and a message of 5 to 6000 characters';
    end if;
    if p_category is null or p_category not in ('general','maintenance','billing','safety','event')
       or p_priority is null or p_priority not in ('normal','important','urgent') then
      raise exception 'Select a valid category and priority';
    end if;
    if p_phase is not null and not exists (select 1 from public.hoa_phases f where f.id=p_phase and f.subdivision_id=p_subdivision) then
      raise exception 'Select a phase in this subdivision';
    end if;
    if previous.delivery_queued_at is not null and (p_phase is distinct from previous.phase_id or start_at<>previous.published_at) then
      raise exception 'Copy this announcement to send at a different time or to a different audience';
    end if;
    if p_expires_at<=start_at then raise exception 'Expiry must follow publication'; end if;
    next_status := case p_action when 'draft' then 'draft' when 'publish' then 'published' else previous.status end;
    if previous.id is null then
      insert into public.hoa_announcements(subdivision_id,phase_id,title,body,published_at,expires_at,category,priority,author_id,status)
      values(p_subdivision,p_phase,btrim(p_title),btrim(p_body),start_at,p_expires_at,p_category,p_priority,auth.uid(),next_status)
      returning * into saved;
    else
      if previous.delivery_queued_at is not null and next_status='draft' then
        raise exception 'Archive this announcement to withdraw it';
      end if;
      update public.hoa_announcements
      set title=btrim(p_title),body=btrim(p_body),phase_id=p_phase,published_at=start_at,expires_at=p_expires_at,
          category=p_category,priority=p_priority,status=next_status,updated_at=statement_timestamp()
      where id=previous.id returning * into saved;
    end if;
  end if;

  insert into public.hoa_announcement_change_history
    (subdivision_id,announcement_id,actor_id,action,reason,source_announcement_id,phase_id,
     before_status,after_status,before_expires_at,after_expires_at)
  values(p_subdivision,saved.id,auth.uid(),p_action,reason,case when p_action='duplicate' then previous.id end,
    saved.phase_id,previous.status,saved.status,previous.expires_at,saved.expires_at);
  return saved.id;
end;
$$;
revoke all on function lifeledger_internal.hoa_manage_community_announcement(uuid,text,uuid,timestamptz,text,text,uuid,text,text,timestamptz,timestamptz,boolean,text) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_manage_community_announcement(uuid,text,uuid,timestamptz,text,text,uuid,text,text,timestamptz,timestamptz,boolean,text) to authenticated;

create function public.hoa_manage_community_announcement(
  p_subdivision uuid, p_action text, p_id uuid default null, p_expected timestamptz default null,
  p_title text default null, p_body text default null, p_phase uuid default null,
  p_category text default 'general', p_priority text default 'normal',
  p_published_at timestamptz default null, p_expires_at timestamptz default null,
  p_pinned boolean default false, p_reason text default null
) returns uuid language sql security invoker set search_path = '' as $$
  select lifeledger_internal.hoa_manage_community_announcement(p_subdivision,p_action,p_id,p_expected,
    p_title,p_body,p_phase,p_category,p_priority,p_published_at,p_expires_at,p_pinned,p_reason);
$$;
revoke all on function public.hoa_manage_community_announcement(uuid,text,uuid,timestamptz,text,text,uuid,text,text,timestamptz,timestamptz,boolean,text) from public, anon, authenticated;
grant execute on function public.hoa_manage_community_announcement(uuid,text,uuid,timestamptz,text,text,uuid,text,text,timestamptz,timestamptz,boolean,text) to authenticated;

create function public.hoa_archive_community_announcements(p_subdivision uuid, p_ids uuid[], p_reason text)
returns integer language plpgsql security invoker set search_path = '' as $$
declare post record; archived integer:=0;
begin
  if not public.hoa_has_role(p_subdivision,array['admin','secretary']) then raise exception 'Authorized HOA staff required'; end if;
  if coalesce(cardinality(p_ids),0) not between 1 and 25 then raise exception 'Select up to 25 announcements'; end if;
  for post in
    select a.id,a.updated_at from public.hoa_announcements a
    where a.subdivision_id=p_subdivision and a.id=any(p_ids) and a.status<>'archived'
    order by a.id
  loop
    perform public.hoa_manage_community_announcement(p_subdivision,'archive',post.id,post.updated_at,p_reason=>p_reason);
    archived:=archived+1;
  end loop;
  return archived;
end;
$$;
revoke all on function public.hoa_archive_community_announcements(uuid,uuid[],text) from public, anon, authenticated;
grant execute on function public.hoa_archive_community_announcements(uuid,uuid[],text) to authenticated;

CREATE OR REPLACE FUNCTION public.hoa_claim_push_jobs(p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
 if auth.role()<>'service_role' then raise exception 'Service role only'; end if;
 with candidates as (
  select id from public.hoa_push_jobs
  where (status='pending' or (status='sending' and last_attempt_at<now()-interval '15 minutes'))
   and attempts<3
   and (source_type<>'announcement' or exists (
     select 1 from public.hoa_announcements a
     where a.id=hoa_push_jobs.source_id and a.subdivision_id=hoa_push_jobs.subdivision_id
       and a.delivery_queued_at is not null and a.status='published' and a.archived_at is null
       and a.published_at<=statement_timestamp() and (a.expires_at is null or a.expires_at>statement_timestamp())
   ))
  order by created_at for update skip locked limit greatest(1,least(coalesce(p_limit,50),100))
 ), claimed as (
  update public.hoa_push_jobs j set status='sending',attempts=attempts+1,last_attempt_at=now()
  where j.id in (select id from candidates)
  returning j.id,j.user_id,j.title,j.body,j.source_type,j.subdivision_id
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'user_id',user_id,'title',title,'body',body,
    'source_type',source_type,'subdivision_id',subdivision_id)),'[]'::jsonb) into result from claimed;
 return result;
end $function$;

CREATE OR REPLACE FUNCTION public.hoa_push_job_deliverable(p_job uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  j public.hoa_push_jobs%rowtype;
  resident_property uuid;
  resident_phase uuid;
  hoa_local_day date;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required';
  end if;
  select * into j from public.hoa_push_jobs
  where id=p_job and status='sending';
  if j.id is null then return false; end if;

  if j.source_type='shuttle_request' then
    return exists(
      select 1
      from public.hoa_shuttle_requests r
      where r.id=j.source_id
        and r.subdivision_id=j.subdivision_id
        and r.status<>'cancelled'
        and (
          (
            r.resident_id=j.user_id
            and exists(
              select 1 from public.hoa_memberships m
              where m.subdivision_id=r.subdivision_id
                and m.user_id=j.user_id
                and m.role='resident'
                and m.status='active'
            )
          )
          or exists(
            select 1 from public.hoa_memberships g
            where g.subdivision_id=r.subdivision_id
              and g.user_id=j.user_id
              and g.role='guard'
              and g.status='active'
          )
        )
    );
  end if;

  select m.property_id,p.phase_id into resident_property,resident_phase
  from public.hoa_memberships m
  join public.hoa_properties p on p.id=m.property_id and p.subdivision_id=m.subdivision_id
  where m.subdivision_id=j.subdivision_id
    and m.user_id=j.user_id
    and m.role='resident'
    and m.status='active';
  if resident_property is null then return false; end if;

  if (
    j.source_type='announcement'
    and exists(select 1 from public.hoa_notification_preferences p
      where p.user_id=j.user_id and p.subdivision_id=j.subdivision_id and not p.announcement_enabled)
  ) or (
    j.source_type='collection'
    and exists(select 1 from public.hoa_notification_preferences p
      where p.user_id=j.user_id and p.subdivision_id=j.subdivision_id and not p.collection_enabled)
  ) or (
    j.source_type in ('new_due','due_in_3_days','due_today')
    and exists(select 1 from public.hoa_notification_preferences p
      where p.user_id=j.user_id and p.subdivision_id=j.subdivision_id and not p.payment_enabled)
  ) then return false; end if;

  if j.source_type='collection' then
    return exists(select 1 from public.hoa_collection_alerts a
      where a.id=j.source_id and a.subdivision_id=j.subdivision_id
        and a.phase_id=resident_phase and a.created_at>=now()-interval '8 hours');
  elsif j.source_type='announcement' then
    return exists(select 1 from public.hoa_announcements a
      where a.id=j.source_id and a.subdivision_id=j.subdivision_id
        and (a.phase_id is null or a.phase_id=resident_phase)
        and a.status='published' and a.archived_at is null
        and a.published_at<=statement_timestamp() and a.published_at>=now()-interval '7 days'
        and (a.expires_at is null or a.expires_at>statement_timestamp()));
  elsif j.source_type in ('new_due','due_in_3_days','due_today') then
    select (now() at time zone coalesce(s.timezone,'Asia/Manila'))::date into hoa_local_day
    from public.hoa_subdivisions s where s.id=j.subdivision_id;
    return exists(select 1 from public.hoa_charges c
      where c.id=j.source_id and c.subdivision_id=j.subdivision_id
        and c.property_id=resident_property and c.status='unpaid'
        and (
          (j.source_type='new_due' and j.created_at>=now()-interval '7 days')
          or (j.source_type='due_in_3_days' and c.due_date=hoa_local_day+3)
          or (j.source_type='due_today' and c.due_date=hoa_local_day)
        ));
  elsif j.source_type='document_released' then
    return exists(select 1
      from public.hoa_document_requests r
      join public.hoa_issued_documents d on d.request_id=r.id
      where r.id=j.source_id and r.subdivision_id=j.subdivision_id
        and r.resident_id=j.user_id and r.status='released'
        and d.resident_id=j.user_id and d.subdivision_id=j.subdivision_id
        and d.released_at is not null and d.released_at>=now()-interval '7 days');
  end if;
  return false;
end
$function$;
