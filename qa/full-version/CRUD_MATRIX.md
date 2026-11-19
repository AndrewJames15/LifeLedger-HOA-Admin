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


## Owner–Tenant affiliation (rental properties)

**New requirement:** Under Properties → Affiliation (also accessible from the owner/resident detail), an authorized HOA Admin can select **Add Tenant** to record one or more tenants as **affiliates of the verified property owner**, without transferring property ownership. This is a rental occupancy link, not an administrative/staff role.

- Source of truth: a verified property ID and verified owner reference; never infer the owner from the current occupant or overwrite existing `hoa_memberships.property_id` to imply ownership.
- Record: owner ID/reference, property ID, tenant ID (if an existing verified account) or a pending tenant profile, full name, verified contact/phone/email, `tenant` relationship, lease start and optional lease end using date pickers, move-in date, intended occupants, emergency contact if policy requires, supporting tenancy documents (private), verification status, notes, and who created/approved the relationship.
- **Affiliation states:** pending review → active → ended/revoked, with effective dates, reason, actor, and audit history. Add, view/search, update allowed contact/lease details, renew, end, archive; protect prior lease snapshots from destructive edits.
- A property can have historical tenant affiliations and multiple current tenants when HOA rules allow, but avoid overlapping primary rental agreements for the same property unless explicitly approved. The owner remains the same when tenancy ends or occupants change.
- On **Add Tenant**, select a verified property and owner from searchable, subdivision-scoped pickers; choose **Link existing resident** or **Register tenant information**. Require HOA review before an unverified tenant is activated. Do not automatically provision a login, property ownership, dues liability, or voting rights.
- **Owner view:** own property and its authorized tenant affiliations, lease dates, affiliation status and permitted contact details. **Tenant view:** linked rental property and own affiliation status. Staff view only where duties require it. No other residents may enumerate tenant identity or private documents.
- Billing: keep property assessments charged to the property/liable owner under governing HOA policy; a delegated payer can be displayed but must not silently reassign legal liability. Facility/visitor permissions depend on separately approved tenant eligibility, not merely an affiliate row.
- Attachments: tenancy proof and ID/address evidence use secure upload quarantine/scan, staff-only review, versioned evidence, and retention-controlled archive.
- End tenancy: set move-out/end date, revoke tenant's property-specific privileges and active passes through authorized server workflows; preserve gate/receipt/maintenance history, do not deactivate unrelated memberships.
- Audit and notifications: log creation, approval, editing, renewal and termination; notify owner and tenant (when registered/verified) of consequential status changes.
- Inputs: native date picker for move-in/lease start/end; telephone keyboard for phone; email input; searchable owner/property/tenant selectors; status dropdown; image/document picker for evidence.

**Existing schema note:** Migration 034 stores only occupancy status, and the draft migration 042 keeps one current occupant profile per property. Owner–tenant affiliation therefore needs its **own multi-record relationship model with history** rather than adding a single `tenant_name` field to the property or replacing the owner's membership.

**Acceptance tests:** owner with one active tenant, owner with two permitted co-tenants, lease renewal, move-out and re-rental, same tenant with old historical agreement, cross-subdivision access denial, unauthorized affiliation creation, linked-vs-unregistered tenant, no implicit login/voting/ownership privileges, and media evidence access control.

## Media / image CRUD (required in BOTH HOA Admin web and Android)

"Delete" is lifecycle-controlled: **archive or detach in the application**, retain historical evidence under approved retention policy, and physically purge only through a privileged retention process after checking references, legal holds, and audit requirements.

