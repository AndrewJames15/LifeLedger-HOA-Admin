# LifeLedger Module 16 — Resident, Property, Maintenance & Vehicle Details

Date: 2026-11-13 (Asia/Manila). Branch: feature/module16-dashboard-quickactions.
Status: feature-branch source committed; protected local main.js integration and browser/RLS QA PENDING.

## Implemented in HOA Admin source

- Reusable, keyboard-accessible read-only detail dialog opens from full resident,
  property, maintenance ticket or vehicle application cards without interrupting
  original form/action buttons. Normal button clicks are NOT re-routed.
- Resident Verification: profile, member status, registered contact phone, verified
  Phase/Block/Lot property address, application/review time, review note, and
  private residency evidence. Search by resident/address and filter statuses.
  Existing hoa_review_resident actions remain untouched.
- Properties: replaces the text-only property table with a responsive,
  searchable/phase-filtered card grid. Each property has a photo thumbnail or an
  honest placeholder; click to view linked resident details, contact numbers,
  Phase/Block/Lot and a private exterior-photo gallery.
- Maintenance & Reports: click a report card to read category, description,
  location, priority, progress, staff note and private completion evidence.
  Existing file upload and hoa_review_service_ticket workflows remain untouched.
- Vehicle Stickers: pending registration cards, pending sticker-payment cards,
  and vehicle registry rows have read-only details with vehicle, linked HOA
  address, status and authorized vehicle-registration evidence. The original
  approve/reject/issue/revoke RPC buttons remain untouched.
- Existing private evidence uses 60-second signed URLs from the hoa-private
  bucket. Image previews can be enlarged; PDF evidence opens only using a
  temporary authorized link, not an embedded executable file.
- Photo and personal details are shown to current authenticated Admin/Secretary
  sessions only. The source closes dialogs on app logout or HOA context change
  and checks the current selected subdivision before and after private reads.
  The server RLS/storage policies MUST still be tested to enforce this rule.

## Property photo data limitation

The existing schema is known to use hoa_properties and hoa_private_attachments
for other evidence kinds. It has NOT been verified that kind='property' is accepted
for photo metadata, that storage paths/property identities are audited, or that
a server-side quarantine/malware scan and release mechanism exists.

This source supports rendering existing authorized private property-photo rows
whose path pattern matches:

property/<subdivision_id>/<uploader_id>/<property_id>/<photo_id>.(jpg|jpeg|png|webp)

If the backend has no such rows, property cards show a clear placeholder and
the gallery states that no approved photograph is available. New property-photo
upload is deliberately NOT enabled; adding a client-side unrestricted storage
upload would bypass the user's required security and compliance checks.

Before enabling **Add Photo**, obtain explicit approval for any required SQL,
RLS, bucket policy or scanner changes and verify:
- Admin/Secretary permissions, property/subdivision ownership, rate limits and
  server-issued, short-lived upload authorization.
- Private, quarantined upload path; image signature, MIME, size, pixel dimensions,
  decompression-bomb and malicious content checks on trusted infrastructure.
- EXIF/geotag stripping; no public access by default; household-owner consent
  for any resident-facing property photo.
- Server-side clean verdict, authorized approve/publish transition, revocation
  and retention/audit records; failed/unscanned files remain unavailable.
- Negative tests for cross-subdivision and unauthenticated access, rejected
  uploads, resubmissions and unauthorized deletion.

Use qa/module16/property-photo-backend.READ_ONLY.sql first. It changes nothing.

## Source protection

GitHub main.js remains intentionally older than the user's LOCAL main.js, which
contains the protected tested 038A V2 announcement RPC and subsequent Module 16
local-only route changes.

On the feature branch, fetch and fast-forward ONLY if the remote diff excludes
main.js. Run qa/module16/apply-record-detail-enhancements.ps1 locally; it creates
a timestamped byte-identical backup, matches known source anchors, updates ONLY
the existing route implementation in local main.js, runs node --check, and
restores from backup on failure. Do not discard local modifications or run
git reset --hard.

## Required tests

- node --check main.js
- node --check module16-record-details.js
- node qa/module16/phase1-source-smoke.cjs
- node qa/module16/phase2-source-smoke.cjs
- node qa/module16/facilities-merge-source-smoke.cjs
- node qa/module16/finance-resident-review-source-smoke.cjs (if finance patch integrated)
- node qa/module16/record-details-source-smoke.cjs
- git diff --check

Use qa/module16/record-details-browser-smoke.js only on the staging Admin
website and inspect it before running. It navigates and opens dialogs without
performing writes. Verify real Admin and Secretary sessions, read-only evidence,
mobile/dark mode, residency proof links, photo placeholders, absence of data
cross-over on HOA switch, and continued efficacy of original review action
buttons on disposable staging records.

Do not publish resident names, phone numbers, signed URLs, private evidence or
property photos in a bug report or public repository.

## Further candidate modules

The same read-only detail pattern would benefit Document Requests (requester,
fee, requirements, supporting PDFs), Delivery & Construction Passes (property,
permit, invoice and gate evidence) and Facility Reservation Approvals (resident,
slot/fee, relevant documents). These are suggestions only, not implemented in
this change because each involves distinct RLS, evidence and status semantics.
