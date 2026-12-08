type Payment = {
  id: string;
  attributes: {
    status?: string;
    amount?: number;
    currency?: string;
    paid_at?: number | string;
    livemode?: boolean;
  };
};

export type Checkout = {
  id: string;
  type: 'checkout_session';
  attributes: {
    reference_number?: string;
    checkout_url?: string;
    status?: string;
    livemode?: boolean;
    payments?: Payment[];
  };
};

const api = 'https://api.paymongo.com';
const encoder = new TextEncoder();
export const checkoutIdPattern = /^cs_[A-Za-z0-9_-]{1,100}$/;

export class PayMongoError extends Error {
  constructor(public status: number) {
    super('PayMongo request failed');
  }
}

async function request(key: string, path: string, method: 'GET' | 'POST', body?: object): Promise<Checkout> {
  const response = await fetch(api + path, {
    method,
    headers: { Authorization: 'Basic ' + btoa(key + ':'), 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new PayMongoError(response.status);
  const { data } = await response.json();
  if (data?.type !== 'checkout_session' || !checkoutIdPattern.test(data.id) || !data.attributes ||
      data.attributes.livemode === true) {
    throw new Error('Unexpected PayMongo checkout response');
  }
  return data;
}

export function createCheckout(
  key: string, id: string, cents: number, returnUrl: string, itemName = 'HOA dues (test)',
) {
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error('Invalid checkout amount');
  return request(key, '/v2/checkout_sessions', 'POST', {
    data: {
      attributes: {
        line_items: [{ name: itemName, amount: cents, currency: 'PHP', quantity: 1 }],
        payment_method_types: ['card'],
        reference_number: 'LL-' + id,
        success_url: returnUrl, cancel_url: returnUrl,
        send_email_receipt: false, pass_on_fees: false,
      },
    },
  });
}

export function readCheckout(key: string, id: string) {
  return request(key, '/v1/checkout_sessions/' + id, 'GET');
}

export function expireCheckout(key: string, id: string) {
  return request(key, '/v1/checkout_sessions/' + id + '/expire', 'POST');
}

export function hostedUrl(checkout: Checkout) {
  const url = new URL(checkout.attributes.checkout_url || '');
  if (url.origin !== 'https://checkout.paymongo.com' || url.username || url.password) {
    throw new Error('Unexpected PayMongo checkout URL');
  }
  return url.href;
}

export function confirmedPayment(checkout: Checkout) {
  const paid = checkout.attributes.payments?.filter(payment => payment.attributes?.status === 'paid') || [];
  if (!paid.length) return null;
  const [payment] = paid;
  const { amount, currency, paid_at, livemode } = payment.attributes;
  if (paid.length !== 1 || livemode === true || !/^pay_[A-Za-z0-9_-]{1,100}$/.test(payment.id) ||
      typeof amount !== 'number' || !Number.isSafeInteger(amount) || typeof currency !== 'string') {
    throw new Error('Unexpected PayMongo payment response');
  }
  const millis = typeof paid_at === 'number' ? paid_at * 1000 : Date.parse(paid_at || '');
  return {
    id: payment.id, amount, currency,
    paidAt: Number.isFinite(millis) ? new Date(millis).toISOString() : null,
  };
}

export async function verifyTestSignature(raw: string, header: string, secret: string, now = Date.now()) {
  if (!secret || !header) return false;
  const parts = new URLSearchParams(header.split(',').map(part => part.trim()).join('&'));
  const timestamp = parts.get('t') || '';
  const signature = parts.get('te') || '';
  if (parts.getAll('t').length !== 1 || parts.getAll('te').length !== 1 ||
      !/^\d{10}$/.test(timestamp) || !/^[0-9a-f]{64}$/i.test(signature) ||
      Math.abs(now / 1000 - Number(timestamp)) > 300) {
    return false;
  }
  const bytes = Uint8Array.from(signature.match(/../g)!, part => parseInt(part, 16));
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'],
  );
  return crypto.subtle.verify('HMAC', key, bytes, encoder.encode(timestamp + '.' + raw));
}
