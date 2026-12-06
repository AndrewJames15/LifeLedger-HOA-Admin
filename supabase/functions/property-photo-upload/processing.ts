import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.118.0';
import { decode } from 'npm:jpeg-js@0.4.4';
import { PNG } from 'npm:pngjs@7.0.0';

export const quarantineBucket = 'hoa-upload-quarantine';
export const maxPhotoBytes = 2 * 1024 * 1024;
const sanitizedBucket = 'hoa-upload-sanitized';
const approvedBucket = 'hoa-upload-approved';
const workerId = 'lifeledger-property-photo';

type Photo = { id: string; subdivision_id: string; uploaded_by: string; scanned_at: string | null };
type ScanClaim = { lease_token: string; quarantine_path: string; claimed_mime: string; claimed_size_bytes: number };
type Release = {
  release_token: string; sanitized_path: string; sanitized_sha256: string;
  sanitized_size_bytes: number; approved_path: string;
};

export async function rpc(db: SupabaseClient, name: string, args: Record<string, unknown>) {
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data;
}

async function download(db: SupabaseClient, bucket: string, path: string, maxSize: number) {
  const { data, error } = await db.storage.from(bucket).download(path);
  if (error || !data || data.size < 1 || data.size > maxSize) throw new Error('Photo download failed');
  return new Uint8Array(await data.arrayBuffer());
}

async function sha256(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function isJpeg(bytes: Uint8Array) {
  return bytes.length >= 16 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

export function scannerEndpoint() {
  const configured = Deno.env.get('LIFELEDGER_SCANNER_URL');
  if (!configured) return null;
  try {
    const base = new URL(configured);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) return null;
    base.pathname = base.pathname.replace(/\/+$/, '') + '/scan';
    return base.href;
  } catch {
    return null;
  }
}

async function scanPhoto(endpoint: string, bytes: Uint8Array, digest: string) {
  const scannerToken = Deno.env.get('LIFELEDGER_SCANNER_TOKEN');
  const response = await fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: {
      'content-type': 'image/jpeg', 'x-claimed-size-bytes': String(bytes.byteLength),
      ...(scannerToken ? { authorization: 'Bearer ' + scannerToken } : {}),
    },
    body: bytes,
  });
  if (!response.ok) throw new Error('Scanner unavailable');
  const result = await response.json();
  if (result?.outcome === 'infected' || result?.outcome === 'rejected') return result.outcome;
  if (result?.outcome !== 'passed') throw new Error('Unexpected scanner result');
  return result.detected_mime === 'image/jpeg' && result.actual_size_bytes === bytes.byteLength &&
    result.sha256 === digest ? 'passed' : 'rejected';
}

function sanitize(bytes: Uint8Array) {
  const photo = decode(bytes, {
    useTArray: true, tolerantDecoding: false, maxResolutionInMP: 2.1, maxMemoryUsageInMB: 32,
  });
  if (photo.width < 1 || photo.width > 1440 || photo.height < 1 || photo.height > 1440) {
    throw new Error('Photo dimensions out of range');
  }
  // Encode the decoded pixels into a new PNG so only the image content is released.
  const png = PNG.sync.write(photo, { colorType: 2, filterType: 0, deflateLevel: 3 });
  return { png: new Uint8Array(png), width: photo.width, height: photo.height };
}

async function scanAndSanitize(db: SupabaseClient, photo: Photo, endpoint: string) {
  const [claim]: ScanClaim[] = await rpc(db, 'hoa_claim_secure_upload_scan', {
    p_upload_id: photo.id, p_worker_id: workerId,
  });
  if (!claim) return false;

  const args = { p_upload_id: photo.id, p_lease_token: claim.lease_token, p_worker_id: workerId };
  const finish = (outcome: string, reason: string) => rpc(db, 'hoa_finish_secure_upload_scan', {
    ...args, p_outcome: outcome, p_reason: reason,
  });
  try {
    const bytes = await download(db, quarantineBucket, claim.quarantine_path, maxPhotoBytes);
    if (claim.claimed_mime !== 'image/jpeg' || bytes.byteLength !== Number(claim.claimed_size_bytes) || !isJpeg(bytes)) {
      await finish('rejected', 'invalid_jpeg_metadata');
      return false;
    }
    const digest = await sha256(bytes);
    const outcome = await scanPhoto(endpoint, bytes, digest);
    if (outcome !== 'passed') {
      await finish(outcome, 'scanner_rejected_photo');
      return false;
    }

    let clean;
    try {
      clean = sanitize(bytes);
    } catch {
      await finish('rejected', 'invalid_jpeg_pixels');
      return false;
    }
    const path = `processed/${photo.subdivision_id}/${photo.uploaded_by}/${photo.id}/${claim.lease_token}/image.png`;
    const { error } = await db.storage.from(sanitizedBucket).upload(path, clean.png, { contentType: 'image/png' });
    if (error) throw error;

    await rpc(db, 'hoa_complete_property_photo_scan', {
      ...args, p_source_sha256: digest, p_source_size_bytes: bytes.byteLength,
      p_sanitized_sha256: await sha256(clean.png), p_sanitized_size_bytes: clean.png.byteLength,
      p_sanitized_storage_path: path, p_sanitized_width: clean.width, p_sanitized_height: clean.height,
    });
    return true;
  } catch {
    try {
      await finish('failed', 'photo_processing_failed');
    } catch {
      // The completed scan or its existing lease controls the next retry.
    }
    return false;
  }
}

export async function processPhoto(db: SupabaseClient, photo: Photo, endpoint: string) {
  if (!photo.scanned_at && !await scanAndSanitize(db, photo, endpoint)) return;

  const [release]: Release[] = await rpc(db, 'hoa_claim_secure_image_release', {
    p_upload_id: photo.id, p_worker_id: workerId,
  });
  const size = Number(release.sanitized_size_bytes);
  const sanitized = await download(db, sanitizedBucket, release.sanitized_path, size);
  if (sanitized.byteLength !== size || await sha256(sanitized) !== release.sanitized_sha256) {
    throw new Error('Sanitized photo integrity mismatch');
  }

  const { error } = await db.storage.from(approvedBucket).upload(release.approved_path, sanitized, { contentType: 'image/png' });
  if (error) throw error;
  const stored = await download(db, approvedBucket, release.approved_path, size);
  await rpc(db, 'hoa_finish_secure_image_release', {
    p_upload_id: photo.id, p_release_token: release.release_token, p_worker_id: workerId,
    p_approved_path: release.approved_path, p_verified_size_bytes: stored.byteLength, p_verified_sha256: await sha256(stored),
  });
}
