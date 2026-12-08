import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import {
  checkoutIdPattern, type Checkout, confirmedPayment, createCheckout, expireCheckout,
  hostedUrl, PayMongoError, readCheckout, verifyTestSignature,
} from './paymongo.ts';

const stagingUrl = 'https://gwblgxlzlchwvdqpnqao.supabase.co';
const returnUrl = stagingUrl + '/functions/v1/hoa-paymongo-checkout?return=1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const stages = ['creating', 'open', 'paid', 'review'];
const attempts = 'hoa_paymongo_checkouts';
const sessionOptions = { persistSession: false, autoRefreshToken: false };
const serviceFees = {
  vehicle: { column: 'vehicle_id', item: 'Vehicle sticker fee (test)', screen: 'My Vehicle Applications' },
  delivery: { column: 'delivery_pass_id', item: 'Delivery or construction gate pass fee (test)', screen: 'My Gate Passes' },
  document: { column: 'document_request_id', item: 'HOA document fee (test)', screen: 'My Document Requests' },
} as const;
type ServiceKind = keyof typeof serviceFees;
type ServiceColumn = typeof serviceFees[ServiceKind]['column'];
const attemptColumns = 'id,amount_minor,state,checkout_id,created_at,facility_booking_id,vehicle_id,delivery_pass_id,document_request_id';

type Db = ReturnType<typeof createClient>;
type Attempt = {
  id: string;
  amount_minor: number;
  state: string;
  checkout_id: string | null;
  created_at: string;
  facility_booking_id: string | null;
  vehicle_id: string | null;
  delivery_pass_id: string | null;
  document_request_id: string | null;
};
type Target = { column: 'charge_id' | 'facility_booking_id' | ServiceColumn; id: string; service?: ServiceKind };

