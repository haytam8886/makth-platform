import { randomUUID } from 'node:crypto';
import { query, transaction } from '@/src/saas/db';
import { assertProviderSubscription, preservedTrial, toHalalas, verifiedInvoicePeriod, webhookKey } from './policy';
import { providerId, StreamPay } from './provider';
import { safeError, scheduleCompanyCancellation } from './service';

const stream = new StreamPay();
const STATES = new Set(['INACTIVE','ACTIVE','EXPIRED','CANCELED','FROZEN','TRIALING','TRIAL_PENDING']);

function id(value: unknown): string | null {
  if (value == null) return null;
  return providerId(typeof value === 'object' ? (value as any).id : value);
}

export function sanitizedEvent(event: any) {
  if (!event || typeof event !== 'object' || typeof event.event_type !== 'string' || !/^[A-Z_]{1,100}$/.test(event.event_type)) throw new Error('INVALID_EVENT');
  const metadata = event.data?.metadata || event.data?.custom_metadata || {};
  const safeMetadata: Record<string, string> = {};
  for (const key of ['company_id','order_id','plan_id','consent_version']) if (typeof metadata[key] === 'string' && metadata[key].length <= 200) safeMetadata[key] = metadata[key];
  const data: Record<string, any> = { metadata: safeMetadata };
  for (const key of ['invoice','payment','payment_link','subscription']) if (event.data?.[key]) data[key] = { id: id(event.data[key]) };
  if (event.data?.customer_id) data.customer_id = id(event.data.customer_id);
  return {
    event_type: event.event_type,
    entity_type: typeof event.entity_type === 'string' ? event.entity_type.slice(0, 80) : null,
    entity_id: id(event.entity_id),
    status: typeof event.status === 'string' ? event.status.slice(0, 80) : null,
    event_sorting_order: Number.isSafeInteger(event.event_sorting_order) ? event.event_sorting_order : null,
    data,
  };
}

export async function receiveEvent(event: any, raw: Uint8Array) {
  const safe = sanitizedEvent(event);
  const key = webhookKey(event, raw);
  const result = await query<any>(`INSERT INTO mk_webhook_events(id,provider_event_key,event_type,entity_id,sorting_order,payload)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(provider_event_key) DO NOTHING RETURNING id`, [randomUUID(), key, safe.event_type, safe.entity_id, safe.event_sorting_order, safe]);
  return { received: true, duplicate: !result.length };
}

async function findOrder(s: any, linkId?: string | null, orderHint?: string | null) {
  const known = await query<any>(`SELECT o.*,p.provider_product_id,p.price_halalas,p.months FROM mk_subscriptions s
    JOIN mk_billing_orders o ON o.id=s.order_id JOIN mk_plans p ON p.id=o.plan_id WHERE s.provider_subscription_id=$1`, [s.id]);
  if (known[0]) return known[0];
  let rows: any[];
  if (linkId) {
    const link = await stream.link(linkId);
    rows = await query<any>(`SELECT o.*,p.provider_product_id,p.price_halalas,p.months FROM mk_billing_orders o JOIN mk_plans p ON p.id=o.plan_id
      WHERE o.provider_link_id=$1`, [link.id]);
    const order = rows[0];
    if (!order || link.organization_consumer_id !== order.provider_customer_id || link.currency !== 'SAR' ||
        toHalalas(link.amount) !== order.price_halalas || link.custom_metadata?.company_id !== order.company_id || link.custom_metadata?.order_id !== order.id || link.custom_metadata?.plan_id !== order.plan_id || Number(link.max_number_of_payments) !== 1) throw new Error('CHECKOUT_LINK_BINDING_MISMATCH');
    return order;
  }
  // Some TRIALING responses have no invoice/link yet. A unique pending company/customer/product binding is required.
  rows = await query<any>(`SELECT o.*,p.provider_product_id,p.price_halalas,p.months FROM mk_billing_orders o JOIN mk_plans p ON p.id=o.plan_id
    WHERE o.provider_customer_id=$1 AND o.state IN ('creating','ready','review') AND ($2::text IS NULL OR o.id=$2)`, [s.organization_consumer_id, orderHint || null]);
  const matches = rows.filter(o => Array.isArray(s.items) && s.items.length === 1 && s.items[0].product_id === o.provider_product_id && Number(s.trial_period_days || 0) === o.trial_days &&
    new Date(s.created_at).getTime() >= new Date(o.created_at).getTime() - 300000 && new Date(s.created_at).getTime() <= new Date(o.valid_until).getTime() + 300000);
  if (matches.length !== 1) throw new Error('CHECKOUT_BINDING_AMBIGUOUS');
  return matches[0];
}

