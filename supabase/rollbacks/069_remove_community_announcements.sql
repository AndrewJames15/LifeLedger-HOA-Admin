drop function if exists public.hoa_archive_community_announcements(uuid,uuid[],text);
drop function if exists public.hoa_manage_community_announcement(uuid,text,uuid,timestamptz,text,text,uuid,text,text,timestamptz,timestamptz,boolean,text);
drop function if exists lifeledger_internal.hoa_manage_community_announcement(uuid,text,uuid,timestamptz,text,text,uuid,text,text,timestamptz,timestamptz,boolean,text);
drop function if exists public.hoa_community_announcements(uuid,text,text,text,text,integer);
alter policy hoa_notification_inbox_self on public.hoa_notification_inbox
using (user_id=(select auth.uid()) and public.hoa_has_role(subdivision_id,array['resident']));
drop trigger if exists hoa_community_announcement_after_save on public.hoa_announcements;
create trigger hoa_announcement_push_trigger after insert on public.hoa_announcements
for each row execute function public.hoa_queue_announcement_push();
create trigger hoa_inbox_announcement_trigger after insert on public.hoa_announcements
for each row execute function public.hoa_inbox_announcement();
drop function if exists lifeledger_internal.hoa_community_announcement_after_save();
drop function if exists lifeledger_internal.hoa_dispatch_due_community_announcements();
drop function if exists lifeledger_internal.hoa_dispatch_community_announcement(uuid);
drop index if exists public.hoa_announcements_delivery_pending_idx;
-- Preserve category and delivery timestamps for already published records.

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
        and a.published_at>=now()-interval '7 days');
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
