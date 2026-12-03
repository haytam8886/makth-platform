import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { accessDecision, assertProviderSubscription, preservedTrial, recurringProduct, toHalalas, validateLimits, verifiedInvoicePeriod, verifySignature, webhookKey } from '../src/billing/policy';
import { StreamPay } from '../src/billing/provider';
import { sanitizedEvent } from '../src/billing/events';
import { Client } from 'pg';

const customerId = '10000000-0000-4000-8000-000000000001';
const productId = '20000000-0000-4000-8000-000000000001';
const subscriptionId = '30000000-0000-4000-8000-000000000001';
const expected = { subscriptionId, customerId, productId, priceHalalas: 10000, months: 3 };
const invoice = {
  id: '40000000-0000-4000-8000-000000000001', subscription_id: subscriptionId,
  organization_consumer_id: customerId, currency: 'SAR', total_amount: '100.00', paid_amount: '100.00', remaining_amount: '0.00',
  type: 'RECURRING', status: 'COMPLETED', items: [{ product_id: productId, quantity: 1 }],
  period_start: '2027-01-01T00:00:00Z', period_end: '2027-04-01T00:00:00Z',
};

test('StreamPay signs exact raw bytes, rejects forged/stale/malformed signatures', () => {
  const raw = Buffer.from('{ "message": "مكث" }');
  const secret = 'unit-test-secret';
  const now = Date.now(), t = Math.floor(now / 1000);
  const hash = createHmac('sha256', secret).update(t + '.').update(raw).digest('hex');
  const signature = `t=${t},v1=${hash}`;
  assert.equal(verifySignature(raw, signature, secret, now), true);
  assert.equal(verifySignature(Buffer.from('{"message":"مكث"}'), signature, secret, now), false);
  assert.equal(verifySignature(raw, signature, 'wrong', now), false);
  assert.equal(verifySignature(raw, signature, secret, now + 301000), false);
  assert.equal(verifySignature(raw, `t=${t},t=${t},v1=${hash}`, secret, now), false);
  assert.equal(verifySignature(raw, `t=${t},v1=00`, secret, now), false);
});

test('subscription products use documented MONTH multiplier for 3/6/12 months', () => {
  for (const months of [3,6,12]) {
    const body = recurringProduct({ id: 'version-1', name: 'مكث', months, price_halalas: 12999, vat_exempt: false });
    assert.equal(body.type, 'RECURRING');
    assert.equal(body.recurring_interval, 'MONTH');
    assert.equal(body.recurring_interval_count, months);
    assert.deepEqual(body.prices, [{ currency: 'SAR', amount: '129.99', is_price_exempt_from_vat: false }]);
  }
  assert.throws(() => validateLimits({ hotels: 1, rooms: 10 }), /INVALID_PLAN_LIMITS/);
  assert.throws(() => recurringProduct({ id: 'x', name: 'x', months: 1, price_halalas: 100, vat_exempt: false }), /INVALID_PLAN/);
  assert.equal(toHalalas('0.01'), 1);
  assert.equal(toHalalas('100.0000'), 10000);
  assert.throws(() => toHalalas('100.001'), /INVALID_MONEY/);
});

test('API requests use server-only x-api-key authentication and fixed API host', async () => {
  const oldKey = process.env.STREAM_API_KEY, oldSecret = process.env.STREAM_API_SECRET;
  process.env.STREAM_API_KEY = 'test-key'; process.env.STREAM_API_SECRET = 'test-secret';
  try {
    let called = 0;
    const provider = new StreamPay(async (url, init) => {
      called++;
      assert.equal(String(url), `https://stream-app-service.streampay.sa/api/v2/subscriptions/${subscriptionId}`);
      assert.equal((init.headers as any)['x-api-key'], Buffer.from('test-key:test-secret').toString('base64'));
      assert.equal((init.headers as any).Authorization, undefined);
      return Response.json({ id: subscriptionId });
    });
    await provider.subscription(subscriptionId);
    assert.equal(called, 1);
    assert.throws(() => provider.invoice('https://evil.invalid'), /INVALID_PROVIDER_ID/);
    assert.equal(called, 1);
  } finally {
    if (oldKey === undefined) delete process.env.STREAM_API_KEY; else process.env.STREAM_API_KEY = oldKey;
    if (oldSecret === undefined) delete process.env.STREAM_API_SECRET; else process.env.STREAM_API_SECRET = oldSecret;
  }
});

