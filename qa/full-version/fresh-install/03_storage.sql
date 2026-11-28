-- Fresh disposable Supabase PostgreSQL 17 only, AFTER public dump.
-- Recreates bucket metadata and Storage policies; does not copy stored files.
BEGIN;
-- Policy expressions are deparsed from staging with public visible.
SET LOCAL search_path = pg_catalog, public, storage, extensions;
DO $$ BEGIN
 IF to_regclass('public.hoa_properties') IS NULL OR to_regclass('public.hoa_tenant_affiliations') IS NULL OR to_regnamespace('lifeledger_internal') IS NULL THEN RAISE EXCEPTION 'Missing LifeLedger baseline'; END IF;
 IF EXISTS (SELECT 1 FROM public.hoa_subdivisions) THEN RAISE EXCEPTION 'Refusing populated LifeLedger database'; END IF;
 IF EXISTS (SELECT 1 FROM storage.buckets WHERE id IN ('hoa-delivery','hoa-document-templates','hoa-issued-documents','hoa-online-proofs','hoa-online-qr','hoa-private','hoa-upload-approved','hoa-upload-quarantine','hoa-upload-sanitized','hoa-visual-assets')) THEN RAISE EXCEPTION 'Existing HOA buckets found'; END IF;
END $$;
INSERT INTO storage.buckets (id,name,public,file_size_limit,allowed_mime_types) VALUES
('hoa-delivery','hoa-delivery',false,10485760,ARRAY['application/pdf','image/jpeg','image/png']::text[]),
('hoa-document-templates','hoa-document-templates',false,10485760,ARRAY['application/pdf']::text[]),
('hoa-issued-documents','hoa-issued-documents',false,10485760,ARRAY['application/pdf']::text[]),
('hoa-online-proofs','hoa-online-proofs',false,10485760,ARRAY['image/png','image/jpeg','application/pdf']::text[]),
('hoa-online-qr','hoa-online-qr',false,3145728,ARRAY['image/png','image/jpeg','image/webp']::text[]),
('hoa-private','hoa-private',false,10485760,ARRAY['application/pdf','image/jpeg','image/png']::text[]),
('hoa-upload-approved','hoa-upload-approved',false,26214400,ARRAY['image/png']::text[]),
('hoa-upload-quarantine','hoa-upload-quarantine',false,26214400,ARRAY['image/jpeg','image/png','image/webp','application/pdf']::text[]),
('hoa-upload-sanitized','hoa-upload-sanitized',false,26214400,ARRAY['image/png']::text[]),
('hoa-visual-assets','hoa-visual-assets',false,26214400,ARRAY['image/jpeg','image/png','image/webp']::text[]);
CREATE POLICY "hoa_delivery_storage_read" ON storage."objects" AS PERMISSIVE FOR SELECT TO authenticated USING (((bucket_id = 'hoa-delivery'::text) AND (EXISTS ( SELECT 1
   FROM hoa_delivery_passes p
  WHERE (((p.subdivision_id)::text = split_part(objects.name, '/'::text, 2)) AND ((p.id)::text = split_part(objects.name, '/'::text, 4)) AND ((p.requester_id = auth.uid()) OR hoa_has_role(p.subdivision_id, ARRAY['admin'::text, 'secretary'::text])))))));
CREATE POLICY "hoa_delivery_storage_upload" ON storage."objects" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'hoa-delivery'::text) AND hoa_delivery_storage_allowed(name)));
CREATE POLICY "hoa_issued_pdf_authorized_download" ON storage."objects" AS PERMISSIVE FOR SELECT TO authenticated USING (((bucket_id = 'hoa-issued-documents'::text) AND hoa_can_read_issued_document(name)));
CREATE POLICY "hoa_issued_pdf_staff_cleanup" ON storage."objects" AS PERMISSIVE FOR DELETE TO authenticated USING (((bucket_id = 'hoa-issued-documents'::text) AND hoa_can_delete_unused_issued_document(name)));
CREATE POLICY "hoa_issued_pdf_staff_upload" ON storage."objects" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'hoa-issued-documents'::text) AND hoa_can_upload_issued_document(name)));
CREATE POLICY "hoa_online_proof_upload" ON storage."objects" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'hoa-online-proofs'::text) AND hoa_online_can_upload_proof(name)));
CREATE POLICY "hoa_online_proof_view" ON storage."objects" AS PERMISSIVE FOR SELECT TO authenticated USING (((bucket_id = 'hoa-online-proofs'::text) AND hoa_online_can_read_proof(name)));
CREATE POLICY "hoa_online_qr_upload" ON storage."objects" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'hoa-online-qr'::text) AND hoa_online_can_upload_qr(name)));
CREATE POLICY "hoa_online_qr_view" ON storage."objects" AS PERMISSIVE FOR SELECT TO authenticated USING (((bucket_id = 'hoa-online-qr'::text) AND hoa_online_can_read_qr(name)));
CREATE POLICY "hoa_private_download" ON storage."objects" AS PERMISSIVE FOR SELECT TO authenticated USING (((bucket_id = 'hoa-private'::text) AND hoa_can_read_private_path(name)));
CREATE POLICY "hoa_private_upload" ON storage."objects" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'hoa-private'::text) AND hoa_can_upload_private_path(name)));
CREATE POLICY "hoa_template_admin_cleanup" ON storage."objects" AS PERMISSIVE FOR DELETE TO authenticated USING (((bucket_id = 'hoa-document-templates'::text) AND hoa_can_delete_unused_document_template(name)));
CREATE POLICY "hoa_template_admin_manage_read" ON storage."objects" AS PERMISSIVE FOR SELECT TO authenticated USING (((bucket_id = 'hoa-document-templates'::text) AND hoa_can_upload_document_template(name)));
CREATE POLICY "hoa_template_admin_upload" ON storage."objects" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'hoa-document-templates'::text) AND hoa_can_upload_document_template(name)));
CREATE POLICY "hoa_template_authorized_download" ON storage."objects" AS PERMISSIVE FOR SELECT TO authenticated USING (((bucket_id = 'hoa-document-templates'::text) AND hoa_can_read_document_template(name)));
CREATE POLICY "hoa_visual_assets_storage_read" ON storage."objects" AS PERMISSIVE FOR SELECT TO authenticated USING (((bucket_id = 'hoa-visual-assets'::text) AND (EXISTS ( SELECT 1
   FROM hoa_visual_assets m
  WHERE ((m.object_path = objects.name) AND (m.scan_status = 'clean'::text) AND hoa_visual_media_authorized(m.subdivision_id, false) AND hoa_visual_media_target_valid(m.subdivision_id, m.target_type, m.target_id))))));
CREATE POLICY "hoa_visual_assets_storage_upload" ON storage."objects" AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'hoa-visual-assets'::text) AND (EXISTS ( SELECT 1
   FROM hoa_memberships m
  WHERE ((m.status = 'active'::text) AND (m.role = ANY (ARRAY['admin'::text, 'secretary'::text])) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (objects.name ~~ ((m.subdivision_id)::text || '/%'::text))))) AND (split_part(name, '/'::text, 2) = ANY (ARRAY['announcement'::text, 'facility'::text])) AND (split_part(name, '/'::text, 3) <> ''::text) AND (split_part(name, '/'::text, 4) <> ''::text)));
COMMIT;
