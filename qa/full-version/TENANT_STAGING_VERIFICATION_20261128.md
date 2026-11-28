# Migration 043 — staging verification, 2026-11-28

Applied to Life Ledger Staging only. Supabase migration version `20261128140111`, name `owner_tenant_affiliations_043`. Source blob `14b10e860c99883a79058f81dac1abbd9d9676eb`. No production change.

## Verified
- Two new tables with RLS, direct anon/authenticated read/write denied.
- Four RPCs with fixed empty search path, authenticated execute and no anonymous execute.
- Transactional SQL QA with existing staging admin identity and simulated claims: AAL1 denial, AAL2 create, duplicate rejection, pending edit, approve/list, end without move-in date, four history and four audit entries, unauthorized nonmember denial. All synthetic writes rolled back.
- After QA: tenant rows 0, history rows 0, properties 11, active admins 1 (same as preflight).
- Advisor: new no-policy information notices are expected for private RPC-only tables; four authenticated SECURITY DEFINER warnings require continued code/role testing. No new anonymous-executable definer warning.

## Remaining
- Browser with real MFA session, secretary and guard/resident accounts, rejected record workflow, account linking, UI accessibility and larger subdivision pagination.
- Verify owner title independently; resident membership alone is not evidence of ownership. This migration is a registry only and does not alter ownership, billing, gate rights, or occupancy.
- Add history display, property-scoped rights revocation workflow and Android view later.
- Fresh-install baseline separate, not restored/tested. The recovered catalog exports are a pre-043 reference; regenerate the canonical schema after migration changes.
- Local main.js is newer than GitHub; use guarded installer dry run and never overwrite the full file with the older branch.