test('full verified invoice is required; partial/unpaid/foreign/currency/product mismatches never grant', () => {
  assert.deepEqual(verifiedInvoicePeriod(invoice, expected), { start: '2027-01-01T00:00:00.000Z', end: '2027-04-01T00:00:00.000Z', amount: 10000, paid: 10000, review: false });
  assert.equal(verifiedInvoicePeriod({ ...invoice, status: 'SENT', paid_amount: '0', remaining_amount: '100' }, expected), null);
  assert.equal(verifiedInvoicePeriod({ ...invoice, paid_amount: '80', remaining_amount: '20' }, expected), null);
  assert.throws(() => verifiedInvoicePeriod({ ...invoice, organization_consumer_id: randomUUID() }, expected), /BINDING/);
  assert.throws(() => verifiedInvoicePeriod({ ...invoice, currency: 'USD' }, expected), /BINDING/);
  assert.throws(() => verifiedInvoicePeriod({ ...invoice, total_amount: '110', paid_amount: '110' }, expected), /AMOUNT_REVIEW/);
  assert.throws(() => verifiedInvoicePeriod({ ...invoice, paid_amount: '120' }, expected), /AMOUNT_REVIEW/);
  assert.throws(() => verifiedInvoicePeriod({ ...invoice, items: [{ product_id: randomUUID(), quantity: 1 }] }, expected), /PRODUCT/);
  assert.throws(() => verifiedInvoicePeriod({ ...invoice, period_end: '2037-01-01' }, expected), /PERIOD_MISMATCH/);
  assert.ok(verifiedInvoicePeriod({ ...invoice, period_start: '2027-08-31T00:00:00Z', period_end: '2028-02-29T00:00:00Z' }, { ...expected, months: 6 }));
});

test('ACTIVE/current_period_end alone cannot enable access and administrative suspension wins over payment', () => {
  const now = Date.parse('2027-01-01');
  assert.deepEqual(accessDecision('approved', null, null, now), { allowed: false, reason: 'subscription_required' });
  assert.equal(accessDecision('approved', null, '2027-01-02', now).allowed, true);
  assert.equal(accessDecision('approved', null, '2027-01-01', now).allowed, false);
  assert.equal(accessDecision('suspended', '2028-01-01', '2028-01-01', now).allowed, false);
  assert.equal(accessDecision('pending', '2028-01-01', '2028-01-01', now).allowed, false);
});

test('trial requires verified TRIALING and correct customer/product; cancellation preserves its original end', () => {
  const s = { organization_consumer_id: customerId, currency: 'SAR', amount: '100', items: [{ product_id: productId, quantity: 1 }], recurring_interval: 'MONTH', recurring_interval_count: 3,
    status: 'TRIALING', trial_period_days: 14, created_at: '2027-01-01T00:00:00Z', trial_end: '2027-01-15T00:00:00Z' };
  assert.doesNotThrow(() => assertProviderSubscription(s, expected));
  assert.throws(() => assertProviderSubscription({ ...s, organization_consumer_id: randomUUID() }, expected), /BINDING/);
  assert.equal(preservedTrial(null, { ...s, status: 'TRIAL_PENDING' }, 14, false, Date.parse('2027-01-02')), null);
  assert.equal(preservedTrial(null, s, 14, true, Date.parse('2027-01-02')), null);
  const end = preservedTrial(null, s, 14, false, Date.parse('2027-01-02'));
  assert.equal(end, '2027-01-15T00:00:00.000Z');
  assert.equal(preservedTrial(end, { status: 'CANCELED', trial_end: null }, 14, true), end);
});

test('durable event stores only allowed references, strips card fields, and logical retries share a key', () => {
  const body = { event_idempotency_id: 'logical-event', event_type: 'PAYMENT_SUCCEEDED', entity_id: invoice.id, entity_type: 'PAYMENT', data: { invoice: { id: invoice.id, url: 'https://evil.invalid' }, card_number: 'sensitive', cvv: 'sensitive', metadata: { company_id: 'a', order_id: 'b', card_number: 'sensitive' } } };
  const stored = JSON.stringify(sanitizedEvent(body));
  assert.equal(stored.includes('sensitive'), false);
  assert.equal(stored.includes('evil.invalid'), false);
  assert.equal(webhookKey(body, Buffer.from('first')), webhookKey(body, Buffer.from('retry')));
});

