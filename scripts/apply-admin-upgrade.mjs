import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import pg from "pg";
import { migrationHashes } from "./migration-hash.mjs";
const target = process.argv[2];
if (!["staging", "development", "production"].includes(target))
  throw Error("Specify staging, development or production");
const env = parseEnv(readFileSync(`.env.${target}.local`, "utf8"));
const url = env.MAKTH_DATABASE_URL_UNPOOLED;
if (!url || new URL(url).hostname.includes("-pooler"))
  throw Error("The independent direct migration connection is required");
if (target !== "production") {
  const production = parseEnv(readFileSync(".env.production.local", "utf8"));
  const identity = (value) => {
    const u = new URL(value);
    return u.hostname.replace("-pooler.", ".") + u.pathname;
  };
  if (identity(url) === identity(production.MAKTH_DATABASE_URL_UNPOOLED))
    throw Error("Non-production upgrade must not target production");
}
const client = new pg.Client({
  connectionString: url,
  ssl: /\.neon\.tech$/.test(new URL(url).hostname) ? true : undefined,
});
await client.connect();
try {
  await client.query("SELECT pg_advisory_lock(7349017)");
  const prerequisite = await client.query(
    "SELECT name FROM mk_schema_migrations WHERE name='005_platform_control_plane.sql'",
  );
  if (!prerequisite.rowCount)
    throw Error("Apply the existing baseline before this additive upgrade");
  for (const name of [
    "006_admin_workspace.sql",
    "007_initial_pricing.sql",
    "008_platform_settings.sql",
    "009_operational_binding.sql",
  ]) {
    const sql = readFileSync("db/migrations/" + name, "utf8"),
      { checksum, compatible } = migrationHashes(sql);
    const existing = await client.query(
      "SELECT sha256 FROM mk_schema_migrations WHERE name=$1",
      [name],
    );
    if (existing.rowCount) {
      if (!compatible.has(existing.rows[0].sha256))
        throw Error("Applied migration checksum mismatch");
      console.log(name + ": already applied");
      continue;
    }
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query(
        "INSERT INTO mk_schema_migrations(name,sha256) VALUES($1,$2)",
        [name, checksum],
      );
      await client.query("COMMIT");
      console.log(name + ": applied to " + target);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
  await client.query("GRANT SELECT,INSERT,UPDATE ON mk_inquiries TO makth_app");
  await client.query("GRANT SELECT,INSERT,UPDATE ON mk_company_operations TO makth_app");
  await client.query(
    "GRANT SELECT,INSERT,UPDATE ON mk_platform_settings,mk_integration_secrets TO makth_app",
  );
  if (target === "staging") {
    // Preserve, but take unused leftovers from the known isolated billing test out of the catalog.
    const old =
      await client.query(`UPDATE mk_plans p SET enabled=false WHERE p.id ~ '^billing-test-[0-9a-f-]+-plan$'
    AND p.name='Test' AND p.enabled AND NOT EXISTS(SELECT 1 FROM mk_subscriptions s WHERE s.plan_id=p.id)
    AND NOT EXISTS(SELECT 1 FROM mk_billing_orders o WHERE o.plan_id=p.id) RETURNING id`);
    for (const row of old.rows)
      await client.query(
        "INSERT INTO mk_audit(id,actor_id,action,data) VALUES(gen_random_uuid()::text,'setup','test.plan.quarantined',$1)",
        [JSON.stringify({ planId: row.id })],
      );
    console.log("Quarantined unused staging test plans: " + old.rowCount);
  }
  const [result] = (
    await client.query(`SELECT (SELECT count(*)::int FROM mk_companies) AS companies,
   (SELECT count(*)::int FROM mk_auth_user) AS accounts,(SELECT count(*)::int FROM mk_inquiries) AS inquiries,
   (SELECT count(*)::int FROM mk_plans WHERE enabled) AS enabled_plans`)
  ).rows;
  console.log(JSON.stringify({ target, ...result }));
} finally {
  await client.query("SELECT pg_advisory_unlock(7349017)").catch(() => {});
  await client.end();
}
