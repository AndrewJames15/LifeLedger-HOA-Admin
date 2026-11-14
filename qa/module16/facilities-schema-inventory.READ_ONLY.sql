-- Module 16 C1 — read-only, staging schema inventory.
-- This script performs SELECT queries against PostgreSQL catalogs only.
-- It does NOT create tables, change policies, run migrations, or modify data.

SELECT
    names.object_name,
    to_regclass('public.' || names.object_name) IS NOT NULL AS public_table_exists
FROM (
    VALUES
        ('hoa_facilities'),
        ('hoa_facility_bookings'),
        ('hoa_amenity_config'),
        ('hoa_amenity_bookings')
) AS names(object_name)
ORDER BY names.object_name;

SELECT
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS function_arguments,
    p.prosecdef AS security_definer
FROM pg_proc AS p
JOIN pg_namespace AS ns ON ns.oid=p.pronamespace
WHERE ns.nspname='public'
  AND p.proname IN (
    'hoa_add_facility',
    'hoa_review_facility_booking',
    'hoa_amenity_configure',
    'hoa_amenity_availability',
    'hoa_amenity_hold',
    'hoa_amenity_submit',
    'hoa_amenity_review'
  )
ORDER BY p.proname, pg_get_function_identity_arguments(p.oid);
