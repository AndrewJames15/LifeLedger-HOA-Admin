# Full LifeLedger Fresh-Install Baseline — Reconciliation Report (19 Nov 2026)

**Status: BLOCKED, not safe to generate/install a unified baseline yet.** This report is sourced from the user's uploaded `LifeLedger-Defense-Source-20261114-161331.zip` snapshot, not from the current Windows directories or live staging schema.

## What was actually inspected
- 17 numbered SQL migration files (032–041) from `HOA-Admin/migrations` in the uploaded source snapshot.
- Those files contain 9 `CREATE TABLE` statements, 25 function definitions, 4 policies and 9 explicit `ENABLE ROW LEVEL SECURITY` statements in aggregate. These counts indicate **statements, not unique current database objects**.
- Earlier foundational files 002–031 are **absent from this snapshot**, not proven missing from the user's actual project.
- `041_secure_upload_staging_readiness.sql` is read-only staging QA, **not** a database migration to deploy.

## Blocking issues
1. **Missing foundation**: 002–031 must be recovered and inspected (including core Supabase schema, roles, RLS, billing, QR and elections). Do not synthesize replacements.
2. **039D reference needs verification**: The header of 040A says it requires 039D, but its SQL checks for `hoa_secure_image_metadata_reconciled(uuid)` and `hoa_secure_upload_processed_images`. The function is defined in migration 039 in the inspected snapshot. This may be a stale or overly broad header dependency, **not proof that 039D is essential**. Inspect the full 039B/039C/040A release chain and compare the actual staging objects before renumbering or synthesizing 039D.
3. **Canonical numbering mismatch**: file `035_shared_secure_upload_foundation.sql` identifies itself as 035A in its header, and nine later files refer to 035A. Version manifest needs an explicit alias or canonical filename.
4. **Combined phase label**: `040bc_secure_image_release_control.sql` represents 040B/C, despite a header identifying 040B. Define ordering rules and avoid accidentally applying duplicate definitions if separate 040B or 040C exist locally.
5. **Newest files not in snapshot**: the feature branch has draft 043 tenant affiliations; previous conversation mentions occupant migration 042 and 040D. The snapshot does not establish their current canonical state.
6. **Security implementation**: SQL alone does not deploy SMS/OTP delivery, malware-scanning worker, signed media delivery, PDF receipts, Supabase Auth settings or Storage bucket policies. They require separate deployment and live tests.

## Proposed installation order (only after verified)
- Foundational schema and roles (002–031, audited in their original dependency order)
- 032, 033, 034, **035A**, 036, 036A, 037, 037B, 037C, 038, 039, 039B, 039C, **039D if required**
- 040A, 040B/C, 040D if present, 040E
- 042 occupancy details and 043 owner–tenant affiliations once their prerequisites are verified
- Run 041 and additional QA read-only scripts at the appropriate check gates, not as mutating migrations.

**This sequence is provisional**, based on filenames and comment dependencies. It is **not yet dependency-proof**.

## Concrete next checks
1. Run `node qa/full-version/reconcile-migrations.cjs` from `C:\LifeLedger_Hoa-Admin` to audit all actual local SQL files.
2. Inspect any missing 039D/040D and recover 002–031 before attempting a fresh baseline.
3. Run `qa/full-version/staging-schema-inventory.READ_ONLY.sql` on a **staging** Supabase project; check objects/RLS/grants without exposing credentials, identities or user rows.
4. Compare installed schema to source, review function signatures/SECURITY DEFINER grants, buckets and policies.
5. Only then generate a canonical ordered bundle plus manifest/checksums. Validate on an empty disposable Supabase project and run negative-role tests. **Do not apply a fresh baseline over existing staging or production**.

The reconciler and staging inventory are read-only and do not modify data.