| Target | Create/upload | Read/preview | Update/replace | Delete/archive | Access |
|---|---|---|---|---|---|
| Property photos | Admin or authorized property-submitting resident uploads front/exterior, address reference, optional other views | Thumbnail gallery/detail, full-size authorized preview | Replace primary photo, reorder, caption, tag | Archive or remove from active gallery, preserve history | Public-to-subdivision display only after approval; private source/evidence stays private |
| Resident profile photo | Resident uploads own photo or admin-assisted correction | Own profile and authorized staff review | Crop/replace; approved display version | Remove display photo, retain evidence if attached to verification | Owner and authorized HOA users |
| Resident identity/address verification | Resident submits ownership/occupancy proof and evidence images | Authorized verifier with status and timestamps | Supersede rejected/pending uploads with reasons | Revoke/archive; evidence subject to retention | Private; never broadly visible to other residents |
| Household/member images | Authorized resident/admin uploads permitted image | Authorized household/staff view | Correct, replace, caption | Archive | Property/household-scoped access |
| Payment receipt screenshots | Resident uploads claim evidence | Authorized payment verifier previews original and safe thumbnail | Resubmit a replacement as a *new version* before decision | Withdraw pending claim; retain verified evidence and audit | Strictly private finance role |
| Official payment acknowledgment PDF | Generated from *verified* backend receipt | Staff print; authenticated resident download | Reissue only by server-controlled correction/version | Do not delete verified receipt | Private, scoped to paying property and authorized staff |
| Announcements | Admin adds images and description | Resident feed/gallery, accessible alt text | Replace/reorder/caption/publish | Unpublish/archive | Authorized editor; published images visible to subdivision |
| Facility/amenity images | Admin uploads facility gallery/rules media | Resident booking/details pages | Set cover, reorder, replace | Archive outdated image | Approved resident-visible media |
| Maintenance / inspection evidence | Resident/staff uploads before/after photos | Assigned staff, reporter, authorized HOA staff | Add new evidence with labels; never overwrite signed-off originals | Retain signed-off evidence; archive inappropriate uploads via authorized procedure | Ticket-scoped, need-to-know |
| Violation, incident, security evidence | Authorized reporter/staff uploads | Assigned reviewer, authorized Admin/security staff | Add supplemental version, redact safe copy | Restricted removal by policy and logged reason | Sensitive; never general resident gallery |
| Vehicles, passes, truck images | Resident/admin/guard adds vehicle/sticker/plate or truck reference | Authorized role-specific viewer | Replace current image with history | Archive credential/media alongside records | Role-scoped; QR validity separate from image deletion |
| Document templates / attachments | Admin uploads PDF/documents; resident may submit evidence | Authenticated authorized file preview | Versioned template replacement | Archive/revoke, retention-controlled removal | Private documents unless explicitly published |

### Media lifecycle and required controls
1. **Create:** choose category + parent record, enforce server-verified ownership and active membership; collect caption/alt text, image type, and consent when relevant. Restrict count, MIME type, file signature, size and dimensions; never trust client file extensions or client-declared target paths.
2. **Quarantine:** upload to private temporary storage, register upload and authorize the target on the server; fail closed until malware scan, decode/re-encode, metadata stripping, moderation/policy checks as applicable, and a controlled release approval. A file must never be resident-visible directly from quarantine.
3. **Read:** fetch record list and thumbnails with the same RLS rules as the parent entity. Private evidence uses short-lived authenticated signed download links or controlled delivery, not a public bucket and not stored in local storage. Prevent enumeration across subdivisions.
4. **Update:** editable metadata (caption, alt text, order, primary cover) can be changed if permitted; replacing binary content creates a new upload/version and updates the active reference only once the replacement is scanned and released. Preserve audit, original evidence references and rollback.
5. **Delete/archive:** detach/soft-delete the active media record with required reason and audit actor/time. Keep legally significant originals immutable; only a server-side retention job can purge physically when safe. Revoked images must immediately stop appearing or being served via new links; account for already-issued URLs.
6. **Operational UX:** gallery grid + accessible preview, upload progress, pending-scan/approved/rejected statuses, validation messages, retry, primary image selection, bulk archive where allowed, and clear permissions. Android camera/gallery and HOA Admin file picker must use the same backend controls.
7. **Consistency:** use one authorized media-record API contract across web and Android, with subdivision_id, parent entity ID/type, uploader ID, visibility classification, version, scan/release state, current/archive timestamps, and audit event IDs. Do not let a client promote its own scan state.

### Required media acceptance tests
- Owner uploads property image -> Admin checks and approves -> approved cover appears on authorized Resident property view; replaced cover disappears after a new approved version is selected.
- Other resident cannot enumerate or download another household's verification, payment, or incident evidence.
- Disguised file, corrupt image, oversized file, failed scanner, interrupted lease, unsigned release, and malicious payload all fail closed.
- Resident payment screenshot appears in Admin verification screen; verified claim's evidence remains traceable after approval, printing, replacement or revocation.
- Maintenance before/after photos appear in ticket history with uploader/time and cannot be overwritten after sign-off.
- Archived announcement/facility photos disappear from active views; authorized audit/history remains intact.
- Removing a profile photo does not delete an identity-verification image that references the same person.
- Cross-subdivision upload, cross-role deletion, replayed release, expired signed URL, and direct Storage access are rejected.

