-- LifeLedger read-only staging recovery checkpoint.
-- Execute ONLY on your known staging Supabase project, in the SQL Editor.
-- This queries metadata, not resident rows. No changes or migrations.
WITH required(object,kind) AS (
 VALUES
 ('public.hoa_properties','table'),
 ('public.hoa_memberships','table'),
 ('public.hoa_tenant_affiliations','table'),
 ('public.hoa_secure_uploads','table'),
 ('public.hoa_secure_upload_processed_images','table'),
 ('public.hoa_secure_image_metadata_reconciled(uuid)','function'),
 ('public.hoa_secure_image_release_eligible(uuid)','function')
)
SELECT object,kind,
 CASE WHEN kind='table' THEN to_regclass(object) IS NOT NULL
      ELSE to_regprocedure(object) IS NOT NULL END AS exists_in_staging
FROM required;

SELECT n.nspname AS schema_name,c.relname AS table_name,
 c.relrowsecurity AS rls_enabled,c.relforcerowsecurity AS rls_forced
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p')
 AND c.relname IN ('hoa_properties','hoa_memberships','hoa_tenant_affiliations',
                   'hoa_secure_uploads','hoa_secure_upload_processed_images')
ORDER BY table_name;

SELECT p.proname AS function_name,
 pg_catalog.pg_get_function_identity_arguments(p.oid) AS arguments,
 p.prosecdef AS security_definer,
 pg_catalog.has_function_privilege('anon',p.oid,'EXECUTE') AS anon_can_execute,
 pg_catalog.has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_can_execute,
 pg_catalog.has_function_privilege('service_role',p.oid,'EXECUTE') AS service_role_can_execute
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public'
 AND p.proname IN ('hoa_secure_image_metadata_reconciled','hoa_secure_image_release_eligible',
                   'hoa_list_tenant_affiliations','hoa_upsert_tenant_affiliation',
                   'hoa_review_tenant_affiliation','hoa_end_tenant_affiliation')
ORDER BY p.proname;

SELECT b.id AS bucket_name,b.public AS is_public,b.file_size_limit,
 b.allowed_mime_types
FROM storage.buckets b
WHERE b.id IN ('hoa-upload-quarantine','hoa-upload-sanitized','hoa-private')
ORDER BY b.id;

-- Separately check whether migration history exists; it is NOT proof of actual schema.
SELECT to_regclass('supabase_migrations.schema_migrations') AS supabase_migrations_history,
       to_regclass('public.schema_migrations') AS public_migrations_history;
