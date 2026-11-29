-- Migration 050: secure resident profile photos on the existing scan pipeline.
BEGIN;

ALTER TABLE public.hoa_secure_uploads
  DROP CONSTRAINT IF EXISTS hoa_secure_uploads_purpose_check;

ALTER TABLE public.hoa_secure_uploads
  ADD CONSTRAINT hoa_secure_uploads_purpose_check
  CHECK (
    purpose = ANY (ARRAY[
      'property_photo',
      'facility_photo',
      'announcement_media',
      'residency_evidence',
      'resident_profile_photo',
      'document_attachment',
      'document_template',
      'issued_document',
      'vehicle_evidence',
      'service_evidence',
      'delivery_evidence',
      'payment_proof',
      'payment_qr',
      'incident_evidence'
    ]::text[])
  );

CREATE OR REPLACE FUNCTION public.hoa_can_request_resident_profile_photo(
  p_subdivision_id uuid,
  p_membership_id uuid
) RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=''
AS $$
DECLARE
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL OR p_subdivision_id IS NULL OR p_membership_id IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.hoa_memberships m
    WHERE m.id = p_membership_id
      AND m.subdivision_id = p_subdivision_id
      AND m.role = 'resident'
      AND m.status IN ('pending','active','rejected')
      AND (
        m.user_id = v_user
        OR public.hoa_has_role(p_subdivision_id, ARRAY['admin','secretary'])
      )
  );
END
$$;

CREATE OR REPLACE FUNCTION public.hoa_register_resident_profile_photo(
  p_subdivision_id uuid,
  p_membership_id uuid,
  p_original_name text,
  p_claimed_mime text,
  p_claimed_size_bytes bigint
) RETURNS TABLE(upload_id uuid, quarantine_path text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_id uuid := gen_random_uuid();
  v_path text;
  v_count integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING errcode='42501';
  END IF;

  IF p_original_name IS NULL
     OR length(btrim(p_original_name)) NOT BETWEEN 1 AND 255
     OR p_original_name <> btrim(p_original_name)
     OR position('/' IN p_original_name) > 0
     OR position(chr(92) IN p_original_name) > 0
     OR p_original_name ~ '[[:cntrl:]]'
  THEN
    RAISE EXCEPTION 'Invalid filename' USING errcode='22023';
  END IF;

  IF p_claimed_mime NOT IN ('image/jpeg','image/png','image/webp') THEN
    RAISE EXCEPTION 'Invalid profile image type' USING errcode='22023';
  END IF;

  IF p_claimed_size_bytes IS NULL
     OR p_claimed_size_bytes < 1
     OR p_claimed_size_bytes > 26214400
  THEN
    RAISE EXCEPTION 'Invalid profile image size' USING errcode='22023';
  END IF;

  IF NOT public.hoa_can_request_resident_profile_photo(
    p_subdivision_id, p_membership_id
  ) THEN
    RAISE EXCEPTION 'Profile image upload not authorized' USING errcode='42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_user::text), 50050
  );

  SELECT count(*)
  INTO v_count
  FROM public.hoa_secure_uploads u
  WHERE u.uploaded_by = v_user
    AND u.created_at >= now() - interval '1 hour';

  IF v_count >= 20 THEN
    RAISE EXCEPTION 'Hourly upload registration limit reached';
  END IF;

  v_path :=
    'incoming/' || p_subdivision_id::text || '/' ||
    v_user::text || '/' || v_id::text || '/upload';

  INSERT INTO public.hoa_secure_uploads(
    id, subdivision_id, uploaded_by, purpose, target_id,
    original_name, claimed_mime, claimed_size_bytes, quarantine_path, state
  ) VALUES (
    v_id, p_subdivision_id, v_user, 'resident_profile_photo', p_membership_id,
    p_original_name, p_claimed_mime, p_claimed_size_bytes, v_path, 'pending'
  );

  INSERT INTO public.hoa_secure_upload_events(
    upload_id, event_type, actor_id, metadata
  ) VALUES (
    v_id, 'registered', v_user,
    jsonb_build_object(
      'purpose','resident_profile_photo',
      'target_membership_id',p_membership_id,
      'claimed_mime',p_claimed_mime,
      'claimed_size_bytes',p_claimed_size_bytes
    )
  );

  RETURN QUERY SELECT v_id, v_path;
END
$$;

