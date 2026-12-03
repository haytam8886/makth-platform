import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import {migrationHashes} from './migration-hash.mjs';
import pg from 'pg';

const root = fileURLToPath(new URL('../', import.meta.url));
const env = process.env;
const connectionString = env.MAKTH_DATABASE_URL_UNPOOLED || env.DATABASE_URL_UNPOOLED;
if (!connectionString) throw new Error('Set MAKTH_DATABASE_URL_UNPOOLED to the independent Makth migration database');
if (new URL(connectionString).hostname.includes('-pooler')) throw new Error('Use a direct PostgreSQL connection for migrations');
const password = env.MAKTH_APP_DB_PASSWORD;
if (!password || password.length < 32) throw new Error('MAKTH_APP_DB_PASSWORD must contain at least 32 characters');
if (env.VERCEL_ENV === 'preview' && !env.MAKTH_ALLOW_PREVIEW_MIGRATION) throw new Error('Preview migrations must target an explicitly selected isolated branch');
const client = new pg.Client({ connectionString, ...(/\.neon\.tech$/.test(new URL(connectionString).hostname) ? { ssl: true } : {}) });
await client.connect();
try {
  await client.query('SELECT pg_advisory_lock(7349017)');
  const existing = (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows.map(row => row.tablename);
  const ledgerExists = existing.includes('mk_schema_migrations');
  if (!ledgerExists && existing.length) throw new Error('Refusing to bootstrap a nonempty database: use a new, independent Makth database');
  if (!ledgerExists && env.MAKTH_FRESH_DATABASE !== '1') throw new Error('Confirm the initial empty Makth database with MAKTH_FRESH_DATABASE=1');
  await client.query('CREATE TABLE IF NOT EXISTS mk_schema_migrations(name text PRIMARY KEY,sha256 text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())');
  const migrations = [
    { name: '000_legacy_baseline.sql', file: path.join(root, 'db', 'schema.sql') },
    ...(await fs.readdir(path.join(root, 'db', 'migrations'))).filter(name => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort().map(name => ({ name, file: path.join(root, 'db', 'migrations', name) })),
  ];
  for (const migration of migrations) {
    const sql = await fs.readFile(migration.file, 'utf8');
    const {checksum,compatible} = migrationHashes(sql);
    const [applied] = (await client.query('SELECT sha256 FROM mk_schema_migrations WHERE name=$1', [migration.name])).rows;
    if (applied) {
      if (!compatible.has(applied.sha256)) throw new Error(`Applied migration changed: ${migration.name}`);
      if(applied.sha256!==checksum) await client.query('UPDATE mk_schema_migrations SET sha256=$2 WHERE name=$1',[migration.name,checksum]);
      console.log(`[makth-migrate] ${migration.name} already applied`);
      continue;
    }
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO mk_schema_migrations(name,sha256) VALUES($1,$2)', [migration.name, checksum]);
      await client.query('COMMIT');
      console.log(`[makth-migrate] applied ${migration.name}`);
    } catch (error) { await client.query('ROLLBACK'); throw error; }
  }
  const role = (await client.query("SELECT rolname FROM pg_roles WHERE rolname='makth_app'")).rows[0];
  if (!role) await client.query(`CREATE ROLE makth_app LOGIN INHERIT PASSWORD ${client.escapeLiteral(password)}`);
  else await client.query(`ALTER ROLE makth_app LOGIN INHERIT PASSWORD ${client.escapeLiteral(password)}`);
  const [flags] = (await client.query("SELECT rolsuper,rolbypassrls,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname='makth_app'")).rows;
  if (flags.rolsuper || flags.rolbypassrls || flags.rolcreatedb || flags.rolcreaterole) throw new Error('makth_app must have no administrative or RLS bypass privileges');
  await client.query('GRANT sora_app TO makth_app');
  await client.query('GRANT USAGE ON SCHEMA public TO makth_app');
  await client.query('GRANT SELECT ON schema_meta TO makth_app');
  const [database] = (await client.query('SELECT current_database() AS name')).rows;
  await client.query(`GRANT CONNECT ON DATABASE ${client.escapeIdentifier(database.name)} TO makth_app`);
  const tables = (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND starts_with(tablename,'mk_') AND tablename<>'mk_schema_migrations'")).rows;
  for (const { tablename } of tables) {
    const table = client.escapeIdentifier(tablename);
    await client.query(`REVOKE ALL ON ${table} FROM PUBLIC`);
    await client.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ${table} TO makth_app`);
  }
  await client.query('REVOKE UPDATE,DELETE,TRUNCATE ON mk_audit FROM makth_app');
  await client.query('REVOKE ALL ON mk_schema_migrations FROM makth_app, PUBLIC');
  // Verify the actual runtime credential, without writing or printing it.
  const runtimeUrl = new URL(connectionString); runtimeUrl.username = 'makth_app'; runtimeUrl.password = password;
  const runtime = new pg.Client({ connectionString: runtimeUrl.toString(), ...(/\.neon\.tech$/.test(runtimeUrl.hostname) ? { ssl: true } : {}) });
  await runtime.connect();
  try {
    await runtime.query('BEGIN; SET LOCAL ROLE sora_app');
    const [scope] = (await runtime.query("SELECT current_user AS role,current_setting('app.tenant_id',true) AS tenant")).rows;
    if (scope.role !== 'sora_app') throw new Error('Operational RLS role check failed');
    await runtime.query('ROLLBACK');
    await runtime.query('SELECT id FROM mk_auth_user LIMIT 0');
    console.log('[makth-migrate] restricted runtime role and operational RLS verified');
  } finally { await runtime.end(); }
} finally {
  await client.query('SELECT pg_advisory_unlock(7349017)').catch(() => {});
  await client.end();
}
