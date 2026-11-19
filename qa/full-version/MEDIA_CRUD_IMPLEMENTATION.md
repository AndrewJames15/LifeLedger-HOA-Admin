# Media CRUD — existing source reconciliation (19 November 2026)

## Findings in uploaded November 14 full-source snapshot
- `module16-record-details.js` already reads staff-only property photos from `hoa_private_attachments`, checks that the photo belongs to the requested property, and obtains a private download link. `renderPropertyPhotos` shows a gallery but explicitly says **uploads are not enabled** until an approved backend exists.
- `modules10to15.js` contains `renderMediaReview`, a **metadata-only** Verified Media Library for `hoa_media_assets`. Its UI explicitly says direct uploads are disabled until a secure authorization/scan gateway is deployed.
- Local project shows staged migrations 035–041 and secure-upload worker/scan services. They are not assumed deployed merely because their source exists.
- The full-version CRUD matrix now specifies Create/Read/Update/Archive for property photos, resident profiles/verification, payment evidence, announcements, facilities, maintenance/security evidence and generated payment documents.

## Implementation sequence (must use current local files, never overwrite with older GitHub snapshots)
1. Verify deployed `hoa_media_assets`, `hoa_private_attachments`, sanitized object release and attachment targeting schema. Cross-check all migrations 035–041; **do not invent table names or write a migration before reviewing deployed schema**.
2. Implement a single **authorized media API** for upload registration and status, sanitized release, listing by parent target, metadata update and auditable archive. All mutations server-enforced by RLS/RPC and parent-record permissions; no browser-issued service-role key.
3. Wire Admin Property details gallery to authorized upload and archive controls; display pending scan state, approved cover and replaced versions. Identity/address proofs stay strictly private, not property gallery items.
4. Wire Admin Residents verification detail to private resident/household evidence and profile photo controls. Reject unauthorized resident-media access from other accounts.
5. Wire remaining modules to the same API: Payment Verification, Announcements, Facility Photos, Maintenance Inspection, Vehicle/Sticker, Visitor/Incident evidence and Documents.
6. Mirror permitted controls in Android Resident and Guard/Staff flows, with camera/gallery permissions and accessibility; validate against staging storage policies.
7. Add deterministic API/DOM tests for all Create/Read/Update/Archive paths plus negative RLS tests, scanner failure, interrupted scan lease, metadata stripping, removal while pending, and retention/legal hold.

## Media visibility and retention rules
- **Property exterior images:** HOA-approved visible-to-authorized-residents copy versus private staff reference original, with owner consent.
- **Resident photos:** profile display photos are separate from identity proof and address verification scans.
- **Receipt screenshots, incident evidence, ID or property proof:** private evidence; replacement creates a new immutable version, never silent overwrite.
- **Verified receipt acknowledgment:** backend-verified record, print/reprint only, with server-generated invoice/receipt semantics as legally applicable; never fabricate or delete finance history.
- **Announced facilities and announcements:** public-to-subdivision only after scan and publication approval.
- **Archive/delete:** remove active record visibility after auth, record reason/audit, preserve history/retention and no reusable active signed URL.
- **No direct public upload/download bucket** for any unverified or sensitive media.

## Completion criteria
For each module: upload -> pending -> scanner pass/fail -> approved view -> metadata edit/versioned replace -> archive -> audit history, on web and Android when authorized, with live RLS/role checks and no direct storage bypass. `CRUD_MATRIX.md` is the functional contract. This file is a work plan; implementation and device QA remain outstanding.
