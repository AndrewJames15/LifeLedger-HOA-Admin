# LifeLedger media rollout and QA checklist

Status: **Draft only; not approved for production**.

## Deployment sequence
1. Reconcile this branch against the latest local HOA Admin website code before merging. Do not overwrite local changes to Finance, calendar, inspections or permissions.
2. Review migration `032_visual_media_staging.sql` against the **staging** schema and existing storage policies. Back up the staging schema. Run migration in staging only. Verify private bucket `hoa-visual-assets`.
3. Deploy the admin draft to a staging URL. Use a nonproduction HOA and representative users.
4. Deploy mobile draft from the LifeLedger-v2 PR to a staging development build configured for the same staging Supabase project.
5. Add mandatory server-side malware scan/quarantine, image decoding and safe re-encoding, metadata stripping, dimensions/pixel limits, object moderation and audit history. **Do not enable public-production uploads before these pass.**
6. Validate all controls, audit logs, errors and revoked sessions before merging either branch.

## Access-control tests
- [ ] Admin uploads an announcement photo for HOA A; active HOA A resident sees it.
- [ ] Active HOA B resident cannot read metadata, object bytes or signed URLs for HOA A.
- [ ] Pending, suspended, unauthenticated and former members cannot read media metadata or object bytes.
- [ ] Resident cannot insert, update, or delete media metadata or upload objects.
- [ ] Secretary upload access follows HOA's approved role policy; guard cannot upload.
- [ ] Unsigned media URLs return no object; bucket is private.
- [ ] Fabricated object paths and target IDs cannot attach an image to a different subdivision.
- [ ] Invalid target IDs, MIME spoofing and oversized payloads are rejected; malware scan quarantines malicious files.
- [ ] Metadata-insert failures create a cleanup signal, and an authorized server job removes orphan objects.

## Announcement UI
- [ ] 1600 × 900 px JPG, PNG and WebP files display in 16:9 aspect ratio.
- [ ] File picker validates 5 MB cap; empty/mismatched files are rejected.
- [ ] Image previews and captions work; no image remains optional.
- [ ] Title/body announcement is visible when no image is attached.
- [ ] Mobile resident list displays the same media with readable caption.
- [ ] Signed image URL expiry is handled after long open sessions.
- [ ] Create failure never shows a false successful publication message.

## Facilities & bookings
- [ ] Admin facility photo gallery only shows the selected facility's photos.
- [ ] Resident sees correct facility name, description, fee and photos.
- [ ] Image taps do not accidentally submit a booking.
- [ ] Pending/approved/rejected reservation details remain unchanged and are only visible to authorized people.
- [ ] Mobile and desktop layouts work at narrow and wide resolutions.

## Inspection / maintenance evidence
- [ ] Staff upload 1–5 JPG/PNG/PDF evidence files with meaningful description.
- [ ] Existing evidence stays readable under appropriate RLS after status changes.
- [ ] Before/after image attribution is auditable (actor, timestamp, ticket).
- [ ] Completion evidence is not visible to other residents unless a deliberate publication flow is approved.
- [ ] Upload failure does not mark a repair complete.
- [ ] Private signed URLs expire; no service key is exposed in client code.

## Existing module regression
- [ ] Documents: change name, fee, requirements, availability and replace/remove blank PDFs.
- [ ] Documents: removing a blank template does not remove issued private documents or old requests.
- [ ] Payment verification: receipts and account/member details retain their existing RLS boundaries.
- [ ] Calendar: reservation conflict prevention remains server enforced.
- [ ] Residents, properties, vehicle stickers, visitors, elections and staff operations continue loading.

## Release gates
- Passing JS syntax validation is **not** end-to-end validation.
- The new media migration and browser code have not been run against the user's live Supabase instance.
- The current branches may not include the user's recent uncommitted local work.
- Require a tested upload-processing pipeline and approved audit policies before production release.

## Scanner handoff contract (required, not yet implemented)
- New media metadata starts with `scan_status='pending'` and `scanned_at=NULL`.
- A separate trusted server worker, not a website/mobile client, must retrieve pending objects with service-role credentials.
- Worker must verify authentic image encoding, reject malformed/polyglot content, enforce pixel/dimension limits, remove EXIF/GPS metadata, re-encode to a supported safe format, scan for malware, then record clean/rejected outcome with audit details.
- **Do not set `clean` based solely on browser validation, MIME, extension, or a successful storage upload.**
- Approve only if processed object is the one served at the media object's recorded path; use an atomic replacement/verification procedure and never trust mutable filename paths as proof of scan.
- Pending and rejected images must not produce resident-facing signed URLs. Only staff can see pending metadata, with no object bytes until approval.
- An administrator must see a pending/rejected badge, and no UI should incorrectly claim pending images are already live.
- Decide and implement a retention period, quarantine cleanup job, rejection reason model and audit event before launching.
- Existing private resident receipts and maintenance attachments require their own security review; this new scan workflow does not automatically cover those buckets.
