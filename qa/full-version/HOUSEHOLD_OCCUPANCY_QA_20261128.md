# Household roster and occupancy details — migration 045

Staging migration 045 applied after 044, production untouched.
Synthetic transactional tests passed: create, edit, depart, archive, restore, invalid linked account, future move-in rejection, invalid move-out rejection, stale household revision rejection, AAL1 admin denial, nonmember modification denial, occupancy change, occupancy history, stale occupancy timestamp rejection, audit/history, rollback. No synthetic household/history records remained; original occupancy and history counts/timestamp verified unchanged.

Four tables (household members/history, occupancy/history): RLS enabled, authenticated SELECT permitted subject to staff policy, anon SELECT denied, authenticated direct writes denied. Security advisor summary showed existing categories; no new registry-specific findings reported. Actual RLS role-session behavior, valid linked resident account, duplicate current account, concurrency and cross-subdivision cases remain to test.

Household roster is a property-level roster, not a separate legal household entity or access entitlement. No automatic occupancy, billing, access, voting or tenancy changes occur from roster updates. The optional resident link is validated when created/edited/restored; later membership changes can make the link stale. Occupancy uses the existing 034 RPC under its subdivision advisory lock, with a timestamp precondition on the new wrapper. Existing clients using the original RPC do not have this stale-edit check.

Install household-management.js via qa/full-version/apply-household-management.cjs (dry-run first, --apply only if checks pass). Preserve latest local main.js and existing 043/044 integrations. UI and installer readback syntax checks passed; actual browser and local installation pending. Evidence: no independently observed UI tests.

For a fresh environment, restore the validated 043 baseline and run its original parity gate, then apply 044 and 045 in order; do not rerun these migrations against staging. No re-exported 045 baseline has been validated yet.
