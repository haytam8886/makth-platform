import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHmac } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { ApiError, apiError, assertSameOrigin, readJson } from '../src/saas/http';
import { companyInput, reviewInput } from '../src/saas/validation';
import { databaseUrl } from '../src/saas/db';

test('mutation guard rejects missing and cross-site origins including browser-null origins', () => {
  for (const origin of [undefined, 'null', 'https://evil.example']) {
    const request = new Request('https://makth.example/api/company', { method: 'POST', headers: origin ? { origin } : {} });
    assert.throws(() => assertSameOrigin(request), (error: ApiError) => error.status === 403);
  }
  assert.doesNotThrow(() => assertSameOrigin(new Request('https://makth.example/api/company', { headers: { origin: 'https://makth.example' } })));
  assert.throws(() => assertSameOrigin(new Request('https://makth.example/api/company', { headers: { origin: 'https://makth.example', 'sec-fetch-site': 'cross-site' } })));
});

test('preview cannot fall back to the production database, invalid company/trial data is rejected', () => {
  assert.throws(() => databaseUrl({ VERCEL_ENV: 'preview', DATABASE_URL: 'postgres://production' }));
  assert.throws(() => databaseUrl({ VERCEL_ENV: 'production', DATABASE_URL: 'postgres://owner' }));
  assert.equal(databaseUrl({ VERCEL_ENV: 'preview', PREVIEW_DATABASE_URL: 'postgres://preview', DATABASE_URL: 'postgres://production' }), 'postgres://preview');
  assert.deepEqual(companyInput({ name: ' مكث الأولى ', slug: ' COMPANY-ONE ' }), { name: 'مكث الأولى', slug: 'company-one' });
  for (const slug of ['admin', 'a', 'bad/slug', 'عربي', '-start', 'end-']) assert.throws(() => companyInput({ name: 'شركة', slug }));
  for (const trialDays of [-1, 0.5, 91, '14']) assert.throws(() => reviewInput({ action: 'approve', trialDays }));
  assert.equal(reviewInput({ action: 'approve', trialDays: 14 }).trialDays, 14);
});

