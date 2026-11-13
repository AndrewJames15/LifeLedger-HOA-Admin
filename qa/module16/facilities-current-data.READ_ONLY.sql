-- MODULE 16 C1 | READ-ONLY COUNTS AND POTENTIAL COLLISIONS
-- ONLY run this after the catalog audit confirms public.hoa_facilities and
-- public.hoa_facility_bookings exist and have the expected columns.
-- Scoped to the STAGING subdivision from the browser QA logs.
-- Returns aggregated counts, not names, documents, or resident identity.
-- Does not perform any writes.

-- 1. Existing facility inventory: statuses and number of active entries.
SELECT COUNT(*) AS existing_facilities,
       COUNT(*) FILTER (WHERE active IS TRUE) AS active_facilities,
       COUNT(*) FILTER (WHERE active IS FALSE) AS inactive_facilities
FROM public.hoa_facilities
WHERE subdivision_id='23f1d72e-9639-4a8a-b781-f296423c641c'::uuid;

-- 2. Existing booking statuses. DO NOT infer status semantics from the labels.
SELECT COALESCE(status::text,'NULL') AS status,
       COUNT(*) AS recorded_bookings
FROM public.hoa_facility_bookings
WHERE subdivision_id='23f1d72e-9639-4a8a-b781-f296423c641c'::uuid
GROUP BY status ORDER BY recorded_bookings DESC,status;

-- 3. Invalid time intervals and orphaned facility references.
SELECT
  COUNT(*) AS booking_rows,
  COUNT(*) FILTER (WHERE b.starts_at IS NULL OR b.ends_at IS NULL) AS missing_booking_times,
  COUNT(*) FILTER (WHERE b.starts_at >= b.ends_at) AS invalid_time_windows,
  COUNT(*) FILTER (WHERE f.id IS NULL) AS missing_facility_references
FROM public.hoa_facility_bookings b
LEFT JOIN public.hoa_facilities f
  ON f.id=b.facility_id AND f.subdivision_id=b.subdivision_id
WHERE b.subdivision_id='23f1d72e-9639-4a8a-b781-f296423c641c'::uuid;

-- 4. Candidate overlaps by status pairing. Canceled/rejected records may
-- legitimately overlap; REVIEW the status pairs before flagging conflicts.
-- If row count is large, run on staging during a low-traffic period.
SELECT
  LEAST(COALESCE(a.status::text,'NULL'),COALESCE(b.status::text,'NULL')) AS status_a,
  GREATEST(COALESCE(a.status::text,'NULL'),COALESCE(b.status::text,'NULL')) AS status_b,
  COUNT(*) AS overlapping_record_pairs
FROM public.hoa_facility_bookings a
JOIN public.hoa_facility_bookings b
  ON a.subdivision_id=b.subdivision_id
 AND a.facility_id=b.facility_id
 AND a.id<b.id
 AND a.starts_at<b.ends_at
 AND b.starts_at<a.ends_at
WHERE a.subdivision_id='23f1d72e-9639-4a8a-b781-f296423c641c'::uuid
GROUP BY 1,2
ORDER BY overlapping_record_pairs DESC,status_a,status_b;

-- 5. Potentially duplicated facility catalog names (not a deletion list).
SELECT lower(btrim(name)) AS normalized_name,
       COUNT(*) AS catalog_entries
FROM public.hoa_facilities
WHERE subdivision_id='23f1d72e-9639-4a8a-b781-f296423c641c'::uuid
GROUP BY lower(btrim(name))
HAVING COUNT(*)>1
ORDER BY catalog_entries DESC,normalized_name;
