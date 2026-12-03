-- Migration 052: Admin-managed contacts and resident tricycle requests.
-- Existing financial, membership, property, visitor, ledger and receipt data is preserved.

create table if not exists public.hoa_contacts (
  id uuid primary key default gen_random_uuid(),
  subdivision_id uuid not null references public.hoa_subdivisions(id) on delete cascade,
  name text not null,
  category text not null default 'Emergency',
  phone_number text not null,
  sort_order integer not null default 0,
  active boolean not null default true,
  created_by uuid references auth.users(id),
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hoa_contacts_name_length check (length(btrim(name)) between 2 and 120),
  constraint hoa_contacts_category_length check (length(btrim(category)) between 2 and 80),
  constraint hoa_contacts_phone_length check (length(btrim(phone_number)) between 3 and 40),
  constraint hoa_contacts_sort_order_check check (sort_order >= 0)
);
drop trigger if exists hoa_contacts_updated_at on public.hoa_contacts;
create trigger hoa_contacts_updated_at before update on public.hoa_contacts for each row execute function public.set_updated_at();
alter table public.hoa_contacts enable row level security;
drop policy if exists hoa_contacts_read on public.hoa_contacts;
create policy hoa_contacts_read on public.hoa_contacts for select to authenticated using (
  hoa_has_role(subdivision_id,array['admin','secretary'])
  or (active and hoa_has_role(subdivision_id,array['resident','guard']))
);
drop policy if exists hoa_contacts_admin_insert on public.hoa_contacts;
create policy hoa_contacts_admin_insert on public.hoa_contacts for insert to authenticated with check (hoa_has_role(subdivision_id,array['admin']));
drop policy if exists hoa_contacts_admin_update on public.hoa_contacts;
create policy hoa_contacts_admin_update on public.hoa_contacts for update to authenticated using (hoa_has_role(subdivision_id,array['admin'])) with check (hoa_has_role(subdivision_id,array['admin']));
drop policy if exists hoa_contacts_admin_delete on public.hoa_contacts;
create policy hoa_contacts_admin_delete on public.hoa_contacts for delete to authenticated using (hoa_has_role(subdivision_id,array['admin']));
create index if not exists hoa_contacts_subdivision_order_idx on public.hoa_contacts(subdivision_id,active,sort_order,name);

create table if not exists public.hoa_shuttle_requests (
  id uuid primary key default gen_random_uuid(),
  subdivision_id uuid not null references public.hoa_subdivisions(id) on delete cascade,
  resident_id uuid not null references auth.users(id) on delete cascade,
  membership_id uuid not null,
  property_id uuid not null,
  resident_name text not null,
  resident_address text not null,
  resident_phone text,
  pickup_lat numeric(9,6) not null,
  pickup_lng numeric(9,6) not null,
  pickup_address text not null,
  pickup_accuracy integer,
  status text not null default 'pending',
  requested_at timestamptz not null default now(),
  driver_notified_at timestamptz,
  driver_on_way_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancelled_reason text,
  pickup_qr_issued_at timestamptz,
  pickup_qr_issued_by uuid references auth.users(id),
  pickup_qr_expires_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint hoa_shuttle_membership_scope_fk foreign key (membership_id,subdivision_id) references public.hoa_memberships(id,subdivision_id),
  constraint hoa_shuttle_property_scope_fk foreign key (property_id,subdivision_id) references public.hoa_properties(id,subdivision_id),
  constraint hoa_shuttle_status_check check (status in ('pending','driver_notified','driver_on_way','completed','cancelled')),
  constraint hoa_shuttle_lat_check check (pickup_lat between -90 and 90),
  constraint hoa_shuttle_lng_check check (pickup_lng between -180 and 180),
  constraint hoa_shuttle_address_length check (length(btrim(pickup_address)) between 2 and 300),
  constraint hoa_shuttle_accuracy_check check (pickup_accuracy is null or pickup_accuracy between 0 and 10000)
);
drop trigger if exists hoa_shuttle_requests_updated_at on public.hoa_shuttle_requests;
create trigger hoa_shuttle_requests_updated_at before update on public.hoa_shuttle_requests for each row execute function public.set_updated_at();
create unique index if not exists hoa_shuttle_one_active_per_resident on public.hoa_shuttle_requests(subdivision_id,resident_id) where status in ('pending','driver_notified','driver_on_way');
create index if not exists hoa_shuttle_requests_guard_queue_idx on public.hoa_shuttle_requests(subdivision_id,status,requested_at desc);
alter table public.hoa_shuttle_requests enable row level security;
drop policy if exists hoa_shuttle_requests_read on public.hoa_shuttle_requests;
create policy hoa_shuttle_requests_read on public.hoa_shuttle_requests for select to authenticated using (
  (resident_id=auth.uid() and hoa_has_role(subdivision_id,array['resident']))
  or hoa_has_role(subdivision_id,array['admin','secretary','guard'])
);

