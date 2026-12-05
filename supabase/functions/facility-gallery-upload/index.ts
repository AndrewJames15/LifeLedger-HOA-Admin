import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { decode, encode } from "npm:jpeg-js@0.4.4";

const bucketName = "hoa-facility-gallery";
const maxBytes = 2 * 1024 * 1024;
const maxSide = 1440;
const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type, x-facility-id",
};

function json(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: cors });
}

async function readPhoto(request: Request): Promise<Uint8Array> {
  if (!request.body || Number(request.headers.get("content-length")) > maxBytes) throw new Error("Photo too large");
  const reader = request.body.getReader();
  const buffer = new Uint8Array(maxBytes);
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.length > maxBytes) {
        await reader.cancel();
        throw new Error("Photo too large");
      }
      buffer.set(value, size);
      size += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  return buffer.subarray(0, size);
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return json(405, { error: "Only photo submissions are accepted." });

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json(401, { error: "Sign in as an HOA administrator." });
  const facility = request.headers.get("x-facility-id");
  if (!facility || !idPattern.test(facility)) return json(400, { error: "Choose a saved facility." });

  const url = Deno.env.get("SUPABASE_URL");
  const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !publicKey || !serviceKey) return json(503, { error: "Gallery storage is unavailable." });

  const client = createClient(url, publicKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: identity, error: identityError } = await client.auth.getUser(authorization.slice(7));
  if (identityError || !identity.user) return json(401, { error: "Sign in again to upload photos." });

  const { data: subdivision, error: scopeError } = await client.rpc("hoa_facility_photo_scope", { p_facility: facility });
  if (scopeError || !subdivision) return json(403, { error: "Only HOA administrators can upload facility photos." });
  if (request.headers.get("content-type") !== "image/jpeg") return json(415, { error: "Select a supported facility photo." });

  let bytes: Uint8Array;
  try {
    const input = await readPhoto(request);
    if (input[0] !== 0xff || input[1] !== 0xd8) throw new Error("Invalid JPEG");
    const photo = decode(input, {
      useTArray: true,
      tolerantDecoding: false,
      maxResolutionInMP: 2.1,
      maxMemoryUsageInMB: 32,
    });
    if (photo.width < 1 || photo.height < 1 || photo.width > maxSide || photo.height > maxSide) {
      throw new Error("Invalid photo dimensions");
    }
    // Re-encode pixels without the uploaded file's metadata or trailing data.
    bytes = encode({ width: photo.width, height: photo.height, data: photo.data }, 82).data;
    if (bytes.byteLength > maxBytes) throw new Error("Photo too large");
  } catch {
    return json(422, { error: "This photo could not be read. Choose a different image." });
  }

  const photoId = crypto.randomUUID();
  const path = `${subdivision}/${facility}/${photoId}.jpg`;
  const service = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const bucket = service.storage.from(bucketName);
  const { error: uploadError } = await bucket.upload(path, bytes, { contentType: "image/jpeg", upsert: false });
  if (uploadError) return json(502, { error: "The facility photo could not be saved. Try again." });

  const { error: registerError } = await client.rpc("hoa_register_facility_photo", {
    p_facility: facility,
    p_photo: photoId,
  });
  if (registerError) {
    // A raised database exception rolls back registration. A network error has an uncertain outcome.
    if (registerError.code === "P0001") await bucket.remove([path]);
    return json(409, { error: registerError.code === "P0001" ? registerError.message : "Check the photo list and try again." });
  }
  return json(201, { id: photoId });
});