export async function synchronizeSubscription(s: any, invoice?: any, linkId?: string | null, orderHint?: string | null) {
  providerId(s.id);
  if (!STATES.has(s.status)) throw new Error('UNKNOWN_SUBSCRIPTION_STATUS');
  const order = await findOrder(s, linkId || invoice?.payment_link_id, orderHint);
  assertProviderSubscription(s, { customerId: order.provider_customer_id, productId: order.provider_product_id, priceHalalas: order.price_halalas, months: order.months });
  if (new Date(s.created_at).getTime() < new Date(order.created_at).getTime() - 300000) throw new Error('SUBSCRIPTION_PREDATES_CHECKOUT');
  const saved = await query<any>('SELECT renewal_configured_at,cancel_requested_at FROM mk_subscriptions WHERE provider_subscription_id=$1', [s.id]);
  const company = await query<any>('SELECT status FROM mk_companies WHERE id=$1', [order.company_id]);
  let renewalConfigured = Boolean(saved[0]?.renewal_configured_at);
  if (!renewalConfigured && !saved[0]?.cancel_requested_at && !s.cancel_at_period_end && company[0]?.status === 'approved' && ['TRIALING','ACTIVE'].includes(s.status)) {
    // Product recurrence alone does not prove automatic renewal: organization defaults may disable it.
    // Apply the explicitly consented override once, without changing products/prices/interval or creating a charge.
    await stream.request(`/subscriptions/${providerId(s.id)}`, 'PUT', {
      items: [{ product_id: order.provider_product_id, quantity: 1 }], coupons: [],
      override_payment_methods: { ...s.override_payment_methods, subscription_auto_renewal: true },
    });
    s = await stream.subscription(s.id);
    assertProviderSubscription(s, { customerId: order.provider_customer_id, productId: order.provider_product_id, priceHalalas: order.price_halalas, months: order.months });
    if (s.override_payment_methods?.subscription_auto_renewal !== true) throw new Error('AUTO_RENEWAL_NOT_CONFIRMED');
    renewalConfigured = true;
  }
  let companyStatus: string;
  const subscription = await transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['makth-billing:' + order.company_id]);
    const companies = await client.query('SELECT status FROM mk_companies WHERE id=$1 FOR UPDATE', [order.company_id]);
    companyStatus = companies.rows[0]?.status;
    const accounts = await client.query('SELECT * FROM mk_billing_accounts WHERE company_id=$1 FOR UPDATE', [order.company_id]);
    const account = accounts.rows[0];
    if (!account || account.provider_customer_id !== s.organization_consumer_id) throw new Error('CUSTOMER_BINDING_MISMATCH');
    const current = await client.query('SELECT * FROM mk_subscriptions WHERE company_id=$1 AND closed_at IS NULL FOR UPDATE', [order.company_id]);
    if (current.rows[0] && current.rows[0].provider_subscription_id !== s.id) throw new Error('DUPLICATE_PROVIDER_SUBSCRIPTION');
    const existing = await client.query('SELECT * FROM mk_subscriptions WHERE provider_subscription_id=$1 FOR UPDATE', [s.id]);
    const old = existing.rows[0];
    const trialEnd = preservedTrial(old?.trial_end || null, s, order.trial_days, account.trial_used);
    if (trialEnd && !account.trial_used) await client.query('UPDATE mk_billing_accounts SET trial_used=true,original_trial_end=$2 WHERE company_id=$1', [order.company_id, trialEnd]);
    // Observing a previously billed checkout also consumes the single trial, even if its TRIALING webhook arrived late.
    if (!account.trial_used && ['ACTIVE','INACTIVE','EXPIRED','CANCELED'].includes(s.status)) await client.query('UPDATE mk_billing_accounts SET trial_used=true WHERE company_id=$1', [order.company_id]);
    const nextCharge = s.cancel_at_period_end || s.status === 'CANCELED' || s.status === 'EXPIRED' ? null : s.status === 'TRIALING' ? s.trial_end : s.current_period_end;
    const result = await client.query(`INSERT INTO mk_subscriptions(id,company_id,plan_id,order_id,provider_subscription_id,provider_customer_id,provider_status,provider_updated_at,trial_start,trial_end,next_charge_at,cancel_at_period_end,renewal_configured_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$13,$8,$9,$10,$11,CASE WHEN $12::boolean THEN now() ELSE NULL END)
      ON CONFLICT(provider_subscription_id) DO UPDATE SET provider_status=EXCLUDED.provider_status,
        provider_updated_at=EXCLUDED.provider_updated_at,
        trial_end=coalesce(mk_subscriptions.trial_end,EXCLUDED.trial_end),next_charge_at=EXCLUDED.next_charge_at,
        cancel_at_period_end=EXCLUDED.cancel_at_period_end,renewal_configured_at=coalesce(mk_subscriptions.renewal_configured_at,EXCLUDED.renewal_configured_at),last_verified_at=now()
      WHERE mk_subscriptions.provider_updated_at IS NULL OR EXCLUDED.provider_updated_at IS NULL OR EXCLUDED.provider_updated_at>=mk_subscriptions.provider_updated_at RETURNING *`,
      [old?.id || randomUUID(), order.company_id, order.plan_id, order.id, s.id, s.organization_consumer_id, s.status, trialEnd ? s.started_at || s.created_at : null, trialEnd, nextCharge || null, Boolean(s.cancel_at_period_end), renewalConfigured, s.updated_at || s.created_at]);
    await client.query("UPDATE mk_billing_orders SET state='completed',error_code=null,updated_at=now() WHERE id=$1 AND company_id=$2", [order.id, order.company_id]);
    return result.rows[0] || old;
  });
  if (invoice) await synchronizeInvoice(invoice, subscription, order);
  await query(`UPDATE mk_subscriptions SET closed_at=coalesce(closed_at,now()) WHERE id=$1 AND company_id=$2
    AND provider_status IN ('CANCELED','EXPIRED') AND coalesce(paid_through,'epoch')<=now() AND coalesce(trial_end,'epoch')<=now()`, [subscription.id, order.company_id]);
  if (companyStatus === 'suspended' && !s.cancel_at_period_end && !['CANCELED','EXPIRED'].includes(s.status)) await scheduleCompanyCancellation(order.company_id, 'billing-worker');
  return subscription;
}

