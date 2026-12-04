import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { operationalStorageKey } from "../src/operations/client-scope";
import { companyScope, companyScopeToken } from "../src/operations/scope";

test("operational storage never replays a different company/user or legacy unscoped work", () => {
  assert.equal(operationalStorageKey(null, "sora_outbox"), null);
  assert.notEqual(
    operationalStorageKey("a:one", "sora_actq"),
    operationalStorageKey("b:one", "sora_actq"),
  );
  assert.notEqual(
    operationalStorageKey("a:one", "sora_actq"),
    operationalStorageKey("a:two", "sora_actq"),
  );
  assert.notEqual(operationalStorageKey("a:one", "sora_actq"), "sora_actq");
});

test(
  "company provisioning and database policy enforce entitlements and active quotas",
  { timeout: 90000 },
  async (t) => {
    const db = await PGlite.create(),
      server = new PGLiteSocketServer({
        db,
        host: "127.0.0.1",
        port: 0,
        maxConnections: 10,
      });
    let pool: any;
    const saved = { ...process.env };
    try {
      await db.exec(await readFile("db/schema.sql", "utf8"));
      for (const name of [
        "001_makth.sql",
        "002_billing.sql",
        "004_billing_renewal.sql",
        "005_platform_control_plane.sql",
        "006_admin_workspace.sql",
        "007_initial_pricing.sql",
        "008_platform_settings.sql",
        "009_operational_binding.sql",
      ])
        await db.exec(await readFile("db/migrations/" + name, "utf8"));
      await server.start();
      process.env.DATABASE_URL_APP = `postgresql://postgres@${server.getServerConn()}/postgres`;
      process.env.VERCEL_ENV = "";
      process.env.AUTH_SECRET = "isolated-operational-auth-secret".repeat(3);
      const database = await import("../src/saas/db");
      pool = database.getPool();
      const { query, transaction } = database;
      const { launchCompany, companyUsage, revokeOperationalSession } =
        await import("../src/operations/company");
      const { sessionToken } = await import("../src/platform/auth");
      const id = "mk_" + "1".repeat(32),
        ownerId = "owner-one";
      await query(
        'INSERT INTO mk_auth_user(id,name,email,"emailVerified") VALUES($1,$2,$3,true)',
        [ownerId, "محمد المالك", "owner@ops.invalid"],
      );
      await query(
        "INSERT INTO mk_companies(id,name,slug,owner_user_id,status) VALUES($1,'شركة التشغيل','operating-one',$2,'approved')",
        [id, ownerId],
      );
      await query(
        "INSERT INTO mk_memberships(user_id,company_id,role) VALUES($1,$2,'owner')",
        [ownerId, id],
      );
      const actor = {
        userId: ownerId,
        companyId: id,
        legacyUserId: null,
        role: "owner" as const,
        name: "محمد المالك",
        email: "owner@ops.invalid",
      };
      await t.test(
        "no operation is provisioned before confirmed trial/payment",
        async () => {
          await assert.rejects(
            launchCompany(actor),
            (e: any) => e.code === "SUBSCRIPTION_REQUIRED",
          );
          assert.equal((await companyUsage(id)).linked, false);
        },
      );
      await query(
        "UPDATE mk_plans SET limits='{" +
          `"hotels":1,"rooms":2,"users":2` +
          "}' WHERE id='quarterly-v1'",
      );
      await query(
        "INSERT INTO mk_billing_orders(id,company_id,plan_id,state,trial_days,consent_version,consented_by,consented_at,valid_until) VALUES('ops-order',$1,'quarterly-v1','completed',14,'test',$2,now(),now()+interval '1 day')",
        [id, ownerId],
      );
      await query(
        "INSERT INTO mk_subscriptions(id,company_id,plan_id,order_id,provider_subscription_id,provider_customer_id,provider_status,trial_end) VALUES('ops-sub',$1,'quarterly-v1','ops-order','test-sub','test-customer','TRIALING',now()+interval '14 days')",
        [id],
      );
      const operator = await launchCompany(actor);
      await t.test(
        "provisioning is idempotent and starts empty with the original categories",
        async () => {
          assert.equal((await launchCompany(actor)).id, operator.id);
          const usage = await companyUsage(id);
          assert.deepEqual(usage.usage, { hotels: 0, rooms: 0, users: 1 });
          assert.equal(
            (
              await query<any>(
                "SELECT legacy_user_id FROM mk_memberships WHERE user_id=$1",
                [ownerId],
              )
            )[0].legacy_user_id,
            operator.id,
          );
          assert.equal(
            (
              await query<any>(
                "SELECT count(*)::int AS n FROM mk_company_operations",
              )
            )[0].n,
            1,
          );
        },
      );
      const scoped = async (fn: (c: any) => Promise<any>) =>
        transaction(async (c) => {
          await c.query("SET LOCAL ROLE sora_app");
          await c.query("SELECT set_config('app.tenant_id',$1,true)", [id]);
          return fn(c);
        });
      const insert = async (table: string, key: string, data: object) =>
        scoped((c) =>
          c.query(`INSERT INTO ${table}(tenant_id,id,data) VALUES($1,$2,$3)`, [
            id,
            key,
            { id: key, tenant_id: id, ...data },
          ]),
        );
      await insert("hotels", "h1", { name: "الفندق الأول" });
      await t.test(
        "hotel quota is enforced in the database itself",
        async () => {
          await assert.rejects(
            insert("hotels", "h2", { name: "الفندق الثاني" }),
            /MAKTH_PLAN_LIMIT/,
          );
        },
      );
      await insert("locations", "l1", {
        hotel_id: "h1",
        name: "101",
        active: true,
      });
      await t.test(
        "bulk overrun rolls back every location and implicit hotel",
        async () => {
          await assert.rejects(
            scoped(async (c) => {
              for (const key of ["l2", "l3"])
                await c.query(
                  "INSERT INTO locations(tenant_id,id,data) VALUES($1,$2,$3)",
                  [
                    id,
                    key,
                    {
                      id: key,
                      tenant_id: id,
                      hotel_id: "h1",
                      name: key,
                      active: true,
                    },
                  ],
                );
            }),
            /MAKTH_PLAN_LIMIT/,
          );
          assert.equal((await companyUsage(id)).usage.rooms, 1);
        },
      );
      await insert("users", "second-human", {
        name: "خالد الفني",
        role: "tech",
        session_v: 1,
        active: true,
      });
      await insert("users", "u_gb_" + id, {
        name: "النزلاء (نظام)",
        role: "reporter",
        active: true,
      });
      await t.test(
        "only active humans consume user quota; system accounts cannot get a PIN",
        async () => {
          assert.equal((await companyUsage(id)).usage.users, 2);
          await assert.rejects(
            insert("users", "third-human", {
              name: "موظف ثالث",
              role: "tech",
              active: true,
            }),
            /MAKTH_PLAN_LIMIT/,
          );
          await assert.rejects(
            scoped((c) =>
              c.query(
                'UPDATE users SET data=data||\'{"pin_hmac":"not-a-real-pin"}\'::jsonb WHERE id=$1',
                ["u_gb_" + id],
              ),
            ),
            /MAKTH_SYSTEM_ACCOUNT/,
          );
          await scoped((c) =>
            c.query(
              "UPDATE users SET data=data||'{\"active\":false}'::jsonb WHERE id='second-human'",
            ),
          );
          await insert("users", "third-human", {
            name: "موظف ثالث",
            role: "tech",
            active: true,
          });
          await assert.rejects(
            scoped((c) =>
              c.query(
                "UPDATE users SET data=data||'{\"active\":true}'::jsonb WHERE id='second-human'",
              ),
            ),
            /MAKTH_PLAN_LIMIT/,
          );
        },
      );
      await t.test(
        "a suspended company is blocked while session revocation stays available",
        async () => {
          const token = sessionToken(operator);
          await query(
            "UPDATE mk_companies SET status='suspended' WHERE id=$1",
            [id],
          );
          await assert.rejects(
            scoped((c) => c.query("SELECT mk_operational_policy($1)", [id])),
            /MAKTH_COMPANY_BLOCKED/,
          );
          await assert.rejects(
            launchCompany(actor),
            (e: any) => e.code === "COMPANY_BLOCKED",
          );
          await revokeOperationalSession(token);
          const [{ v }] = await scoped((c) =>
            c
              .query(
                "SELECT (data->>'session_v')::int AS v FROM users WHERE id=$1",
                [operator.id],
              )
              .then((r: any) => r.rows),
          );
          assert.equal(v, 2);
          await query("UPDATE mk_companies SET status='approved' WHERE id=$1", [
            id,
          ]);
        },
      );
      await t.test(
        "expiry blocks new work; renewal restores it without provisioning again",
        async () => {
          await query(
            "UPDATE mk_subscriptions SET trial_end=now()-interval '1 second' WHERE company_id=$1",
            [id],
          );
          await assert.rejects(
            insert("locations", "later", {
              hotel_id: "h1",
              name: "102",
              active: true,
            }),
            /MAKTH_SUBSCRIPTION_REQUIRED/,
          );
          await query(
            "UPDATE mk_subscriptions SET paid_through=now()+interval '3 months' WHERE company_id=$1",
            [id],
          );
          await insert("locations", "later", {
            hotel_id: "h1",
            name: "102",
            active: true,
          });
          assert.equal((await launchCompany(actor)).id, operator.id);
        },
      );
      await t.test(
        "company scope tokens are signed, expire and reject edits",
        () => {
          const token = companyScopeToken(id);
          assert.equal(companyScope(token), id);
          assert.equal(
            companyScope(token.replace(id, "mk_" + "2".repeat(32))),
            null,
          );
          assert.equal(companyScope(token, Date.now() + 31 * 86400000), null);
        },
      );
    } finally {
      if (pool) await pool.end();
      await server.stop();
      await db.close();
      for (const key of Object.keys(process.env))
        if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  },
);
