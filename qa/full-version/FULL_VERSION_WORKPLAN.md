# LifeLedger full-version development — 19 November 2026

This is the **full application**, not a presentation/defense shortcut. It does not replace local files or deploy migrations.

## Source of truth
- Local Windows projects: `C:\LifeLedger_Hoa-Admin` and `C:\LLv2`.
- Uploaded source snapshot: 14 November 2026, potentially older than current working directories.
- Keep all staged/untracked migrations 034–041, secure-upload scanner work, and user edits.
- Do not restore the GitHub `main.js` over the local version.

## Start with the read-only check
```powershell
cd C:\LifeLedger_Hoa-Admin
git fetch https://github.com/AndrewJames15/LifeLedger-HOA-Admin.git refs/heads/work/full-version-qa-20261119
git restore --source=FETCH_HEAD --worktree -- qa/full-version/source-readiness.cjs
node .\qa\full-version\source-readiness.cjs

cd C:\LLv2
node .\scripts\check-source.cjs
node .\scripts\audit-defense-controls.cjs
```

## Engineering backlog (not marked completed)
1. **Property occupancy:** reviewed migration 042 creates private occupant and history records. Admin form must ask occupant identity/type/contact/move-in date; status change must not automatically grant membership or transfer ownership. Review SQL against actual staging schema and apply after migration 034 only if dependencies match.
2. **Garbage Collection:** investigate the stack trace for `ReferenceError: fee is not defined`. Do not declare a bogus fee; collection scheduling and finance charges are different modules.
3. **Authentication:** idempotent logout handling, missing session, MFA and Google sign-in, with genuine network errors still visible.
4. **Announcements:** connect audited announcement lifecycle and server RPC without bypassing existing authorization.
5. **Facilities / Finance / Record details:** reconcile legacy vs Module 16 implementations using the newer local source, preserving payment evidence access controls and reservations.
6. **Mobile Resident / Guard / Staff:** verify navigation, report status, payment claims, QR scanning, truck arrivals, property verification and private uploads.

## Required live acceptance tests
Use synthetic residents, staff and receipts in staging; never production accounts.
- Admin MFA login and logout; expired session returns safely to login.
- Resident registration/address claim -> Admin verification -> Resident account status.
- Property occupancy update -> occupant record and private history; no unauthorized read or automatic resident access.
- Resident incident/report -> Admin assigns priority/worker -> Staff marks completion -> Resident sees tracking.
- Payment claim with scanned receipt -> Admin opens resident details and evidence -> approve/reject -> Resident sees state.
- Facility booking -> Admin conflict checks -> decision reflected on Android.
- Visitor QR single-entry and expiration -> Guard scan -> gate log -> Admin review.
- Permanent truck QR until revoked -> guard entry -> phase collection alert.
- Announcement publication -> Resident sees image/description.
- Document template/request/issue -> secure read-only file access.

Do not claim a workflow passes based only on JS syntax, source checks or mock tests.