async function synchronizeInvoice(invoice: any, subscription: any, order: any) {
  providerId(invoice.id);
  let period: ReturnType<typeof verifiedInvoicePeriod>;
  let review = false;
  if (invoice.subscription_id !== subscription.provider_subscription_id || invoice.organization_consumer_id !== order.provider_customer_id || invoice.currency !== 'SAR') throw new Error('INVOICE_BINDING_MISMATCH');
  try {
    period = verifiedInvoicePeriod(invoice, { subscriptionId: subscription.provider_subscription_id, customerId: order.provider_customer_id, productId: order.provider_product_id, priceHalalas: order.price_halalas, months: order.months });
  } catch (error) {
    if (safeError(error) === 'INVALID_MONEY') throw error;
    review = true;
    period = null;
  }
  await transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['makth-billing:' + order.company_id]);
    const prior = await client.query('SELECT company_id,subscription_id FROM mk_invoices WHERE provider_invoice_id=$1 FOR UPDATE', [invoice.id]);
    if (prior.rows[0] && (prior.rows[0].company_id !== order.company_id || prior.rows[0].subscription_id !== subscription.id)) throw new Error('INVOICE_OWNERSHIP_CONFLICT');
    await client.query(`INSERT INTO mk_invoices(id,company_id,subscription_id,provider_invoice_id,amount_halalas,paid_halalas,currency,status,period_start,period_end,granted_at,needs_review)
      VALUES($1,$2,$3,$4,$5,$6,'SAR',$7,$8,$9,CASE WHEN $10::boolean THEN now() ELSE NULL END,$11)
      ON CONFLICT(provider_invoice_id) DO UPDATE SET amount_halalas=EXCLUDED.amount_halalas,paid_halalas=EXCLUDED.paid_halalas,
        status=EXCLUDED.status,period_start=EXCLUDED.period_start,period_end=EXCLUDED.period_end,
        granted_at=coalesce(mk_invoices.granted_at,EXCLUDED.granted_at),needs_review=mk_invoices.needs_review OR EXCLUDED.needs_review,verified_at=now()`,
      [randomUUID(), order.company_id, subscription.id, invoice.id, toHalalas(invoice.total_amount), toHalalas(invoice.paid_amount), invoice.status, period?.start || null, period?.end || null, Boolean(period), review]);
    if (period) {
      // Max of a verified paid interval, never "add months". Duplicate and delayed deliveries cannot extend it twice.
      await client.query('UPDATE mk_subscriptions SET paid_through=greatest(paid_through,$3::timestamptz),last_verified_at=now() WHERE id=$1 AND company_id=$2', [subscription.id, order.company_id, period.end]);
    }
  });
  if (review) throw new Error('INVOICE_REQUIRES_ADMIN_REVIEW');
}

