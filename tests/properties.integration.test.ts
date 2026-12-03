import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { GET as getProperties, POST as postProperty } from '../app/api/company/properties/route';
import { POST as authPost } from '../app/api/auth/[...all]/route';
import { getPool } from '../src/saas/db';
import { COOKIE, sessionToken } from '../src/platform/auth';
import { getGuestRoom, createGuestRequest, getGuestRequest } from '../src/guest/service';
import { MAINTENANCE_TIMING } from '../src/saas/defaults';
import { assertOperationalTransaction } from '../src/saas/entitlement';
import { createStaff, resetStaffPin, updateStaff } from '../src/saas/staff';
import { getActor, requireOwner } from '../src/saas/context';
import { signInPin } from '../src/saas/pin';

test('real property APIs enforce owner identity, package limits, room QR rotation and tenant boundaries', { timeout: 90_000 }, async (t) => {
  const db = new PGlite();
  const socket = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1', maxConnections: 5 });
  let pool: ReturnType<typeof getPool> | undefined;
  const envKeys = ['DATABASE_URL', 'DATABASE_URL_APP', 'VERCEL_ENV', 'NODE_ENV', 'BETTER_AUTH_URL', 'BETTER_AUTH_SECRET', 'AUTH_SECRET', 'GUEST_TRACKING_SECRET', 'PIN_PEPPER'];
  const original = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  try {
    for (const name of ['db/schema.sql', 'db/migrations/001_makth.sql', 'db/migrations/002_billing.sql', 'db/migrations/003_guest.sql']) await db.exec(await readFile(name, 'utf8'));
    await db.exec('CREATE ROLE makth_app NOLOGIN INHERIT; GRANT sora_app TO makth_app; GRANT USAGE ON SCHEMA public TO makth_app; GRANT SELECT ON schema_meta TO makth_app');
    const control = await db.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'mk\\_%' ESCAPE '\\'");
    for (const { tablename } of control.rows) await db.exec(`GRANT SELECT,INSERT,UPDATE,DELETE ON ${tablename} TO makth_app`);
    await db.exec('REVOKE UPDATE,DELETE ON mk_audit FROM makth_app');
    const password = 'Local-only-property-test-password!';
    const passwordHash = await hashPassword(password);
    for (const company of ['a', 'b']) {
      await db.query('INSERT INTO mk_auth_user(id,name,email,"emailVerified") VALUES($1,$2,$3,true)', [`owner-${company}`, `Owner ${company}`, `property-${company}@example.test`]);
      await db.query('INSERT INTO mk_auth_account(id,"accountId","providerId","userId",password) VALUES($1,$2,\'credential\',$2,$3)', [`account-${company}`, `owner-${company}`, passwordHash]);
      await db.query("INSERT INTO mk_companies(id,name,slug,owner_user_id,status) VALUES($1,$2,$3,$4,'approved')", [`company-${company}`, `Company ${company}`, `company-${company}`, `owner-${company}`]);
      await db.query("INSERT INTO mk_memberships(user_id,company_id,legacy_user_id,role) VALUES($1,$2,$3,'owner')", [`owner-${company}`, `company-${company}`, `legacy-owner-${company}`]);
      await db.query('INSERT INTO tenants(tenant_id,id,data) VALUES($1,$1,$2)', [`company-${company}`, JSON.stringify({ id: `company-${company}`, tenant_id: `company-${company}`, name: `Company ${company}`, seq: 0, settings: { maint_timing: MAINTENANCE_TIMING } })]);
      await db.query("INSERT INTO mk_billing_orders(id,company_id,plan_id,state,trial_days,consent_version,consented_by,consented_at,valid_until) VALUES($1,$2,'quarterly-v1','completed',0,'test',$3,now(),now()+interval '1 day')", [`order-${company}`, `company-${company}`, `owner-${company}`]);
      await db.query("INSERT INTO mk_subscriptions(id,company_id,plan_id,order_id,provider_subscription_id,provider_customer_id,provider_status,paid_through) VALUES($1,$2,'quarterly-v1',$3,$4,$5,'ACTIVE',now()+interval '1 day')", [`sub-${company}`, `company-${company}`, `order-${company}`, `provider-sub-${company}`, `provider-customer-${company}`]);
    }
    // Explicit local entitlement fixtures, not a simulated payment-provider flow.
    await db.query('UPDATE mk_plans SET limits=$1 WHERE id=\'quarterly-v1\'', [{ hotels: 1, rooms: 1, users: 2 }]);
    const staff = { id: 'property-staff', tenant_id: 'company-a', name: 'Staff', role: 'admin' as const, active: true, session_v: 1 };
    await db.query('INSERT INTO users(tenant_id,id,data) VALUES($1,$2,$3)', ['company-a', staff.id, JSON.stringify(staff)]);
    await socket.start();
    Object.assign(process.env, { NODE_ENV: 'test', VERCEL_ENV: '', DATABASE_URL_APP: `postgresql://postgres@${socket.getServerConn()}/postgres`,
      BETTER_AUTH_URL: 'http://localhost:3998', BETTER_AUTH_SECRET: 'properties-auth-test-secret'.repeat(3), AUTH_SECRET: 'properties-pin-test-secret'.repeat(3), GUEST_TRACKING_SECRET: 'properties-tracking-test-secret'.repeat(3), PIN_PEPPER: 'properties-pin-pepper-test-only'.repeat(3) });
    pool = getPool();
    await pool.query('SET ROLE makth_app');
    const admin = async <T>(fn: () => Promise<T>) => {
      await pool!.query('RESET ROLE');
      try { return await fn(); } finally { await pool!.query('SET ROLE makth_app'); }
    };
    const cookie = async (company: 'a' | 'b') => {
      const response = await authPost(new Request('http://localhost:3998/api/auth/sign-in/email', { method: 'POST', headers: { origin: 'http://localhost:3998', 'content-type': 'application/json' }, body: JSON.stringify({ email: `property-${company}@example.test`, password }) }));
      assert.equal(response.status, 200, await response.clone().text());
      return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    };
    const cookies = { a: await cookie('a'), b: await cookie('b') };
    const request = (company: 'a' | 'b', body?: object, overrideCookie?: string) => new Request('http://localhost:3998/api/company/properties', {
      method: body ? 'POST' : 'GET', headers: { origin: 'http://localhost:3998', 'content-type': 'application/json', cookie: overrideCookie ?? cookies[company] }, body: body ? JSON.stringify(body) : undefined,
    });
    const post = async (company: 'a' | 'b', body: object, status = 201) => {
      const response = await postProperty(request(company, body));
      const data = await response.json();
      assert.equal(response.status, status, JSON.stringify(data));
      return data;
    };

    await t.test('staff PINs and cross-origin requests cannot manage company properties', async () => {
      assert.equal((await getProperties(request('a', undefined, `${COOKIE}=${sessionToken(staff)}`))).status, 403);
      assert.equal((await getProperties(request('a', undefined, ''))).status, 401);
      for (const origin of [undefined, 'null', 'https://foreign.test']) {
        const headers: Record<string, string> = { cookie: cookies.a, 'content-type': 'application/json' };
        if (origin !== undefined) headers.origin = origin;
        assert.equal((await postProperty(new Request('http://localhost:3998/api/company/properties', { method: 'POST', headers, body: JSON.stringify({ kind: 'hotel', name: 'Denied' }) }))).status, 403);
      }
      const empty = await getProperties(request('a'));
      assert.equal(empty.status, 200);
      assert.deepEqual(await empty.json(), { hotels: [], locations: [], maint_categories: [] });
    });

    const hotelA = (await post('a', { kind: 'hotel', name: ' Hotel A ', companyId: 'company-b', tenant_id: 'company-b' })).property;
    const hotelB = (await post('b', { kind: 'hotel', name: 'Hotel B' })).property;
    let roomA: { id: string; public_token: string; hotel_id: string; active: boolean };
    let otherRoom: { id: string; public_token: string; hotel_id: string; active: boolean };
    await t.test('limits apply per company and foreign hotel references are rejected', async () => {
      assert.equal(hotelA.name, 'Hotel A');
      assert.equal(hotelA.tenant_id, 'company-a');
      await post('a', { kind: 'hotel', name: 'Over quota' }, 409);
      await post('a', { kind: 'room', name: '101', hotelId: hotelB.id }, 400);
      roomA = (await post('a', { kind: 'room', name: '101', hotelId: hotelA.id, companyId: 'company-b', public_token: 'attacker-chosen-token' })).property;
      otherRoom = (await post('b', { kind: 'room', name: '201', hotelId: hotelB.id })).property;
      assert.match(roomA.public_token, /^[A-Za-z0-9_-]{32}$/);
      assert.notEqual(roomA.public_token, 'attacker-chosen-token');
      assert.equal(roomA.hotel_id, hotelA.id);
      await post('a', { kind: 'room', name: '102', hotelId: hotelA.id }, 409);
      const lists = await (await getProperties(request('a'))).json();
      assert.deepEqual(lists.hotels.map((hotel: { id: string }) => hotel.id), [hotelA.id]);
      assert.deepEqual(lists.locations.map((room: { id: string }) => room.id), [roomA.id]);
      assert.equal(JSON.stringify(lists).includes(hotelB.id), false);
    });

    await t.test('edits cannot adopt another company row or hotel, and failures roll back audit/data', async () => {
      const snapshot = await admin(async () => (await pool!.query("SELECT count(*)::int AS n FROM mk_audit WHERE company_id='company-a'")).rows[0].n);
      await post('a', { kind: 'room', id: otherRoom.id, name: 'Hijacked', hotelId: hotelA.id }, 404);
      await post('a', { kind: 'room', id: roomA.id, name: 'Hijacked hotel', hotelId: hotelB.id }, 400);
      await post('a', { kind: 'hotel', id: hotelB.id, name: 'Hijacked hotel' }, 404);
      const after = await admin(async () => (await pool!.query("SELECT count(*)::int AS n FROM mk_audit WHERE company_id='company-a'")).rows[0].n);
      assert.equal(after, snapshot);
      const lists = await (await getProperties(request('a'))).json();
      assert.equal(lists.locations[0].name, '101');
      assert.equal(lists.locations[0].hotel_id, hotelA.id);
      await post('a', { kind: 'hotel', id: hotelA.id, name: 'Renamed hotel', tenant_id: 'company-b' });
      const category = (await post('a', { kind: 'category', name: 'General', tech_id: 'foreign-tech', department: 'anything' })).property;
      assert.equal(category.tenant_id, 'company-a');
      assert.equal(category.tech_id, null);
      const audit = await admin(async () => (await pool!.query("SELECT * FROM mk_audit WHERE company_id='company-a' ORDER BY created_at DESC LIMIT 1")).rows[0]);
      assert.equal(audit.actor_id, 'owner-a');
      assert.equal(audit.action, 'property.created');
    });

    await t.test('reactivation cannot exceed active room allowance; QR rotation revokes old room link without exposing history', async () => {
      await post('a', { kind: 'room', id: roomA.id, name: '101', active: false });
      await assert.rejects(getGuestRoom(roomA.public_token), { status: 404 });
      const replacement = (await post('a', { kind: 'room', name: '102', hotelId: hotelA.id })).property;
      await post('a', { kind: 'room', id: roomA.id, name: '101', active: true }, 409);
      await post('a', { kind: 'room', id: replacement.id, name: '102', active: false });
      await post('a', { kind: 'room', id: roomA.id, name: '101', active: true });
      const tracked = await createGuestRequest({ roomToken: roomA.public_token, department: 'cleaning', description: 'يرجى تنظيف الغرفة', clientKey: randomUUID() });
      const rotated = (await post('a', { kind: 'room', id: roomA.id, name: '101', rotateToken: true })).property;
      assert.notEqual(rotated.public_token, roomA.public_token);
      await assert.rejects(getGuestRoom(roomA.public_token), { status: 404 });
      assert.deepEqual((await getGuestRoom(rotated.public_token)).room, { name: '101' });
      assert.equal((await getGuestRequest(tracked.trackingToken)).request.id, tracked.request.id);
      assert.equal('requests' in (await getGuestRoom(rotated.public_token)), false);
      roomA = rotated;
    });

    await t.test('expiry and administrative suspension block property changes and reads', async () => {
      await admin(async () => { await pool!.query("UPDATE mk_subscriptions SET paid_through=now()-interval '1 minute' WHERE company_id='company-a'"); });
      assert.equal((await getProperties(request('a'))).status, 402);
      await post('a', { kind: 'hotel', id: hotelA.id, name: 'Blocked edit' }, 402);
      await admin(async () => { await pool!.query("UPDATE mk_subscriptions SET paid_through=now()+interval '1 day' WHERE company_id='company-a'; UPDATE mk_companies SET status='suspended' WHERE id='company-a'"); });
      assert.equal((await getProperties(request('a'))).status, 403);
      await post('a', { kind: 'category', name: 'Blocked new category' }, 403);
    });

    await t.test('expiry or suspension after request preflight still blocks existing-property edits atomically', async () => {
      for (const scenario of ['expired', 'suspended'] as const) {
        await admin(async () => { await pool!.query("UPDATE mk_companies SET status='approved' WHERE id='company-a'; UPDATE mk_subscriptions SET paid_through=clock_timestamp()+interval '1 day' WHERE company_id='company-a'"); });
        const snapshot = await admin(async () => (await pool!.query("SELECT h.data,(SELECT count(*)::int FROM mk_audit WHERE company_id='company-a') AS audits FROM hotels h WHERE h.tenant_id='company-a' AND h.id=$1", [hotelA.id])).rows[0]);
        const bodyRead = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        const stream = new ReadableStream<Uint8Array>({
          async pull(controller) {
            bodyRead.resolve();
            await release.promise;
            controller.enqueue(new TextEncoder().encode(JSON.stringify({ kind: 'hotel', id: hotelA.id, name: 'Edit after access was revoked' })));
            controller.close();
          },
        }, { highWaterMark: 0 });
        const pending = postProperty(new Request('http://localhost:3998/api/company/properties', {
          method: 'POST', duplex: 'half', body: stream,
          headers: { origin: 'http://localhost:3998', 'content-type': 'application/json', cookie: cookies.a },
        } as RequestInit & { duplex: 'half' }));
        // readJson executes after verified-owner and entitlement preflight. The
        // zero-buffer stream is not pulled until that real request boundary.
        await Promise.race([bodyRead.promise, pending.then(async response => { throw new Error(`Request ended before the preflight race: ${response.status} ${await response.clone().text()}`); })]);
        try {
          await admin(async () => {
            await pool!.query(scenario === 'expired'
              ? "UPDATE mk_subscriptions SET paid_through=clock_timestamp()-interval '1 minute' WHERE company_id='company-a'"
              : "UPDATE mk_companies SET status='suspended' WHERE id='company-a'");
          });
        } finally { release.resolve(); }
        const response = await pending;
        assert.equal(response.status, scenario === 'expired' ? 402 : 403, await response.clone().text());
        const after = await admin(async () => (await pool!.query("SELECT h.data,(SELECT count(*)::int FROM mk_audit WHERE company_id='company-a') AS audits FROM hotels h WHERE h.tenant_id='company-a' AND h.id=$1", [hotelA.id])).rows[0]);
        assert.deepEqual(after, snapshot);
      }
    });

    await t.test('entitlement guard uses current wall time after a transaction waits, not its BEGIN timestamp', async () => {
      await admin(async () => { await pool!.query("UPDATE mk_companies SET status='approved' WHERE id='company-a'; UPDATE mk_subscriptions SET paid_through=clock_timestamp()+interval '1 second' WHERE company_id='company-a'"); });
      const client = await pool!.connect();
      try {
        await client.query('BEGIN');
        const first = (await client.query("SELECT now()<paid_through AS active FROM mk_subscriptions WHERE company_id='company-a'")).rows[0];
        assert.equal(first.active, true);
        await new Promise(resolve => setTimeout(resolve, 1100));
        const clocks = (await client.query("SELECT now()<paid_through AS transaction_still_active,clock_timestamp()>paid_through AS wall_clock_expired FROM mk_subscriptions WHERE company_id='company-a'")).rows[0];
        assert.equal(clocks.transaction_still_active, true);
        assert.equal(clocks.wall_clock_expired, true);
        await assert.rejects(assertOperationalTransaction(client, 'company-a'), { status: 402 });
      } finally { await client.query('ROLLBACK'); client.release(); }
    });

    await t.test('staff mutations recheck access even when their caller passed owner preflight earlier', async () => {
      await admin(async () => { await pool!.query("UPDATE mk_companies SET status='approved' WHERE id='company-a'; UPDATE mk_subscriptions SET paid_through=clock_timestamp()+interval '1 day' WHERE company_id='company-a'"); });
      const actor = await requireOwner(request('a'));
      const before = await admin(async () => (await pool!.query("SELECT data FROM users WHERE tenant_id='company-a' ORDER BY id")).rows);
      await admin(async () => { await pool!.query("UPDATE mk_companies SET status='suspended' WHERE id='company-a'"); });
      await assert.rejects(createStaff(actor, { name: 'Blocked technician', role: 'tech', hotelIds: [hotelA.id], allHotels: false }), { status: 403 });
      await assert.rejects(updateStaff(actor, staff.id, { name: 'Blocked edit', role: 'tech', hotelIds: [hotelA.id], allHotels: false }), { status: 403 });
      await assert.rejects(resetStaffPin(actor, staff.id), { status: 403 });
      await admin(async () => { await pool!.query("UPDATE mk_companies SET status='approved' WHERE id='company-a'; UPDATE mk_subscriptions SET paid_through=clock_timestamp()-interval '1 minute' WHERE company_id='company-a'"); });
      await assert.rejects(updateStaff(actor, staff.id, { name: 'Expired edit', role: 'tech', hotelIds: [hotelA.id], allHotels: false }), { status: 402 });
      await assert.rejects(resetStaffPin(actor, staff.id), { status: 402 });
      const after = await admin(async () => (await pool!.query("SELECT data FROM users WHERE tenant_id='company-a' ORDER BY id")).rows);
      assert.deepEqual(after, before);
    });

    await t.test('property, staff and PIN writes hold the same tenant lock, and PIN login cannot revive a disabled user', async () => {
      await admin(async () => {
        await pool!.query("UPDATE mk_companies SET status='approved' WHERE id='company-a'; UPDATE mk_subscriptions SET paid_through=clock_timestamp()+interval '1 day' WHERE company_id='company-a'");
        // The database verifies the actual lock at each write. Removing the
        // common tenant lock from any caller fails this test even when its own
        // namespace lock is still present.
        await pool!.query(`CREATE FUNCTION test_require_tenant_lock() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid()
              AND granted AND mode='ExclusiveLock' AND objsubid=1
              AND classid=(CASE WHEN hashtext(NEW.tenant_id)<0 THEN 4294967295 ELSE 0 END)::oid
              AND objid=(hashtext(NEW.tenant_id)::bigint & 4294967295)::oid)
            THEN RAISE EXCEPTION 'missing common tenant write lock'; END IF;
            RETURN NEW;
          END $$;
          CREATE TRIGGER property_lock_guard BEFORE INSERT OR UPDATE ON hotels FOR EACH ROW EXECUTE FUNCTION test_require_tenant_lock();
          CREATE TRIGGER staff_lock_guard BEFORE INSERT OR UPDATE ON users FOR EACH ROW EXECUTE FUNCTION test_require_tenant_lock();`);
      });
      const actor = await requireOwner(request('a'));
      await post('a', { kind: 'hotel', id: hotelA.id, name: 'Serialized property edit' });
      const created = await createStaff(actor, { name: 'Serialized technician', role: 'tech', hotelIds: [hotelA.id], allHotels: false });
      await updateStaff(actor, created.staff.id, { name: 'Serialized renamed technician' });
      const reset = await resetStaffPin(actor, created.staff.id);
      const pinRequest = () => new Request('http://localhost:3998/api/company/pin', { headers: { 'x-real-ip': '127.0.0.1' } });
      const signedIn = await signInPin(pinRequest(), { slug: 'company-a', pin: reset.pin });
      assert.equal(signedIn.status, 200);
      const staffCookie = signedIn.headers.getSetCookie().find(value => value.startsWith(`${COOKIE}=`))!.split(';')[0];
      const sessionRequest = () => new Request('http://localhost:3998/api/company', { headers: { cookie: staffCookie } });
      assert.equal((await getActor(sessionRequest()))?.role, 'tech');
      await updateStaff(actor, created.staff.id, { active: false });
      assert.equal(await getActor(sessionRequest()), null);
      await assert.rejects(signInPin(pinRequest(), { slug: 'company-a', pin: reset.pin }), { status: 401 });
      const after = await admin(async () => (await pool!.query('SELECT data FROM users WHERE tenant_id=$1 AND id=$2', ['company-a', created.staff.id])).rows[0].data);
      assert.equal(after.active, false);
    });
  } finally {
    if (pool) await pool.end();
    await socket.stop();
    await db.close();
    for (const [key, value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