Common list/drawer requirements: create + validation, scoped filtering, searching, sorting, pagination, prefilled edit, archive confirmation, history/audit, privacy-safe exports, disabled/retry/loading states.

**Payment receipt flow:** resident submits claim and quarantined evidence -> admin verifies actual funds -> backend creates unique receipt number -> admin prints existing receipt -> resident sees reference. Automatic PDF delivery needs a separate authenticated backend file-generation and private access flow; not included here.

Do not claim any workflow passed until tests in the running Admin and Android apps against staging Supabase succeed.


## Input controls and validation contract (all web and Android forms)

**Use the appropriate native/accessible control for every field.** Do not make users enter dates, times, amounts, or predefined statuses into arbitrary text boxes. Both clients must store canonical values, validate server-side, and display in the subdivision's local time zone (default `Asia/Manila`).

| Input | HOA Admin web control | Android control | Validation |
|---|---|---|---|
| Calendar date (birth, move-in, due, booking) | `<input type="date">` | native date picker | valid calendar date, permitted range; store ISO `YYYY-MM-DD` |
| Time of day (pickup/booking) | `<input type="time">` | native time picker | allowed hours; store `HH:mm` with time zone context |
| Date and time (event/appointment) | `datetime-local` or coordinated date+time pickers | native date/time pickers | timezone-aware conversion at API boundary; prevent DST/invalid combinations |
| Currency/payment amounts | `type="number" min="0" step="0.01"` or validated masked currency entry | decimal-pad numeric input | finite nonnegative decimal, 2 fractional digits; server recalculates amounts |
| Counts/quantities | `type="number" step="1"` | numeric keyboard/stepper | integer within bounds |
| Email | `type="email" autocomplete="email"` | email-address keyboard, auto-capitalization off | format, length, verification if required |
| Mobile number | `type="tel" autocomplete="tel"` | phone-pad input | E.164 normalization; OTP verification for required flows |
| Password / OTP | password field, 6-digit OTP | secure text/password and numeric OTP | configured complexity and server-side OTP expiry/rate limiting |
| Status/role/category/priority | select/radio/segmented control | picker/list/segmented control | values selected only from server-authorized enums; role changes require privileged workflow |
| Yes/no/consent | checkbox or switch | accessible checkbox/switch | consent recorded with timestamp/version when applicable |
| Subdivision/phase/block/lot | dependent select or validated address lookup | searchable picker/autocomplete | chosen IDs validated against subdivision membership, not free-text authority |
| Resident/person/property association | searchable record picker | search/select modal | server verifies target's subdivision and authorization |
| Description/remarks | multiline text area | multiline text input | max length; no resize glitches; sanitize displayed text |
| Files/photos | accept-constrained upload, image picker, camera, drag-and-drop where appropriate | image/camera/document picker | quarantine, scan, MIME+signature+size check, authorized target; preview & upload state |
| QR/vehicle plate | scanner or dedicated normalized text entry | camera scanner, manual fallback where authorized | checksum/credential status or plate normalization; server verification |
| Date/time ranges | paired pickers and availability calendar | date range/time pickers | start precedes end; conflicts and capacity checked transactionally |
| URLs and references | `type="url"`, copyable IDs | URL-aware input | allowlist/valid URL; IDs are server generated where required |

### UX requirements
- Clear field labels, required/optional indicators, helpful examples, and inline errors.
- Default sensible values without silently submitting them; avoid duplicate submits with loading/disabled states.
- Prefill edit forms from current records while preserving the original raw value for comparisons.
- Calendar and clock controls must remain accessible to keyboard and screen-reader users; support manual input only when the chosen platform's native picker requires it and still validate.
- For dropdowns, use searchable lists for large datasets and show disabled unavailable entries with reasons.
- Consistent display formats for the Philippines; **store dates, time zones, and money canonically**, not as formatted strings.
- No plain-text free entry for a value whose allowed options already exist in the database.
- Every Create/Update form gets negative tests for empty required fields, invalid range/type, unauthorized IDs and server error/retry.
