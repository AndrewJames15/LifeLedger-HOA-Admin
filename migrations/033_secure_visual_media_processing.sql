
-- LifeLedger Migration 033
-- Secure visual media processing infrastructure
-- STAGING ONLY
--
-- This migration creates tracking and audit tables.
-- It does NOT scan files, approve images, or enable uploads.
-- Apply only after Migration 032 has been verified.

begin;

-- 1. Scanner job tracking
create table if not exists public.hoa_visual_scan_jobs (
    id uuid primary key default gen_random_uuid(),

    asset_id uuid not null
        references public.hoa_visual_assets(id)
        on delete restrict,

    attempt integer not null default 1
        check (attempt > 0),

    status text not null default 'queued'
        check (
            status in (
                'queued',
                'processing',
                'completed',
                'rejected',
                'failed'
            )
        ),

    worker_id text,
    lease_expires_at timestamptz,

    scanner_engine text,
    processed_sha256 text
        check (
            processed_sha256 is null
            or processed_sha256 ~ '^[0-9a-f]{64}$'
        ),

    processed_size_bytes bigint
        check (
            processed_size_bytes is null
            or processed_size_bytes between 1 and 26214400
        ),

    error_code text,

    created_at timestamptz not null default now(),
    started_at timestamptz,
    finished_at timestamptz,

    unique (asset_id, attempt)
);

create index if not exists
    hoa_visual_scan_jobs_status_idx
on public.hoa_visual_scan_jobs(status, created_at);

create index if not exists
    hoa_visual_scan_jobs_asset_idx
on public.hoa_visual_scan_jobs(asset_id);

-- Prevent two simultaneously active jobs for the same asset.
create unique index if not exists
    hoa_visual_scan_jobs_one_active_idx
on public.hoa_visual_scan_jobs(asset_id)
where status in ('queued', 'processing');

-- 2. Private scanner audit trail
create table if not exists public.hoa_visual_scan_events (
    id uuid primary key default gen_random_uuid(),

    asset_id uuid not null
        references public.hoa_visual_assets(id)
        on delete restrict,

    job_id uuid
        references public.hoa_visual_scan_jobs(id)
        on delete restrict,

    event_type text not null
        check (
            event_type in (
                'queued',
                'started',
                'validation_failed',
                'malware_detected',
                'sanitized',
                'approved',
                'rejected',
                'processing_failed',
                'retry_scheduled'
            )
        ),

    worker_id text,
    details jsonb not null default '{}'::jsonb,

    created_at timestamptz not null default now()
);

create index if not exists
    hoa_visual_scan_events_asset_idx
on public.hoa_visual_scan_events(asset_id, created_at desc);

-- 3. Enable RLS
alter table public.hoa_visual_scan_jobs
    enable row level security;

alter table public.hoa_visual_scan_events
    enable row level security;

-- 4. No browser/mobile access to scanner internals
revoke all on public.hoa_visual_scan_jobs
    from public, anon, authenticated;

revoke all on public.hoa_visual_scan_events
    from public, anon, authenticated;

-- Trusted Supabase service-role processes only.
grant select, insert, update
    on public.hoa_visual_scan_jobs
    to service_role;

grant select, insert
    on public.hoa_visual_scan_events
    to service_role;

-- 5. Make the audit event table append-only.
create or replace function
    public.hoa_reject_visual_scan_event_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    raise exception
        'Visual scan audit events cannot be updated or deleted';
end;
$$;

revoke all on function
    public.hoa_reject_visual_scan_event_mutation()
from public, anon, authenticated;

drop trigger if exists
    hoa_visual_scan_events_immutable
on public.hoa_visual_scan_events;

create trigger hoa_visual_scan_events_immutable
before update or delete
on public.hoa_visual_scan_events
for each row
execute function
    public.hoa_reject_visual_scan_event_mutation();

commit;
