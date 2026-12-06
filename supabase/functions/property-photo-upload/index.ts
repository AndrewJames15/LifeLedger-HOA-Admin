import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.118.0';
import { isJpeg, maxPhotoBytes, processPhoto, quarantineBucket, rpc, scannerEndpoint } from './processing.ts';

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type, x-subdivision-id, x-property-id, x-photo-name',
};
const session = { auth: { persistSession: false, autoRefreshToken: false } };
const purpose = 'property_photo';

class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function json(status: number, data: Record<string, unknown>) {
  return Response.json(data, { status, headers: { ...cors, 'Cache-Control': 'no-store' } });
}

async function readBody(request: Request, maxSize: number) {
  if (!request.body || Number(request.headers.get('content-length')) > maxSize) {
    throw new RequestError(413, 'The upload exceeds the size limit.');
  }
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxSize);
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.length > maxSize) {
        await reader.cancel();
        throw new RequestError(413, 'The upload exceeds the size limit.');
      }
      bytes.set(value, size);
      size += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  return bytes.subarray(0, size);
}

type Target = { subdivision: string; property: string };
type StoredPhoto = {
  id: string; subdivision_id: string; uploaded_by: string; state: string;
  upload_received_at: string | null; scanned_at: string | null;
};

async function getPhoto(service: SupabaseClient, target: Target, id: string): Promise<StoredPhoto> {
  const { data, error } = await service.from('hoa_secure_uploads')
    .select('id,subdivision_id,uploaded_by,state,upload_received_at,scanned_at')
    .eq('id', id).eq('subdivision_id', target.subdivision).eq('target_id', target.property)
    .eq('purpose', purpose).maybeSingle();
  if (error) throw error;
  if (!data) throw new RequestError(404, 'Photo unavailable for this property.');
  return data;
}

async function receivePhoto(client: SupabaseClient, service: SupabaseClient, request: Request, target: Target) {
  let name;
  try { name = decodeURIComponent(request.headers.get('x-photo-name') || '').trim(); }
  catch { throw new RequestError(400, 'The photo name is invalid.'); }
  if (!name || name.length > 255 || /[/\\\u0000-\u001f\u007f]/.test(name)) {
    throw new RequestError(400, 'Choose a photo with a valid file name.');
  }
  const bytes = await readBody(request, maxPhotoBytes);
  if (!isJpeg(bytes)) throw new RequestError(415, 'Choose a supported photo.');

  let row;
  try {
    [row] = await rpc(client, 'hoa_register_secure_upload', {
      p_subdivision_id: target.subdivision, p_target_id: target.property, p_purpose: purpose,
      p_original_name: name, p_claimed_mime: 'image/jpeg', p_claimed_size_bytes: bytes.byteLength,
    });
  } catch (error) {
    if ((error as { code?: string }).code === 'P0001') {
      throw new RequestError(409, 'This property is unavailable for upload or the hourly upload limit has been reached.');
    }
    throw error;
  }
  const { error } = await service.storage.from(quarantineBucket)
    .upload(row.quarantine_path, bytes, { contentType: 'image/jpeg', upsert: false });
  if (error) throw new RequestError(502, 'Photo upload could not be confirmed. Refresh the photo list before retrying.');
  return getPhoto(service, target, row.upload_id);
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return json(405, { error: 'Use POST to submit property photos.' });
  try {
    const authorization = request.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) throw new RequestError(401, 'Sign in to manage property photos.');

    const subdivision = request.headers.get('x-subdivision-id') || '';
    const property = request.headers.get('x-property-id') || '';
    if (!idPattern.test(subdivision) || !idPattern.test(property)) {
      throw new RequestError(400, 'Choose an active property.');
    }
    const target = { subdivision, property };
    const url = Deno.env.get('SUPABASE_URL');
    const publicKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !publicKey || !serviceKey) throw new RequestError(503, 'Photo storage is unavailable.');
    const client = createClient(url, publicKey, { ...session, global: { headers: { Authorization: authorization } } });
    const { data: identity, error: identityError } = await client.auth.getUser(authorization.slice(7));
    if (identityError || !identity.user) throw new RequestError(401, 'Sign in again to manage property photos.');
    if (!await rpc(client, 'hoa_has_role', { p_subdivision: subdivision, p_roles: ['admin'] })) {
      throw new RequestError(403, 'Administrator verification is required to manage property photos.');
    }
    const { data: activeProperty, error: propertyError } = await client.from('hoa_properties').select('id')
      .eq('id', property).eq('subdivision_id', subdivision).is('archived_at', null).maybeSingle();
    if (propertyError) throw propertyError;
    if (!activeProperty) throw new RequestError(404, 'Choose an active property.');

    const service = createClient(url, serviceKey, session);
    const mime = request.headers.get('Content-Type')?.split(';')[0].trim();
    const isUpload = mime === 'image/jpeg';
    let photo;
    if (isUpload) {
      photo = await receivePhoto(client, service, request, target);
    } else if (mime === 'application/json') {
      const raw = await readBody(request, 2048);
      let body;
      try { body = JSON.parse(new TextDecoder().decode(raw)); }
      catch { throw new RequestError(400, 'The photo request is invalid.'); }
      if (typeof body?.upload_id !== 'string' || !idPattern.test(body.upload_id)) {
        throw new RequestError(400, 'Choose a photo to process.');
      }
      photo = await getPhoto(service, target, body.upload_id);
    } else {
      throw new RequestError(415, 'Choose a supported photo.');
    }

    if (['clean', 'revoked', 'rejected'].includes(photo.state)) return json(200, { state: photo.state });
    if (!photo.upload_received_at) {
      await rpc(service, 'hoa_mark_secure_upload_received', { p_upload_id: photo.id });
    }
    const endpoint = scannerEndpoint();
    if (!endpoint) return json(202, {
      state: photo.state, message: 'Photo is private and awaiting scan service setup.',
    });
    try {
      await processPhoto(service, photo, endpoint);
    } catch {
      // Another worker may be releasing the image. The recorded state remains authoritative.
      console.warn('Property photo release requires a retry.');
    }
    const current = await getPhoto(service, target, photo.id);
    return json(isUpload ? 201 : 200, { state: current.state });
  } catch (error) {
    if (error instanceof RequestError) return json(error.status, { error: error.message });
    console.warn('Property photo request could not be completed.');
    return json(503, { error: 'Refresh the photo list to check the upload, then try again.' });
  }
});
