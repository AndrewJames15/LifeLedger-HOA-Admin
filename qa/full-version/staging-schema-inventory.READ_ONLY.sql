-- LIFELEDGER READ-ONLY LIVE SCHEMA INVENTORY. Works in Supabase SQL Editor.
-- No writes, DDL, policy changes, privilege grants or data mutations.
-- Keep output of the summary, never share private row contents.
WITH tab AS (
 SELECT n.nspname AS schema_name,c.relname AS table_name,c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname LIKE 'hoa_%'
),
fn AS (
 SELECT p.proname AS function_name
 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname LIKE 'hoa_%'
)
SELECT (SELECT count(*) FROM tab) AS hoa_tables,
 (SELECT count(*) FROM tab WHERE rls_enabled) AS rls_enabled_tables,
 (SELECT count(*) FROM tab WHERE NOT rls_enabled) AS tables_without_rls,
 (SELECT count(*) FROM fn) AS hoa_functions;

SELECT c.relname AS table_name,c.relrowsecurity AS rls_enabled,
 pg_catalog.has_table_privilege('anon',c.oid,'SELECT') AS anon_select,
 pg_catalog.has_table_privilege('authenticated',c.oid,'SELECT') AS authenticated_select
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relname LIKE 'hoa_%'
ORDER BY c.relname;

SELECT p.proname AS function_name,
 pg_catalog.pg_get_function_identity_arguments(p.oid) AS argument_signature,
 p.prosecdef AS security_definer,
 pg_catalog.has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
 pg_catalog.has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname LIKE 'hoa_%'
ORDER BY p.proname,argument_signature;

SELECT tablename,policyname,permissive,roles,cmd
FROM pg_catalog.pg_policies
WHERE schemaname='public' AND tablename LIKE 'hoa_%'
ORDER BY tablename,policyname;

-- Verify the installed schema versions by actual object structure, not filenames alone.
SELECT to_regclass('public.hoa_properties') AS properties_table,
       to_regclass('public.hoa_memberships') AS memberships_table,
       to_regclass('public.hoa_media_assets') AS media_assets_table,
       to_regclass('public.hoa_tenant_affiliations') AS tenant_affiliations_table;
