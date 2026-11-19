# Full-version LifeLedger CRUD contract
All CRUD must go through authorized Supabase RLS/RPC, server-side validation and audit history. Do **not** interpret DELETE as physical deletion for legal/financial records.

| Module | Create | Read/search/detail | Update | Delete/archive |
|---|---|---|---|---|
| Residents/households | invite/register | profiles, supporting evidence | verify, edit, revoke | soft-delete/deactivate |
| Properties/occupancy | register property, occupant | property, photos, history | owner/tenant occupancy change | archive with dependency checks |
| Staff/roles | invite | roster/permissions | reassign/suspend | revoke credentials |
| HOA fee types | create | filter/list | rename/deactivate | archive unused |
| Charges | issue | ledger/statement | adjust unpaid with reason | void unpaid with audit |
| Payment claims | submit | evidence and payer | review/approve/reject | withdraw pending |
| Verified receipts | server-issued on independent verification only | print/reprint/share | reversal with linked audit | **never delete** |
| Facilities/bookings | facility, booking | calendar/photos/details | edit/approve/conflict checks | cancel/soft-delete |
| Maintenance/reports | submit ticket | track priority/history | assign/escalate/resolve | archive after retention |
| Announcements | draft | public feed/images | edit/publish/expire | archive |
| Documents | types/requests/templates | document detail | approve/issue/revoke | archive, secured retention |
| Vehicles/stickers | register | search and detail | approve/renew/revoke | archive |
| Visitors/deliveries | issue QR/pass | logs and expiration | scan/revoke/exit | archive |
| Trucks/collection | issue permanent QR; phase schedule | truck visits, alerts | revoke QR/enable schedule | archive |
| Elections | notice/committee/candidates | eligibility, paper-ballot issuance | update notice/officer history | archive notices |
| Resident personal finances | record transactions/goals | reports | edit | remove drafts |
| Notifications | authorized event | inbox | read/preferences | archive |
| Audit logs | server-only | authorized view | immutable | no app deletion |

Common list/drawer requirements: create + validation, scoped filtering, searching, sorting, pagination, prefilled edit, archive confirmation, history/audit, privacy-safe exports, disabled/retry/loading states.

**Payment receipt flow:** resident submits claim and quarantined evidence -> admin verifies actual funds -> backend creates unique receipt number -> admin prints existing receipt -> resident sees reference. Automatic PDF delivery needs a separate authenticated backend file-generation and private access flow; not included here.

Do not claim any workflow passed until tests in the running Admin and Android apps against staging Supabase succeed.
