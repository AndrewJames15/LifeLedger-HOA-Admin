-- MODULE 16 C1 | OPTIONAL AMENITY RECONCILIATION (READ ONLY)
-- STOP unless the catalog audit confirms BOTH public.hoa_amenity_bookings
-- and public.hoa_facility_bookings exist with these columns.
-- In the current browser QA they returned 404; running this file against
-- missing tables will fail. Run ONLY when they exist.
-- The queries below never expose resident names or payment references.
-- They do not migrate data or mark any payment as verified.

-- A. Optional amenity record states
SELECT COALESCE(status::text,'NULL') AS status,
       COUNT(*) AS amenity_booking_rows
FROM public.hoa_amenity_bookings
WHERE subdivision_id='23f1d72e-9639-4a8a-b781-f296423c641c'::uuid
GROUP BY status
ORDER BY amenity_booking_rows DESC,status;

-- B. Optional amenity money totals are UNVERIFIED book values, not payments.
SELECT COUNT(*) AS recorded_amenity_bookings,
       COALESCE(SUM(rental_fee),0) AS recorded_rental_fee_total,
       COALESCE(SUM(deposit_due),0) AS recorded_deposit_due_total
FROM public.hoa_amenity_bookings
WHERE subdivision_id='23f1d72e-9639-4a8a-b781-f296423c641c'::uuid;

-- C. Potential cross-workflow reservation conflicts.
-- Count overlapping time windows on the same facility by status pair.
-- Canceled, rejected, or expired holds may legitimately overlap.
SELECT
  COALESCE(l.status::text,'NULL') AS legacy_status,
  COALESCE(a.status::text,'NULL') AS amenity_status,
  COUNT(*) AS overlapping_record_pairs
FROM public.hoa_facility_bookings l
JOIN public.hoa_amenity_bookings a
  ON a.subdivision_id=l.subdivision_id
 AND a.facility_id=l.facility_id
 AND l.starts_at<a.ends_at
 AND a.starts_at<l.ends_at
WHERE l.subdivision_id='23f1d72e-9639-4a8a-b781-f296423c641c'::uuid
GROUP BY 1,2
ORDER BY overlapping_record_pairs DESC,legacy_status,amenity_status;

-- D. Amenity booking records whose facility is not found in the legacy catalog.
SELECT COUNT(*) AS amenity_missing_facility_refs
FROM public.hoa_amenity_bookings a
LEFT JOIN public.hoa_facilities f
 ON f.id=a.facility_id AND f.subdivision_id=a.subdivision_id
WHERE a.subdivision_id='23f1d72e-9639-4a8a-b781-f296423c641c'::uuid
  AND f.id IS NULL;
