import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

/** Explicitly opt in against an isolated staging branch. Every inserted row rolls back. */
test(
  "staging runtime role enforces ownership constraints and operational RLS",
  { skip: process.env.MAKTH_RUN_STAGING_TESTS !== "1", timeout: 30_000 },
  async () => {
    const connectionString = process.env.DATABASE_URL_APP;
    assert.ok(
      connectionString,
      "The independent staging runtime credential is required",
    );
    const client = new pg.Client({
      connectionString,
      ...(/\.neon\.tech$/.test(new URL(connectionString!).hostname)
        ? { ssl: true }
        : {}),
    });
    await client.connect();
    const tag = randomUUID().replaceAll("-", "");
    try {
      const [role] = (
        await client.query(`SELECT session_user AS name,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole
      FROM pg_roles WHERE rolname=session_user`)
      ).rows;
      assert.equal(role.name, "makth_app");
      assert.equal(
        role.rolsuper ||
          role.rolbypassrls ||
          role.rolcreatedb ||
          role.rolcreaterole,
        false,
      );
      await client.query("BEGIN");
      const first = `qa_${tag}_a`,
        second = `qa_${tag}_b`;
      for (const id of [first, second]) {
        await client.query(
          'INSERT INTO mk_auth_user(id,name,email,"emailVerified") VALUES($1,$2,$3,true)',
          [`owner_${id}`, "Isolated QA", `${id}@example.invalid`],
        );
        await client.query(
          "INSERT INTO mk_companies(id,name,slug,owner_user_id,status) VALUES($1,$2,$3,$4,'approved')",
          [
            id,
            "Isolated QA",
            `qa-${id.slice(-35).replaceAll("_", "-")}`,
            `owner_${id}`,
          ],
        );
        await client.query(
          "INSERT INTO mk_memberships(user_id,company_id,legacy_user_id,role) VALUES($1,$2,$3,$4)",
          [`owner_${id}`, id, `u_${id}`, "owner"],
        );
        await client.query(
          "INSERT INTO mk_company_operations(company_id,tenant_id,owner_legacy_user_id) VALUES($1,$1,$2)",
          [id, `u_${id}`],
        );
        await client.query(
          'INSERT INTO mk_plans(id,plan_key,version,name,months,price_halalas,limits) VALUES($1,$1,1,\'Rollback QA\',3,90000,\'{"hotels":2,"rooms":10,"users":5}\')',
          ["plan_" + id],
        );
        await client.query(
          "INSERT INTO mk_billing_orders(id,company_id,plan_id,state,trial_days,consent_version,consented_by,consented_at,valid_until) VALUES($1,$2,$3,'completed',14,'test',$4,now(),now()+interval '1 day')",
          ["order_" + id, id, "plan_" + id, `owner_${id}`],
        );
        await client.query(
          "INSERT INTO mk_subscriptions(id,company_id,plan_id,order_id,provider_subscription_id,provider_customer_id,provider_status,trial_end) VALUES($1,$2,$3,$4,$5,$6,'TRIALING',now()+interval '14 days')",
          [
            "sub_" + id,
            id,
            "plan_" + id,
            "order_" + id,
            "provider_sub_" + id,
            "provider_customer_" + id,
          ],
        );
      }
      await client.query("SAVEPOINT unique_owner");
      await assert.rejects(
        client.query(
          "INSERT INTO mk_companies(id,name,slug,owner_user_id) VALUES($1,$2,$3,$4)",
          [
            `duplicate_${tag}`,
            "Duplicate QA",
            `qa-duplicate-${tag}`,
            `owner_${first}`,
          ],
        ),
        (error: { code: string }) => error.code === "23505",
      );
      await client.query("ROLLBACK TO SAVEPOINT unique_owner");
      await client.query("SAVEPOINT audit_immutable");
      await assert.rejects(
        client.query("UPDATE mk_audit SET action=action WHERE false"),
        (error: { code: string }) => error.code === "42501",
      );
      await client.query("ROLLBACK TO SAVEPOINT audit_immutable");
      await client.query("SET LOCAL ROLE sora_app");
      for (const id of [first, second]) {
        await client.query("SELECT set_config('app.tenant_id',$1,true)", [id]);
        await client.query(
          "INSERT INTO users(tenant_id,id,data) VALUES($1,$2,$3)",
          [
            id,
            "identical-staff-id",
            JSON.stringify({
              id: "identical-staff-id",
              tenant_id: id,
              role: "reporter",
              active: true,
              session_v: 1,
              name: "QA Staff",
              pin_hmac: `p1_${tag}`,
            }),
          ],
        );
      }
      const rows = (await client.query("SELECT tenant_id,id FROM users")).rows;
      assert.ok(rows.length);
      assert.ok(rows.every((row) => row.tenant_id === second));
      assert.equal(
        (await client.query("SELECT id FROM users WHERE tenant_id=$1", [first]))
          .rows.length,
        0,
      );
      await client.query("SAVEPOINT cross_write");
      await assert.rejects(
        client.query("INSERT INTO users(tenant_id,id,data) VALUES($1,$2,$3)", [
          first,
          "cross-company-write",
          "{}",
        ]),
        (error: { code: string }) => error.code === "42501",
      );
      await client.query("ROLLBACK TO SAVEPOINT cross_write");
      await client.query("SAVEPOINT private_identity");
      await assert.rejects(
        client.query("SELECT email FROM mk_auth_user LIMIT 0"),
        (error: { code: string }) => error.code === "42501",
      );
      await client.query("ROLLBACK TO SAVEPOINT private_identity");
      for (const table of ["mk_platform_settings", "mk_integration_secrets"]) {
        await client.query("SAVEPOINT private_settings");
        await assert.rejects(
          client.query("SELECT * FROM " + table + " LIMIT 0"),
          (error: { code: string }) => error.code === "42501",
        );
        await client.query("ROLLBACK TO SAVEPOINT private_settings");
      }
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      await client.end();
    }
  },
);
