/**
 * Module 16 — Finance resident-details and receipt preview source regression.
 * No database, network or credentials. Run only AFTER guarded main.js patch.
 */
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const main=read('main.js');
const payments=read('online-payments.js');
const details=read('finance-resident-detail.js');
const html=read('index.html'),css=read('module16-finance.css');
const code=s=>new Function(s.replace(/^import[^\n]*\n/gm,'')
 .replace(/\bexport\s+(?=async function|function|const|let|class)/g,''));
code(payments);code(details);
assert.ok(main.includes("rpc('hoa_announcement_change',{p_action:'create'"),
 'Protected 038A V2 publishing RPC missing from local main.js.');
assert.ok(main.includes('renderFacilitiesBookings'),
 'Guarded Facilities integration missing. Apply earlier Module 16 patch first.');
assert.ok(main.includes("c.classList.add('ll-finance-manual-claim-card')"),
 'Run qa/module16/apply-finance-resident-review.ps1 before this test.');
assert.ok(!main.includes("./online-payments.js?v=qr-election-20261109"),
 'Online payment review imports are still using old asset version.');
assert.ok(main.includes("./online-payments.js?v=m16-finance-review-20261113"));
assert.ok(payments.includes("finance-resident-detail.js?v=m16-finance-20261113"),
 'Finance helper import missing.');
assert.ok(payments.includes('ll-finance-submission-card'),
 'Whole-card payment review button missing.');
assert.ok(payments.includes('renderPaymentResidentContext(profile,ctx)'),
 'Resident identity panel not wired.');
assert.ok(payments.includes("'proof/'+subdivisionId+'/'+s.submitted_by+'/'+s.id+'/'"),
 'Evidence path-scoping guard missing.');
assert.ok(payments.includes("db.from('hoa_online_payment_evidence')"),
 'Submitted receipt evidence query missing.');
assert.ok(payments.includes("db.storage.from(bucket).createSignedUrl(path,120)"),
 'Private short-lived receipt link missing.');
assert.ok(payments.includes("state.receiptCount=Math.max(0,state.receiptCount-1)"),
 'Failed receipt-image preview must not remain eligible for approval.');
assert.ok(payments.includes('state.residentMatched&&state.amountMatched'),
 'Identity and charge verification must gate approval.');
assert.ok(payments.includes('approvalCheck.checked'),
 'Independent bank-ledger confirmation gate missing.');
assert.ok(payments.includes("rpc(db,'hoa_online_review_payment'"),
 'Existing audited payment review RPC changed/missing.');
assert.ok(details.includes("context.role==='admin'"),
 'Role context gate missing.');
assert.ok(details.includes(".eq('subdivision_id',subdivisionId)"),
 'Subdivision scoping missing.');
assert.ok(details.includes(".eq('user_id',submittedBy)"),
 'Submitting resident identity filter missing.');
assert.ok(details.includes("charge.property_id===propertyId"),
 'Property/charge match missing.');
assert.ok(details.includes("member.status==='active'"),
 'Verified active membership gate missing.');
assert.ok(details.includes('This flow does not upload a receipt image'),
 'Manual reference-only claim must not pretend to have an uploaded receipt.');
assert.ok(css.includes('.ll-finance-image-expanded'),
 'Full-size receipt image layout missing.');
assert.ok(html.includes('module16-finance.css?v=m16-finance-review-20261113'),
 'Finance CSS cache version missing.');
assert.ok(!payments.slice(payments.indexOf('export async function renderPaymentVerification')).includes("select('*')"),
 'Finance payment verification must use explicit field projections.');
console.log('PASS Finance JavaScript parses; clickable payment submission cards and resident profiles are wired.');
console.log('PASS Scoped Admin resident/property/charge lookup and private short-lived receipt links.');
console.log('PASS Manual reference-only claims do not imply an uploaded receipt.');
console.log('PASS Approval UI gates identity, amount, evidence and independent bank check.');
console.log('PASS Existing audited server RPC and protected local 038A V2 call remain intact.');
console.log('PENDING Authenticated browser, RLS, storage file availability and malware scan backend QA.');
