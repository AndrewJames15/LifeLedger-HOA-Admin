const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const main = readFileSync(join(__dirname, '..', 'main.js'), 'utf8');
const start = main.indexOf('async function startMfaSetup(');
const end = main.indexOf("el('mfaStart').addEventListener", start);
assert.ok(start >= 0 && end > start);

function loadEnrollment(mfa) {
  const elements = {
    mfaQr: {}, mfaSecret: {}, mfaSetup: { hidden: true }, mfaStart: { hidden: false },
    mfaEnrollCode: { focus() {} },
  };
  const context = {
    db: { auth: { mfa } },
    crypto: webcrypto,
    el: id => elements[id],
    enrollingFactor: null,
    mfaFeedback() {},
    hideMfaSecrets() {},
    async init() {},
    notice() {},
  };
  const enrollment = runInNewContext(
    `${main.slice(start, end)}\n({ startMfaSetup, submitMfaCode })`, context,
  );
  return { ...enrollment, context, elements };
}

test('a duplicate name gets a fresh enrollment and verifies the new factor', async () => {
  const names = [];
  const qrCode = 'data:image/svg+xml,example';
  const app = loadEnrollment({
    async enroll({ factorType, friendlyName }) {
      assert.equal(factorType, 'totp');
      names.push(friendlyName);
      if (names.length === 1) return { error: { code: 'mfa_factor_name_conflict' } };
      return { data: { id: 'new-factor', totp: { qr_code: qrCode } } };
    },
    async challenge({ factorId }) {
      assert.equal(factorId, 'new-factor');
      return { data: { id: 'test-challenge' } };
    },
    async verify({ factorId, challengeId, code }) {
      assert.equal(factorId, 'new-factor');
      assert.equal(challengeId, 'test-challenge');
      assert.equal(code, '012345');
      return { error: null };
    },
  });

  await app.startMfaSetup();
  assert.equal(names.length, 2);
  assert.equal(names[0], 'LifeLedger HOA website');
  assert.match(names[1], /^LifeLedger HOA website \d+-\d+$/);
  assert.equal(app.elements.mfaQr.src, qrCode);
  assert.equal(app.elements.mfaSetup.hidden, false);
  assert.equal(app.elements.mfaStart.hidden, true);
  await app.submitMfaCode(app.context.enrollingFactor, '012345');
  assert.equal(app.context.enrollingFactor, null);
});

test('an unrelated Auth error does not retry enrollment', async () => {
  const error = new Error('Authenticator enrollment is disabled');
  let requests = 0;
  const app = loadEnrollment({
    async enroll() { requests += 1; return { error }; },
  });

  await assert.rejects(app.startMfaSetup(), error);
  assert.equal(requests, 1);
  assert.equal(app.elements.mfaSetup.hidden, true);
});
