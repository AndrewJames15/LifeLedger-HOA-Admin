# LifeLedger HOA Admin — Module 16 source status (2026-11-13)

Branch: `feature/module16-dashboard-quickactions`

This branch contains **source changes only**. It does not migrate Supabase, create test
users, drop records, or delete storage assets. Production deployment is **not approved**.

## Source changes delivered in this branch

- Phase 1 A1/A2: accessible header Notification Center drawer, priority banners,
  filter UI, mark-read handling using existing operational alerts and read RPC
  where available. Announcement alerts are included only for eligible published,
  nonexpired records once the guarded local read-query patch is applied.
- A2/A5: duplicate dashboard alert/announcement cards and two repeated charts
  are hidden, not deleted from the codebase or database. Existing calendar and
  KPIs remain. Today's Schedule currently covers facility bookings only.
- Phase 2 A3: six authenticated Quick Action links get durable click handlers,
  permission checks, navigation, focus for Announcement creation, loading state,
  and an error message. A browser click smoke script is included.
- Community B3: the **single Announcements menu and screen** includes Active,
  Scheduled, Drafts (read-only if data exist), Archived, Search, Priority and
  publish-date filtering, a Resident-style preview, View, Archive, Restore,
  Repost, and Extend Expiry using the existing audited
  `hoa_announcement_change` RPC. No hard-delete operation is exposed.
- Old `?ll=module&llModule=announcementArchive` URLs redirect to the canonical
  Announcements module with the Archived tab selected.

## Protected local file

The user's local `main.js` contains an uncommitted and tested 038A V2
announcement publishing RPC. The GitHub `main.js` is older.

**Never overwrite `main.js` from GitHub, discard its local diff, or run
`git reset --hard`**.

After fetching and fast-forwarding this branch, run
`qa/module16/apply-announcement-merge.ps1` locally. The script checks for the
protected RPC, makes a verified timestamped backup, applies only the expected
routing/read-query substitutions, and runs `node --check`. If the user's source
does not match the expected anchors it stops without overwriting anything.

## Testing

```powershell
node --check .\main.js
node --check .\operations-home.js
node --check .\launcher.js
node --check .\module16-dashboard.js
node --check .\modules10to15.js
node .\qa\module16\phase1-source-smoke.cjs
node .\qa\module16\phase2-source-smoke.cjs
git diff --check
```

Authenticated browser smoke: after Admin sign-in, open DevTools and execute:

```js
fetch('./qa/module16/quickactions-browser-smoke.js')
  .then(r=>r.text())
  .then(code=>(0,eval)(code));
```

Also manually verify the Notification Center, archive legacy URL, authorized
announcement creation and archive/restore against synthetic staging records,
Admin/Secretary RLS and regression of the existing Resident announcement feed.

## Not yet complete / explicitly approval-gated

- Cross-device per-user persistence for *all* synthesized notifications requires
  a reviewed backend write path; this branch reuses the existing payment read RPC
  and browser-local state for other alerts.
- "View All Notifications" is an expanded current-feed view, **not** yet a
  separate server-paginated full page.
- The notification panel's System category has only data actually available
  from existing sources.
- Rich dashboard performance filters/export and complete Today's Schedule with
  visitors/vehicles/maintenance require additional data/query work.
- Quick Actions navigate to authorized existing modules; only Post Announcement
  currently targets a verified creation form. Other module-specific deep targets
  need additional workflows.
- The Drafts tab can display existing backend drafts; it does **not** create
  drafts unless an authorized audited backend action exists.
- Category, staff/block audience, pinned status, secure attachments, read count,
  and permanent deletion for Announcements are not enabled without the
  relevant verified schema, RLS/RPC, scanning, and separate approvals.
- B1/B2/B4, C1 backend data consolidation and C2 mobile experience, D1/D2, E1/E2/E5 remain pending implementation.
- E3 Parking record disposition (archive or export) must be chosen by the user
  before retiring anything. E4 Media Library asset reconciliation likewise
  requires inventory and sign-off.
- No online election authorization is implied. Existing election privacy and
  ballot rules must remain enforced.

## QA/evidence limitations

GitHub source parsing and static matching passed. No real authenticated browser
session, mobile QA, network-scanner deployment, payment settlement, full RLS
negative testing, or cross-device synchronization has been verified by these
commits. No new environment variable was introduced.


## New C1 implementation: Facilities & Bookings source consolidation

- Sidebar and module search show one **Facilities & Bookings** route (`services`).
  Standalone `amenityRentals` navigation is no longer presented.
- Old `?ll=module&llModule=amenityRentals` URLs and module navigation calls
  redirect to the canonical `services` route and its Rules & Rates tab.
- The new `module16-facilities.js` screen provides Overview, Calendar,
  Bookings, Facilities, Rules & Rates, Payments & Deposits, Inspections, and
  Maintenance & Reports. The Manila-local calendar displays existing booking
  records; it **does not** assert or reserve free slots.
- Legacy maintenance, facility creation and booking approval controls are
  reused with their original server-side RPC authorization. Optional amenity
  configuration/approval controls remain the same original workflow. No record
  is copied, deleted, merged or relabeled in Supabase.
- Known staging backend 404s for `hoa_amenity_config` and
  `hoa_amenity_bookings` are surfaced as an explicit configuration-unavailable
  state on Rules & Rates; the fallback no longer duplicates canonical booking
  lists. These HTTP failures must still be diagnosed via the read-only schema
  inventory before proposing a migration.
- Payments & Deposits and Inspections tabs are read-only explanatory states
  pending verified atomic deposit/inspection backend support. Do not interpret
  them as production-ready workflows.
- The existing Quick Actions and Notification Center are now directed to
  Bookings or Maintenance & Reports tabs as appropriate.

**Local integration:** GitHub `main.js` is intentionally not modified.
After protected fast-forward sync, run
`qa/module16/apply-facilities-merge.ps1` locally. It preserves the 038A V2
announcement publishing RPC, backs up `main.js`, uses only known routing
substitutions, and rolls back automatically on syntax-check failure. Re-run
`qa/module16/phase1-source-smoke.cjs`,
`qa/module16/phase2-source-smoke.cjs` and
`qa/module16/facilities-merge-source-smoke.cjs`.

**Still requires a separate approval:** Select one authoritative booking schema,
map `hoa_facility_bookings` and `hoa_amenity_bookings`, inventory foreign
keys, identify duplicates, reconcile deposits and transaction ledger rows,
implement idempotent migration and server-side collision prevention, and test
Admin/Secretary/Resident RLS. No database migration was made.
