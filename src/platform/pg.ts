import { Pool, type PoolClient } from 'pg';
import { SCHEMA_SQL } from './schema.gen';
import { assertOperationalTransaction } from '@/src/saas/entitlement';
const SCHEMA_VERSION = (/VALUES \('version', '(\d+)'\)/.exec(SCHEMA_SQL) || [])[1];

// طبقة Postgres (Neon). الاتصال من DATABASE_URL بس، وما ينكتب في أي مكان.
// كل معاملة: BEGIN ← SET LOCAL ROLE sora_app (غير المالك، تحت RLS) ← app.tenant_id ← قفل للـ tenant ← قراءة/تعديل/كتابة الصفوف اللي تغيّرت ← COMMIT
export const COLLECTIONS = ['tenants', 'hotels', 'locations', 'users', 'memberships', 'tenant_modules', 'notifications', 'outbox', 'invites', 'tg_links', 'attachments', 'maint_categories', 'maint_tickets', 'integ_fault_map'] as const;
const g = globalThis as any;
// Preview مفصول عن الإنتاج: ما يستخدم إلا PREVIEW_DATABASE_URL (فرع Neon منفصل لو انضاف)، وإلا ما يلمس أي قاعدة
export const isPreview = () => process.env.VERCEL_ENV === 'preview';
export const pgUrl = () => isPreview() ? process.env.PREVIEW_DATABASE_URL || '' : process.env.DATABASE_URL_APP || process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
// اتصال التطبيق: بدور sora_app نفسه (LOGIN، بدون BYPASSRLS ولا SUPERUSER). سلسلة المالك للترحيل وقت البناء بس (scripts/migrate.mjs).
// DATABASE_URL_APP صريح، أو نفس مضيف DATABASE_URL بالمستخدم sora_app وكلمة سر SORA_APP_DB_PASSWORD.
// محليًا (بدونها) نرجع لاتصال المالك مع SET LOCAL ROLE.
export function appConnUrl(): { url: string; asApp: boolean } {
  if (isPreview()) return { url: process.env.PREVIEW_DATABASE_URL || '', asApp: false };
  if (process.env.DATABASE_URL_APP) return { url: process.env.DATABASE_URL_APP, asApp: true };
  const base = process.env.DATABASE_URL || process.env.POSTGRES_URL || ''; const pw = process.env.SORA_APP_DB_PASSWORD;
  if (base && pw) { const u = new URL(base); u.username = 'sora_app'; u.password = pw; return { url: u.toString(), asApp: true }; }
  if (process.env.VERCEL_ENV === 'production') throw new Error('app db role not configured');
  return { url: base, asApp: false };
}
// TLS: نتحقق من الشهادة (ما فيه rejectUnauthorized:false)
const mk = (url: string, max: number) => new Pool({ connectionString: url, max, idleTimeoutMillis: 10000, ...(/neon\.tech/.test(url) ? { ssl: true } : {}) });
function pool(): Pool { return (g.__soraPool ||= mk(appConnUrl().url, +(process.env.PG_POOL_MAX || 3))); }
// المخطط: في الإنتاج يتشغّل وقت البناء بسلسلة المالك. وقت التشغيل ما نلمس المخطط إلا محليًا (بدون دور التطبيق)
async function ensureSchema() {
  if (!appConnUrl().url) throw new Error('Makth database is not configured');
  if (!g.__soraSchema) g.__soraSchema = (async () => {
    const have = await pool().query("SELECT v FROM schema_meta WHERE k = 'version'");
    if (have.rows[0]?.v !== SCHEMA_VERSION) throw new Error('Run the explicit Makth migrations before starting the app');
  })().catch((e) => { g.__soraSchema = null; throw e; });
  return g.__soraSchema;
}
async function scoped<R>(tenant: string, fn: (c: PoolClient) => Promise<R>, lock = true, operational = false): Promise<R> {
  await ensureSchema(); const c = await pool().connect();
  try {
    await c.query('BEGIN');
    if (lock) await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [tenant]);
    else if (operational) await c.query('SELECT pg_advisory_xact_lock_shared(hashtext($1))', [tenant]);
    if (operational) await assertOperationalTransaction(c, tenant);
    await c.query('SET LOCAL ROLE sora_app');
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
    const r = await fn(c); await c.query('COMMIT'); return r;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
// قراءة كل المجموعات بطلب واحد (رحلة وحدة للقاعدة بدل ١٤)
export type Col = (typeof COLLECTIONS)[number];
// نقرأ بس المجموعات اللي يحتاجها الطلب (افتراضي: الكل)، بطلب واحد
// التنبيهات (م3-1): نحمّل الفعّال بس (غير المؤرشف)، وأحدث NOTICE_LOAD لكل مستخدم بحد أقصى، فالكتابة ما تحمّل كل الصفوف مهما كبر الجدول
export const NOTICE_LOAD = 300;
const notifSql = `SELECT 'notifications' AS t, id, data, updated_at FROM (SELECT id, data, updated_at, row_number() OVER (PARTITION BY data->>'user_id' ORDER BY (data->>'at')::numeric DESC NULLS LAST, id DESC) AS rn FROM notifications WHERE tenant_id = current_setting('app.tenant_id', true) AND (data->>'archived_at') IS NULL) n WHERE rn <= ${NOTICE_LOAD}`;
const loadSql = (cols: readonly Col[]) => cols.map((t) => (t === 'notifications' ? notifSql : `SELECT '${t}' AS t, id, data, updated_at FROM ${t} WHERE tenant_id = current_setting('app.tenant_id', true)`)).join(' UNION ALL ') + ' ORDER BY updated_at, id';
async function load(c: PoolClient, cols: readonly Col[] = COLLECTIONS) {
  const doc: any = { v: 0, _cols: cols }; const raw: Record<string, Map<string, string>> = {};
  for (const t of cols) { doc[t] = []; raw[t] = new Map(); }
  const r = await c.query(loadSql(cols)); // RLS يحصرها في الـ tenant
  for (const x of r.rows) { doc[x.t].push(x.data); raw[x.t].set(x.id, JSON.stringify(x.data)); }
  return { doc, raw };
}
async function save(c: PoolClient, tenant: string, doc: any, raw: Record<string, Map<string, string>>) {
  for (const t of (doc._cols || COLLECTIONS) as Col[]) { // المجموعات اللي ما انقرت ما نلمسها
    const rows: any[] = (doc[t] || []).filter((x: any) => x.tenant_id === tenant); const seen = new Set<string>();
    for (const row of rows) {
      seen.add(row.id); const s = JSON.stringify(row); if (raw[t]?.get(row.id) === s) continue;
      await c.query(`INSERT INTO ${t} (tenant_id, id, data, updated_at) VALUES ($1, $2, $3, now()) ON CONFLICT (tenant_id, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [tenant, row.id, s]);
      if (t === 'invites' || t === 'tg_links') await c.query('SELECT app_set_lookup($1, $2)', [t, row.token_hash]);
      if (t === 'users' && row.tg_chat_id) await c.query('SELECT app_set_lookup($1, $2)', ['chat', String(row.tg_chat_id)]);
      if (t === 'users' && row.pin_hmac) await c.query('SELECT app_set_lookup($1, $2)', ['pin', String(row.pin_hmac)]); // الدخول بالرمز بس: البصمة ← tenant
      if (t === 'tenants') await c.query('SELECT app_set_lookup($1, $2)', ['tenant', row.id]);
      if (t === 'locations' && row.public_token) await c.query('SELECT app_set_lookup($1, $2)', ['room', row.public_token]);
    }
    const gone = [...(raw[t]?.keys() || [])].filter((id) => !seen.has(id));
    if (!gone.length) continue;
    // التنبيهات ما تنحذف أبدًا: اللي اختفى من المصفوفة يتأرشف (archived_at + مقروء)
    if (t === 'notifications') await c.query(`UPDATE notifications SET data = data || jsonb_build_object('archived_at', (extract(epoch FROM now()) * 1000)::bigint, 'read', true), updated_at = now() WHERE tenant_id = $2 AND id = ANY($1)`, [gone, tenant]);
    else await c.query(`DELETE FROM ${t} WHERE tenant_id = $2 AND id = ANY($1)`, [gone, tenant]);
  }
}
export async function pgTx<T, R>(tenant: string, init: () => Promise<T>, fn: (doc: T) => Promise<R> | R, NOOP: symbol, cols?: readonly Col[], operational = false): Promise<{ doc: T; result: R }> {
  const cs = cols ? [...new Set<Col>(['tenants', ...cols])] : COLLECTIONS;
  return scoped(tenant, async (c) => {
    let { doc, raw } = await load(c, cs);
    if (!doc.tenants.length) { // أول تشغيل: نبذر (ومعها ترحيل v1) ونكتب كل الصفوف
      const fresh: any = await init(); for (const t of COLLECTIONS) fresh[t] = (fresh[t] || []).filter((x: any) => x.tenant_id === tenant);
      await save(c, tenant, fresh, {}); ({ doc, raw } = await load(c, cs));
    }
    const result = await fn(doc);
    if ((result as any) !== NOOP) await save(c, tenant, doc, raw);
    return { doc, result };
  }, true, operational);
}
export async function pgRead<T>(tenant: string, init: () => Promise<T>, cols?: readonly Col[], operational = false): Promise<T> {
  const cs = cols ? [...new Set<Col>(['tenants', ...cols])] : COLLECTIONS;
  const r = await scoped(tenant, (c) => load(c, cs), false, operational);
  if (r.doc.tenants.length) return r.doc;
  return (await pgTx(tenant, init, () => 0 as any, Symbol('x'), cols, operational)).doc as T;
}
export async function pgLookup(kind: string, key: string): Promise<string | null> {
  await ensureSchema(); const c = await pool().connect();
  try { await c.query('BEGIN; SET LOCAL ROLE sora_app'); const r = await c.query('SELECT app_lookup_tenant($1, $2) AS t', [kind, key]); await c.query('COMMIT'); return r.rows[0]?.t || null; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
// حماية الدخول بالرمز (بالقاعدة): بوابة قبل المحاولة، وتسجيل الغلط، وتصفير بعد النجاح
async function asApp<R>(q: string, args: any[]): Promise<R> {
  await ensureSchema(); const c = await pool().connect();
  try { await c.query('BEGIN; SET LOCAL ROLE sora_app'); const r = await c.query(q, args); await c.query('COMMIT'); return r.rows[0]?.r as R; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
export type Trust = { tenant_id: string; user_id: string };
export type LoginTry = { ok: boolean; why?: 'dev' | 'ip' | 'global' | 'new' | 'protect' | 'queue' | 'full'; wait_s: number; global: number; hot?: boolean; scope?: string; dk?: string; trust?: Trust | null; new?: boolean; known?: boolean; gn?: number; kc?: boolean; kn?: number; slow?: boolean; protect?: boolean; nb?: boolean; net?: boolean; kt?: string | null; gkk?: string | null; kcap?: boolean; bk?: string | null };
// الدفعة 11: العدّ قبل التحقق مع حجز ذرّي لثقة الجهاز (م5-1)، والثقة لازم تطابق بصمة كوكي الجهاز (ن5-2)
// الدفعة 14 (ع8-1): try5 = try4 + IP جديد/معروف (تأخير قبل التحقق بوضع الحماية + سقف 'gn' للـ IP الجديدة + أقصى تأخير أقصر للمعروف)
// الدفعة 16 (ع9-1 + م9-1): try6 = بدون رفض «مزدحم»، انتظار ثابت قبل التحقق بوضع الحماية، عدّاد غلطات المعروف 'gk' (يبطّئ ما يرفض)، والمعروف 7 أيام
// د17 (ع10-1): try7 = try6 + دلو رموز كلّي لمسار الـ IP الجديدة (دور محجوز، انتظار ما رفض) + عدّاد /24 + مدة حماية متصاعدة
export const pgLoginTry = (dev: string, ip: string, net: string, th: string | null, dh: string, free: number, hard: number, thard: number, khard: number, pwait: number, kmax: number, rate: number, burst: number, netfree: number, netmax: number, hint: string | null = null, maxwait = 600, kipcap = 20, mode: 'pin' | 'code' | 'appr' = 'pin') => asApp<LoginTry>('SELECT app_login_try8($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19) AS r', [dev, ip, net, th, dh, free, hard, thard, khard, pwait, kmax, rate, burst, netfree, netmax, hint, maxwait, kipcap, mode]); // د18: try8 = try7 + فندق الجهاز (دلو لكل فندق) + حد أعلى للانتظار + سقف غلط لكل IP معروف + وضع الرمز المؤقت/الجهاز المعتمد
// الدفعة 12 (م6-1): النجاح مع حد لكل مستخدم ثم لكل فندق (للأجهزة غير الموثوقة)
export type LoginOk = { ok: boolean; why?: 'user' | 'global'; wait_s?: number; known?: 'new' | 'refresh' | 'limit' };
export const pgLoginOk = (dk: string, ip: string, net: string, scope: string, th: string | null, mine: boolean, free: number, tenant: string, user: string, test: boolean, ulim: number, shard: number, gkk: string | null = null, kday = 3, tday = 30, nb = false, bk: string | null = null, rate = 30) => asApp<LoginOk>('SELECT app_login_ok9($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) AS r', [dk, ip, net, scope, th, mine, free, tenant, user, test, ulim, shard, gkk, kday, tday, nb, bk, rate]);
export const pgLoginBad = (dk: string, th: string | null, free: number, ip: string | null = null, kt: string | null = null) => asApp<{ lock_s: number; kf?: number; kt?: string }>('SELECT app_login_bad2($1, $2, $3, $4, $5) AS r', [dk, th, free, ip, kt]);
// د18 (ع11-1): بدائل المسؤول بعد الحد الأعلى للانتظار (طلب جهاز برقم + اعتماد، ورمز مؤقت). الرموز تنحفظ بصمة بس
export const pgPassPending = (dev: string) => asApp<string | null>('SELECT app_pass_pending($1) AS r', [dev]);
export const pgPassApprove = (num: string, tenant: string, user: string, by: string) => asApp<boolean>('SELECT app_pass_approve($1, $2, $3, $4) AS r', [num, tenant, user, by]);
export const pgPassApprGet = (dev: string) => asApp<{ h: string; tenant_id: string; user_id: string } | null>('SELECT app_pass_appr_get($1) AS r', [dev]);
export const pgPassApprDone = (h: string, ok: boolean) => asApp<null>('SELECT app_pass_appr_done($1, $2) AS r', [h, ok]);
export const pgPassIssue = (h: string, tenant: string, user: string, by: string) => asApp<boolean>('SELECT app_pass_issue($1, $2, $3, $4) AS r', [h, tenant, user, by]);
export const pgPassCode = (h: string) => asApp<{ tenant_id: string; user_id: string } | null>('SELECT app_pass_code($1) AS r', [h]);
// د19: وضع الحماية (ما فيه تخمين رمز لجهاز غير موثوق) + سجل التنظيف
export type PmCheck = { pm: boolean; trusted?: boolean; scope?: string; on?: boolean; blocked?: number; since?: string; h?: number; d?: number };
export const pgPmCheck = (th: string | null, dh: string, hint: string | null, ip: string, hcap: number, dcap: number, quiet: number) => asApp<PmCheck>('SELECT app_pm_check($1, $2, $3, $4, $5, $6, $7) AS r', [th, dh, hint, ip, hcap, dcap, quiet]);
export const pgPmRefund = (scope: string) => asApp<void>('SELECT app_pm_refund($1) AS r', [scope]);
export const pgPmStatus = (hcap: number, dcap: number) => asApp<any[]>('SELECT app_pm_status($1, $2) AS r', [hcap, dcap]);
export const pgJobCleanup = (src: string) => asApp<any>('SELECT app_job_cleanup($1) AS r', [src]);
export const pgIntegSeen = (sig: string, kid: string) => asApp<boolean>('SELECT app_integ_seen($1, $2) AS r', [sig, kid]);
export const pgIntegHitsTake = (kid: string, tenant: string, items: { scope: string; limit: number; win_s: number }[]) => asApp<{ ok: boolean; retry_after?: number }>('SELECT app_integ_hits_take($1, $2, $3::jsonb) AS r', [kid, tenant, JSON.stringify(items)]);
export const pgJobLast = () => asApp<any[]>('SELECT app_job_last() AS r', []);
export const pgLoginCleanup = () => asApp<{ known_ip: number; pass: number }>('SELECT app_login_cleanup() AS r', []);
export const pgTrustAdd = (h: string, dh: string, tenant: string, user: string, ua: string, max: number, rate: number) => asApp<boolean>('SELECT app_trust_add2($1, $2, $3, $4, $5, $6, $7) AS r', [h, dh, tenant, user, ua, max, rate]);
export const pgTrustRevoke = (h: string, why: string) => asApp<void>('SELECT app_trust_revoke($1, $2) AS r', [h, why]);
export async function pgTrustList(tenant: string, user: string): Promise<any[]> { return scoped(tenant, async (c) => (await c.query('SELECT app_trust_list($1) AS r', [user])).rows[0]?.r || [], false); }
export async function pgTrustRevokeId(tenant: string, user: string, id: string | null, why: string): Promise<number> { return scoped(tenant, async (c) => (await c.query('SELECT app_trust_revoke_id($1, $2, $3) AS r', [user, id, why])).rows[0]?.r || 0, false); }
export async function pgTenants(): Promise<string[]> {
  await ensureSchema(); const c = await pool().connect();
  try { await c.query('BEGIN; SET LOCAL ROLE sora_app'); const r = await c.query('SELECT app_tenants() AS t'); await c.query('COMMIT'); return r.rows.map((x) => x.t); }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
// شاهد للمسؤول: الجداول وعدد صفوف الـ tenant، والدور الفعلي وحالة RLS (بدون أي بيانات اتصال)
export async function pgInfo(tenant: string) {
  return scoped(tenant, async (c) => {
    const who = (await c.query("SELECT current_user AS role, session_user AS login_role, current_setting('app.tenant_id', true) AS tenant, version() AS v, r.rolsuper, r.rolbypassrls, (SELECT count(*)::int FROM pg_auth_members m JOIN pg_roles x ON x.oid = m.roleid WHERE m.member = r.oid) AS member_of FROM pg_roles r WHERE r.rolname = session_user")).rows[0];
    const rls = (await c.query("SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = ANY($1) ORDER BY relname", [COLLECTIONS as any])).rows;
    const counts: Record<string, number> = {}; for (const t of COLLECTIONS) counts[t] = +(await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;
    const last = (await c.query("SELECT no, status, version, updated_at FROM maint_tickets ORDER BY updated_at DESC LIMIT 3")).rows;
    let b13: any = null; try { b13 = (await c.query('SELECT app_b13_counts() AS x')).rows[0].x; } catch { b13 = null; } // د13: أعداد B فقط
    // ن4-2/د11: هل sora_app يقدر ينفّذ دوال الدخول والثقة؟ القديمة لازم false والحالية true
    const fns = ['app_login_gate(text[])', 'app_login_fail(text[])', 'app_login_ok(text[])', 'app_login_try(text,text,boolean,integer,integer)', 'app_login_ok2(text,text,boolean,integer)', 'app_login_fail2(text,integer)', 'app_login_try2(text,text,text,integer,integer,integer)', 'app_login_ok3(text,integer)', 'app_trust_get(text)', 'app_trust_add(text,text,text,text,integer)', 'app_trust_used(text)', 'app_login_try3(text,text,text,text,integer,integer,integer,integer)', 'app_login_ok4(text,text,text,text,boolean,integer)', 'app_login_bad(text,text,integer)', 'app_trust_add2(text,text,text,text,text,integer,integer)', 'app_login_ok5(text,text,text,text,boolean,integer,text,text,boolean,integer,integer)', 'app_login_try4(text,text,text,text,integer,integer,integer)', 'app_login_try5(text,text,text,text,integer,integer,integer,integer,integer,integer)', 'app_login_ok6(text,text,text,text,boolean,integer,text,text,boolean,integer,integer,boolean)', 'app_login_try6(text,text,text,text,integer,integer,integer,integer,integer,integer)', 'app_login_ok7(text,text,text,text,boolean,integer,text,text,boolean,integer,integer,boolean,integer,integer)', 'app_login_try7(text,text,text,text,text,integer,integer,integer,integer,integer,integer,integer,integer,integer,integer)', 'app_login_ok8(text,text,text,text,text,boolean,integer,text,text,boolean,integer,integer,boolean,integer,integer,boolean)', 'app_login_try8(text,text,text,text,text,integer,integer,integer,integer,integer,integer,integer,integer,integer,integer,text,integer,integer,text)', 'app_login_ok9(text,text,text,text,text,boolean,integer,text,text,boolean,integer,integer,text,integer,integer,boolean,text,integer)', 'app_login_bad2(text,text,integer,text,text)', 'app_pass_code(text)', 'app_login_cleanup()'];
    const login_fn_exec: Record<string, boolean | null> = {};
    for (const f of fns) login_fn_exec[f.split('(')[0]] = (await c.query("SELECT CASE WHEN to_regprocedure($1) IS NULL THEN NULL ELSE has_function_privilege('sora_app', to_regprocedure($1), 'EXECUTE') END AS x", [f])).rows[0].x;
    return { login_fn_exec, b13, role: who.role, login_role: who.login_role, login_superuser: who.rolsuper, login_bypassrls: who.rolbypassrls, login_member_of_roles: who.member_of, tenant: who.tenant, server: String(who.v).split(' ').slice(0, 2).join(' '), tables: rls.map((r) => ({ table: r.relname, rls: r.relrowsecurity, force: r.relforcerowsecurity, rows: counts[r.relname] })), last_tickets: last };
  }, false);
}


// د18 (UX v11-1): احتياط الصور بالقاعدة (لما Blob موقوف)
// د19 (ن11-1 + ن11-2): الرفع يحفظ علامة اختبار الرافع، والسقف الكلّي ما يوقف الفنادق تحت حصتها. القراءة بفندق الجلسة + علامة اختبارها (مو بالمسار)
export async function pgFilePut(tenant: string, path: string, ct: string, data: Buffer, test: boolean, capT: number, capAll: number, capHard: number, ntenants: number): Promise<string> {
  return scoped(tenant, async (c) => (await c.query('SELECT app_file_put2($1, $2, $3, $4, $5, $6, $7, $8) AS r', [path, ct, data, test, capT, capAll, capHard, ntenants])).rows[0]?.r, false, true);
}
export async function pgFileGet(tenant: string, path: string, test: boolean): Promise<Buffer | null> {
  return scoped(tenant, async (c) => (await c.query('SELECT app_file_get2($1, $2) AS data', [path, test])).rows[0]?.data || null, false, true);
}
export async function pgFileUsage(tenant: string): Promise<{ tenant_bytes: number; tenant_n: number; all_bytes: number; all_n: number }> {
  return scoped(tenant, async (c) => { const r = (await c.query('SELECT app_file_usage() AS r')).rows[0].r; return { tenant_bytes: Number(r.tenant_bytes), tenant_n: Number(r.tenant_n), all_bytes: Number(r.all_bytes), all_n: Number(r.all_n) }; }, false);
}
export async function pgFileStats(tenant: string): Promise<{ n: number; bytes: number }> {
  return scoped(tenant, async (c) => { const r = (await c.query('SELECT count(*)::int AS n, coalesce(sum(size), 0)::bigint AS b FROM file_store')).rows[0]; return { n: r.n, bytes: Number(r.b) }; }, false);
}
