-- Remove this feature's access rules without changing any photo records.
begin;
drop policy hoa_approved_property_photo_read on storage.objects;
drop function lifeledger_internal.hoa_can_view_approved_property_photo(text);
drop function public.hoa_complete_property_photo_scan(uuid,uuid,text,text,bigint,text,bigint,text,integer,integer);

CREATE OR REPLACE FUNCTION public.hoa_guard_secure_image_scan_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_processed
        public.hoa_secure_upload_processed_images%ROWTYPE;
BEGIN

    -- Never allow an existing processing record to be
    -- associated with a new scanning lease.
    IF NEW.state = 'scanning'
       AND (
           OLD.state IS DISTINCT FROM 'scanning'
           OR NEW.scan_lease_token
                IS DISTINCT FROM OLD.scan_lease_token
       )
    THEN

        IF EXISTS (
            SELECT 1
            FROM public.hoa_secure_upload_processed_images p
            WHERE p.upload_id = NEW.id
        ) THEN
            RAISE EXCEPTION
                'IMMUTABLE_PROCESSING_RECORD_REQUIRES_REVIEW';
        END IF;

    END IF;

    -- When an image scan is finalized for the first time,
    -- require its immutable sanitized processing record.
    IF NEW.state = 'scanning'
       AND OLD.scanned_at IS NULL
       AND NEW.scanned_at IS NOT NULL
       AND NEW.detected_mime IN (
           'image/jpeg',
           'image/png',
           'image/webp'
       )
    THEN

        SELECT *
        INTO v_processed
        FROM public.hoa_secure_upload_processed_images p
        WHERE p.upload_id = NEW.id;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'SANITIZED_PROCESSING_RECORD_REQUIRED';
        END IF;

        -- Exact source-hash equality.
        IF NEW.sha256 IS NULL
           OR NEW.sha256
               IS DISTINCT FROM v_processed.source_sha256
        THEN
            RAISE EXCEPTION
                'ORIGINAL_SOURCE_HASH_MISMATCH';
        END IF;

        -- The processed record must belong to the
        -- lease and worker completing the scan.
        IF OLD.scan_lease_token IS NULL
           OR OLD.scan_worker_id IS NULL
           OR v_processed.lease_token
               IS DISTINCT FROM OLD.scan_lease_token
           OR v_processed.worker_id
               IS DISTINCT FROM OLD.scan_worker_id
        THEN
            RAISE EXCEPTION
                'PROCESSING_RECORD_LEASE_MISMATCH';
        END IF;

    END IF;

    RETURN NEW;
END;
$function$;

commit;
