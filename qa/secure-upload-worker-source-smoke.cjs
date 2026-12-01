/** Read-only source contract check for the secure upload scan worker. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const worker = fs.readFileSync(
  path.join(__dirname, '..', 'supabase', 'functions', 'secure-upload-scan', 'index.ts'),
  'utf8',
);

for (const contract of [
  'hoa_claim_secure_upload_scan',
  'hoa_finish_secure_upload_scan',
  'hoa-upload-quarantine',
  'LIFELEDGER_SCANNER_URL',
  'LIFELEDGER_SCAN_WORKER_SECRET',
  'scanner_unconfigured',
  'x-worker-secret',
  'crypto.subtle.digest',
  'detected_mime',
  'sha256',
]) {
  assert.ok(worker.includes(contract), `Missing secure-upload worker contract: ${contract}`);
}

assert.match(worker, /return json\(503, \{ error: 'scanner_unconfigured' \}\)/);
assert.match(worker, /outcome === 'passed'/);
assert.match(worker, /scan_metadata_mismatch/);

console.log('PASS secure upload scan worker source contracts');