alter table public.hoa_notification_inbox drop constraint if exists hoa_notification_inbox_category_check;
alter table public.hoa_notification_inbox add constraint hoa_notification_inbox_category_check check (
  category=any(array['announcement','collection','payment','document','service','booking','election','visitor','delivery','shuttle'])
);
drop policy if exists hoa_shuttle_notification_self on public.hoa_notification_inbox;
create policy hoa_shuttle_notification_self on public.hoa_notification_inbox for select to authenticated using (
  category='shuttle' and user_id=auth.uid() and hoa_has_role(subdivision_id,array['resident','guard','admin','secretary'])
);

alter table public.hoa_push_jobs drop constraint if exists hoa_push_jobs_source_type_check;
alter table public.hoa_push_jobs add constraint hoa_push_jobs_source_type_check check (
  source_type=any(array['collection','announcement','new_due','due_in_3_days','due_today','document_released','shuttle_request'])
);

create or replace function public.hoa_register_push_token(p_token text,p_platform text default 'unknown')
returns void language plpgsql security definer set search_path to '' as $function$
begin
  if auth.uid() is null or not exists(select 1 from public.hoa_memberships where user_id=auth.uid() and status='active' and role in ('resident','guard'))
  then raise exception 'Active resident or guard membership required to register HOA notifications'; end if;
  if p_token is null or p_token !~ '^(ExpoPushToken|ExponentPushToken)\[[A-Za-z0-9_-]+\]$' or length(p_token)>255 or p_platform not in ('ios','android','unknown')
  then raise exception 'Invalid Expo push token'; end if;
  insert into public.hoa_push_tokens(user_id,token,platform) values(auth.uid(),p_token,p_platform)
  on conflict(token) do update set user_id=excluded.user_id,platform=excluded.platform,last_seen_at=now();
end
$function$;

