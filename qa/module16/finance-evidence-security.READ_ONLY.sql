-- Module 16 Finance — READ ONLY verification of receipt storage and metadata.
-- Run only in the intended STAGING Supabase SQL Editor.
-- No writes, grants, migration, bucket edits or object access here.
-- Running as SQL Editor owner does not establish authenticated RLS behavior.

-- A. Verify private storage buckets. "public" MUST be false for sensitive proofs.
SELECT id,name,public
FROM storage.buckets
WHERE id IN ('hoa-online-proofs','hoa-online-qr')
ORDER BY id;

-- B. Confirm evidence table columns, including presence/absence of any
-- server-side scan verdict. A client SHA256 alone is NOT a malware scan.
SELECT table_name,column_name,data_type,is_nullable
FROM information_schema.columns
WHERE table_schema='public'
  AND table_name IN ('hoa_online_payment_submissions',
                     'hoa_online_payment_evidence',
                     'hoa_memberships','hoa_properties','hoa_charges',
                     'hoa_payment_receipts')
ORDER BY table_name,ordinal_position;

-- C. Check RLS on online payment evidence, submissions and HOA resident data.
SELECT ns.nspname AS schema_name,c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace ns ON ns.oid=c.relnamespace
WHERE ns.nspname='public' AND c.relname IN (
 'hoa_online_payment_submissions','hoa_online_payment_evidence',
 'hoa_memberships','hoa_properties','hoa_charges','hoa_payment_receipts')
ORDER BY c.relname;

-- D. Table policies (read-only catalog). Review that users cannot browse
-- someone else's proofs/property, and that staff role boundaries are enforced.
SELECT tablename,policyname,roles,cmd,qual,with_check
FROM pg_policies
WHERE schemaname='public' AND tablename IN (
 'hoa_online_payment_submissions','hoa_online_payment_evidence',
 'hoa_memberships','hoa_properties','hoa_charges','hoa_payment_receipts')
ORDER BY tablename,policyname;

-- E. Storage object RLS policies. Inspect specific prefix checks and
-- signed-URL creation permissions for each proof read operation.
SELECT tablename,policyname,roles,cmd,qual,with_check
FROM pg_policies
WHERE schemaname='storage' AND tablename='objects'
ORDER BY policyname;

-- F. Do not infer that a file was scanned or authenticated from its filename,
-- extension, client hash, magic bytes, signed URL, or a browser preview.
-- A server-side quarantine/AV scan workflow must be verified separately.