test('isolated Postgres billing lifecycle, durable replay, cancellation and company isolation', { skip: !process.env.MAKTH_TEST_DATABASE_URL, timeout: 120000 }, async t => {
  process.env.DATABASE_URL_APP = process.env.MAKTH_TEST_DATABASE_URL;
  process.env.VERCEL_ENV = 'development';
  const { query, getPool } = await import('../src/saas/db');
  const { createCheckout, billingOverview, scheduleCompanyCancellation } = await import('../src/billing/service');
  const { getCompanyAccess } = await import('../src/billing/access');
  const { receiveEvent, processProviderEvent, processCancellations, synchronizeSubscription } = await import('../src/billing/events');
  const namespace = 'billing-test-' + randomUUID();
  const companyA = namespace + '-a', companyB = namespace + '-b', ownerA = namespace + '-owner-a', ownerB = namespace + '-owner-b';
  const plan = namespace + '-plan', product = randomUUID();
  const remote = new Map<string, any>();
  const calls: { method: string; path: string; body: any }[] = [];
  let failNextCancel = false;
  const oldFetch = globalThis.fetch;
  const oldKey = process.env.STREAM_API_KEY, oldSecret = process.env.STREAM_API_SECRET, oldUrl = process.env.BETTER_AUTH_URL;
  process.env.STREAM_API_KEY = 'mock-key'; process.env.STREAM_API_SECRET = 'mock-secret'; process.env.BETTER_AUTH_URL = 'https://makth-test.invalid';
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    assert.equal(u.origin, 'https://stream-app-service.streampay.sa');
    const path = u.pathname.replace('/api/v2', '');
    const method = init?.method || 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, body });
    if (path === '/consumers' && method === 'POST') return Response.json({ id: randomUUID() });
    if (path === '/payment_links' && method === 'POST') {
      const result = { id: randomUUID(), url: 'https://billing.streampay.sa/mock', amount: '100.00', ...body };
      remote.set('/payment_links/' + result.id, result);
      return Response.json(result);
    }
    if (path.endsWith('/cancel') && method === 'POST') {
      if (failNextCancel) { failNextCancel=false; return Response.json({}, { status:503 }); }
      const s = remote.get(path.replace('/cancel',''));
      if (!s) return Response.json({}, { status: 404 });
      if (['TRIALING','TRIAL_PENDING','INACTIVE'].includes(s.status)) s.status = 'CANCELED'; else s.cancel_at_period_end = true;
      s.updated_at = new Date(Date.now() + 1000).toISOString();
      return Response.json(s);
    }
    if (path.startsWith('/subscriptions/') && method === 'PUT') {
      const s = remote.get(path); s.override_payment_methods = body.override_payment_methods;
      s.updated_at = new Date().toISOString(); return Response.json(s);
    }
    if (method === 'GET' && remote.has(path)) return Response.json(remote.get(path));
    throw new Error('UNEXPECTED_PROVIDER_REQUEST:' + method + ':' + path);
  };
  try {
    for (const [owner, company] of [[ownerA, companyA],[ownerB, companyB]]) {
      await query('INSERT INTO mk_auth_user(id,name,email,"emailVerified") VALUES($1,$2,$3,true)', [owner, 'Billing test', owner + '@example.invalid']);
      await query("INSERT INTO mk_companies(id,name,slug,owner_user_id,status,trial_days) VALUES($1,'Billing test',$2,$3,'approved',14)", [company, 'bt-' + randomUUID(), owner]);
    }
    await query(`INSERT INTO mk_plans(id,plan_key,version,name,months,price_halalas,limits,provider_product_id,provisioning_state,enabled)
      VALUES($1,$2,1,'Test',3,10000,$3,$4,'ready',true)`, [plan, namespace, { hotels: 2, rooms: 10, users: 5 }, product]);
    await t.test('approval and explicit consent gate all provider operations; checkout does not begin trial', async () => {
      await assert.rejects(() => createCheckout(companyA, ownerA, 'a@example.invalid', { planId: plan, consent: false }), /وافق/);
      await query("UPDATE mk_companies SET status='pending' WHERE id=$1", [companyA]);
      await assert.rejects(() => createCheckout(companyA, ownerA, 'a@example.invalid', { planId: plan, consent: true }), /موافقة/);
      assert.equal(calls.length, 0);
      await query("UPDATE mk_companies SET status='approved' WHERE id=$1", [companyA]);
      const first = await createCheckout(companyA, ownerA, 'a@example.invalid', { planId: plan, consent: true });
      const retry = await createCheckout(companyA, ownerA, 'a@example.invalid', { planId: plan, consent: true });
      assert.equal(first.orderId, retry.orderId);
      assert.equal(calls.filter(c => c.path === '/payment_links' && c.method === 'POST').length, 1);
      assert.equal((await getCompanyAccess(companyA)).allowed, false);
    });
    const orderA = (await query<any>('SELECT * FROM mk_billing_orders WHERE company_id=$1', [companyA]))[0];
    const subA = { id: randomUUID(), organization_consumer_id: orderA.provider_customer_id, amount: '100.00', currency: 'SAR', items: [{ product_id: product, quantity: 1 }], recurring_interval: 'MONTH', recurring_interval_count: 3,
      status: 'TRIAL_PENDING', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), trial_period_days: 14, trial_end: new Date(Date.now() + 14 * 86400000).toISOString(), current_period_start: new Date().toISOString(), current_period_end: new Date(Date.now() + 14 * 86400000).toISOString(), cancel_at_period_end: false, latest_invoice_id: null };
    remote.set('/subscriptions/' + subA.id, subA);
    const eventA = { event_idempotency_id: randomUUID(), event_type: 'SUBSCRIPTION_CREATED', entity_type: 'SUBSCRIPTION', entity_id: subA.id, data: { metadata: { order_id: orderA.id }, payment_link: { id: orderA.provider_link_id } } };
    await t.test('durable inbox deduplicates; pending card setup never enables a company', async () => {
      const raw = Buffer.from(JSON.stringify(eventA));
      assert.equal((await receiveEvent(eventA, raw)).duplicate, false);
      assert.equal((await receiveEvent(eventA, raw)).duplicate, true);
      await processProviderEvent(sanitizedEvent(eventA));
      assert.equal((await getCompanyAccess(companyA)).allowed, false);
    });
    await t.test('verified TRIALING starts once; provider cancellation keeps the original local trial end', async () => {
      subA.status = 'TRIALING'; subA.updated_at = new Date().toISOString();
      await processProviderEvent(sanitizedEvent(eventA));
      const before = await getCompanyAccess(companyA);
      assert.equal(before.reason, 'trial');
      assert.equal((await query<any>('SELECT trial_used FROM mk_billing_accounts WHERE company_id=$1', [companyA]))[0].trial_used, true);
      await scheduleCompanyCancellation(companyA, ownerA);
      await processCancellations(10);
      const after = await getCompanyAccess(companyA);
      assert.equal(after.trialEnd, before.trialEnd);
      assert.equal(after.allowed, true);
      assert.equal(subA.status, 'CANCELED');
    });
    await query('UPDATE mk_companies SET trial_days=0 WHERE id=$1', [companyB]);
    await createCheckout(companyB, ownerB, 'b@example.invalid', { planId: plan, consent: true });
    const orderB = (await query<any>('SELECT * FROM mk_billing_orders WHERE company_id=$1', [companyB]))[0];
    const start = new Date(); start.setUTCMilliseconds(0);
    const end = new Date(start); end.setUTCMonth(end.getUTCMonth() + 3);
    const nextEnd = new Date(end); nextEnd.setUTCMonth(nextEnd.getUTCMonth() + 3);
    const subB = { ...subA, id: randomUUID(), organization_consumer_id: orderB.provider_customer_id, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), trial_period_days: null, trial_end: null, status: 'ACTIVE', current_period_start: start.toISOString(), current_period_end: end.toISOString(), cancel_at_period_end: false, latest_invoice_id: randomUUID() };
    const bill: any = { ...invoice, id: subB.latest_invoice_id, subscription_id: subB.id, organization_consumer_id: orderB.provider_customer_id, payment_link_id: orderB.provider_link_id, items: [{ product_id: product, quantity: 1 }], period_start: start.toISOString(), period_end: end.toISOString(), status: 'SENT', paid_amount: '0.00', remaining_amount: '100.00' };
    remote.set('/subscriptions/' + subB.id, subB); remote.set('/invoices/' + bill.id, bill);
    const eventB = { event_type: 'INVOICE_COMPLETED', entity_type: 'INVOICE', entity_id: bill.id, data: { invoice: { id: bill.id } } };
    await t.test('ACTIVE status does not grant access; only a fully paid canonical invoice does, replay is idempotent', async () => {
      await processProviderEvent(sanitizedEvent(eventB));
      assert.equal((await getCompanyAccess(companyB)).allowed, false);
      bill.status = 'COMPLETED'; bill.paid_amount = '100.00'; bill.remaining_amount = '0.00';
      await processProviderEvent(sanitizedEvent(eventB));
      const paid = await getCompanyAccess(companyB);
      assert.equal(paid.reason, 'paid');
      assert.equal(paid.paidThrough, end.toISOString());
      await processProviderEvent(sanitizedEvent(eventB));
      assert.equal((await getCompanyAccess(companyB)).paidThrough, paid.paidThrough);
      assert.equal((await query<any>('SELECT count(*)::int AS n FROM mk_invoices WHERE company_id=$1', [companyB]))[0].n, 1);
      assert.equal((await billingOverview(companyA)).invoices.length, 0);
    });
    await t.test('partial renewal cannot extend, completed renewal extends once, delayed old invoice cannot regress', async () => {
      const renewal = { ...bill, id: randomUUID(), period_start: end.toISOString(), period_end: nextEnd.toISOString(), paid_amount: '80.00', remaining_amount: '20.00' };
      remote.set('/invoices/' + renewal.id, renewal);
      const event = sanitizedEvent({ ...eventB, entity_id: renewal.id, data: { invoice: { id: renewal.id } } });
      await processProviderEvent(event);
      assert.equal((await getCompanyAccess(companyB)).paidThrough, end.toISOString());
      renewal.paid_amount = '100.00'; renewal.remaining_amount = '0.00';
      await processProviderEvent(event); await processProviderEvent(event);
      assert.equal((await getCompanyAccess(companyB)).paidThrough, nextEnd.toISOString());
      await processProviderEvent(sanitizedEvent(eventB));
      assert.equal((await getCompanyAccess(companyB)).paidThrough, nextEnd.toISOString());
    });
    await t.test('cancellation failure is durable, retry confirms it, paidThrough stays unchanged and stale status cannot overwrite it', async () => {
      failNextCancel=true;
      await scheduleCompanyCancellation(companyB, ownerB);
      await processCancellations(10);
      const action=(await query<any>('SELECT * FROM mk_billing_actions WHERE company_id=$1',[companyB]))[0];
      assert.equal(action.state,'pending');
      assert.equal(action.error_code,'STREAM_HTTP_503');
      assert.equal((await query<any>('SELECT cancel_follow_up FROM mk_companies WHERE id=$1',[companyB]))[0].cancel_follow_up,true);
      assert.equal((await getCompanyAccess(companyB)).paidThrough,nextEnd.toISOString());
      await query('UPDATE mk_billing_actions SET available_at=now() WHERE id=$1 AND company_id=$2',[action.id,companyB]);
      await processCancellations(10);
      assert.equal(subB.cancel_at_period_end, true);
      assert.equal((await getCompanyAccess(companyB)).paidThrough, nextEnd.toISOString());
      const stale = { ...subB, cancel_at_period_end: false, updated_at: new Date(start.getTime() - 1000).toISOString() };
      await synchronizeSubscription(stale, bill);
      assert.equal((await query<any>('SELECT cancel_at_period_end FROM mk_subscriptions WHERE company_id=$1', [companyB]))[0].cancel_at_period_end, true);
    });
    await t.test('administrative suspension is never removed by successful invoice processing', async () => {
      await query("UPDATE mk_companies SET status='suspended' WHERE id=$1", [companyB]);
      await processProviderEvent(sanitizedEvent(eventB));
      assert.equal((await getCompanyAccess(companyB)).allowed, false);
      assert.equal((await getCompanyAccess(companyB)).reason, 'suspended');
    });
    await t.test('canonical refund is recorded for review without lifting suspension or issuing a refund',async()=>{
      const payment={id:randomUUID(),invoice_id:bill.id,currency:'SAR',amount:'100.00',current_status:'REFUNDED',amount_refunded:'100.00'};
      remote.set('/payments/'+payment.id,payment);
      await processProviderEvent(sanitizedEvent({event_type:'PAYMENT_REFUNDED',entity_type:'PAYMENT',entity_id:payment.id,data:{payment:{id:payment.id},invoice:{id:bill.id}}}));
      const stored=(await query<any>('SELECT * FROM mk_payments WHERE provider_payment_id=$1',[payment.id]))[0];
      assert.equal(stored.needs_review,true);
      assert.equal(stored.refund_halalas,10000);
      assert.equal((await getCompanyAccess(companyB)).reason,'suspended');
    });
    await t.test('a later checkout omits trial for a company that already consumed it', async () => {
      await query("UPDATE mk_subscriptions SET trial_end=now()-interval '1 day',closed_at=now() WHERE company_id=$1", [companyA]);
      const before = calls.length;
      await createCheckout(companyA, ownerA, 'a@example.invalid', { planId: plan, consent: true });
      const posted = calls.slice(before).find(c => c.path === '/payment_links' && c.method === 'POST');
      assert.ok(posted);
      assert.equal(posted.body.trial_period_days, undefined);
    });
    await t.test('suspension durably flags pending checkout, and a later provider subscription is canceled without enabling operations',async()=>{
      await query("UPDATE mk_companies SET status='suspended' WHERE id=$1",[companyA]);
      const result=await scheduleCompanyCancellation(companyA,ownerA);
      assert.equal(result.pendingCheckoutCount,1);
      assert.equal(result.followUpRequired,true);
      const pending=(await query<any>("SELECT * FROM mk_billing_orders WHERE company_id=$1 AND state='review'",[companyA]))[0];
      assert.equal(pending.error_code,'SUSPENDED_CHECKOUT_PENDING');
      const later={...subA,id:randomUUID(),status:'TRIAL_PENDING',trial_period_days:null,trial_end:null,created_at:new Date().toISOString(),updated_at:new Date().toISOString(),cancel_at_period_end:false};
      remote.set('/subscriptions/'+later.id,later);
      await synchronizeSubscription(later,null,pending.provider_link_id);
      const actions=await query<any>("SELECT state FROM mk_billing_actions WHERE company_id=$1 AND state='pending'",[companyA]);
      assert.equal(actions.length,1);
      assert.equal((await getCompanyAccess(companyA)).reason,'suspended');
      await processCancellations(10);
      assert.equal(later.status,'CANCELED');
      assert.equal((await getCompanyAccess(companyA)).allowed,false);
    });
    assert.equal(calls.some(c => /charge|refund|mark-paid/.test(c.path)), false);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.STREAM_API_KEY; else process.env.STREAM_API_KEY = oldKey;
    if (oldSecret === undefined) delete process.env.STREAM_API_SECRET; else process.env.STREAM_API_SECRET = oldSecret;
    if (oldUrl === undefined) delete process.env.BETTER_AUTH_URL; else process.env.BETTER_AUTH_URL = oldUrl;
    // The runtime correctly cannot delete append-only audit records. Test cleanup uses the explicitly selected test admin credential.
    const adminUrl = process.env.MAKTH_TEST_ADMIN_DATABASE_URL || process.env.MAKTH_DATABASE_URL_UNPOOLED;
    if (!adminUrl) throw new Error('MAKTH_TEST_ADMIN_DATABASE_URL required to clean isolated billing fixtures');
    const adminTarget = new URL(adminUrl), testTarget = new URL(process.env.MAKTH_TEST_DATABASE_URL);
    assert.equal(adminTarget.hostname.replace('-pooler',''), testTarget.hostname.replace('-pooler',''));
    assert.equal(adminTarget.pathname, testTarget.pathname);
    const cleanup = new Client({ connectionString: adminUrl });
    await cleanup.connect();
    try {
      await cleanup.query('BEGIN');
      await cleanup.query('DELETE FROM mk_webhook_events WHERE payload->\'data\'->\'metadata\'->>\'order_id\' IN (SELECT id FROM mk_billing_orders WHERE company_id=ANY($1::text[]))', [[companyA,companyB]]);
      for (const table of ['mk_billing_notices','mk_billing_actions','mk_payments','mk_invoices','mk_subscriptions','mk_billing_orders','mk_billing_accounts','mk_audit']) await cleanup.query(`DELETE FROM ${table} WHERE company_id=ANY($1::text[])`, [[companyA,companyB]]);
      await cleanup.query('DELETE FROM mk_companies WHERE id=ANY($1::text[])', [[companyA,companyB]]);
      await cleanup.query('DELETE FROM mk_auth_user WHERE id=ANY($1::text[])', [[ownerA,ownerB]]);
      await cleanup.query('DELETE FROM mk_plans WHERE id=$1', [plan]);
      await cleanup.query('COMMIT');
    } catch (error) { await cleanup.query('ROLLBACK'); throw error; }
    finally { await cleanup.end(); await getPool().end(); }
  }
});
