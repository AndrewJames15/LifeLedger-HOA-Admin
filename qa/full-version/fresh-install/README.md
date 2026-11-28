# LifeLedger fresh-install candidate — 2026-11-28

This is a schema-only recovery baseline, not the historical migrations 002–043, a data backup, or a production deployment. Do not combine it with old incremental migrations: migration 043 is already included. The authoritative input is the exact uploaded public dump, SHA-256 f8625779128f8d710dd60b869d1508d3e5b75ac239f1400c8be5dee78f5b9197.

## Order
1. 01_internal_and_extensions.sql
2. 02_public_schema.sql (copy of reviewed export)
3. 03_storage.sql
4. 04_privileges.sql
5. 05_verify.READ_ONLY.sql

## Restore test
Use a NEW disposable Supabase PostgreSQL 17 instance, with platform roles, auth and storage already initialized. Never apply to an existing LifeLedger database. Do not restore over live staging or production. Use psql with ON_ERROR_STOP=1 and each ordered file. Stop after any failure, preserve error output, and discard the disposable target only when appropriate. Run the verification script before initializing any HOA or users.

The parity gate compares object inventories, selected catalog metadata, direct non-owner ACL entries, column grants and bucket settings. It does not establish all function semantics, effective privileges inherited through role membership, or all policy predicates. It is not a penetration test. The storage policy expressions were recovered from live staging and restore with an explicit search path. The source contains PostgreSQL 17 MAINTAIN grants, intentionally preserved for parity; the security hardening phase must reassess these and the legacy finance privileges. Managed Supabase defaults are not replaced.

## Not included
- Auth users and user data, HOA records, payment/receipt data, existing stored files.
- SMS and OAuth configuration, secret values, external scanner runtime, Edge Functions, push delivery, scheduling configuration.
- Managed platform event triggers and extensions supplied by the destination platform; validate their compatibility separately.
- An independently validated clean restore or browser/Android test.

After successful parity verification, review grants and policies, initialize an authorized HOA administrator, provision test accounts, configure service integrations, and run role-based regression tests. Do not bootstrap until parity verification passes.
