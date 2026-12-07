-- Keep the lifecycle actions recorded by both the original and Community RPCs.
-- Pin and Unpin both record the pin action with the RPC's p_pinned flag.
alter table public.hoa_announcement_change_history
  drop constraint if exists hoa_announcement_change_history_action_check;
alter table public.hoa_announcement_change_history
  add constraint hoa_announcement_change_history_action_check check (
    action in ('create','repost','archive','restore','extend','auto_archive',
               'draft','publish','edit','duplicate','pin')
  );

alter table public.hoa_contacts enable row level security;
revoke all on public.hoa_contacts from public,anon,authenticated;
grant select,insert,update,delete on public.hoa_contacts to authenticated;

drop policy if exists hoa_contacts_read on public.hoa_contacts;
create policy hoa_contacts_read on public.hoa_contacts for select to authenticated using (
  public.hoa_has_role(subdivision_id,array['admin','secretary'])
  or (active and public.hoa_has_role(subdivision_id,array['resident','guard']))
);
drop policy if exists hoa_contacts_admin_insert on public.hoa_contacts;
create policy hoa_contacts_admin_insert on public.hoa_contacts for insert to authenticated
with check (public.hoa_has_role(subdivision_id,array['admin']));
drop policy if exists hoa_contacts_admin_update on public.hoa_contacts;
create policy hoa_contacts_admin_update on public.hoa_contacts for update to authenticated
using (public.hoa_has_role(subdivision_id,array['admin']))
with check (public.hoa_has_role(subdivision_id,array['admin']));
drop policy if exists hoa_contacts_admin_delete on public.hoa_contacts;
create policy hoa_contacts_admin_delete on public.hoa_contacts for delete to authenticated
using (public.hoa_has_role(subdivision_id,array['admin']));