async function recordPayment(payment: any, companyId: string, invoiceId: string) {
  if (payment.currency !== 'SAR' || (payment.invoice_id && payment.invoice_id !== invoiceId)) throw new Error('PAYMENT_BINDING_MISMATCH');
  const refund = toHalalas(payment.amount_refunded ?? '0');
  const prior = await query<any>('SELECT company_id FROM mk_payments WHERE provider_payment_id=$1', [providerId(payment.id)]);
  if (prior[0] && prior[0].company_id !== companyId) throw new Error('PAYMENT_OWNERSHIP_CONFLICT');
  await query(`INSERT INTO mk_payments(id,company_id,provider_payment_id,provider_invoice_id,status,amount_halalas,refund_halalas,needs_review)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(provider_payment_id) DO UPDATE SET status=EXCLUDED.status,
    refund_halalas=EXCLUDED.refund_halalas,needs_review=mk_payments.needs_review OR EXCLUDED.needs_review,verified_at=now()`,
    [randomUUID(), companyId, payment.id, invoiceId, payment.current_status, toHalalas(payment.amount), refund, refund > 0 || ['REFUNDED','PARTIALLY_REFUNDED'].includes(payment.current_status)]);
}

export async function processProviderEvent(event: any) {
  // Always read the current canonical API state. Payload order/status alone never mutates entitlements.
  let invoiceId = id(event.data?.invoice) || (String(event.entity_type).toUpperCase() === 'INVOICE' ? id(event.entity_id) : null);
  const paymentId = id(event.data?.payment) || (String(event.entity_type).toUpperCase() === 'PAYMENT' ? id(event.entity_id) : null);
  const payment = paymentId ? await stream.payment(paymentId) : null;
  if (payment) invoiceId ||= id(payment.invoice_id || payment.invoice);
  const invoice = invoiceId ? await stream.invoice(invoiceId) : null;
  let subscriptionId = invoice?.subscription_id || id(event.data?.subscription) || (String(event.entity_type).toUpperCase() === 'SUBSCRIPTION' ? id(event.entity_id) : null);
  if (!subscriptionId) {
    if (event.event_type === 'PAYMENT_LINK_PAY_ATTEMPT_FAILED') return;
    // Non-subscription/one-off events from the same StreamPay account do not create Makth access.
    if (invoice && !invoice.subscription_id) return;
    throw new Error('EVENT_SUBSCRIPTION_MISSING');
  }
  const s = await stream.subscription(providerId(subscriptionId));
  const paidInvoice = invoice || (s.latest_invoice_id ? await stream.invoice(s.latest_invoice_id) : null);
  const subscription = await synchronizeSubscription(s, paidInvoice, id(event.data?.payment_link), event.data?.metadata?.order_id);
  if (payment && paidInvoice) await recordPayment(payment, subscription.company_id, paidInvoice.id);
  if (event.event_type.includes('FAILED') || event.event_type.includes('INACTIVATED')) {
    await query(`INSERT INTO mk_billing_notices(id,company_id,notice_key,kind,due_at) VALUES($1,$2,$3,'payment_failed',now()) ON CONFLICT DO NOTHING`, [randomUUID(), subscription.company_id, 'failed:' + (invoiceId || event.entity_id)]);
  }
}

