-- MODULE 16 | READ ONLY — PROPERTY PHOTO BACKEND READINESS
-- Run only against the intended STAGING Supabase project.
-- No DDL, DML, RPC execution, policy changes or file downloads are performed.
-- A frontend preview or signed URL is NOT evidence that a file passed a
-- server-side malware scan or that it is safe to share with residents.

-- A. Properties and private attachment catalog.
SELECT t.table_name, t.column_name,t.data_type,t.is_nullable
FROM information_schema.columns t
WHERE t.table_schema='public'
  AND t.table_name IN('hoa_properties','hoa_private_attachments')
ORDER BY t.table_name,t.ordinal_position;

-- B. Private evidence bucket state.
SELECT id,name,public,file_size_limit,allowed_mime_types
FROM storage.buckets
WHERE id='hoa-private';

-- C. Scoped current attachment counts (no personal data or object paths).
SELECT kind,COUNT(*) AS attachments
FROM public.hoa_private_attachments
WHERE subdivision_id='23f1d72e-9639-4a8a-b781-f296423c641c'::uuid
GROUP BY kind ORDER BY kind;

-- D. Existing private evidence RLS policies.
SELECT tablename,policyname,roles,cmd,qual,with_check
FROM pg_policies
WHERE schemaname='public'
  AND tablename IN('hoa_private_attachments','hoa_properties','hoa_memberships')
ORDER BY tablename,policyname;

-- E. Existing file-storage RLS policies.
SELECT tablename,policyname,roles,cmd,qual,with_check
FROM pg_policies
WHERE schemaname='storage' AND tablename='objects'
ORDER BY policyname;

-- F. Determine whether an auditable property-photo upload/scanning RPC exists
-- before proposing a new write path.
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS function_arguments,
       p.prosecdef AS security_definer
FROM pg_proc p
JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public'
  AND (p.proname ILIKE '%property%photo%'
       OR p.proname ILIKE '%attachment%scan%'
       OR p.proname ILIKE '%upload%review%')
ORDER BY p.proname;

-- G. Existing CHECK constraints on attachment kinds (no changes performed).
SELECT c.conname,pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint c
JOIN pg_class t ON t.oid=c.conrelid
JOIN pg_namespace n ON n.oid=t.relnamespace
WHERE n.nspname='public' AND t.relname='hoa_private_attachments'
ORDER BY c.conname;

-- H. Inspect columns for any server-generated malware verdict, upload audit
-- state or trusted media metadata. A submitted MIME and client hash are NOT a
-- server-side scan. Never enable upload through a client-only feature flag.
