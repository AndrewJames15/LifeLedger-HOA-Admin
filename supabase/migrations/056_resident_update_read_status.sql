-- Keep read status for announcements even when a resident did not receive a
-- corresponding inbox notification. Existing notification read dates are retained.
create table public.hoa_announcement_reads (
  user_id uuid not null references auth.users(id) on delete cascade,
  announcement_id uuid not null references public.hoa_announcements(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (user_id, announcement_id)
);
create index hoa_announcement_reads_announcement_idx
  on public.hoa_announcement_reads (announcement_id);

alter table public.hoa_announcement_reads enable row level security;
revoke all on public.hoa_announcement_reads from public, anon, authenticated;
grant select on public.hoa_announcement_reads to authenticated;

create policy hoa_announcement_reads_self on public.hoa_announcement_reads
for select to authenticated using (
  user_id = (select auth.uid()) and exists (
    select 1 from public.hoa_announcements a where a.id = hoa_announcement_reads.announcement_id
  )
);

insert into public.hoa_announcement_reads (user_id, announcement_id, read_at)
select i.user_id, a.id, min(i.read_at)
from public.hoa_notification_inbox i
join public.hoa_announcements a
  on a.id = i.source_id and a.subdivision_id = i.subdivision_id
join auth.users u on u.id = i.user_id
where i.category = 'announcement' and i.read_at is not null
group by i.user_id, a.id;

create function lifeledger_internal.hoa_mark_resident_updates_read(
  p_subdivision uuid,
  p_notification uuid,
  p_announcement uuid
) returns void
language plpgsql security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  read_time timestamptz := statement_timestamp();
  announcement_id_to_mark uuid := p_announcement;
  mark_all boolean := p_notification is null and p_announcement is null;
  visible_count bigint;
begin
  if v_user_id is null
    or not coalesce(public.hoa_has_role(p_subdivision, array['resident']::text[]), false)
  then
    raise exception 'An active resident membership is required';
  end if;

  if p_notification is not null and p_announcement is not null then
    raise exception 'Choose one update at a time';
  end if;

  if p_notification is not null then
    select case when i.category = 'announcement' then i.source_id end
      into announcement_id_to_mark
    from public.hoa_notification_inbox i
    where i.id = p_notification and i.user_id = v_user_id and i.subdivision_id = p_subdivision;

    if not found then
      raise exception 'Notification not available';
    end if;
  end if;

  if mark_all or announcement_id_to_mark is not null then
    with visible as materialized (
      select a.id from public.hoa_announcements a
      where a.subdivision_id = p_subdivision
        and (mark_all or a.id = announcement_id_to_mark)
        and a.status = 'published' and a.archived_at is null
        and a.published_at <= read_time
        and (a.expires_at is null or a.expires_at > read_time)
        and (a.phase_id is null
             or lifeledger_internal.hoa_resident_in_announcement_phase(a.subdivision_id, a.phase_id))
    ), marked as (
      insert into public.hoa_announcement_reads (user_id, announcement_id, read_at)
      select v_user_id, v.id, read_time from visible v order by v.id
      on conflict (user_id, announcement_id) do nothing
    )
    select count(*) into visible_count from visible;

    if p_announcement is not null and visible_count = 0 then
      raise exception 'Announcement not available';
    end if;
  end if;

  update public.hoa_notification_inbox i set read_at = read_time
  where i.user_id = v_user_id and i.subdivision_id = p_subdivision and i.read_at is null
    and (
      mark_all or i.id = p_notification
      or (i.category = 'announcement' and i.source_id = announcement_id_to_mark
          and coalesce(visible_count, 0) > 0)
    );
end
$function$;

create function public.hoa_mark_resident_updates_read(
  p_subdivision uuid,
  p_notification uuid default null,
  p_announcement uuid default null
) returns void
language sql security invoker
set search_path = ''
as $function$
  select lifeledger_internal.hoa_mark_resident_updates_read(p_subdivision, p_notification, p_announcement);
$function$;

revoke all on function lifeledger_internal.hoa_mark_resident_updates_read(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.hoa_mark_resident_updates_read(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function lifeledger_internal.hoa_mark_resident_updates_read(uuid, uuid, uuid) to authenticated;
grant execute on function public.hoa_mark_resident_updates_read(uuid, uuid, uuid) to authenticated;

-- Rollback (removes only announcement read markers introduced by this migration):
-- drop function public.hoa_mark_resident_updates_read(uuid, uuid, uuid);
-- drop function lifeledger_internal.hoa_mark_resident_updates_read(uuid, uuid, uuid);
-- drop table public.hoa_announcement_reads;
