import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { processPhoto, scannerEndpoint } from '../property-photo-upload/processing.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const SCANNER_URL = Deno.env.get('LIFELEDGER_SCANNER_URL') || '';
const WORKER_SECRET = Deno.env.get('LIFELEDGER_SCAN_WORKER_SECRET') || '';
const WORKER_ID = Deno.env.get('LIFELEDGER_SCAN_WORKER_ID') || 'lifeledger-secure-upload-scan';

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8' },
});

function failClosedConfiguration() {
  return !SUPABASE_URL || !SERVICE_ROLE_KEY || !SCANNER_URL || !scannerEndpoint() || !WORKER_SECRET;
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function detectMime(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 8
      && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e
      && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a
      && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return 'image/png';
  }
  if (bytes.length >= 12
      && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46
      && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45
      && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return 'image/webp';
  }
  if (bytes.length >= 5
      && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44
      && bytes[3] === 0x46 && bytes[4] === 0x2d) {
    return 'application/pdf';
  }
  return null;
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function claimUpload(supabase, uploadId) {
  const { data, error } = await supabase.rpc('hoa_claim_secure_upload_scan', {
    p_upload_id: uploadId,
    p_worker_id: WORKER_ID,
  });
  if (error) throw error;
  return Array.isArray(data) ? data[0] : data;
}

async function finishScan(supabase, claim, outcome, detectedMime, actualSize, digest, reason) {
  const { data, error } = await supabase.rpc('hoa_finish_secure_upload_scan', {
    p_upload_id: claim.upload_id,
    p_lease_token: claim.lease_token,
    p_worker_id: WORKER_ID,
    p_outcome: outcome,
    p_detected_mime: detectedMime,
    p_actual_size_bytes: actualSize,
    p_sha256: digest,
    p_reason: reason || null,
  });
  if (error) throw error;
  return data;
}

async function scannerResult(bytes, claim) {
  const endpoint = scannerEndpoint();
  if (!endpoint) throw new Error('scanner_unconfigured');
  const token = Deno.env.get('LIFELEDGER_SCANNER_TOKEN');
  const response = await fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: {
      'content-type': claim.claimed_mime,
      'x-claimed-size-bytes': String(claim.claimed_size_bytes),
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    body: bytes,
  });
  if (!response.ok) throw new Error(`scanner_http_${response.status}`);
  const result = await response.json();
  if (!['passed', 'infected', 'rejected'].includes(result?.outcome)) {
    throw new Error('scanner_invalid_outcome');
  }
  return result;
}

Deno.serve(async request => {
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  if (failClosedConfiguration()) return json(503, { error: 'scanner_unconfigured' });
  if (request.headers.get('x-worker-secret') !== WORKER_SECRET) {
    return json(401, { error: 'worker_unauthorized' });
  }

  let body;
  try { body = await request.json(); }
  catch { return json(400, { error: 'invalid_json' }); }

  const uploadId = String(body?.upload_id || '').trim();
  if (!isUuid(uploadId)) return json(400, { error: 'invalid_upload_id' });

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: upload, error: lookupError } = await supabase.from('hoa_secure_uploads')
    .select('id,subdivision_id,uploaded_by,scanned_at,state,purpose,claimed_mime,upload_received_at')
    .eq('id', uploadId).maybeSingle();
  if (lookupError) return json(502, { error: 'scan_lookup_failed' });
  if (!upload || !upload.upload_received_at) return json(404, { error: 'upload_not_claimable' });
  if (['property_photo', 'announcement_media', 'incident_evidence'].includes(upload.purpose) &&
      upload.claimed_mime === 'image/jpeg') {
    if (['clean', 'rejected', 'revoked', 'expired'].includes(upload.state)) return json(200, { state: upload.state });
    try {
      const endpoint = scannerEndpoint();
      if (!endpoint) return json(503, { error: 'scanner_unconfigured' });
      await processPhoto(supabase, upload, endpoint);
      const { data: updated, error } = await supabase.from('hoa_secure_uploads').select('state').eq('id', uploadId).single();
      if (error) throw error;
      return json(200, { state: updated.state });
    } catch {
      return json(409, { error: 'image_processing_requires_retry' });
    }
  }
  let claim;
  try {
    claim = await claimUpload(supabase, uploadId);
  } catch {
    return json(409, { error: 'scan_claim_failed' });
  }
  if (!claim) return json(404, { error: 'upload_not_claimable' });

  let bytes;
  try {
    const { data, error } = await supabase.storage
      .from('hoa-upload-quarantine')
      .download(claim.quarantine_path);
    if (error) throw error;
    bytes = new Uint8Array(await data.arrayBuffer());
  } catch {
    try { await finishScan(supabase, claim, 'failed', null, null, null, 'quarantine_download_failed'); }
    catch { /* The lease recovery report handles an incomplete completion. */ }
    return json(502, { error: 'quarantine_download_failed' });
  }

  const detectedMime = detectMime(bytes);
  const actualSize = bytes.byteLength;
  const digest = await sha256(bytes);

  let result;
  try {
    result = await scannerResult(bytes, claim);
  } catch {
    try { await finishScan(supabase, claim, 'failed', detectedMime, actualSize, digest, 'scanner_request_failed'); }
    catch { /* The lease recovery report handles an incomplete completion. */ }
    return json(502, { error: 'scanner_request_failed' });
  }

  let outcome = result.outcome;
  let reason = result.reason ? String(result.reason).slice(0, 255) : null;
  if (outcome === 'passed'
      && (detectedMime !== claim.claimed_mime
        || actualSize !== Number(claim.claimed_size_bytes)
        || result.detected_mime !== detectedMime
        || result.actual_size_bytes !== actualSize
        || result.sha256 !== digest)) {
    outcome = 'rejected';
    reason = 'scan_metadata_mismatch';
  }

  try {
    const state = await finishScan(
      supabase,
      claim,
      outcome,
      detectedMime,
      actualSize,
      digest,
      reason,
    );
    return json(200, {
      upload_id: claim.upload_id,
      outcome,
      state,
      detected_mime: detectedMime,
      actual_size_bytes: actualSize,
      sha256: digest,
    });
  } catch {
    return json(502, { error: 'scan_completion_failed' });
  }
});
