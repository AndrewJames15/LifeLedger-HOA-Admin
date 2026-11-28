-- Read-only parity gate; run after all fresh-install scripts, before bootstrap.
-- Fingerprints are catalog comparison checks, not cryptographic security guarantees.
BEGIN READ ONLY;
SET LOCAL search_path = public, extensions, pg_catalog;
DO $verify$
DECLARE failed text;
BEGIN
 WITH actual AS (WITH acl_objects AS (
 SELECT CASE WHEN c.relkind='S' THEN 'sequence' ELSE 'table' END kind,format('%I.%I',n.nspname,c.relname) obj,c.relowner owner,coalesce(c.relacl,acldefault(CASE WHEN c.relkind='S' THEN 's'::"char" ELSE 'r'::"char" END,c.relowner)) acl
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','S')
 UNION ALL
 SELECT 'routine',format('%I.%I(%s)',n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)),p.proowner,coalesce(p.proacl,acldefault('f',p.proowner))
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','lifeledger_internal') AND p.prokind IN ('f','p')
 UNION ALL
 SELECT 'column',format('%I.%I.%I',n.nspname,c.relname,a.attname),c.relowner,a.attacl
 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND a.attacl IS NOT NULL
), entries AS (
 SELECT o.kind,o.obj,pg_get_userbyid(o.owner) owner,
 coalesce((SELECT jsonb_agg(jsonb_build_array(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,a.privilege_type,a.is_grantable,pg_get_userbyid(a.grantor)) ORDER BY CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,a.privilege_type,pg_get_userbyid(a.grantor)) FROM aclexplode(o.acl) a WHERE a.grantee<>o.owner),'[]'::jsonb) grants
 FROM acl_objects o
), checks AS (
 SELECT 'acl_'||kind AS check_name,count(*)::int AS total,md5(jsonb_agg(jsonb_build_array(obj,owner,grants) ORDER BY obj)::text) AS fingerprint FROM entries GROUP BY kind
 UNION ALL SELECT 'rls_tables',count(*)::int,md5(jsonb_agg(jsonb_build_array(c.relname,c.relrowsecurity,c.relforcerowsecurity) ORDER BY c.relname)::text) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p')
 UNION ALL SELECT 'policies_public',count(*)::int,md5(jsonb_agg(jsonb_build_array(tablename,policyname,roles::text,cmd,permissive) ORDER BY tablename,policyname)::text) FROM pg_policies WHERE schemaname='public'
 UNION ALL SELECT 'policies_storage',count(*)::int,md5(jsonb_agg(jsonb_build_array(tablename,policyname,roles::text,cmd,permissive) ORDER BY tablename,policyname)::text) FROM pg_policies WHERE schemaname='storage' AND policyname LIKE 'hoa_%'
 UNION ALL SELECT 'hoa_buckets',count(*)::int,md5(jsonb_agg(jsonb_build_array(id,name,public,file_size_limit,allowed_mime_types) ORDER BY id)::text) FROM storage.buckets WHERE id LIKE 'hoa-%'
 UNION ALL SELECT 'public_constraints',count(*)::int,md5(jsonb_agg(jsonb_build_array(c.conrelid::regclass::text,c.conname,c.contype) ORDER BY c.conrelid::regclass::text,c.conname)::text) FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public'
 UNION ALL SELECT 'public_indexes',count(*)::int,md5(jsonb_agg(jsonb_build_array(tablename,indexname) ORDER BY tablename,indexname)::text) FROM pg_indexes WHERE schemaname='public'
 UNION ALL SELECT 'public_columns',count(*)::int,md5(jsonb_agg(jsonb_build_array(table_name,column_name,data_type,is_nullable,ordinal_position) ORDER BY table_name,ordinal_position)::text) FROM information_schema.columns WHERE table_schema='public'
) SELECT * FROM checks ORDER BY check_name),
 expected(check_name,total,fingerprint) AS (VALUES ('acl_column',6,'55d701cf3a4ed594e6820894e3ee044e'),
('acl_routine',188,'90d442d99024eb313064863fe0d2f89c'),
('acl_sequence',4,'f3359f3612e8a30ca113d940cb33b16d'),
('acl_table',107,'dda2f7be1bc4cda59afc9d30eef2b1cd'),
('hoa_buckets',10,'ee1873e29c8a5ed8367a8ae72ed5ee46'),
('policies_public',98,'09bc1171deb2b89226937b781342ad10'),
('policies_storage',17,'f706756a09c8cfb65c844bd15733eaae'),
('public_columns',1006,'71d9dee62cadd209134f242bd5bb7bdd'),
('public_constraints',607,'8c3971e7b9b052bfe3c40bf9d359d7a2'),
('public_indexes',245,'c32952c619332509d43127dfaf6e2333'),
('rls_tables',107,'ae19a0886c21c460909807deab44a94d'))
 SELECT string_agg(coalesce(e.check_name,a.check_name)||': expected '||coalesce(e.total::text,'missing')||'/'||coalesce(e.fingerprint,'missing')||' actual '||coalesce(a.total::text,'missing')||'/'||coalesce(a.fingerprint,'missing'), E'\n')
 INTO failed FROM expected e FULL JOIN actual a USING(check_name)
 WHERE e.total IS DISTINCT FROM a.total OR e.fingerprint IS DISTINCT FROM a.fingerprint;
 IF failed IS NOT NULL THEN RAISE EXCEPTION 'LifeLedger parity check failed: %',failed; END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relrowsecurity) THEN RAISE EXCEPTION 'RLS missing'; END IF;
 IF EXISTS(SELECT 1 FROM public.hoa_subdivisions) THEN RAISE EXCEPTION 'Unexpected bootstrap data'; END IF;
END $verify$;
SELECT 'PASS: structural and explicit privilege parity checks' AS result;
COMMIT;