class RequestError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function json(data: object, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

function parse(raw: string) {
  let value;
  try { value = JSON.parse(raw); } catch { throw new RequestError(400, 'Invalid request'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new RequestError(400, 'Invalid request');
  }
  return value;
}

async function rpc(db: Db, name: string, args: Record<string, unknown>) {
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  return data;
}

async function lastAttempt(db: Db, target: Target, user: string): Promise<Attempt | null> {
  const { data, error } = await db.from(attempts)
    .select(attemptColumns)
    .eq(target.column, target.id).eq('resident_id', user).in('state', stages)
    .is('review_resolved_at', null)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

async function close(db: Db, attempt: Attempt) {
  return rpc(db, 'hoa_paymongo_close_checkout', {
    p_attempt: attempt.id, p_checkout_id: attempt.checkout_id,
  });
}

async function synchronize(db: Db, attempt: Attempt, session: Checkout) {
  if (session.id !== attempt.checkout_id || session.attributes.reference_number !== 'LL-' + attempt.id) {
    throw new Error('Checkout does not match the recorded payment');
  }
  const paid = confirmedPayment(session);
  if (paid) {
    const servicePayment = attempt.vehicle_id || attempt.delivery_pass_id || attempt.document_request_id;
    const procedure = servicePayment ? 'hoa_paymongo_record_service_fee'
      : attempt.facility_booking_id ? 'hoa_paymongo_record_facility_payment' : 'hoa_paymongo_record_payment';
    return rpc(db, procedure, {
      p_checkout_id: session.id, p_payment_id: paid.id, p_amount_minor: paid.amount,
      p_currency: paid.currency, p_paid_at: paid.paidAt,
    });
  }
  return session.attributes.status === 'expired' ? close(db, attempt) : 'open';
}

async function onWebhook(db: Db, key: string, secret: string, signature: string, raw: string) {
  if (!await verifyTestSignature(raw, signature, secret)) {
    return json({ error: 'Invalid webhook signature' }, 401);
  }
  const envelope = parse(raw);
  const event = envelope.event_type === 'send.webhook' ? envelope.data : envelope.data?.attributes;
  if (event?.type !== 'checkout_session.payment.paid' || event.livemode !== false) return json({ received: true });
  const id = event.data?.id;
  if (event.data?.type !== 'checkout_session' || typeof id !== 'string' || !checkoutIdPattern.test(id)) {
    throw new RequestError(400, 'Invalid checkout event');
  }
  const { data: attempt, error } = await db.from(attempts)
    .select(attemptColumns).eq('checkout_id', id).maybeSingle();
  if (error) throw error;
  if (attempt && !['paid', 'review'].includes(attempt.state)) {
    const state = await synchronize(db, attempt, await readCheckout(key, id));
    if (state === 'open') throw new RequestError(503, 'Payment confirmation is still pending');
  }
  return json({ received: true });
}

async function start(db: Db, key: string, target: Target, user: string) {
  const isFacility = target.column === 'facility_booking_id';
  let result;
  try {
    if (target.service) {
      result = await rpc(db, 'hoa_paymongo_reserve_service_fee', {
        p_kind: target.service, p_target: target.id, p_resident: user,
      });
    } else {
      result = isFacility
        ? await rpc(db, 'hoa_paymongo_reserve_facility_checkout', { p_booking: target.id, p_resident: user })
        : await rpc(db, 'hoa_paymongo_reserve_checkout', { p_charge: target.id, p_resident: user });
    }
  } catch (error) {
    if ((error as { code?: string })?.code === 'P0001') {
      throw new RequestError(409, isFacility
        ? 'The reservation fee is unavailable for checkout. Check the payment status or the hold expiry.'
        : 'This fee already has a payment in progress or is unavailable for checkout.');
    }
    throw error;
  }
  const attempt: Attempt = result.attempt;
  if (!result.created) {
    if (attempt.state !== 'open' || !attempt.checkout_id) return json({ state: attempt.state });
    const session = await readCheckout(key, attempt.checkout_id);
    const state = await synchronize(db, attempt, session);
    return json({ state, ...(state === 'open' ? { url: hostedUrl(session) } : {}) });
  }

  try {
    const callback = target.service ? returnUrl + '&service=' + target.service
      : isFacility ? returnUrl + '&facility=1' : returnUrl;
    const item = target.service ? serviceFees[target.service].item
      : isFacility ? 'Facility reservation fee (test)' : undefined;
    const session = await createCheckout(key, attempt.id, Number(attempt.amount_minor), callback, item);
    const url = hostedUrl(session);
    if (session.attributes.reference_number !== 'LL-' + attempt.id) {
      throw new Error('PayMongo did not retain the checkout reference');
    }
    const { data, error } = await db.from(attempts).update({ checkout_id: session.id, state: 'open' })
      .eq('id', attempt.id).eq('state', 'creating').select('id').maybeSingle();
    if (error || !data) throw new Error('Checkout could not be linked');
    return json({ state: 'open', url });
  } catch (error) {
    // The client receives a URL only after the database has linked it.
    await close(db, attempt);
    throw error;
  }
}

async function checkOrCancel(db: Db, key: string, attempt: Attempt, cancel: boolean) {
  if (attempt.state === 'paid' || attempt.state === 'review') return attempt.state;
  if (!attempt.checkout_id) {
    // Give an in-flight create request time to finish linking the session.
    if (cancel && Date.now() - Date.parse(attempt.created_at) > 45000) return close(db, attempt);
    return attempt.state;
  }
  let session = await readCheckout(key, attempt.checkout_id);
  const current = await synchronize(db, attempt, session);
  if (!cancel || current !== 'open') return current;
  try {
    session = await expireCheckout(key, attempt.checkout_id);
  } catch (error) {
    if (!(error instanceof PayMongoError) || error.status !== 400) throw error;
    // PayMongo rejects expiry while a payment is processing or has just succeeded.
    session = await readCheckout(key, attempt.checkout_id);
  }
  const next = await synchronize(db, attempt, session);
  if (next === 'open') throw new RequestError(409, 'PayMongo is still processing the payment. Check its status again in a moment.');
  return next;
}

async function facilityCheckout(client: Db, db: Db, key: string, bookingId: string, resident: string, action: string) {
  if (typeof bookingId !== 'string' || !uuid.test(bookingId)) {
    throw new RequestError(400, 'Choose a valid reservation.');
  }
  const { data: booking, error } = await client.from('hoa_facility_bookings')
    .select('id,subdivision_id,property_id,reservation_fee,hold_expires_at,status')
    .eq('id', bookingId).eq('resident_id', resident).maybeSingle();
  if (error) throw error;
  const membership = booking ? await client.from('hoa_memberships').select('id')
    .eq('user_id', resident).eq('subdivision_id', booking.subdivision_id).eq('property_id', booking.property_id)
    .eq('role', 'resident').eq('status', 'active').limit(1).maybeSingle() : null;
  if (membership?.error) throw membership.error;
  if (!booking || !membership?.data) {
    return action === 'options' ? json({ enabled: false }) : json({ error: 'This reservation is unavailable.' }, 404);
  }

  const target: Target = { column: 'facility_booking_id', id: booking.id };
  const eligible = booking.status === 'awaiting_payment' && Number(booking.reservation_fee) >= 1
    && Date.parse(booking.hold_expires_at) > Date.now();
  if (action === 'start') {
    if (!eligible) throw new RequestError(409, 'This reservation hold is unavailable. Check the payment status.');
    return start(db, key, target, resident);
  }
  const attempt = await lastAttempt(db, target, resident);
  if (action === 'options') {
    return json({ enabled: eligible || Boolean(attempt), state: attempt?.state ?? 'unavailable' });
  }
  return json({ state: attempt ? await checkOrCancel(db, key, attempt, action === 'cancel') : 'unavailable' });
}

function isServiceKind(kind: unknown): kind is ServiceKind {
  return typeof kind === 'string' && Object.hasOwn(serviceFees, kind);
}

async function serviceCheckout(db: Db, key: string, body: Record<string, unknown>, resident: string) {
  const kind = body.service_kind;
  if (!isServiceKind(kind)) throw new RequestError(400, 'Choose a supported HOA service.');
  const ids = body.action === 'options' ? body.service_ids : [body.service_id];
  if (!Array.isArray(ids) || ids.length > 50 || ids.some(id => typeof id !== 'string' || !uuid.test(id))) {
    throw new RequestError(400, 'Choose valid HOA service records.');
  }
  const options = await rpc(db, 'hoa_paymongo_service_options', { p_kind: kind, p_targets: ids, p_resident: resident });
  if (body.action === 'options') return json({ options });

  const id = ids[0];
  const option = options?.[id];
  if (!option) throw new RequestError(404, 'This fee is unavailable.');
  const target: Target = { column: serviceFees[kind].column, id, service: kind };
  if (body.action === 'start') {
    if (!option.eligible) throw new RequestError(409, 'This fee is unavailable. Check the payment status.');
    return start(db, key, target, resident);
  }
  const attempt = await lastAttempt(db, target, resident);
  return json({ state: attempt ? await checkOrCancel(db, key, attempt, body.action === 'cancel') : 'unavailable' });
}

Deno.serve(async req => {
  try {
    const query = new URL(req.url).searchParams;
    if (req.method === 'GET' && query.get('return') === '1') {
      const kind = query.get('service');
      const screen = isServiceKind(kind) ? serviceFees[kind].screen
        : query.get('facility') === '1' ? 'My Reservations' : 'Charges & dues';
      return new Response('Return to LifeLedger. Open ' + screen + ' and check the payment status.', {
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
    const raw = await req.text();
    if (raw.length > 1000000) return json({ error: 'Request too large' }, 413);

    const url = Deno.env.get('SUPABASE_URL')?.replace(/\/+$/, '');
    const publicKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const key = Deno.env.get('PAYMONGO_TEST_SECRET_KEY') || '';
    const webhookSecret = Deno.env.get('PAYMONGO_TEST_WEBHOOK_SECRET') || '';
    const demoCharge = Deno.env.get('LIFELEDGER_PAYMONGO_TEST_CHARGE_ID') || '';
    const configured = url === stagingUrl && key.startsWith('sk_test_') && Boolean(webhookSecret);
    if (!url || !publicKey || !serviceKey) return json({ error: 'Payment service unavailable' }, 503);

    const signature = req.headers.get('Paymongo-Signature');
    if (signature !== null) {
      if (!configured) return json({ error: 'Checkout is disabled' }, 503);
      return await onWebhook(createClient(url, serviceKey, { auth: sessionOptions }), key, webhookSecret, signature, raw);
    }

    const authorization = req.headers.get('Authorization') || '';
    if (!/^Bearer\s+\S+$/i.test(authorization)) return json({ error: 'Sign in to continue' }, 401);
    const client = createClient(url, publicKey, {
      auth: sessionOptions, global: { headers: { Authorization: authorization } },
    });
    const { data: { user }, error: authError } = await client.auth.getUser();
    if (authError || !user) return json({ error: 'Sign in to continue' }, 401);
    const body = parse(raw);
    if (!['options', 'start', 'check', 'cancel'].includes(body.action)) {
      return json({ error: 'Unsupported payment action' }, 400);
    }
    if (body.service_kind != null) {
      if (!configured) {
        return body.action === 'options' ? json({ options: {} }) : json({ error: 'Checkout is disabled' }, 503);
      }
      const db = createClient(url, serviceKey, { auth: sessionOptions });
      return await serviceCheckout(db, key, body, user.id);
    }
    if (body.booking_id != null) {
      if (!configured) {
        return body.action === 'options' ? json({ enabled: false }) : json({ error: 'Checkout is disabled' }, 503);
      }
      const db = createClient(url, serviceKey, { auth: sessionOptions });
      return await facilityCheckout(client, db, key, body.booking_id, user.id, body.action);
    }
    if (!configured || !uuid.test(demoCharge)) {
      return body.action === 'options' ? json({ enabled: false }) : json({ error: 'Checkout is disabled' }, 503);
    }
    if (body.action !== 'options' && body.charge_id !== demoCharge) {
      return json({ error: 'This due is unavailable for test checkout' }, 404);
    }
    const { data: bill, error } = await client.from('hoa_charges')
      .select('id,subdivision_id,property_id,status').eq('id', demoCharge).maybeSingle();
    if (error) throw error;
    const membership = bill ? await client.from('hoa_memberships').select('id')
      .eq('user_id', user.id).eq('subdivision_id', bill.subdivision_id).eq('property_id', bill.property_id)
      .eq('role', 'resident').eq('status', 'active').limit(1).maybeSingle() : null;
    if (membership?.error) throw membership.error;
    if (!bill || !membership?.data) {
      return body.action === 'options' ? json({ enabled: false }) : json({ error: 'This due is unavailable' }, 404);
    }

    const db = createClient(url, serviceKey, { auth: sessionOptions });
    const target: Target = { column: 'charge_id', id: bill.id };
    if (body.action === 'start') return await start(db, key, target, user.id);
    const attempt = await lastAttempt(db, target, user.id);
    if (body.action === 'options') {
      return json({ enabled: true, charge_id: bill.id, state: attempt?.state ?? 'unavailable' });
    }
    if (!attempt) return json({ state: 'unavailable' });
    return json({ state: await checkOrCancel(db, key, attempt, body.action === 'cancel') });
  } catch (error) {
    if (error instanceof RequestError) return json({ error: error.message }, error.status);
    console.warn('PayMongo checkout request could not be completed.', error instanceof PayMongoError ? error.status : 'internal');
    return json({ error: 'Checkout could not be completed. Check the payment status before trying again.' }, 503);
  }
});
