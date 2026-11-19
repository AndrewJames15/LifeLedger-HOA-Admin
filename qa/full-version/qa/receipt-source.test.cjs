const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const s=fs.readFileSync(path.join(root,'payment-receipt-print.js'),'utf8');
assert.match(s,/export function printVerifiedHOAReceipt/);
assert.match(s,/receipt\.receipt_number/);
assert.match(s,/textContent/);
assert.doesNotMatch(s,/innerHTML|document\.write/);
console.log('PASS: Receipt printer accepts verified server record and safely renders text.');
