/** Read-only source contract check for Admin SMS login and phone verification. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');

for (const contract of [
  'adminSmsPhone',
  'adminSmsCode',
  'db.auth.signInWithOtp({phone,options:{shouldCreateUser:false}})',
  "db.auth.verifyOtp({phone,token:code,type:'sms'})",
  'securityPhone',
  'db.auth.updateUser({phone})',
  "db.auth.verifyOtp({phone,token:code,type:'phone_change'})",
]) {
  assert.ok(index.includes(contract) || main.includes(contract), `Missing Admin SMS contract: ${contract}`);
}

assert.match(main, /normalizeAdminSmsPhone/);
assert.match(main, /normalizeSecurityPhone/);
assert.ok(main.includes(String.raw`const INTERNATIONAL_PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;`));
assert.ok(main.includes(String.raw`const SMS_CODE_PATTERN = /^\d{6}$/;`));
assert.match(main, /shouldCreateUser:false/);
assert.match(main, /phone_change/);

console.log('PASS Admin SMS login and authenticated phone verification source contracts');