create or replace function public.hoa_create_shuttle_request(p_membership uuid,p_pickup_lat numeric,p_pickup_lng numeric,p_pickup_address text,p_pickup_accuracy integer default null)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare m record; r public.hoa_shuttle_requests%rowtype; address_snapshot text; guard_user uuid;
begin
  select m.id,m.subdivision_id,m.user_id,m.property_id,m.role,m.status,m.full_name,m.phone,p.block,p.lot,p.archived_at into m
  from public.hoa_memberships m join public.hoa_properties p on p.id=m.property_id and p.subdivision_id=m.subdivision_id where m.id=p_membership;
  if m.id is null or m.user_id<>auth.uid() or m.role<>'resident' or m.status<>'active' or m.property_id is null or m.archived_at is not null
  then raise exception 'Verified resident membership required'; end if;
  if p_pickup_lat is null or p_pickup_lng is null or p_pickup_lat not between -90 and 90 or p_pickup_lng not between -180 and 180
     or length(btrim(coalesce(p_pickup_address,''))) not between 2 and 300
     or (p_pickup_accuracy is not null and (p_pickup_accuracy<0 or p_pickup_accuracy>10000))
  then raise exception 'Provide a valid pickup location'; end if;
  if exists(select 1 from public.hoa_shuttle_requests where subdivision_id=m.subdivision_id and resident_id=auth.uid() and status in ('pending','driver_notified','driver_on_way'))
  then raise exception 'You already have an active tricycle request'; end if;
  address_snapshot:='Block '||coalesce(m.block,'—')||', Lot '||coalesce(m.lot,'—');
  begin
    insert into public.hoa_shuttle_requests(subdivision_id,resident_id,membership_id,property_id,resident_name,resident_address,resident_phone,pickup_lat,pickup_lng,pickup_address,pickup_accuracy)
    values(m.subdivision_id,auth.uid(),m.id,m.property_id,left(coalesce(nullif(btrim(m.full_name),''),'Resident'),120),left(address_snapshot,300),nullif(left(btrim(coalesce(m.phone,'')),40),''),p_pickup_lat,p_pickup_lng,left(btrim(p_pickup_address),300),p_pickup_accuracy)
    returning * into r;
  exception when unique_violation then raise exception 'You already have an active tricycle request'; end;
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id) values(r.subdivision_id,auth.uid(),'shuttle_request_submitted',r.id);
  for guard_user in select m.user_id from public.hoa_memberships m where m.subdivision_id=r.subdivision_id and m.role='guard' and m.status='active'
  loop
    insert into public.hoa_notification_inbox(subdivision_id,user_id,category,source_id,title,body) values(r.subdivision_id,guard_user,'shuttle',r.id,'New tricycle request',left(r.resident_name||' requested a tricycle from '||r.pickup_address,1000)) on conflict(category,source_id,user_id) do nothing;
    insert into public.hoa_push_jobs(subdivision_id,user_id,source_type,source_id,title,body) values(r.subdivision_id,guard_user,'shuttle_request',r.id,'New tricycle request',left(r.resident_name||' requested a tricycle from '||r.pickup_address,1000)) on conflict(source_type,source_id,user_id) do nothing;
  end loop;
  return jsonb_build_object('id',r.id,'status',r.status,'requested_at',r.requested_at);
end
$function$;

create or replace function public.hoa_update_shuttle_request_status(p_request uuid,p_status text,p_reason text default null)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare r public.hoa_shuttle_requests%rowtype; is_resident boolean; is_staff boolean; body_text text;
begin
  select * into r from public.hoa_shuttle_requests where id=p_request for update;
  if r.id is null then raise exception 'Shuttle request not found'; end if;
  is_resident:=r.resident_id=auth.uid() and public.hoa_has_role(r.subdivision_id,array['resident']);
  is_staff:=public.hoa_has_role(r.subdivision_id,array['admin','secretary','guard']);
  if not is_resident and not is_staff then raise exception 'Not authorized'; end if;
  if p_status not in ('driver_notified','driver_on_way','completed','cancelled') then raise exception 'Invalid shuttle status'; end if;
  if p_status='cancelled' and length(btrim(coalesce(p_reason,'')))<3 then raise exception 'Cancellation reason is required'; end if;
  if is_resident and p_status<>'cancelled' then raise exception 'Residents can only cancel their own active request'; end if;
  if r.status='pending' and p_status not in ('driver_notified','cancelled') then raise exception 'The request must be notified to drivers first';
  elsif r.status='driver_notified' and p_status not in ('driver_on_way','cancelled') then raise exception 'The request must be accepted before it is on the way';
  elsif r.status='driver_on_way' and p_status not in ('completed','cancelled') then raise exception 'The request is already on the way';
  elsif r.status in ('completed','cancelled') then raise exception 'This request is already closed'; end if;
  update public.hoa_shuttle_requests set status=p_status,
    driver_notified_at=case when p_status='driver_notified' then now() else driver_notified_at end,
    driver_on_way_at=case when p_status='driver_on_way' then now() else driver_on_way_at end,
    completed_at=case when p_status='completed' then now() else completed_at end,
    cancelled_at=case when p_status='cancelled' then now() else cancelled_at end,
    cancelled_reason=case when p_status='cancelled' then left(btrim(p_reason),300) else cancelled_reason end
    where id=r.id returning * into r;
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id) values(r.subdivision_id,auth.uid(),'shuttle_request_'||p_status,r.id);
  body_text:=case p_status when 'driver_notified' then 'The guard notified available tricycle drivers.' when 'driver_on_way' then 'A tricycle driver is on the way to your pickup location.' when 'completed' then 'Your tricycle request was marked completed.' else 'Your tricycle request was cancelled.' end;
  insert into public.hoa_notification_inbox(subdivision_id,user_id,category,source_id,title,body) values(r.subdivision_id,r.resident_id,'shuttle',r.id,'Tricycle request updated',body_text)
    on conflict(category,source_id,user_id) do update set body=excluded.body,created_at=now(),read_at=null;
  insert into public.hoa_push_jobs(subdivision_id,user_id,source_type,source_id,title,body) values(r.subdivision_id,r.resident_id,'shuttle_request',r.id,'Tricycle request updated',body_text)
    on conflict(source_type,source_id,user_id) do update set status='pending',attempts=0,last_error=null,delivered_at=null;
  return jsonb_build_object('id',r.id,'status',r.status,'updated_at',r.updated_at);
