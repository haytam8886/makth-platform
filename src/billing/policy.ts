import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export type Limits = { hotels: number; rooms: number; users: number };
export const CONSENT_VERSION = 'makth-recurring-v1';

export function toHalalas(value: unknown): number {
  const text = String(value ?? '');
  if (!/^\d+(?:\.\d+)?$/.test(text)) throw new Error('INVALID_MONEY');
  const [whole, rawFraction = ''] = text.split('.');
  const fraction = rawFraction.replace(/0+$/, '');
  if (fraction.length > 2) throw new Error('INVALID_MONEY');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(amount)) throw new Error('INVALID_MONEY');
  return amount;
}

export function validateLimits(value: unknown): Limits {
  const limits = value as Limits;
  if (!limits || Object.keys(limits).some(k => !['hotels', 'rooms', 'users'].includes(k)) ||
      ['hotels', 'rooms', 'users'].some(k => !Number.isSafeInteger(limits[k]) || limits[k] < 1 || limits[k] > 1000000)) {
    throw new Error('INVALID_PLAN_LIMITS');
  }
  return limits;
}

export function recurringProduct(input: { id: string; name: string; months: number; price_halalas: number; vat_exempt: boolean }) {
  if (![3, 6, 12].includes(input.months) || !Number.isSafeInteger(input.price_halalas) || input.price_halalas < 100) throw new Error('INVALID_PLAN');
  // Official Create Product schema supports MONTH and recurring_interval_count; QUARTER is response-only in some schemas.
  return {
    name: input.name, type: 'RECURRING', recurring_interval: 'MONTH', recurring_interval_count: input.months,
    prices: [{ currency: 'SAR', amount: (input.price_halalas / 100).toFixed(2), is_price_exempt_from_vat: input.vat_exempt }],
    external_metadata: { makth_plan_id: input.id },
  };
}

export function verifySignature(raw: Uint8Array, signature: string | null, secret: string, now = Date.now()): boolean {
  if (!secret || !signature) return false;
  const fields = signature.split(',').map(s => s.trim());
  const timestamps = fields.filter(s => s.startsWith('t='));
  const hashes = fields.filter(s => s.startsWith('v1=')).map(s => s.slice(3));
  if (timestamps.length !== 1 || !/^t=\d+$/.test(timestamps[0])) return false;
  const t = timestamps[0].slice(2);
  if (Math.abs(now / 1000 - Number(t)) > 300) return false;
  const expected = createHmac('sha256', secret).update(t + '.').update(raw).digest();
  return hashes.some(h => /^[a-f0-9]{64}$/i.test(h) && timingSafeEqual(expected, Buffer.from(h, 'hex')));
}

export function webhookKey(event: Record<string, any>, raw: Uint8Array): string {
  // Canonical logical ID is stable across retry attempts. Legacy delivery IDs are not fulfillment keys.
  if (typeof event.event_idempotency_id === 'string' && event.event_idempotency_id.length > 0 && event.event_idempotency_id.length <= 200) return event.event_idempotency_id;
  return 'legacy:' + createHash('sha256').update(raw).digest('hex');
}

export function accessDecision(companyStatus: string, trialEnd: unknown, paidThrough: unknown, now = Date.now()) {
  const trial = trialEnd ? new Date(String(trialEnd)).getTime() : 0;
  const paid = paidThrough ? new Date(String(paidThrough)).getTime() : 0;
  if (companyStatus !== 'approved') return { allowed: false, reason: companyStatus };
  if (paid > now) return { allowed: true, reason: 'paid' };
  if (trial > now) return { allowed: true, reason: 'trial' };
  return { allowed: false, reason: 'subscription_required' };
}

export function assertProviderSubscription(s: any, expected: { customerId: string; productId: string; priceHalalas: number; months: number }) {
  if (!s || s.organization_consumer_id !== expected.customerId || s.currency !== 'SAR' || toHalalas(s.amount) !== expected.priceHalalas) throw new Error('SUBSCRIPTION_BINDING_MISMATCH');
  const items = s.items;
  if (!Array.isArray(items) || items.length !== 1 || items[0].product_id !== expected.productId || Number(items[0].quantity) !== 1) throw new Error('SUBSCRIPTION_PRODUCT_MISMATCH');
  const months = s.recurring_interval === 'MONTH' ? Number(s.recurring_interval_count) : s.recurring_interval === 'YEAR' ? 12 * Number(s.recurring_interval_count) : s.recurring_interval === 'QUARTER' ? 3 * Number(s.recurring_interval_count) : 0;
  if (months !== expected.months) throw new Error('SUBSCRIPTION_INTERVAL_MISMATCH');
}

export function verifiedInvoicePeriod(invoice: any, expected: { subscriptionId: string; customerId: string; productId: string; priceHalalas: number; months: number }): { start: string; end: string; paid: number; amount: number; review: boolean } | null {
  if (invoice.subscription_id !== expected.subscriptionId || invoice.organization_consumer_id !== expected.customerId || invoice.currency !== 'SAR') throw new Error('INVOICE_BINDING_MISMATCH');
  const amount = toHalalas(invoice.total_amount);
  const paid = toHalalas(invoice.paid_amount);
  if (invoice.status !== 'COMPLETED' || paid < amount || toHalalas(invoice.remaining_amount) !== 0) return null;
  if (amount !== expected.priceHalalas || paid !== amount) throw new Error('INVOICE_AMOUNT_REVIEW');
  if (invoice.type !== 'RECURRING' || !Array.isArray(invoice.items) || invoice.items.length !== 1 || invoice.items[0].product_id !== expected.productId || Number(invoice.items[0].quantity) !== 1) throw new Error('INVOICE_PRODUCT_MISMATCH');
  const start = new Date(invoice.period_start);
  const end = new Date(invoice.period_end);
  if (!invoice.period_start || !invoice.period_end || !Number.isFinite(+start) || !Number.isFinite(+end) || +end <= +start) throw new Error('INVOICE_PERIOD_MISSING');
  // Clamp month-end anniversaries (e.g. 31 August + six months -> 28 February).
  const expectedEnd = new Date(start);
  const day = expectedEnd.getUTCDate();
  expectedEnd.setUTCDate(1);
  expectedEnd.setUTCMonth(expectedEnd.getUTCMonth() + expected.months);
  const lastDay = new Date(Date.UTC(expectedEnd.getUTCFullYear(), expectedEnd.getUTCMonth() + 1, 0)).getUTCDate();
  expectedEnd.setUTCDate(Math.min(day, lastDay));
  if (Math.abs(+end - +expectedEnd) > 86400000) throw new Error('INVOICE_PERIOD_MISMATCH');
  return { start: start.toISOString(), end: end.toISOString(), amount, paid, review: false };
}

export function preservedTrial(existing: string | Date | null, provider: any, requestedDays: number, used: boolean, now = Date.now()): string | null {
  if (existing) return new Date(existing).toISOString();
  if (used || requestedDays < 1 || provider.status !== 'TRIALING' || Number(provider.trial_period_days) !== requestedDays || !provider.trial_end) return null;
  const end = new Date(provider.trial_end).getTime();
  const start = new Date(provider.started_at || provider.created_at).getTime();
  if (!Number.isFinite(end) || !Number.isFinite(start) || end <= start || end > start + (requestedDays + 1) * 86400000 || start > now + 300000) throw new Error('TRIAL_PERIOD_MISMATCH');
  return new Date(end).toISOString();
}
