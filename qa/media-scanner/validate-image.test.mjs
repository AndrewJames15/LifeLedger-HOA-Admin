import test from 'node:test';
import assert from 'node:assert/strict';

import {
  inspectImageCandidate,
  MAX_IMAGE_BYTES
} from '../../services/media-scanner/validate-image.mjs';

test('rejects empty files', () => {
  assert.throws(
    () => inspectImageCandidate(new Uint8Array()),
    /too small/
  );
});

test('rejects unsupported signatures', () => {
  assert.throws(
    () => inspectImageCandidate(new Uint8Array(32)),
    /Unsupported/
  );
});

test('rejects files larger than 25 MiB', () => {
  assert.throws(
    () => inspectImageCandidate(
      new Uint8Array(MAX_IMAGE_BYTES + 1)
    ),
    /exceeds/
  );
});

test('identifies a PNG signature as an untrusted candidate', () => {
  const bytes = new Uint8Array(32);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);

  const result = inspectImageCandidate(bytes);

  assert.equal(result.format, 'png');
  assert.equal(result.mimeType, 'image/png');
  assert.equal(result.status, 'candidate_only');
});

test('identifies a JPEG signature as an untrusted candidate', () => {
  const bytes = new Uint8Array(32);
  bytes.set([255, 216, 255]);

  const result = inspectImageCandidate(bytes);

  assert.equal(result.format, 'jpeg');
  assert.equal(result.status, 'candidate_only');
});

test('identifies a WebP signature as an untrusted candidate', () => {
  const bytes = new Uint8Array(32);
  bytes.set(Buffer.from('RIFF'), 0);
  bytes.set(Buffer.from('WEBP'), 8);

  const result = inspectImageCandidate(bytes);

  assert.equal(result.format, 'webp');
  assert.equal(result.status, 'candidate_only');
});