async function claim(table: 'mk_webhook_events' | 'mk_billing_actions', limit: number) {
  return transaction(async client => {
    // A killed worker's lease can be reclaimed; fulfillment and actions remain idempotent.
    await client.query(`UPDATE ${table} SET state='pending',locked_at=null WHERE state='processing' AND locked_at<now()-interval '5 minutes'`);
    const rows = await client.query(`WITH chosen AS (SELECT id FROM ${table} WHERE state='pending' AND available_at<=now() ORDER BY available_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      UPDATE ${table} t SET state='processing',locked_at=now(),attempts=attempts+1 FROM chosen WHERE t.id=chosen.id RETURNING t.*`, [limit]);
    return rows.rows;
  });
}

async function failed(table: 'mk_webhook_events' | 'mk_billing_actions', row: any, error: any) {
  await query(`UPDATE ${table} SET state=CASE WHEN attempts>=8 THEN 'review' ELSE 'pending' END,
    available_at=now()+($2::integer * interval '1 minute'),locked_at=null,error_code=$3 WHERE id=$1`, [row.id, Math.min(60, 2 ** Math.min(row.attempts, 6)), safeError(error)]);
  if (table === 'mk_billing_actions') await query('UPDATE mk_companies SET cancel_follow_up=true WHERE id=$1', [row.company_id]);
}

export async function processInbox(limit = 5) {
  const rows = await claim('mk_webhook_events', limit);
  for (const row of rows) {
    try {
      await processProviderEvent(row.payload);
      await query("UPDATE mk_webhook_events SET state='done',processed_at=now(),locked_at=null,error_code=null WHERE id=$1", [row.id]);
    } catch (error) { await failed('mk_webhook_events', row, error); }
  }
  return { processed: rows.length };
}

export async function processCancellations(limit = 5) {
  const actions = await claim('mk_billing_actions', limit);
  for (const action of actions) {
    try {
      const rows = await query<any>('SELECT * FROM mk_subscriptions WHERE id=$1 AND company_id=$2', [action.subscription_id, action.company_id]);
      const sub = rows[0];
      if (!sub) throw new Error('CANCEL_SUBSCRIPTION_MISSING');
      let current = await stream.subscription(sub.provider_subscription_id);
      if (!current.cancel_at_period_end && !['CANCELED','EXPIRED'].includes(current.status)) await stream.cancel(sub.provider_subscription_id);
      current = await stream.subscription(sub.provider_subscription_id);
      if (!current.cancel_at_period_end && !['CANCELED','EXPIRED'].includes(current.status)) throw new Error('CANCELLATION_NOT_CONFIRMED');
      await synchronizeSubscription(current, current.latest_invoice_id ? await stream.invoice(current.latest_invoice_id) : null);
      await transaction(async client => {
        await client.query("UPDATE mk_billing_actions SET state='done',completed_at=now(),locked_at=null,error_code=null WHERE id=$1 AND company_id=$2", [action.id, action.company_id]);
        await client.query("UPDATE mk_companies SET cancel_follow_up=false WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM mk_billing_actions WHERE company_id=$1 AND state<>'done') AND NOT EXISTS(SELECT 1 FROM mk_billing_orders WHERE company_id=$1 AND error_code='SUSPENDED_CHECKOUT_PENDING' AND state='review')", [action.company_id]);
        await client.query('INSERT INTO mk_audit(id,company_id,actor_id,action,data) VALUES($1,$2,$3,$4,$5)', [randomUUID(), action.company_id, action.actor_id, 'billing.cancellation.confirmed', { subscriptionId: sub.id }]);
      });
    } catch (error) { await failed('mk_billing_actions', action, error); }
  }
  return { processed: actions.length };
}