end
$function$;

create or replace function public.hoa_issue_shuttle_pickup_qr(p_request uuid)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare r public.hoa_shuttle_requests%rowtype; expires_at timestamptz; map_url text;
begin
  select * into r from public.hoa_shuttle_requests where id=p_request for update;
  if r.id is null or not public.hoa_has_role(r.subdivision_id,array['admin','secretary','guard']) then raise exception 'Guard or administrator access required'; end if;
  if r.status not in ('driver_notified','driver_on_way') then raise exception 'Notify a driver before generating the pickup QR'; end if;
  expires_at:=now()+interval '6 hours';
  map_url:='https://www.google.com/maps/search/?api=1&query='||trim(to_char(r.pickup_lat,'FM999999990.000000'))||','||trim(to_char(r.pickup_lng,'FM999999990.000000'));
  update public.hoa_shuttle_requests set status='driver_on_way',driver_on_way_at=coalesce(driver_on_way_at,now()),pickup_qr_issued_at=now(),pickup_qr_issued_by=auth.uid(),pickup_qr_expires_at=expires_at where id=r.id returning * into r;
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id) values(r.subdivision_id,auth.uid(),'shuttle_pickup_qr_issued',r.id);
  insert into public.hoa_notification_inbox(subdivision_id,user_id,category,source_id,title,body) values(r.subdivision_id,r.resident_id,'shuttle',r.id,'Tricycle driver notified','The guard sent your pickup location to the available tricycle driver.')
    on conflict(category,source_id,user_id) do update set body=excluded.body,created_at=now(),read_at=null;
  insert into public.hoa_push_jobs(subdivision_id,user_id,source_type,source_id,title,body) values(r.subdivision_id,r.resident_id,'shuttle_request',r.id,'Tricycle driver notified','The guard sent your pickup location to the available tricycle driver.')
    on conflict(source_type,source_id,user_id) do update set status='pending',attempts=0,last_error=null,delivered_at=null;
  return jsonb_build_object('id',r.id,'status',r.status,'map_url',map_url,'expires_at',expires_at,'pickup_address',r.pickup_address,'pickup_lat',r.pickup_lat,'pickup_lng',r.pickup_lng);
end
$function$;

do $block$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='hoa_contacts') then execute 'alter publication supabase_realtime add table public.hoa_contacts'; end if;
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='hoa_shuttle_requests') then execute 'alter publication supabase_realtime add table public.hoa_shuttle_requests'; end if;
  end if;
end
$block$;