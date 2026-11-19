# LifeLedger full-version management features — first safe implementation
This adds **Print / Save PDF** to verified receipt rows, using the existing server-issued receipt number, timestamp and amount. No new number is issued and printing does not approve or modify a payment. The printed document is a verified HOA payment acknowledgment, **not** a BIR tax invoice.

## Windows PowerShell — import ONLY new files
```powershell
cd C:\LifeLedger_Hoa-Admin
git fetch https://github.com/AndrewJames15/LifeLedger-HOA-Admin.git refs/heads/work/full-version-qa-20261119
git restore --source=FETCH_HEAD --worktree -- qa/full-version/payment-receipt-print.js qa/full-version/apply-local-receipt.cjs qa/full-version/qa/receipt-source.test.cjs qa/full-version/CRUD_MATRIX.md
node .\qa\full-version\qa\receipt-source.test.cjs
node .\qa\full-version\apply-local-receipt.cjs
# Dry run must pass. Then:
node .\qa\full-version\apply-local-receipt.cjs --apply
node --check .\main.js
node --check .\payment-receipt-print.js
```
The installer backs up your existing main.js, refuses incompatible local code, and does not deploy or modify Supabase, Android or migrations.
In HOA Admin -> HOA Dues -> Verified receipts & billing adjustments, choose **Print / Save PDF**. Browser popups must be allowed.

**This is Phase 1 of CRUD rollout, not all-module CRUD completion.** Follow CRUD_MATRIX.md for subsequent modules and integration tests.
