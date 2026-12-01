# Secure upload scan worker setup

The database already provides lease-protected scan RPCs for quarantined uploads. The Edge Function at `supabase/functions/secure-upload-scan/index.ts` connects those RPCs to an external scanner gateway.

## Required Edge Function secrets

Configure these secrets before invoking the worker:

- `LIFELEDGER_SCANNER_URL`
- `LIFELEDGER_SCAN_WORKER_SECRET`
- `LIFELEDGER_SCAN_WORKER_ID`

Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to the function runtime.

The function refuses to claim an upload while a required secret is missing.

## Scanner gateway contract

The worker sends the quarantined bytes to:

`POST {LIFELEDGER_SCANNER_URL}/scan`

Request headers include:

- `content-type`
- `x-claimed-size-bytes`

The gateway returns JSON with this shape:

```json
{
  "outcome": "passed",
  "detected_mime": "image/jpeg",
  "actual_size_bytes": 12345,
  "sha256": "64 lowercase hexadecimal characters",
  "reason": null
}
```

Allowed outcomes are `passed`, `infected`, and `rejected`. A passed result must match the worker's local MIME detection, byte length, and SHA-256 digest. Any mismatch is recorded as rejected.

## Invocation

Send a service-authenticated request with the worker secret:

```http
POST /functions/v1/secure-upload-scan
Authorization: Bearer <service-role-or-worker-jwt>
x-worker-secret: <LIFELEDGER_SCAN_WORKER_SECRET>
Content-Type: application/json

{"upload_id":"<quarantined-upload-uuid>"}
```

The worker uses the database lease and retry controls. It never exposes quarantine objects to the browser.

## Remaining processing stage

A passed scan leaves the upload in the database's scanning state. The image-processing worker must decode and sanitize supported images into the private `hoa-upload-sanitized` bucket, call `hoa_record_secure_image_processing`, then complete the approved release through the existing release RPCs.
