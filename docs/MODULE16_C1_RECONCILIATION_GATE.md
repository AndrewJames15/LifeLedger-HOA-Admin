# Module 16 C1 — Facilities & Bookings Reconciliation Gate

Status: source-only UI merge implemented; backend/data-source merge NOT approved or executed.
Date: 2026-11-13 (Asia/Manila).

## Current sources

| Workflow | Source | Backend |
|---|---|---|
| Admin original facilities | main.js / hoaServiceAndFacilities | hoa_facilities; hoa_facility_bookings; hoa_add_facility; hoa_review_facility_booking |
| Admin optional amenity rentals | modules10to15.js / renderAmenityManagement | hoa_amenity_config; hoa_amenity_bookings; hoa_amenity_configure; hoa_amenity_review |
| Resident optional amenity rentals | LifeLedger-v2 / src/v2/screens/AmenityRentalsScreen.js | hoa_amenity_bookings; hoa_amenity_availability; hoa_amenity_hold; hoa_amenity_submit |
| Merged Admin navigation | launcher.js, index.html, module16-facilities.js | One services route; original authorized actions remain |

Known symptom: 404 for both optional REST tables, hoa_amenity_config and hoa_amenity_bookings. Catalog evidence is needed to distinguish missing tables from API/schema exposure. The Resident mobile amenity screen may also fail while its optional table/RPC backend remains unavailable.

## Read-only audit order (STAGING only)

1. Run qa/module16/facilities-reconciliation-catalog.READ_ONLY.sql first. It has catalog SELECT statements and can run with optional tables absent. Review table presence, columns, RLS, table privileges, FK/unique/exclusion constraints, indexes, triggers, and RPC signatures.
2. Only if the existing public facility and booking tables have the expected columns, run qa/module16/facilities-current-data.READ_ONLY.sql. Results include aggregate counts, missing references, invalid intervals, duplicate catalog names and potential overlaps; it is scoped to subdivision 23f1d72e-9639-4a8a-b781-f296423c641c.
3. Only if both optional amenity booking AND existing facility booking tables are present with expected columns, run qa/module16/facilities-optional-amenity.READ_ONLY-ONLY-IF-TABLES-EXIST.sql. Otherwise SKIP it; do not create missing tables in response to 404.
4. Later test Admin, Secretary and Resident under real authenticated staging sessions. The privileged SQL Editor cannot establish RLS outcomes for those roles.

The scripts perform SELECT queries only; they do not create, alter, migrate, grant, backfill, or delete any data. A count of overlapping intervals is NOT necessarily evidence of double-booking; status combinations must be interpreted.

## Requirements before requesting separate migration approval

- Confirm both Admin and mobile apps reference the intended staging Supabase project.
- Verify tables, exact columns, facility identity, status semantics, RPC implementation, grants, triggers and RLS.
- Inventory exact rows, facility IDs, payment and deposit references, existing approvals, supporting attachments and audit trail.
- Identify potential conflicting bookings across both workflows, including cancelled/expired holds and approved reservations.
- Define one authoritative reservation ID and atomic server-side overlap prevention. Cover parallel submissions, idempotent retry, cancellations, rescheduling and lifecycle changes.
- Design correct rental fee/deposit reconciliation. Never treat an uploaded proof as verified funds.
- Preserve historical property, resident, facility, amount, status, time zone and revision history.
- Prepare dry-run mappings, backup checks, rollback, post-migration parity counts and audit log validation. Avoid hard deletion.
- Conduct negative RLS tests for cross-property, cross-subdivision, guard, anonymous and inappropriate Admin/Secretary actions.
- Test mobile Resident create/view, Admin approval, conflict prevention and old link redirects.
- Request explicit user approval before database migration, data backfill, retirement, deployment or storage rules changes.

## Source implementation already on feature branch

- One Admin Facilities & Bookings menu with tabs for Overview, Calendar, Bookings, Facilities, Rules & Rates, Payments & Deposits, Inspections, and Maintenance & Reports.
- Old amenityRentals links redirect to the unified Rules & Rates tab.
- Legacy facility creation, booking approval and maintenance report controls are reused with their original server RPCs.
- Calendar shows read-only existing reservations in Asia/Manila, not a guarantee of free slots. Rapid month changes ignore stale responses.
- Missing optional amenity tables yield a clear configuration-unavailable state.
- No record was migrated, deleted or duplicated by the source changes.

## Local integration, test status and limitations

The local main.js has an uncommitted protected 038A V2 announcement publishing RPC. The GitHub main.js is older. Do not overwrite it, reset it or discard the local diff.

After a checked fast-forward merge, execute qa/module16/apply-facilities-merge.ps1 locally (it creates a verified backup before changing the service route). Then run node syntax checks and phase1, phase2 and facilities-merge-source-smoke tests. Verify the merged eight-tab UI, existing actions and legacy URL on authenticated staging sessions.

The latest C1 local integration/browser test results have not been provided, so source changes are COMMITTED ON GITHUB, not yet verified in the running application.

Still missing: one authoritative backend schema, cross-workflow locking, finance/deposit reconciliation, complete inspections and the Resident mobile UI merger. These require separate approval where data, schema or module removal is involved.


## Calendar UI update (source-only)

The Facilities & Bookings Calendar tab now has:
- A responsive two-column desktop layout (month grid + selected-day schedule), stacking on smaller screens.
- Previous month / Next month / Today navigation, focusable day controls and keyboard arrow navigation.
- Facility and status filters with one-click reset, plus per-month summary of displayed record statuses.
- Per-date booking counts and status indicators, a status legend, and a selected-day list with the original status text, facility, Philippine-local times and purpose.
- A read-only link to the existing Bookings management tab, refresh/error states, and warning when the existing 300-record monthly limit is reached.
- Stale-response protection when changing months rapidly, without changing Supabase queries or reservation data.

Calendar data comes from existing authorized hoa_facility_bookings and hoa_facilities only. The optional hoa_amenity_bookings workflow is not merged; blank calendar dates are NOT proof of availability.

Source tests: qa/module16/facilities-calendar-ui-smoke.cjs
Interactive read-only browser QA: qa/module16/facilities-calendar-browser-smoke.js

Required manual QA: desktop/mobile widths, light/dark modes, day selection, previous/next/Today, keyboard access, status/facility filters, existing booking approval and maintenance tabs, and empty/error/limit states. No test replaces actual Admin/Secretary/Resident RLS checks.
