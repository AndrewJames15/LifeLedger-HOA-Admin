-- Migration 053: allow the existing push worker to validate shuttle jobs.
create or replace function public.hoa_push_job_deliverable(p_job uuid)
returns boolean language plpgsql stable security definer set search_path to '' as $function$
declare j public.hoa_push_jobs%rowtype; resident_property uuid; resident_phase uuid; hoa_local_day date;
begin
  if auth.role()<>'service_role' then raise exception 'Service role required'; end if;
  select * into j from public.hoa_push_jobs where id=p_job and status='sending';
  if j.id is null then return false; end if;
  if j.source_type='shuttle_request' then
    return exists(select 1 from public.hoa_shuttle_requests r
      where r.id=j.source_id and r.subdivision_id=j.subdivision_id and r.status<>'cancelled'
        and ((r.resident_id=j.user_id and exists(select 1 from public.hoa_memberships m where m.subdivision_id=r.subdivision_id and m.user_id=j.user_id and m.role='resident' and m.status='active'))
          or exists(select 1 from public.hoa_memberships g where g.subdivision_id=r.subdivision_id and g.user_id=j.user_id and g.role='guard' and g.status='active')));
  end if;
  select m.property_id,p.phase_id into resident_property,resident_phase
  from public.hoa_memberships m join public.hoa_properties p on p.id=m.property_id and p.subdivision_id=m.subdivision_id
  where m.subdivision_id=j.subdivision_id and m.user_id=j.user_id and m.role='resident' and m.status='active';
  if resident_property is null then return false; end if;
  if (j.source_type='announcement' and exists(select 1 from public.hoa_notification_preferences p where p.user_id=j.user_id and p.subdivision_id=j.subdivision_id and not p.announcement_enabled))
     or (j.source_type='collection' and exists(select 1 from public.hoa_notification_preferences p where p.user_id=j.user_id and p.subdivision_id=j.subdivision_id and not p.collection_enabled))
     or (j.source_type in ('new_due','due_in_3_days','due_today') and exists(select 1 from public.hoa_notification_preferences p where p.user_id=j.user_id and p.subdivision_id=j.subdivision_id and not p.payment_enabled))
  then return false; end if;
  if j.source_type='collection' then
    return exists(select 1 from public.hoa_collection_alerts a where a.id=j.source_id and a.subdivision_id=j.subdivision_id and a.phase_id=resident_phase and a.created_at>=now()-interval '8 hours');
  elsif j.source_type='announcement' then
    return exists(select 1 from public.hoa_announcements a where a.id=j.source_id and a.subdivision_id=j.subdivision_id and (a.phase_id is null or a.phase_id=resident_phase) and a.published_at>=now()-interval '7 days');
  elsif j.source_type in ('new_due','due_in_3_days','due_today') then
    select (now() at time zone coalesce(s.timezone,'Asia/Manila'))::date into hoa_local_day from public.hoa_subdivisions s where s.id=j.subdivision_id;
    return exists(select 1 from public.hoa_charges c where c.id=j.source_id and c.subdivision_id=j.subdivision_id and c.property_id=resident_property and c.status='unpaid'
      and ((j.source_type='new_due' and j.created_at>=now()-interval '7 days') or (j.source_type='due_in_3_days' and c.due_date=hoa_local_day+3) or (j.source_type='due_today' and c.due_date=hoa_local_day)));
  elsif j.source_type='document_released' then
    return exists(select 1 from public.hoa_document_requests r join public.hoa_issued_documents d on d.request_id=r.id
      where r.id=j.source_id and r.subdivision_id=j.subdivision_id and r.resident_id=j.user_id and r.status='released'
        and d.resident_id=j.user_id and d.subdivision_id=j.subdivision_id and d.released_at is not null and d.released_at>=now()-interval '7 days');
  end if;
  return false;
end
$function$;