CREATE OR REPLACE FUNCTION public.hoa_list_resident_profile_photos(
  p_subdivision_id uuid,
  p_membership_id uuid
) RETURNS TABLE(
  upload_id uuid,
  original_name text,
  state text,
  detected_mime text,
  actual_size_bytes bigint,
  approved_bucket text,
  approved_path text,
  created_at timestamptz,
  updated_at timestamptz,
  removed_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=''
AS $$
BEGIN
  IF NOT public.hoa_can_request_resident_profile_photo(
    p_subdivision_id, p_membership_id
  ) THEN
    RAISE EXCEPTION 'Profile image access not authorized' USING errcode='42501';
  END IF;

  RETURN QUERY
  SELECT u.id, u.original_name, u.state, u.detected_mime,
         u.actual_size_bytes, u.approved_bucket, u.approved_path,
         u.created_at, u.updated_at, u.removed_at
  FROM public.hoa_secure_uploads u
  WHERE u.subdivision_id = p_subdivision_id
    AND u.target_id = p_membership_id
    AND u.purpose = 'resident_profile_photo'
  ORDER BY u.created_at DESC, u.id DESC
  LIMIT 100;
END
$$;

CREATE OR REPLACE FUNCTION public.hoa_list_property_photos(
  p_subdivision_id uuid,
  p_property_id uuid
) RETURNS TABLE(
  upload_id uuid,
  original_name text,
  state text,
  detected_mime text,
  actual_size_bytes bigint,
  approved_bucket text,
  approved_path text,
  created_at timestamptz,
  updated_at timestamptz,
  removed_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=''
AS $$
BEGIN
  IF NOT public.hoa_has_role(p_subdivision_id, ARRAY['admin','secretary']) THEN
    RAISE EXCEPTION 'Staff authorization required' USING errcode='42501';
  END IF;

  RETURN QUERY
  SELECT u.id, u.original_name, u.state, u.detected_mime,
         u.actual_size_bytes, u.approved_bucket, u.approved_path,
         u.created_at, u.updated_at, u.removed_at
  FROM public.hoa_secure_uploads u
  WHERE u.subdivision_id = p_subdivision_id
    AND u.target_id = p_property_id
    AND u.purpose = 'property_photo'
  ORDER BY u.created_at DESC, u.id DESC
  LIMIT 100;
END
$$;

CREATE OR REPLACE FUNCTION public.hoa_archive_secure_photo(
  p_upload_id uuid,
  p_reason text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=''
AS $$
DECLARE
  v_upload public.hoa_secure_uploads%ROWTYPE;
  v_reason text := btrim(coalesce(p_reason,''));
BEGIN
  SELECT *
  INTO v_upload
  FROM public.hoa_secure_uploads
  WHERE id = p_upload_id
    AND purpose IN ('property_photo','resident_profile_photo')
  FOR UPDATE;

  IF v_upload.id IS NULL
     OR NOT public.hoa_has_role(v_upload.subdivision_id, ARRAY['admin'])
  THEN
    RAISE EXCEPTION 'Administrator authorization required' USING errcode='42501';
  END IF;

  IF length(v_reason) NOT BETWEEN 10 AND 1000 THEN
    RAISE EXCEPTION 'A meaningful archive reason is required' USING errcode='22023';
  END IF;

  IF v_upload.state = 'revoked' OR v_upload.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Photo is already archived';
  END IF;

  UPDATE public.hoa_secure_uploads
  SET state = 'revoked', removed_at = now(), updated_at = now()
  WHERE id = v_upload.id;

  INSERT INTO public.hoa_secure_upload_events(
    upload_id, event_type, actor_id, metadata
  ) VALUES (
    v_upload.id, 'revoked', auth.uid(), jsonb_build_object('reason',v_reason)
  );

  INSERT INTO public.hoa_audit_log(
    subdivision_id, actor_id, action, entity_id
  ) VALUES (
    v_upload.subdivision_id, auth.uid(), 'secure_photo_archived', v_upload.id
  );
END
$$;

REVOKE ALL ON FUNCTION public.hoa_can_request_resident_profile_photo(uuid,uuid)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hoa_register_resident_profile_photo(uuid,uuid,text,text,bigint)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hoa_list_resident_profile_photos(uuid,uuid)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hoa_list_property_photos(uuid,uuid)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hoa_archive_secure_photo(uuid,text)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.hoa_can_request_resident_profile_photo(uuid,uuid)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoa_register_resident_profile_photo(uuid,uuid,text,text,bigint)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoa_list_resident_profile_photos(uuid,uuid)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoa_list_property_photos(uuid,uuid)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.hoa_archive_secure_photo(uuid,text)
  TO authenticated;

COMMIT;