export async function reconcile(limit = 10) {
  const subscriptions = await query<any>(`SELECT s.* FROM mk_subscriptions s JOIN mk_companies c ON c.id=s.company_id
    WHERE s.closed_at IS NULL AND s.last_verified_at<now()-interval '4 minutes' ORDER BY s.last_verified_at LIMIT $1`, [limit]);
  let failedCount = 0;
  for (const row of subscriptions) {
    try {
      const s = await stream.subscription(row.provider_subscription_id);
      await synchronizeSubscription(s, s.latest_invoice_id ? await stream.invoice(s.latest_invoice_id) : null);
    } catch {
      failedCount++;
      // Keep last confirmed entitlement, which naturally expires. Never extend on an outage.
    }
  }
  const pending = await query<any>(`SELECT o.*,p.provider_product_id,c.status AS company_status FROM mk_billing_orders o JOIN mk_plans p ON p.id=o.plan_id JOIN mk_companies c ON c.id=o.company_id
    WHERE o.state IN ('creating','ready','review') AND o.provider_customer_id IS NOT NULL ORDER BY o.updated_at LIMIT $1`, [limit]);
  for (const order of pending) {
    try {
      const result = await stream.listSubscriptions(order.provider_customer_id);
      if (!Array.isArray(result.data) || result.data.length >= 100) throw new Error('SUBSCRIPTION_LIST_AMBIGUOUS');
      const candidates = result.data.filter((s: any) => s.organization_consumer_id === order.provider_customer_id && s.items?.length === 1 && s.items[0].product_id === order.provider_product_id &&
        new Date(s.created_at).getTime() >= new Date(order.created_at).getTime() - 300000 && new Date(s.created_at).getTime() <= new Date(order.valid_until).getTime() + 300000);
      if (candidates.length > 1) throw new Error('DUPLICATE_PROVIDER_SUBSCRIPTION');
      if (candidates.length === 1) {
        const s = await stream.subscription(candidates[0].id);
        await synchronizeSubscription(s, s.latest_invoice_id ? await stream.invoice(s.latest_invoice_id) : null, null, order.id);
      } else if (order.company_status==='suspended') {
        // A suspended company's unconsumed link remains under review until the merchant confirms deactivation.
        // Continue polling after expiry too, so a delayed provider checkout is still discovered and canceled.
        await query("UPDATE mk_billing_orders SET state='review',error_code='SUSPENDED_CHECKOUT_PENDING',updated_at=now() WHERE id=$1 AND company_id=$2 AND state IN ('creating','ready','review')",[order.id,order.company_id]);
        await query('UPDATE mk_companies SET cancel_follow_up=true WHERE id=$1',[order.company_id]);
      } else if (order.provider_link_id && new Date(order.valid_until).getTime() + 1800000 < Date.now()) {
        const link = await stream.link(order.provider_link_id);
        if (link.status !== 'COMPLETED') await query("UPDATE mk_billing_orders SET state='expired',updated_at=now() WHERE id=$1 AND company_id=$2 AND state IN ('ready','review')", [order.id, order.company_id]);
      }
      await query('UPDATE mk_billing_orders SET updated_at=now() WHERE id=$1 AND company_id=$2',[order.id,order.company_id]);
    } catch (error) {
      failedCount++;
      await query('UPDATE mk_billing_orders SET error_code=$2,updated_at=now() WHERE id=$1 AND company_id=$3', [order.id, safeError(error), order.company_id]);
    }
  }
  return { subscriptions: subscriptions.length, pending: pending.length, failed: failedCount };
}
