import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash, createHmac, randomBytes } from 'node:crypto';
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

test('Makth email accounts, companies and admin MFA remain separate from the original application', { timeout: 90_000 }, async t => {
  const db = await PGlite.create();
  const server = new PGLiteSocketServer({ db, host: '127.0.0.1', port: 0, maxConnections: 10 });
  const originalFetch = globalThis.fetch;
  const mail: { to: string[]; text: string }[] = [];
  const envKeys = ['NODE_ENV', 'VERCEL_ENV', 'DATABASE_URL_APP', 'BETTER_AUTH_URL', 'BETTER_AUTH_SECRET', 'AUTH_SECRET', 'RESEND_API_KEY', 'RESEND_FROM'];
  const originalEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  let pool: import('pg').Pool | undefined;
  try {
    await db.exec(await readFile('db/schema.sql', 'utf8'));
    const originalTables = (await db.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(row => row.tablename);
    async function snapshotOriginal() {
      const snapshot: Record<string, unknown> = {};
      for (const table of originalTables) {
        const quoted = '"' + table.replaceAll('"', '""') + '"';
        snapshot[table] = (await db.query<{ rows: unknown }>(`SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) AS rows FROM ${quoted} t`)).rows[0].rows;
      }
      return snapshot;
    }
    const originalEmpty = await snapshotOriginal();
    for (const name of ['001_makth.sql', '002_billing.sql', '004_billing_renewal.sql', '005_platform_control_plane.sql'])
      await db.exec(await readFile(`db/migrations/${name}`, 'utf8'));
    await server.start();
    Object.assign(process.env, { NODE_ENV: 'test', VERCEL_ENV: '', DATABASE_URL_APP: `postgresql://postgres@${server.getServerConn()}/postgres`,
      BETTER_AUTH_URL: 'http://localhost:3999', BETTER_AUTH_SECRET: 'auth-test-only-secret'.repeat(3), AUTH_SECRET: 'pin-session-test-only-secret'.repeat(3),
      RESEND_API_KEY: 're_test_only', RESEND_FROM: 'Makth <test@makth.example>' });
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
    const { acceptAdminInvite } = await import('../src/saas/admin-invite');
    const { getPool, query } = await import('../src/saas/db');
    const route = await import('../app/api/auth/[...all]/route');
    pool = getPool();
    const clientIps = new WeakMap<Map<string, string>, string>();
    let clientNumber = 0;
    async function call(path: string, body: object | null, cookies = new Map<string, string>()) {
      const headers = new Headers({ origin: 'http://localhost:3999', 'content-type': 'application/json' });
      if (!clientIps.has(cookies)) clientIps.set(cookies, `192.0.2.${++clientNumber}`);
      headers.set('x-forwarded-for', clientIps.get(cookies)!);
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
      const unverifiedLogin = await call('/sign-in/email', { email, password }, cookies);
      assert.equal(unverifiedLogin.status, 403, await unverifiedLogin.text());
      const verification = mail.at(-1)!.text.match(/http:\/\/localhost:3999\/api\/auth\/verify-email[^\s]+/)![0];
      const verified = await route.GET(new Request(verification)); assert.ok(verified.status < 400, await verified.text());
      const login = await call('/sign-in/email', { email, password }, cookies); assert.equal(login.status, 200, await login.text());
      return { cookies, password, request: () => new Request('http://localhost:3999/api/company', { headers: { cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join('; ') } }) };
    }
    await t.test('mail delivery is required before signup and recovery', async () => {
      const configuredMailKey = process.env.RESEND_API_KEY;
      delete process.env.RESEND_API_KEY;
      try {
        const unconfiguredSignup = await call('/sign-up/email', { name: 'No Mail', email: 'no-mail@makth.example', password: 'A-secure-local-test-password!' });
        assert.equal(unconfiguredSignup.status, 503);
        assert.equal((await query('SELECT id FROM mk_auth_user WHERE email=$1', ['no-mail@makth.example'])).length, 0);
        assert.equal((await call('/request-password-reset', { email: 'no-mail@makth.example' })).status, 503);
        assert.equal((await call('/send-verification-email', { email: 'no-mail@makth.example' })).status, 503);
        assert.equal(mail.length, 0);
      } finally { process.env.RESEND_API_KEY = configuredMailKey; }
    });
    const first = await account('first@makth.example');
    const actor = (await context.getActor(first.request()))!;
    assert.equal(actor.companyId, null); assert.equal(actor.role, 'owner');
    let created: Record<string, unknown>;
    await t.test('verified owners create only Makth records with one company and no legacy user', async () => {
      await query('UPDATE mk_auth_user SET "emailVerified"=false WHERE id=$1', [actor.userId]);
      await assert.rejects(context.getActor(first.request()), (error: ApiError) => error.code === 'email_verification_required');
      await query('UPDATE mk_auth_user SET "emailVerified"=true WHERE id=$1', [actor.userId]);
      created = await company.createCompany(actor, { name: 'First Company', slug: 'first-company' });
      const owner = await context.requireOwner(first.request());
      assert.equal(owner.companyId, created.id); assert.equal(owner.legacyUserId, null);
      assert.deepEqual(await query('SELECT user_id,company_id,legacy_user_id,role FROM mk_memberships WHERE user_id=$1', [actor.userId]),
        [{ user_id: actor.userId, company_id: created.id, legacy_user_id: null, role: 'owner' }]);
      await assert.rejects(company.createCompany(owner, { name: 'Second Attempt', slug: 'second-attempt' }), (error: ApiError) => error.code === 'company_exists');
      await assert.rejects(company.createCompany(actor, { name: 'Stale Account', slug: 'stale-account' }), (error: ApiError) => error.code === 'company_exists');
      const second = await account('second@makth.example');
      const other = await company.createCompany((await context.getActor(second.request()))!, { name: 'Other Company', slug: 'other-company' });
      assert.notEqual(other.id, created.id);
      assert.equal((await company.companyOverview(owner)).company.id, created.id);
      assert.equal((await company.companyOverview((await context.getActor(second.request()))!)).company.id, other.id);
      assert.equal((await query('SELECT id FROM mk_companies WHERE owner_user_id=$1', [actor.userId])).length, 1);
      assert.equal((await query('SELECT id FROM mk_audit WHERE company_id=$1 AND action=$2', [created.id, 'company.created'])).length, 1);
      assert.deepEqual(await snapshotOriginal(), originalEmpty);
    });

    // Seed the original application's independent session in this disposable database only.
    const originalUser = { id: 'original-user', tenant_id: created.id, name: 'Original User', active: true, session_v: 1, role: 'tech' };
    await db.query('INSERT INTO tenants(tenant_id,id,data) VALUES($1,$1,$2)', [created.id, JSON.stringify({ id: created.id, tenant_id: created.id, name: 'Original App', settings: { untouched: true } })]);
    await db.query('INSERT INTO users(tenant_id,id,data) VALUES($1,$2,$3)', [created.id, originalUser.id, JSON.stringify(originalUser)]);
    await db.query('INSERT INTO memberships(tenant_id,id,data) VALUES($1,$2,$3)', [created.id, 'original-membership', JSON.stringify({ id: 'original-membership', tenant_id: created.id, user_id: originalUser.id, hotel_id: null, role: 'tech' })]);
    const originalBody = `${created.id}.${originalUser.id}.1.${Date.now() + 86_400_000}`;
    const originalToken = originalBody + '.' + createHmac('sha256', process.env.AUTH_SECRET!).update('session\u0000' + originalBody).digest('base64url');
    const originalCookies = new Map([['sora_s', originalToken]]);
    const originalRequest = () => new Request('http://localhost:3999/api/company', { headers: { cookie: `sora_s=${originalToken}` } });
    const originalWithFixture = await snapshotOriginal();
    await t.test('a valid original PIN cookie never authenticates a platform account', async () => {
      assert.equal(await context.getActor(originalRequest()), null);
      await assert.rejects(context.requireOwner(originalRequest()), (error: ApiError) => error.code === 'unauthenticated');
      await assert.rejects(context.requirePlatformAdmin(originalRequest()), (error: ApiError) => error.code === 'unauthenticated');
      first.cookies.set('sora_s', originalToken);
      assert.equal((await context.requireOwner(first.request())).userId, actor.userId);
    });

    const admin = await account('admin@makth.example');
    let factor: { totpURI: string; backupCodes: string[] };
    let secret: string;
    await t.test('admin invitations clear earlier MFA proof and require this session to verify again', async () => {
      const enabled = await call('/two-factor/enable', { password: admin.password }, admin.cookies);
      assert.equal(enabled.status, 200, await enabled.clone().text());
      factor = await enabled.json(); secret = new URL(factor.totpURI).searchParams.get('secret')!;
      assert.equal((await call('/two-factor/verify-totp', { code: totp(secret) }, admin.cookies)).status, 200);
      const adminActor = (await context.getActor(admin.request()))!;
      assert.ok((await query<{ mfa_verified_at: Date }>('SELECT mfa_verified_at FROM mk_auth_session WHERE "userId"=$1', [adminActor.userId])).some(row => row.mfa_verified_at));
      const inviteToken = randomBytes(32).toString('base64url');
      await query("INSERT INTO mk_admin_invites(id,email,token_hash,expires_at) VALUES('core-admin-invite',$1,$2,now()+interval '1 hour')",
        ['ADMIN@makth.example', createHash('sha256').update(inviteToken).digest('hex')]);
      await assert.rejects(acceptAdminInvite(actor, inviteToken), (error: ApiError) => error.code === 'invalid_invite');
      assert.deepEqual(await acceptAdminInvite(adminActor, inviteToken), { ok: true, mfaRequired: true });
      await assert.rejects(acceptAdminInvite(adminActor, inviteToken), (error: ApiError) => error.code === 'invalid_invite');
      assert.equal((await context.getActor(admin.request()))?.role, 'platform_admin');
      assert.ok((await query<{ mfa_verified_at: Date | null }>('SELECT mfa_verified_at FROM mk_auth_session WHERE "userId"=$1', [adminActor.userId])).every(row => row.mfa_verified_at === null));
      await assert.rejects(context.requirePlatformAdmin(admin.request()), (error: ApiError) => error.code === 'mfa_required');
      const badCode = String((Number(totp(secret)) + 1) % 1_000_000).padStart(6, '0');
      assert.ok((await call('/two-factor/verify-totp', { code: badCode }, admin.cookies)).status >= 400);
      await assert.rejects(context.requirePlatformAdmin(admin.request()), (error: ApiError) => error.code === 'mfa_required');
      assert.equal((await call('/two-factor/verify-totp', { code: totp(secret) }, admin.cookies)).status, 200);
      assert.equal((await context.requirePlatformAdmin(admin.request())).role, 'platform_admin');
    });
    await t.test('new and trusted-device sessions still need their own admin MFA proof', async () => {
      const fresh = new Map(originalCookies);
      const login = await call('/sign-in/email', { email: 'admin@makth.example', password: admin.password }, fresh);
      assert.equal(login.status, 200, await login.clone().text());
      assert.equal((await login.json()).twoFactorRedirect, true);
      const request = () => new Request('http://localhost:3999/api/company', { headers: { cookie: [...fresh].map(([key, value]) => `${key}=${value}`).join('; ') } });
      assert.equal(await context.getActor(request()), null);
      const verified = await call('/two-factor/verify-totp', { code: totp(secret), trustDevice: true }, fresh);
      assert.equal(verified.status, 200, await verified.clone().text());
      assert.equal((await context.requirePlatformAdmin(request())).role, 'platform_admin');
      assert.equal((await call('/sign-out', {}, fresh)).status, 200);
      const trusted = await call('/sign-in/email', { email: 'admin@makth.example', password: admin.password }, fresh);
      assert.equal(trusted.status, 200, await trusted.clone().text());
      assert.ok((await trusted.json()).token);
      assert.equal((await context.getActor(request()))?.role, 'platform_admin');
      await assert.rejects(context.requirePlatformAdmin(request()), (error: ApiError) => error.code === 'mfa_required');
      const backup = await call('/two-factor/verify-backup-code', { code: factor.backupCodes[0] }, fresh);
      assert.equal(backup.status, 200, await backup.clone().text());
      assert.equal((await context.requirePlatformAdmin(request())).role, 'platform_admin');
      assert.equal((await context.requirePlatformAdmin(admin.request())).role, 'platform_admin');
    });
    await t.test('Makth logout preserves the original cookie and all original data', async () => {
      const logout = await call('/sign-out', {}, first.cookies);
      assert.equal(logout.status, 200, await logout.clone().text());
      assert.ok(logout.headers.getSetCookie().every(cookie => !cookie.startsWith('sora_s=')));
      assert.equal(first.cookies.get('sora_s'), originalToken);
      assert.equal(await context.getActor(first.request()), null);
      assert.equal(await context.getActor(originalRequest()), null);
      assert.deepEqual(await snapshotOriginal(), originalWithFixture);
      assert.equal(await getAuth().api.getSession({ headers: new Headers() }), null);
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (pool) await pool.end();
    await server.stop(); await db.close();
    for (const key of envKeys) {
      if (originalEnv[key] === undefined) delete process.env[key]; else process.env[key] = originalEnv[key];
    }
  }
});
