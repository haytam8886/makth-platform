import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { NextRequest } from 'next/server';
import { POST as legacyPost } from '../app/api/[...path]/route';
import { getPool } from '../src/saas/db';
import { COOKIE, sessionToken } from '../src/platform/auth';
import { createGuestRequest, getGuestRequest, getGuestRoom, listServiceRequests, reviewGuestRequest, updateServiceRequest } from '../src/guest/service';
import { MAINTENANCE_TIMING as DEFAULT_TIMING } from '../src/saas/defaults';
import { operationalRead, operationalTx } from '../src/platform/store';
import { pgFileGet, pgFilePut } from '../src/platform/pg';
import { deliver } from '../src/platform/outbox';

test('guest SQL journey enforces isolation, atomic ticket creation, safe tracking and service permissions', { timeout: 90_000 }, async (t) => {
  const db = new PGlite();
  const socket = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1', maxConnections: 5 });
  let pool: ReturnType<typeof getPool> | undefined;
  const env = { DATABASE_URL: process.env.DATABASE_URL, DATABASE_URL_APP: process.env.DATABASE_URL_APP, VERCEL_ENV: process.env.VERCEL_ENV, AUTH_SECRET: process.env.AUTH_SECRET, GUEST_TRACKING_SECRET: process.env.GUEST_TRACKING_SECRET };
  try {
    for (const file of ['db/schema.sql', 'db/migrations/001_makth.sql', 'db/migrations/002_billing.sql', 'db/migrations/003_guest.sql']) await db.exec(await readFile(file, 'utf8'));
    await db.exec('CREATE ROLE makth_app NOLOGIN INHERIT; GRANT sora_app TO makth_app; GRANT USAGE ON SCHEMA public TO makth_app; GRANT SELECT ON schema_meta TO makth_app');
    const control = await db.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'mk\\_%' ESCAPE '\\'");
    for (const { tablename } of control.rows) await db.exec(`GRANT SELECT,INSERT,UPDATE,DELETE ON ${tablename} TO makth_app`);
    const add = async (table: string, company: string, id: string, data: Record<string, unknown>) => db.query(`INSERT INTO ${table}(tenant_id,id,data) VALUES($1,$2,$3)`, [company, id, JSON.stringify({ id, tenant_id: company, ...data })]);
    for (const company of ['a', 'b']) {
      const id = `company-${company}`;
      await db.query('INSERT INTO mk_auth_user(id,name,email,"emailVerified") VALUES($1,$2,$3,true)', [`owner-${company}`, `Owner ${company}`, `owner-${company}@example.test`]);
      await db.query("INSERT INTO mk_companies(id,name,slug,owner_user_id,status) VALUES($1,$2,$3,$4,'approved')", [id, `Company ${company}`, `company-${company}`, `owner-${company}`]);
      await add('tenants', id, id, { name: `Company ${company}`, seq: 0, settings: { maint_timing: DEFAULT_TIMING } });
      await add('hotels', id, 'hotel-main', { name: `Hotel ${company}` });
      await add('locations', id, 'room-main', { hotel_id: 'hotel-main', name: '101', active: true, public_token: `public-room-${company}` });
      await add('tenant_modules', id, 'maintenance', { module: 'maintenance', enabled: true, hotel_id: null });
      await add('users', id, `admin-${company}`, { name: 'Owner', role: 'admin', active: true, session_v: 1 });
      await add('memberships', id, `admin-scope-${company}`, { user_id: `admin-${company}`, hotel_id: null, role: 'admin' });
      await db.query("INSERT INTO mk_memberships(user_id,company_id,legacy_user_id,role) VALUES($1,$2,$3,'owner')", [`owner-${company}`, id, `admin-${company}`]);
      await db.query("INSERT INTO mk_billing_orders(id,company_id,plan_id,state,trial_days,consent_version,consented_by,consented_at,valid_until) VALUES($1,$2,'quarterly-v1','completed',14,'test',$3,now(),now()+interval '1 day')", [`order-${company}`, id, `owner-${company}`]);
      await db.query("INSERT INTO mk_subscriptions(id,company_id,plan_id,order_id,provider_subscription_id,provider_customer_id,provider_status,trial_start,trial_end) VALUES($1,$2,'quarterly-v1',$3,$4,$5,'trialing',now(),now()+interval '14 days')", [`sub-${company}`, id, `order-${company}`, `provider-sub-${company}`, `provider-customer-${company}`]);
      await db.exec(`BEGIN; SET LOCAL ROLE sora_app; SELECT set_config('app.tenant_id','${id}',true); SELECT app_set_lookup('room','public-room-${company}'); COMMIT`);
    }
    await add('hotels', 'company-a', 'hotel-other', { name: 'Other Hotel A' });
    await add('locations', 'company-a', 'room-other', { hotel_id: 'hotel-other', name: '201', active: true, public_token: 'public-room-other' });
    await db.exec("BEGIN; SET LOCAL ROLE sora_app; SELECT set_config('app.tenant_id','company-a',true); SELECT app_set_lookup('room','public-room-other'); COMMIT");
    const cleaner = { id: 'cleaner-a', tenant_id: 'company-a', name: 'Cleaner A', role: 'reporter' as const, saas_role: 'service', department: 'cleaning', active: true, session_v: 1 };
    await add('users', 'company-a', cleaner.id, cleaner);
    await add('memberships', 'company-a', 'cleaner-membership', { user_id: cleaner.id, hotel_id: 'hotel-main', role: 'reporter' });
    const reporter = { ...cleaner, id: 'reporter-a', saas_role: 'reporter' };
    await add('users', 'company-a', reporter.id, reporter);
    await add('memberships', 'company-a', 'reporter-membership', { user_id: reporter.id, hotel_id: 'hotel-main', role: 'reporter' });
    await socket.start();
    process.env.DATABASE_URL = `postgresql://postgres:postgres@${socket.getServerConn()}/postgres`;
    delete process.env.DATABASE_URL_APP;
    delete process.env.VERCEL_ENV;
    process.env.AUTH_SECRET = 'test-auth-secret-for-isolated-database-only';
    process.env.GUEST_TRACKING_SECRET = 'test-tracking-secret-for-isolated-database-only';
    pool = getPool();
    await pool.query('SET ROLE makth_app');
    const admin = async <T>(fn: () => Promise<T>) => {
      await pool!.query('RESET ROLE');
      try { return await fn(); } finally { await pool!.query('SET ROLE makth_app'); }
    };
    const staffRequest = (user = cleaner) => new Request('https://makth.test/api/services/requests', { headers: { cookie: `${COOKIE}=${sessionToken(user)}` } });
    const input = (department = 'cleaning', extra = {}) => ({ roomToken: 'public-room-a', department, description: 'يرجى تقديم الخدمة للغرفة', clientKey: randomUUID(), ...extra });

    await t.test('room exposes names only and refuses inactive rooms without history', async () => {
      const info = await getGuestRoom('public-room-a');
      assert.deepEqual(info.company, { name: 'Company a' });
      assert.deepEqual(info.room, { name: '101' });
      assert.equal(JSON.stringify(info).includes('company-a'), false);
      assert.equal('requests' in info, false);
      await assert.rejects(getGuestRoom('not-a-room-token'), { status: 404 });
    });

    const serviceBody = input();
    const service = await createGuestRequest(serviceBody);
    const maintenanceBody = input('maintenance', { description: 'تسريب ماء في الحمام' });
    const maintenance = await createGuestRequest(maintenanceBody);
    await t.test('retries create exactly one request and one linked real ticket', async () => {
      assert.equal((await createGuestRequest(serviceBody)).trackingToken, service.trackingToken);
      const replay = await createGuestRequest(maintenanceBody);
      assert.equal(replay.replayed, true);
      assert.equal(replay.trackingToken, maintenance.trackingToken);
      await assert.rejects(createGuestRequest({ ...maintenanceBody, description: 'تفاصيل مختلفة' }), { status: 409 });
      await admin(async () => {
        const tickets = await pool!.query('SELECT data FROM maint_tickets WHERE tenant_id=$1', ['company-a']);
        const requests = await pool!.query('SELECT * FROM mk_guest_requests WHERE company_id=$1', ['company-a']);
        assert.equal(tickets.rows.length, 1);
        assert.equal(requests.rows.length, 2);
        assert.equal(tickets.rows[0].data.ext.request_id, maintenance.request.id);
        assert.equal(tickets.rows[0].data.events[0].type, 'created');
        assert.equal(JSON.stringify(requests.rows).includes(maintenance.trackingToken), false);
        const reporter = (await pool!.query("SELECT data FROM users WHERE tenant_id='company-a' AND id='mk_guest_reporter'")).rows[0].data;
        assert.equal(reporter.internal, true);
        assert.equal(reporter.pin_hmac, undefined);
      });
    });

    await t.test('tracking scopes each request and follows actual maintenance state', async () => {
      const other = await createGuestRequest(input('cleaning', { roomToken: 'public-room-b', companyId: 'company-a', hotelId: 'hotel-main', locationId: 'room-main' }));
      assert.notEqual(other.trackingToken, service.trackingToken);
      assert.equal((await getGuestRequest(service.trackingToken)).request.id, service.request.id);
      await assert.rejects(getGuestRequest('public-room-a'), { status: 404 });
      await admin(async () => {
        const row = (await pool!.query('SELECT * FROM mk_guest_requests WHERE id=$1', [other.request.id])).rows[0];
        assert.equal(row.company_id, 'company-b');
        await pool!.query("UPDATE maint_tickets SET data=data||jsonb_build_object('status','done','before_id','before-proof','after_id','after-proof','done_at',1700000000000) WHERE tenant_id='company-a'");
      });
      assert.equal((await getGuestRequest(maintenance.trackingToken)).request.status, 'done');
      await assert.rejects(reviewGuestRequest(maintenance.trackingToken, { action: 'reopen', note: '' }), { status: 400 });
      assert.equal((await reviewGuestRequest(maintenance.trackingToken, { action: 'reopen', note: 'لا يزال تسريب الماء موجودًا' })).request.status, 'in_progress');
      await assert.rejects(reviewGuestRequest(maintenance.trackingToken, { action: 'confirm' }), { status: 409 });
      await admin(async () => { await pool!.query("UPDATE maint_tickets SET data=data||jsonb_build_object('status','done','after_id','new-after-proof') WHERE tenant_id='company-a'"); });
      assert.equal((await reviewGuestRequest(maintenance.trackingToken, { action: 'confirm' })).request.status, 'closed');
      await assert.rejects(reviewGuestRequest(service.trackingToken, { action: 'confirm' }), { status: 409 });
    });

    await t.test('request insertion failure rolls back ticket, sequence, notifications and audit', async () => {
      const snapshot = await admin(async () => (await pool!.query("SELECT (SELECT count(*) FROM maint_tickets)::int AS tickets,(SELECT count(*) FROM notifications)::int AS notices,(SELECT count(*) FROM mk_audit)::int AS audits,(SELECT data->>'seq' FROM tenants WHERE tenant_id='company-a') AS seq")).rows[0]);
      await admin(async () => { await pool!.query("CREATE FUNCTION test_reject_guest() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.description='rollback insertion' THEN RAISE EXCEPTION 'test rollback'; END IF; RETURN NEW; END $$; CREATE TRIGGER test_guest_failure BEFORE INSERT ON mk_guest_requests FOR EACH ROW EXECUTE FUNCTION test_reject_guest()"); });
      await assert.rejects(createGuestRequest(input('maintenance', { description: 'rollback insertion' })));
      const after = await admin(async () => (await pool!.query("SELECT (SELECT count(*) FROM maint_tickets)::int AS tickets,(SELECT count(*) FROM notifications)::int AS notices,(SELECT count(*) FROM mk_audit)::int AS audits,(SELECT data->>'seq' FROM tenants WHERE tenant_id='company-a') AS seq")).rows[0]);
      assert.deepEqual(after, snapshot);
      await admin(async () => { await pool!.query('DROP TRIGGER test_guest_failure ON mk_guest_requests; DROP FUNCTION test_reject_guest()'); });
    });

    await t.test('staff filtering and review cannot cross hotels, departments or companies', async () => {
      await createGuestRequest(input('cleaning', { roomToken: 'public-room-other' }));
      await createGuestRequest(input('hospitality'));
      const listed = await listServiceRequests(staffRequest());
      assert.equal(listed.requests.length, 1);
      assert.equal(listed.requests[0].id, service.request.id);
      assert.equal((await updateServiceRequest(staffRequest(), { id: service.request.id, version: 1, status: 'accepted' })).request.status, 'accepted');
      await assert.rejects(updateServiceRequest(staffRequest(), { id: service.request.id, version: 1, status: 'in_progress' }), { status: 409 });
      await updateServiceRequest(staffRequest(), { id: service.request.id, version: 2, status: 'in_progress' });
      await updateServiceRequest(staffRequest(), { id: service.request.id, version: 3, status: 'done' });
      await assert.rejects(updateServiceRequest(staffRequest(), { id: service.request.id, version: 4, status: 'closed' }), { status: 403 });
      const foreign = await createGuestRequest(input('cleaning', { roomToken: 'public-room-b' }));
      await assert.rejects(updateServiceRequest(staffRequest(), { id: foreign.request.id, version: 1, status: 'accepted' }), { status: 404 });
      const noScope = { ...cleaner, id: 'no-scope' };
      await admin(async () => { await pool!.query('INSERT INTO users(tenant_id,id,data) VALUES($1,$2,$3)', ['company-a', noScope.id, JSON.stringify(noScope)]); });
      await assert.rejects(listServiceRequests(staffRequest(noScope)), { status: 403 });
    });

    await t.test('database RLS itself blocks foreign reads and writes', async () => {
      const client = await pool!.connect();
      try {
        await client.query('BEGIN; SET LOCAL ROLE sora_app');
        await client.query("SELECT set_config('app.tenant_id','company-a',true)");
        const rows = await client.query('SELECT company_id FROM mk_guest_requests');
        assert.ok(rows.rows.length > 0);
        assert.ok(rows.rows.every(row => row.company_id === 'company-a'));
        await assert.rejects(client.query("UPDATE mk_guest_requests SET company_id='company-b' WHERE company_id='company-a'"));
      } finally { await client.query('ROLLBACK'); client.release(); }
    });

    await t.test('old offline operations cannot execute under a newly signed-in actor', async () => {
      const before = await admin(async () => (await pool!.query('SELECT count(*)::int AS count FROM maint_tickets')).rows[0].count);
      for (const actorHeader of [undefined, 'company-b:reporter-a', 'company-a:someone-else']) {
        const headers: Record<string, string> = { origin: 'https://makth.test', 'content-type': 'application/json', cookie: `${COOKIE}=${sessionToken(reporter)}` };
        if (actorHeader) headers['x-makth-actor'] = actorHeader;
        const request = new NextRequest('https://makth.test/api/tickets', { method: 'POST', headers, body: JSON.stringify({ place_id: 'room-main', issue: 'أخرى', desc: 'stale offline ticket' }) });
        const response = await legacyPost(request, { params: Promise.resolve({ path: ['tickets'] }) });
        assert.equal(response.status, 409);
        assert.equal((await response.json()).code, 'ACCOUNT_CHANGED');
      }
      const after = await admin(async () => (await pool!.query('SELECT count(*)::int AS count FROM maint_tickets')).rows[0].count);
      assert.equal(after, before);
    });

    await t.test('durable room rate limits block new work while idempotent retries remain available', async () => {
      const bucket = `room:room-main:${Math.floor(Date.now() / 600_000)}`;
      await admin(async () => { await pool!.query("INSERT INTO mk_guest_rate_limits(company_id,bucket,attempts,expires_at) VALUES('company-a',$1,10,now()+interval '10 minutes') ON CONFLICT(company_id,bucket) DO UPDATE SET attempts=10", [bucket]); });
      await assert.rejects(createGuestRequest(input()), { status: 429 });
      assert.equal((await createGuestRequest(serviceBody)).replayed, true);
    });

    await t.test('expired and suspended companies cannot submit, track or operate; guest errors hide billing state', async () => {
      await admin(async () => { await pool!.query("UPDATE mk_subscriptions SET trial_end=now()-interval '1 minute',paid_through=NULL WHERE company_id='company-a'"); });
      for (const operation of [() => getGuestRoom('public-room-a'), () => createGuestRequest(input()), () => getGuestRequest(service.trackingToken)])
        await assert.rejects(operation(), (error: Error & { code?: string }) => error.code === 'service_unavailable' && !/اشتراك|سداد/.test(error.message));
      await assert.rejects(listServiceRequests(staffRequest()), { status: 402 });
      await admin(async () => { await pool!.query("UPDATE mk_subscriptions SET trial_end=now()+interval '1 day' WHERE company_id='company-a'; UPDATE mk_companies SET status='suspended' WHERE id='company-a'"); });
      await assert.rejects(createGuestRequest(input()), { status: 503 });
    });

    await t.test('legacy operating transactions, file access and queued dispatch recheck entitlement, but logout still revokes sessions', async () => {
      await admin(async () => { await pool!.query("UPDATE mk_companies SET status='approved' WHERE id='company-a'; UPDATE mk_subscriptions SET trial_end=clock_timestamp()-interval '1 minute',paid_through=NULL WHERE company_id='company-a'"); });
      const init = async () => { throw new Error('Tests must never seed'); };
      let mutated = false;
      await assert.rejects(operationalRead(init, 'company-a', ['users']), { status: 402 });
      await assert.rejects(operationalTx(init, () => { mutated = true; }, 'company-a', ['users']), { status: 402 });
      assert.equal(mutated, false);
      await assert.rejects(pgFileGet('company-a', 'sora/files/company-a/test.png', false), { status: 402 });
      await assert.rejects(pgFilePut('company-a', 'sora/files/company-a/test.png', 'image/png', Buffer.from('test'), false, 1000, 1000, 2000, 2), { status: 402 });
      await assert.rejects(deliver(init, 'company-a'), { status: 402 });
      const logout = await legacyPost(new NextRequest('https://makth.test/api/logout', { method: 'POST', headers: { origin: 'https://makth.test', cookie: `${COOKIE}=${sessionToken(reporter)}` } }), { params: Promise.resolve({ path: ['logout'] }) });
      assert.equal(logout.status, 200);
      const user = await admin(async () => (await pool!.query("SELECT data FROM users WHERE tenant_id='company-a' AND id='reporter-a'")).rows[0].data);
      assert.equal(user.session_v, 2);
    });
  } finally {
    const legacy = (globalThis as typeof globalThis & { __soraPool?: { end(): Promise<void> } }).__soraPool;
    if (legacy) await legacy.end();
    if (pool) await pool.end();
    await socket.stop();
    await db.close();
    for (const [key, value] of Object.entries(env)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
