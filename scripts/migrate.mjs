// الترحيل وقت البناء بس: يشغّل db/schema.sql بسلسلة المالك (DATABASE_URL_UNPOOLED أو DATABASE_URL)، ويضبط دور التطبيق sora_app
// (LOGIN بكلمة سر من SORA_APP_DB_PASSWORD، بدون SUPERUSER ولا BYPASSRLS)، ثم يتأكد إن التطبيق يقدر يتصل بالدور هذا.
// ما يطبع أي سلسلة اتصال ولا كلمة سر. لو فشل التحقق يفشل البناء (والنسخة الشغالة تبقى).
import fs from 'fs';
import pg from 'pg';
const env = process.env;
const owner = env.DATABASE_URL_UNPOOLED || env.POSTGRES_URL_NON_POOLING || env.DATABASE_URL || env.POSTGRES_URL; // سلسلة المالك (المتغير الأصلي من Neon)
const appBase = env.DATABASE_URL || env.POSTGRES_URL;
if (env.VERCEL_ENV === 'preview') { console.log('[migrate] preview: skipped (preview ما يلمس قاعدة الإنتاج)'); process.exit(0); }
if (!owner) { console.log('[migrate] no owner url: skipped'); process.exit(0); }
const sql = fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8');
const want = (/VALUES \('version', '(\d+)'\)/.exec(sql) || [])[1];
const ssl = (u) => (/neon\.tech/.test(u) ? { ssl: true } : {});
const c = new pg.Client({ connectionString: owner, ...ssl(owner) });
await c.connect();
try {
  const have = await c.query("SELECT v FROM schema_meta WHERE k = 'version'").catch(() => null);
  if (have?.rows[0]?.v !== want) { await c.query(sql); console.log(`[migrate] schema -> v${want}`); } else console.log(`[migrate] schema v${want} ok`);
  const pw = env.SORA_APP_DB_PASSWORD;
  if (pw) {
    if (pw.length < 24) throw new Error('SORA_APP_DB_PASSWORD too short');
    // مالك Neon مو superuser، فما يقدر يكتب NOSUPERUSER/NOBYPASSRLS صراحة. الدور انشأ بدونها، ونتحقق منها تحت
    await c.query(`ALTER ROLE sora_app WITH LOGIN PASSWORD ${c.escapeLiteral(pw)}`);
    const ra = (await c.query("SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = 'sora_app'")).rows[0];
    if (!ra || ra.rolsuper || ra.rolbypassrls) throw new Error('[migrate] sora_app has superuser/bypassrls');
    const db = (await c.query('SELECT current_database() AS d')).rows[0].d;
    await c.query(`GRANT CONNECT ON DATABASE ${c.escapeIdentifier(db)} TO sora_app`);
    console.log(`[migrate] sora_app: LOGIN, superuser=${ra.rolsuper}, bypassrls=${ra.rolbypassrls}, createdb=${ra.rolcreatedb}, createrole=${ra.rolcreaterole}`);
  }
  // د19: وجود الأسرار بالبيئة (نعم/لا بس، بدون أي قيمة) + تشغيل تنظيف واحد مسجّل (src=build) يثبت إن app_login_cleanup يشتغل على هالقاعدة
  console.log(`[migrate] env present: CRON_SECRET=${(env.CRON_SECRET || '').length >= 16}, SORA_HOTEL_KEY=${(env.SORA_HOTEL_KEY || '').length >= 32}`);
  if (Number(want) >= 15) { const r = (await c.query("SELECT app_job_cleanup('build') AS r")).rows[0].r; console.log(`[migrate] cleanup(build): known_ip=${r.known_ip}, pass=${r.pass}`); }
} finally { await c.end(); }
// تحقق: اتصال التطبيق نفسه (نفس منطق src/platform/pg.ts)
let appUrl = env.DATABASE_URL_APP || '';
if (!appUrl && appBase && env.SORA_APP_DB_PASSWORD) { const u = new URL(appBase); u.username = 'sora_app'; u.password = env.SORA_APP_DB_PASSWORD; appUrl = u.toString(); }
if (appUrl) {
  const a = new pg.Client({ connectionString: appUrl, ...ssl(appUrl) });
  await a.connect();
  const r = (await a.query('SELECT session_user AS u, r.rolsuper AS su, r.rolbypassrls AS br FROM pg_roles r WHERE r.rolname = session_user')).rows[0];
  await a.end();
  if (r.u !== 'sora_app' || r.su || r.br) throw new Error('[migrate] app role check failed');
  console.log('[migrate] app connects as sora_app (no superuser, no bypassrls) ✓');
} else if (env.VERCEL_ENV === 'production') { throw new Error('[migrate] production needs SORA_APP_DB_PASSWORD or DATABASE_URL_APP'); }
