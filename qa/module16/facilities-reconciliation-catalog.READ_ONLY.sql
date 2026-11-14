-- MODULE 16 C1 | READ-ONLY STAGING RECONCILIATION
-- Run in Supabase SQL Editor for the intended STAGING project only.
-- This file uses SELECT statements only: no DDL, DML, RPC execution,
-- destructive edits, grants, or schema-cache reloads.
-- NOTE: SQL Editor normally runs with elevated permissions. This catalog
-- audit does not establish the behavior of real Resident/Admin RLS sessions.

-- A. Object presence, RLS, approximate row statistics (NOT exact record counts).
WITH target(object_name) AS (
  VALUES ('hoa_facilities'),
         ('hoa_facility_bookings'),
         ('hoa_amenity_config'),
         ('hoa_amenity_bookings')
)
SELECT t.object_name,
       COALESCE(ns.nspname,'NOT FOUND') AS actual_schema,
       c.relkind AS object_kind,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS force_rls,
       CASE WHEN c.oid IS NULL THEN NULL ELSE c.reltuples::bigint END AS estimated_rows,
       CASE WHEN c.oid IS NULL THEN 'MISSING'
            WHEN ns.nspname <> 'public' THEN 'WRONG SCHEMA'
            WHEN c.relkind NOT IN ('r','p','v','m') THEN 'UNEXPECTED OBJECT TYPE'
            ELSE 'PRESENT' END AS state
FROM target t
LEFT JOIN pg_class c ON c.oid=to_regclass(format('%I.%I','public',t.object_name))
LEFT JOIN pg_namespace ns ON ns.oid=c.relnamespace
ORDER BY t.object_name;

-- B. Exact available columns and types; no assumption that optional tables exist.
SELECT table_name,column_name,ordinal_position,
       data_type,udt_name,is_nullable,column_default
FROM information_schema.columns
WHERE table_schema='public'
  AND table_name IN (
    'hoa_facilities','hoa_facility_bookings',
    'hoa_amenity_config','hoa_amenity_bookings'
  )
ORDER BY table_name,ordinal_position;

-- C. Foreign keys, unique, check, primary key and exclusion constraints.
-- Exclusion constraints and server-side transactions are relevant to
-- preventing overlapping reservations; their presence alone is not proof.
SELECT c.relname AS table_name,
       con.conname AS constraint_name,
       CASE con.contype
         WHEN 'p' THEN 'PRIMARY KEY'
         WHEN 'f' THEN 'FOREIGN KEY'
         WHEN 'u' THEN 'UNIQUE'
         WHEN 'x' THEN 'EXCLUSION'
         WHEN 'c' THEN 'CHECK'
         ELSE con.contype::text END AS constraint_type,
       pg_get_constraintdef(con.oid) AS definition
FROM pg_constraint con
JOIN pg_class c ON c.oid=con.conrelid
JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public'
  AND c.relname IN (
    'hoa_facilities','hoa_facility_bookings',
    'hoa_amenity_config','hoa_amenity_bookings'
  )
ORDER BY c.relname,con.contype,con.conname;

-- D. Indexes on facility and booking tables.
SELECT tablename,indexname,indexdef
FROM pg_indexes
WHERE schemaname='public'
  AND tablename IN (
    'hoa_facilities','hoa_facility_bookings',
    'hoa_amenity_config','hoa_amenity_bookings'
  )
ORDER BY tablename,indexname;

-- E. Existing RLS policies, for planning only.
SELECT tablename,policyname,permissive,roles,cmd,qual,with_check
FROM pg_policies
WHERE schemaname='public'
  AND tablename IN (
    'hoa_facilities','hoa_facility_bookings',
    'hoa_amenity_config','hoa_amenity_bookings'
  )
ORDER BY tablename,policyname;

-- F. Existing API role table grants.
SELECT table_name,grantee,privilege_type
FROM information_schema.role_table_grants
WHERE table_schema='public'
  AND table_name IN (
    'hoa_facilities','hoa_facility_bookings',
    'hoa_amenity_config','hoa_amenity_bookings'
  )
  AND grantee IN ('anon','authenticated','service_role')
ORDER BY table_name,grantee,privilege_type;

-- G. Known booking functions. Security definer, execution rights and arguments
-- are inspectable here, but implementation still needs a separate code review.
SELECT p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_get_function_result(p.oid) AS return_type,
       p.prosecdef AS security_definer,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon')
         THEN has_function_privilege('anon',p.oid,'EXECUTE') ELSE NULL END AS anon_execute,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated')
         THEN has_function_privilege('authenticated',p.oid,'EXECUTE') ELSE NULL END AS authenticated_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public'
  AND p.proname IN (
    'hoa_add_facility','hoa_review_facility_booking',
    'hoa_amenity_configure','hoa_amenity_availability',
    'hoa_amenity_hold','hoa_amenity_submit','hoa_amenity_review'
  )
ORDER BY p.proname,pg_get_function_identity_arguments(p.oid);

-- H. Custom triggers on relevant tables.
SELECT c.relname AS table_name,
       t.tgname AS trigger_name,
       pg_get_triggerdef(t.oid) AS trigger_definition
FROM pg_trigger t
JOIN pg_class c ON c.oid=t.tgrelid
JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND NOT t.tgisinternal
  AND c.relname IN (
    'hoa_facilities','hoa_facility_bookings',
    'hoa_amenity_config','hoa_amenity_bookings'
  )
ORDER BY c.relname,t.tgname;

-- I. Verify that the existing production-shaped booking schema is present.
-- Only run the optional exact-count queries AFTER the catalog confirms those
-- tables exist; do not execute a missing-table SELECT that will just return 404.
