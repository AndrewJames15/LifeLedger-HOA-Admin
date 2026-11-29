# Resident verification lifecycle QA — 2026-11-29

Applied to LifeLedger Staging on 2026-11-29 with migration names resident_verification_lifecycle_048 and resident_verification_revocation_access_049. Production was not changed.

## Implemented

- Added resident verification history with staff-scoped RLS read access.
- Recorded application, approval, rejection, reconsideration, suspension, and reactivation transitions.
- Added administrator-only suspension and reactivation RPCs.
- Added admin and secretary reconsideration for rejected applications.
- Preserved the existing hoa_review_resident signature and added archived-property checks before activation.
- Kept hoa_revoke_resident_verification as a compatibility wrapper that now records a suspension transition.
- Preserved active-status access restrictions used by resident RPCs and RLS policies.
- Added staff-scoped read access and an index for the resident verification revocation ledger.

## Staging verification

The synthetic transaction QA passed for:

- Approval of a pending resident.
- Suspension of an active resident.
- Denial of property-resident access while suspended.
- Denial of visitor-pass issuance while suspended.
- Reactivation and restoration of active resident access.
- Rejection of a pending application.
- Reconsideration of a rejected application.
- Verification history event recording.

The QA transaction was rolled back. Existing resident and property rows were preserved.

## Website integration

The Residents panel now provides:

- Approve and reject actions for pending applications.
- Reopen for reconsideration for rejected applications.
- Administrator-only suspend and reactivate actions.
- Verification history display for every resident.
- Archived-property indication on resident cards.

main.js passed node --check after the integration.

## Property lifecycle reconciliation

Operational property readers now exclude archived properties from the dashboard count, property list, vehicle, visitor, payment, billing, ownership, tenancy, household, correction, and delivery selectors. The dedicated lifecycle panel remains the path for viewing and restoring archived properties.

## Automated source verification

`node qa/full-version/resident-verification-lifecycle-source.test.cjs` passed. The check covers lifecycle RPC references, the property lifecycle mount, security-definer declarations, RLS history and revocation protection, and the absence of unsafe DOM injection in the lifecycle UI.

## Staging security review

The Supabase security advisor now reports 11 pre-existing RLS-enabled tables without policies. The new revocation ledger is no longer included in that finding. Existing function privilege and password-protection advisories remain outside this lifecycle change.

## Remaining verification

Real browser sessions with administrator and secretary MFA, mobile resident behavior, and accessibility review remain pending.
