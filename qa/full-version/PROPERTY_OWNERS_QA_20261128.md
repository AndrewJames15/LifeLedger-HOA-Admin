# Property ownership registry — migration 044

Staging: gwblgxlzlchwvdqpnqao. Production unchanged.

Migration 044 applied successfully. Transactional synthetic checks passed for creation, editing, stale revision rejection, duplicate active owner name rejection, archival, restoration, history and audit logging, AAL1 admin denial, and nonmember denial. QA writes rolled back; owner and history row counts remained zero. RLS enabled on both tables; authenticated SELECT only, anon SELECT denied, authenticated direct INSERT/UPDATE/DELETE denied. Staff SELECT policies require active admin/secretary with AAL2. Actual browser JWT, secretary/guard/resident sessions, cross-subdivision and concurrent-session testing remain pending. Existing security advisor categories remain; no registry-specific findings were reported in the retrieved summary.

The registry permits joint owners as separate records, but rejects duplicate normalized active names for the same property (names are not unique legal identities). Verification records administrative attestation only. It does not infer or grant title, membership, billing entitlement, tenant affiliation, or gate access. Evidence reference is text, not an uploaded document. Editing and restoring require re-attestation. No hard delete; changes retained in history.

## Install web component

Retrieve property-owners.js, qa/full-version/apply-property-owners.cjs, and migrations/044_property_owner_registry.sql from the feature branch. Run the installer without --apply first, then apply only if its syntax and source-shape checks pass. It creates a backup of main.js. Existing local modifications must be preserved. The connected staging backend already has 044; do not apply again there.

The tested fresh-install package remains a 043 checkpoint. For a NEW environment, restore and run its original parity gate first; apply 044 as the next incremental migration, then test 044 separately. Do not modify the already tested baseline files.

Browser acceptance: verify admin create/edit/archive/restore and revision history; secretary read-only; resident/guard denial; input errors; duplicate and stale revision; property paging and switching; refresh persistence. UI and installer JavaScript syntax checked using the committed source, not executed in the user's browser or on their local main.js. Actual UI and linked tenant record reconciliation remain pending.
