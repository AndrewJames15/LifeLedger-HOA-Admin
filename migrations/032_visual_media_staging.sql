-- LifeLedger visual media. REVIEW AND APPLY IN STAGING FIRST.
-- Requires a file-scanning/quarantine pipeline before unrestricted production uploads.
create table if not exists public.hoa_visual_assets (
 id uuid primary key default gen_random_uuid(),
 subdivision_id uuid not null,
 target_type text not null check (target_type in ('announcement','facility')),
 target_id uuid not null,
 object_path text not null unique,
 caption text not null default '' check (char_length(caption)<=500),
 uploaded_by uuid not null default auth.uid(),
 scan_status text not null default 'pending' check(scan_status in ('pending','clean','rejected')),
 scanned_at timestamptz,
 created_at timestamptz not null default now()
);
-- Existing staging schema may predate the scan state fields.
alter table public.hoa_visual_assets
 add column if not exists scan_status text not null default 'pending'
 check(scan_status in ('pending','clean','rejected'));
alter table public.hoa_visual_assets add column if not exists scanned_at timestamptz;
create index if not exists hoa_visual_assets_target_idx
 on public.hoa_visual_assets(subdivision_id,target_type,target_id,created_at);
alter table public.hoa_visual_assets enable row level security;
revoke all on public.hoa_visual_assets from anon;
grant select,insert on public.hoa_visual_assets to authenticated;
-- Explicitly prevent clients from forging a scanner-approved state.
revoke insert on public.hoa_visual_assets from authenticated;
grant insert (subdivision_id,target_type,target_id,object_path,caption,uploaded_by)
 on public.hoa_visual_assets to authenticated;
-- Only trusted service-role scanning infrastructure may set scan_status='clean'.

create or replace function public.hoa_visual_media_authorized(p_subdivision uuid, p_staff boolean default false)
returns boolean language sql stable security definer set search_path='' as $$
 select exists (
  select 1 from public.hoa_memberships m
  where m.subdivision_id=p_subdivision and m.user_id=(select auth.uid())
    and m.status='active'
    and (case when p_staff then m.role in ('admin','secretary')
         else m.role in ('admin','secretary','resident') end)
 );
$$;
revoke all on function public.hoa_visual_media_authorized(uuid,boolean) from public,anon;
grant execute on function public.hoa_visual_media_authorized(uuid,boolean) to authenticated;

create or replace function public.hoa_visual_media_target_valid(p_subdivision uuid,p_kind text,p_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select case
 when p_kind='announcement' then exists(
   select 1 from public.hoa_announcements a where a.id=p_id and a.subdivision_id=p_subdivision
 )
 when p_kind='facility' then exists(
   select 1 from public.hoa_facilities f where f.id=p_id and f.subdivision_id=p_subdivision
 )
 else false end;
$$;
revoke all on function public.hoa_visual_media_target_valid(uuid,text,uuid) from public,anon;
grant execute on function public.hoa_visual_media_target_valid(uuid,text,uuid) to authenticated;

drop policy if exists hoa_visual_assets_read on public.hoa_visual_assets;
create policy hoa_visual_assets_read on public.hoa_visual_assets for select to authenticated
using (
 public.hoa_visual_media_target_valid(subdivision_id,target_type,target_id)
 and (
  (scan_status='clean' and public.hoa_visual_media_authorized(subdivision_id,false))
  or public.hoa_visual_media_authorized(subdivision_id,true)
 )
);
drop policy if exists hoa_visual_assets_write on public.hoa_visual_assets;
create policy hoa_visual_assets_write on public.hoa_visual_assets for insert to authenticated
with check (
 public.hoa_visual_media_authorized(subdivision_id,true)
 and uploaded_by=(select auth.uid())
 and public.hoa_visual_media_target_valid(subdivision_id,target_type,target_id)
 and object_path like subdivision_id::text||'/'||target_type||'/'||target_id::text||'/%'
);
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values ('hoa-visual-assets','hoa-visual-assets',false,26214400,ARRAY['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false,file_size_limit=26214400,
allowed_mime_types=ARRAY['image/jpeg','image/png','image/webp'];

-- Storage reads are restricted to media rows that the database explicitly recognizes.
-- UUID casting is performed against trusted table values, never on arbitrary object paths.
drop policy if exists hoa_visual_assets_storage_read on storage.objects;
create policy hoa_visual_assets_storage_read on storage.objects for select to authenticated
using (bucket_id='hoa-visual-assets' and exists (
 select 1 from public.hoa_visual_assets m
 where m.object_path = name and m.scan_status='clean'
   and public.hoa_visual_media_authorized(m.subdivision_id,false)
   and public.hoa_visual_media_target_valid(m.subdivision_id,m.target_type,m.target_id)
));
-- A database association must be added promptly after uploading; until then the
-- object is unreadable to residents. The uploader needs insert-only access.
drop policy if exists hoa_visual_assets_storage_upload on storage.objects;
create policy hoa_visual_assets_storage_upload on storage.objects for insert to authenticated
with check (bucket_id='hoa-visual-assets'
 and exists (
 select 1 from public.hoa_memberships m
 where m.status='active' and m.role in ('admin','secretary')
   and m.user_id=(select auth.uid())
   and name like m.subdivision_id::text||'/%'
 )
 and split_part(name,'/',2) in ('announcement','facility')
 and split_part(name,'/',3) <> ''
 and split_part(name,'/',4) <> ''
);
-- The private bucket intentionally blocks browser reads of pending/rejected objects.
-- A privileged scanner should download the object through service-role credentials,
-- decode and re-encode it, strip metadata, validate pixel/dimension limits,
-- quarantine malicious content, then update scan_status,scanned_at using service_role.
-- Never expose service-role credentials in web/mobile apps.
-- No storage delete policy is granted to browser clients. Failed inserts leave
-- orphans for privileged scheduled cleanup, not client-side deletion.

-- Do not add client-side delete policies: remove/replace through audited RPCs only.
-- Files must be scanned server-side before being exposed; a SQL MIME allowlist
-- does not protect against malicious payloads or decompression bombs.
