# LifeLedger Module 16 — Finance Resident Verification and Receipt Review

Date: 2026-11-13 (Asia/Manila). Feature branch: feature/module16-dashboard-quickactions.
Status: GitHub source committed; local protected main.js integration and staging browser/RLS QA still required.

## What is implemented

1. Payment Verification (online bank/e-wallet claims) now renders fully clickable,
   keyboard accessible claim cards. The Admin opens a detail dialog with
   resident name, contact phone, active HOA membership, verified Phase / Block /
   Lot address, charge amount and status, sender, transfer reference, amount
   and payment method.
2. The resident lookup uses the submitting user ID, selected subdivision ID,
   property ID and charge ID. The UI distinguishes the submitting resident
   account from the resident-entered transfer sender and flags mismatches.
   Contact email is not available in the existing membership projection and is
   deliberately NOT fetched from auth.users or guessed.
3. Receipt evidence is retrieved from the existing
   hoa_online_payment_evidence metadata table, and stored images/PDFs are
   opened only using short-lived (120s) signed links in the private
   hoa-online-proofs bucket. Paths must match the expected
   proof/subdivision/user/submission namespace. JPG/PNG files have larger
   inline previews and an optional enlarged dialog. PDFs use an external
   temporary private link instead of embedding unknown PDF scripts.
4. Missing, mismatched or inaccessible proofs show explicit warnings rather
   than a blank gallery. A failed image preview invalidates approval readiness.
5. For a pending online claim, the **client-side** Approve button is disabled
   unless the active submitting resident, property and charge match; amounts
   match to cents; at least one private evidence link can be issued; and the
   administrator checks independent bank-ledger confirmation.
   The existing hoa_online_review_payment RPC remains unchanged and MUST
   continue enforcing authorization and payment validation on the server.
6. The traditional HOA Dues reference-only claim card can open a resident/
   property detail dialog for Admin users. It explicitly says no receipt image
   was uploaded in that workflow. This change does NOT fabricate an image or
   alter manual claim approval/rejection.
7. Both types of private review dialog close on HOA context change or logout,
   preventing a previous subdivision's details from persisting on screen.
8. No private resident contact data is added to CSV exports, and the source
   uses textContent rather than unsafe insertion of resident or receipt text.

## Protected local source integration

GitHub main.js is intentionally unchanged: the user's LOCAL main.js includes
uncommitted tested Migration 038A V2 publishing RPC and prior Module 16
Announcements and Facilities route merges.

After fetching and fast-forwarding the branch, run
qa/module16/apply-finance-resident-review.ps1. It is idempotent, checks the
038A RPC and prior Facilities route, backs up local main.js, adds a safe
manual-claim details action and updates the old online-payments.js dynamic import
version, then validates JavaScript with rollback on failure.

The script does not write to Supabase or remove any module.

## Required testing

- node --check main.js
- node --check online-payments.js
- node --check finance-resident-detail.js
- node qa/module16/phase1-source-smoke.cjs
- node qa/module16/phase2-source-smoke.cjs
- node qa/module16/facilities-merge-source-smoke.cjs
- node qa/module16/finance-resident-review-source-smoke.cjs
- git diff --check

Browser QA: qa/module16/finance-resident-review-browser-smoke.js
(Read and inspect script before running in DevTools. It opens dialogs but makes
no payment changes. Results contain only pass/fail and file counts, not PII.)
Confirm real Admin account, mixed status submissions, private JPG/PNG/PDF receipts,
zoom, expired link handling, missing attachments, mobile responsiveness, dark
mode, HOA switch/signout, and normal approval/rejection on disposable staging
records only.

## Security limitations and separate approval gates

- Existing upload validation in the Resident mobile screen checks MIME and
  magic bytes; that is **not** a complete malware or file safety scanner.
  Do not claim uploads are virus-scanned unless a quarantined, server-side
  scanning and promotion workflow is verified and approved.
- A signed URL or thumbnail proves only a permitted view path, not a valid
  transfer. Bank-ledger reconciliation and fraud checks remain independent.
- The UI adds an approval gate, but **only the server RPC and RLS policies
  provide authoritative security**. Verify those policies before deployment.
- Finance review is currently Admin-only. Extending access to Secretary or
  Finance staff requires a separately reviewed role authorization design.
- The reference-only HOA Dues path has no receipt image; use the supported
  online proof workflow for receipt attachments rather than creating an
  unsupported file path.
- Source-only work has NOT changed the upload pipeline, evidence bucket policy,
  RLS, review RPC, payment charges, ledger allocations, or resident records.
- Audit staging safely via
  qa/module16/finance-evidence-security.READ_ONLY.sql. It inspects bucket
  privacy, table policies and evidence scan fields; it performs no writes.
- Do not put private resident names, phone numbers, account details,
  signed receipt URLs or upload files into public issue reports or QA logs.
