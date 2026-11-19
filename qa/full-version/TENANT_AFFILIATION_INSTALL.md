# LifeLedger Full Version — Tenant affiliation implementation (Phase 1)

Created November 19, 2026 on a **separate feature branch**. This is actual implementation, not merely a checklist.

## What this phase implements
- Backend migration 043: private owner–tenant affiliation register; limited staff list; admin-only create/edit-pending/approve/reject/end; snapshots and audit.
- HOA Admin Properties page: **Add Tenant** form with property selector, owner name, optional verified owner/tenant account selectors, tenant name, telephone/email inputs, lease start/end and move-in native date inputs, verification notes.
- A guarded integration script that modifies ONLY `main.js`, backs it up, and checks JS syntax.
- No destructive record deletes. Ending a tenancy does not transfer ownership or disable the account.

## Import safely with Windows PowerShell

```powershell
cd C:\LifeLedger_Hoa-Admin
git status --short
git fetch https://github.com/AndrewJames15/LifeLedger-HOA-Admin.git refs/heads/feature/full-tenant-affiliations-20261119
git restore --source=FETCH_HEAD --worktree -- tenant-affiliations.js qa/full-version/apply-tenant-affiliation.cjs qa/full-version/tenant-affiliation-source.test.cjs migrations/043_owner_tenant_affiliations.sql
node --check .\tenant-affiliations.js
node .\qa\full-version\tenant-affiliation-source.test.cjs
node .\qa\full-version\apply-tenant-affiliation.cjs
```

If the dry-run passes and you've reviewed the code, run:

```powershell
node .\qa\full-version\apply-tenant-affiliation.cjs --apply
node --check .\main.js
```

**Do not restore `main.js` from GitHub.** It has newer local work. The installer backs up your actual local file and aborts if the Properties function signature is unfamiliar.

## Database application

Migration 043 has NOT been deployed. Check the actual staging schema and the prerequisites first, especially `hoa_properties`, `hoa_audit_log`, `hoa_has_role`. Back up staging and review migration 043; apply manually using the Supabase SQL editor only if valid for that schema. Don't run on production without migration review.

## Live tests
1. Admin login with required MFA: Properties → Add Tenant → submit pending record → Edit → Approve.
2. Secretary can read affiliation details but cannot mutate.
3. End an active tenancy with date-picker and documented reason; history remains.
4. A resident or unrelated user cannot invoke any of the RPCs or directly read tables. The chosen owner account must already be an active resident linked to this property; verify the account represents the legal owner independently.
5. Rejected affiliations remain available for authorized review.
6. No membership, property ownership, billing, voter roll, or QR access changes occur merely because affiliation is created.

## Pending full-system improvements
- Native account linking is included when matching verified resident records exist, but actual tenant login/authorization is **not** granted; versioned lease renewal, scanned private lease attachments, and automatic expiry reminders remain pending.
- Server-mediated revocation of tenant's **property-specific** QR/facility rights after move-out, without revoking unrelated account access.
- Resident/Guard Android views, subject to RLS privacy, shared media CRUD and secure scanned uploads.
- Complete CRUD for other modules, official receipt PDF delivery, and end-to-end button tests.
- Garbage Collection `fee is not defined` requires the current browser console stack; do not fake a `fee` value.

Source-level syntax and mocked tests alone do not establish deployment or live functionality.