test('JSON reader bounds streamed input and API errors do not expose SQL/secrets', async () => {
  await assert.rejects(readJson(new Request('https://makth.test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'x'.repeat(20_000) }) })), (error: ApiError) => error.status === 413);
  assert.equal(await apiError(new ApiError(409, 'conflict', 'تعارض')).text(), JSON.stringify({ error: 'تعارض', code: 'conflict' }));
});

function updateCookies(cookies: Map<string, string>, response: Response) {
  for (const value of response.headers.getSetCookie()) {
    const first = value.split(';')[0]; const index = first.indexOf('=');
    cookies.set(first.slice(0, index), first.slice(index + 1));
  }
}
function totp(secret: string) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = '';
  for (const character of secret.toUpperCase().replace(/=+$/, '')) bits += alphabet.indexOf(character).toString(2).padStart(5, '0');
  const bytes = Buffer.from((bits.match(/.{8}/g) || []).map(byte => parseInt(byte, 2)));
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const hmac = createHmac('sha1', bytes).update(counter).digest(); const offset = hmac[19] & 15;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test('real auth, one-company constraint, tenant RLS, scoped PIN revocation and admin session MFA', { timeout: 90_000 }, async () => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: '127.0.0.1', port: 0, maxConnections: 10 });
  const originalFetch = globalThis.fetch;
  const mail: { to: string[]; text: string }[] = [];
  let pool: import('pg').Pool | undefined;
  try {
    for (const name of ['db/schema.sql', 'db/migrations/001_makth.sql', 'db/migrations/002_billing.sql']) await db.exec(await readFile(name, 'utf8'));
    await server.start();
    Object.assign(process.env, { NODE_ENV: 'test', VERCEL_ENV: '', DATABASE_URL_APP: `postgresql://postgres@${server.getServerConn()}/postgres`,
      BETTER_AUTH_URL: 'http://localhost:3999', BETTER_AUTH_SECRET: 'auth-test-only-secret'.repeat(3), AUTH_SECRET: 'pin-session-test-only-secret'.repeat(3),
      PIN_PEPPER: 'pin-test-only-pepper'.repeat(3), RESEND_API_KEY: 're_test_only', RESEND_FROM: 'Makth <test@makth.example>' });
    globalThis.fetch = async (input, init) => {
      if (String(input).startsWith('https://api.resend.com/')) {
        mail.push(JSON.parse(String(init?.body)));
        return Response.json({ id: 'local-test-email' });
      }
      throw new Error('Unexpected external request in isolated core test');
    };
    const { getAuth } = await import('../src/saas/auth');
    const context = await import('../src/saas/context');
    const company = await import('../src/saas/company');
    const { getPool, query, transaction, scopeTenant } = await import('../src/saas/db');
    const { pinDigest, signInPin } = await import('../src/saas/pin');
    const route = await import('../app/api/auth/[...all]/route');
    pool = getPool();
    async function call(path: string, body: object | null, cookies = new Map<string, string>()) {
      const headers = new Headers({ origin: 'http://localhost:3999', 'content-type': 'application/json' });
      headers.set('cookie', [...cookies].map(([key, value]) => `${key}=${value}`).join('; '));
      const request = new Request(`http://localhost:3999/api/auth${path}`, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
      const response = body ? await route.POST(request) : await route.GET(request);
      updateCookies(cookies, response);
      return response;
    }
    async function account(email: string) {
      const password = 'A-secure-local-test-password!'; const cookies = new Map<string, string>();
      const signup = await call('/sign-up/email', { name: 'Test User', email, password }, cookies);
      assert.equal(signup.status, 200, await signup.text());
      const verification = mail.at(-1)!.text.match(/http:\/\/localhost:3999\/api\/auth\/verify-email[^\s]+/)![0];
      const verified = await route.GET(new Request(verification)); assert.ok(verified.status < 400, await verified.text());
      const login = await call('/sign-in/email', { email, password }, cookies); assert.equal(login.status, 200, await login.text());
      return { cookies, password, request: () => new Request('http://localhost:3999/api/company', { headers: { cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join('; ') } }) };
    }
    const configuredMailKey = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;
    const unconfiguredSignup = await call('/sign-up/email', { name: 'No Mail', email: 'no-mail@makth.example', password: 'A-secure-local-test-password!' });
    assert.equal(unconfiguredSignup.status, 503);
    assert.equal((await query('SELECT id FROM mk_auth_user WHERE email=$1', ['no-mail@makth.example'])).length, 0);
    process.env.RESEND_API_KEY = configuredMailKey;
    const first = await account('first@makth.example');
    const actor = (await context.getActor(first.request()))!;
    assert.equal(actor.companyId, null); assert.equal(actor.role, 'owner');
    const created = await company.createCompany(actor, { name: 'First Company', slug: 'first-company' });
    const owner = (await context.getActor(first.request()))!;
    assert.equal(owner.companyId, created.id); assert.ok(owner.legacyUserId);
    await assert.rejects(company.createCompany(owner, { name: 'Second Attempt', slug: 'second-attempt' }), (error: ApiError) => error.code === 'company_exists');
    const second = await account('second@makth.example');
    const other = await company.createCompany((await context.getActor(second.request()))!, { name: 'Other Company', slug: 'other-company' });
    const isolated = await transaction(async client => {
      await scopeTenant(client, created.id);
      return (await client.query('SELECT tenant_id FROM users')).rows;
    });
    assert.ok(isolated.length); assert.ok(isolated.every(row => row.tenant_id === created.id));
    assert.ok(!isolated.some(row => row.tenant_id === other.id));
    const matching = pinDigest('123456');
    for (const companyId of [created.id, other.id]) await transaction(async client => {
      await scopeTenant(client, companyId);
      await client.query('INSERT INTO users(tenant_id,id,data) VALUES($1,$2,$3)', [companyId, 'shared-staff-id', JSON.stringify({ id: 'shared-staff-id', tenant_id: companyId, name: 'Staff', active: true, session_v: 1, role: 'reporter', saas_role: 'service', department: 'cleaning', pin_hmac: matching })]);
      await client.query('INSERT INTO memberships(tenant_id,id,data) VALUES($1,$2,$3)', [companyId, 'staff-scope', JSON.stringify({ id: 'staff-scope', tenant_id: companyId, user_id: 'shared-staff-id', hotel_id: `${companyId}-hotel`, role: 'reporter' })]);
    });
    // An explicit paid entitlement is local test setup, never a fake provider flow.
    const plan = 'local-core-test-plan';
    await query("INSERT INTO mk_plans(id,plan_key,version,name,months,price_halalas,limits,vat_exempt,provisioning_state) VALUES($1,'core-test',1,'Core Test',3,1000,$2,true,'draft')", [plan, { hotels: 2, rooms: 20, users: 10 }]);
    for (const companyId of [created.id, other.id]) {
      await query("UPDATE mk_companies SET status='approved' WHERE id=$1", [companyId]);
      await query("INSERT INTO mk_billing_orders(id,company_id,plan_id,state,trial_days,consent_version,consented_by,consented_at,valid_until) VALUES($1,$2,$3,'completed',0,'local-test',$4,now(),now()+interval '1 day')", [`order-${companyId}`, companyId, plan, actor.userId]);
      await query("INSERT INTO mk_subscriptions(id,company_id,plan_id,order_id,provider_subscription_id,provider_customer_id,provider_status,paid_through) VALUES($1,$2,$3,$4,$5,$6,'ACTIVE',now()+interval '1 day')", [`sub-${companyId}`, companyId, plan, `order-${companyId}`, `provider-${companyId}`, `customer-${companyId}`]);
    }
    const loginResponse = await signInPin(new Request('http://localhost:3999/api/company/pin'), { slug: 'first-company', pin: '123456' });
    const pinCookies = new Map<string, string>(); updateCookies(pinCookies, loginResponse);
    const pinRequest = () => new Request('http://localhost:3999/api/company', { headers: { cookie: [...pinCookies].map(([key, value]) => `${key}=${value}`).join('; ') } });
    const staffActor = await context.getActor(pinRequest());
    assert.equal(staffActor?.companyId, created.id); assert.equal(staffActor?.role, 'service');
    assert.deepEqual(staffActor?.hotelIds, [`${created.id}-hotel`]);
    await assert.rejects(context.requireOwner(pinRequest()), (error: ApiError) => error.code === 'owner_required');
    await transaction(async client => { await scopeTenant(client, created.id); await client.query("UPDATE users SET data=jsonb_set(data,'{session_v}','2') WHERE tenant_id=$1 AND id='shared-staff-id'", [created.id]); });
    assert.equal(await context.getActor(pinRequest()), null);
    await query('INSERT INTO mk_platform_admins(user_id) VALUES($1)', [actor.userId]);
    await assert.rejects(context.requirePlatformAdmin(first.request()), (error: ApiError) => error.code === 'mfa_required');
    const enabled = await call('/two-factor/enable', { password: first.password }, first.cookies);
    assert.equal(enabled.status, 200, await enabled.clone().text());
    const factor = await enabled.json(); const secret = new URL(factor.totpURI).searchParams.get('secret')!;
    const badCode = String((Number(totp(secret)) + 1) % 1_000_000).padStart(6, '0');
    const bad = await call('/two-factor/verify-totp', { code: badCode }, first.cookies);
    assert.ok(bad.status >= 400); await assert.rejects(context.requirePlatformAdmin(first.request()), (error: ApiError) => error.code === 'mfa_required');
    const verifiedMfa = await call('/two-factor/verify-totp', { code: totp(secret) }, first.cookies);
    assert.equal(verifiedMfa.status, 200, await verifiedMfa.clone().text());
    assert.equal((await context.requirePlatformAdmin(first.request())).role, 'platform_admin');
    const rows = await query<{ mfa_verified_at: Date }>('SELECT mfa_verified_at FROM mk_auth_session WHERE "userId"=$1', [actor.userId]);
    assert.ok(rows.some(row => row.mfa_verified_at));
    assert.equal(await getAuth().api.getSession({ headers: new Headers() }), null);
  } finally {
    globalThis.fetch = originalFetch;
    if (pool) await pool.end();
    await server.stop(); await db.close();
  }
});
