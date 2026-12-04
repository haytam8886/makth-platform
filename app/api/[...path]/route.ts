import { NextRequest, NextResponse, after } from 'next/server';
import { read, tx, NOOP, putFile, getFile, StoreDown, storageMode, lookupTenant, listTenants, FILE_CAP_TENANT, FILE_CAP_ALL, FILE_WARN } from '@/src/platform/store';
import { pgUrl, pgInfo, pgFileUsage,pgPassCodeScoped } from '@/src/platform/pg';
import { COOKIE, COOKIE_MAX_AGE, sessionToken, sessionTenant, userFromSession, sha, randomToken, rid, safeEq } from '@/src/platform/auth';
import { isTestUser } from '@/src/platform/guard';
import { errCode } from '@/src/platform/errors';
import { tgEnabled, tgUsername, tgCall, webhookOk, isDry, adminChat, tgSendMode } from '@/src/platform/tg';
import { PIN_RE, CODE_RE, codeHmac, newCode, passPending, passApprove, passApprGet, passApprDone, passIssue, passCode, loginCleanup, pinHmac, hotelSign, hotelVerify, hotelKeyOk, pmCheck, pmRefund, pmStatus, pmQuiet, jobCleanup, jobLast, matchPin, uniquePin, setPin, burn, loginTry, loginBad, loginOk, throttleKeys, trustTok, trustAdd, trustList, trustRevokeUser, waitMsg, pepperOk, PepperError, LOGIN } from '@/src/platform/pinauth';
import { deliver, enqueue } from '@/src/platform/outbox';
import type { User } from '@/src/platform/types';
import type { DB } from '@/src/modules/maintenance/types';
import { initDoc, seedCatalog, ensureDefaults } from '@/src/modules/maintenance/seed';
import { t as tr, hasLang, SOURCE } from '@/src/platform/i18n';
import { validTiming, setTiming, blobInventory, noticesCleanup } from '@/src/modules/maintenance/admin';
import { view, tgCallback, adminCatalog, moduleOn, hotelScope, ApiError } from '@/src/modules/maintenance/api';
import { housekeeping, capNotices } from '@/src/modules/maintenance/logic';
import { exportCsv, exportXlsx } from '@/src/modules/maintenance/export';
import { legacyBackup, legacyDeletePublic, legacyCheckPublic } from '@/src/modules/maintenance/legacy';
import BUILD from '@/src/build.json'; // يُختم بالـ commit وقت النشر
import { handleGuestIntegration } from '@/src/platform/guestBridge';
import {COMPANY_COOKIE,companyScope,isSystemOperator} from '@/src/operations/scope';
import {operationalError} from '@/src/operations/errors';
import {revokeOperationalSession,protectOwnerOperator,companyStaffPath} from '@/src/operations/company';
import {assertSameOrigin} from '@/src/saas/http';
import {operationalTicketAction} from '@/src/operations/ticket-command';
import {createOperationalTicket} from '@/src/operations/ticket-create';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const init = initDoc as () => Promise<DB>;
const j = (d: any, s = 200) => NextResponse.json(d, { status: s, headers: { 'cache-control': 'no-store' } });
// أخطاء الأساس: كل رد خطأ فيه code ثابت (مفتاح ترجمة، موثّق في واجهة_الأساس.md) + error/message (النص العربي، للتوافق). vars لمتغيرات النص
const err = (m: string, s = 400, code?: string, vars?: Record<string, any>) => j({ error: m, message: m, code: errCode(s, code), ...(vars ? { vars } : {}) }, s);
const werr = (w: { msg: string; code: string; vars: any }) => err(w.msg, 429, w.code, w.vars);
const OFF = 'الدخول متوقف مؤقتًا للصيانة. كلّم المسؤول.';
const prod = () => process.env.VERCEL_ENV === 'production';
const appUrl = () => (process.env.APP_URL || 'http://localhost:3100').replace(/\/$/, '');
// الدعوة: مرة وحدة (تنتهي بأول دخول ناجح). القفل يتصاعد: 5 غلط ← 15 د، 5 ثانية ← ساعة، 5 ثالثة ← الدعوة تنلغي وتحتاج دعوة جديدة

const cookieOpts = { httpOnly: true, secure: process.env.NODE_ENV==='production', sameSite: 'lax' as const, path: '/' };
const withSession = (res: NextResponse, u: User | null) => { res.cookies.set(COOKIE, u ? sessionToken(u) : '', { ...cookieOpts, maxAge: u ? COOKIE_MAX_AGE : 0 }); return res; };
async function body(req: NextRequest, max = 4_000_000) { const t = await req.text(); if (t.length > max) throw new ApiError('الطلب كبير', 413); try { return t ? JSON.parse(t) : {}; } catch { return {}; } }
const g = globalThis as any; g.__ipHits ||= new Map<string, number[]>();
function ipLimited(req: NextRequest, key: string, max: number, winMs: number) {
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'x'; const k = key + ':' + ip; const now = Date.now();
  const arr = (g.__ipHits.get(k) || []).filter((t: number) => now - t < winMs); arr.push(now); g.__ipHits.set(k, arr); return arr.length > max;
}
// نص سجل التنبيهات بدون وسوم HTML
const plain = (h: string) => String(h || '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const devOnly = () => process.env.NODE_ENV === 'development' && !process.env.VERCEL; // reset بالتطوير المحلي بس
const flush = (tenant: string) => after(() => deliver(init, tenant).catch((e) => console.warn('[outbox]', e?.message)));

const BAD_PIN = 'الرمز غير صحيح. تأكد منه، أو اطلب رمزك من المسؤول.';
const DEV = 'sora_d'; // كوكي الجهاز (عشوائي، httpOnly) للحماية من التخمين لكل جهاز
const withDev = (res: NextResponse, dev: string) => { res.cookies.set(DEV, dev, { ...cookieOpts, maxAge: 400 * 864e2 }); return res; };
const HOTEL = 'sora_h'; // د18: فندق الجهاز (مو سر): ينحفظ بعد أول دخول ناجح، فالجهاز يروح لدلو فندقه بدل الدلو المشترك
const TRUST = 'sora_t'; // ثقة الجهاز: توكن عشوائي من الخادم، بصمته بالقاعدة مربوطة بالمستخدم وبكوكي الجهاز (حد 3 أجهزة، 90 يوم)
const TRUST_DAYS = LOGIN.TRUST_DAYS;
const clientIp = (req: NextRequest) => (req.headers.get('x-real-ip') || (req.headers.get('x-forwarded-for') || '').split(',')[0]).trim() || 'x';
// نلقى صاحب الرمز: بالبصمة (فهرس) أول، وبعدها النظام القديم (scrypt) للي ما دخلوا بعد التحويل، وننقله للبصمة بنفس رمزه
async function findByPin(pin: string, only: string | null = null): Promise<User | null> {
  const h = pinHmac(pin);
  if(!only)return null;
  const tenants=[only]; // PIN identity is scoped to the selected company, including duplicate PINs.
  for (const T of tenants) {
    const db = await read(init, T, ['users']); const m = matchPin(db, T, pin, h);
    if (m.length > 1) { console.warn('[pin] ambiguous match; admin should reissue'); return null; }
    if (m.length === 1) {
      const id = m[0].id; let ok: User | null = null;
      await tx(init, (d: DB) => {
        const x = d.users.find((y) => y.id === id && y.tenant_id === T && y.active); if (!x) return NOOP;
        if (x.pin_hmac !== h) { if (d.users.some((y) => y.id !== id && y.pin_hmac === h)) return NOOP; x.pin_hmac = h; } // ترحيل لمرة وحدة
        x.last_login_at = Date.now(); ok = x;
      }, T, ['users']);
      return ok;
    }
  }
  return null;
}
// تنبيه أمني للمسؤول لما المحاولات الغلط تتجاوز الحد: داخل التطبيق + تلقرام المسؤول عبر نفس المسار المحروس (outbox).
// م4-1: مجمّع بالساعة: تنبيه داخل التطبيق واحد لكل ساعة يتحدّث بآخر عدد، وتلقرام مرة وحدة لكل نطاق بالساعة وبحد أقصى SEC_TG_PER_HOUR للكل.
// النطاق: 'g' (أجهزة غير موثوقة، ما نعرف فندقها) ← كل الأقسام، و't:<tenant>' (أجهزة موثوقة) ← قسمها بس
const SEC_TG_PER_HOUR = 2;
// د17 (UX v10-1): dbinfo لجلسة اختبار/تجريبية: آخر البلاغات وعدّ البلاغات والتنبيهات والصادر من جهتها بس (نفس عزل القائمة). الحقيقي زي ما هو
function sideInfo(info: any, db: DB, me: User) {
  if (!isTestUser(me)) return info;
  const T = me.tenant_id; const side = (t: any) => !!t.test;
  const tk = db.maint_tickets.filter((t) => t.tenant_id === T && side(t));
  const testUsers = new Set(db.users.filter((x) => x.tenant_id === T && isTestUser(x)).map((x) => x.id));
  const own: Record<string, number> = { maint_tickets: tk.length, notifications: db.notifications.filter((n) => n.tenant_id === T && testUsers.has(n.user_id)).length, outbox: db.outbox.filter((o) => o.tenant_id === T && isDry(o.chat_id) && !!(o as any).test).length, users: testUsers.size };
  const tables = (info.tables || []).map((r: any) => (r.table in own ? { ...r, rows: own[r.table], side: 'test' } : r));
  const last_tickets = [...tk].sort((a, b) => b.updated_at - a.updated_at).slice(0, 3).map((t) => ({ no: t.no, status: t.status, version: t.version, updated_at: new Date(t.updated_at).toISOString() }));
  return { ...info, tables, last_tickets, side: 'test' };
}
// د17 (بند 2): تنبيهات الأمان (وضع الحماية، سقف الدخول، عدّاد الموثوق) داخل التطبيق دايمًا. تلقرامها إعداد للقسم `sec_tg`، مقفل افتراضيًا،
// ويتفعّل بس لما يتسلّم النظام لفندق حقيقي بمسؤوليه (admin/sec-tg من مسؤول حقيقي كامل)
const secTgOn = (db: DB, T: string) => (db.tenants.find((x) => x.id === T)?.settings as any)?.sec_tg === true;
async function securityAlert(n: number, scope = 'g') {
  const bucket = 'h' + Math.floor(Date.now() / 3600e3); const ref = 'sec:' + scope + ':' + bucket;
  const text = `⚠️ تنبيه أمني في مكث: محاولات دخول كثيرة (${n} خلال ${tr(SOURCE, 'dur.m', { n: LOGIN.GLOBAL_WIN_MIN })}). الدخول صار أبطأ مؤقتًا للحماية، والأجهزة اللي عليها غلط صارت تتأخر من أول غلط.`;
  const tenants = scope.startsWith('t:') ? [scope.slice(2)] : await listTenants();
  for (const T of tenants) {
    await tx(init, (db: DB) => {
      const admins = db.users.filter((u) => u.tenant_id === T && u.role === 'admin' && u.active && !isTestUser(u));
      for (const a of admins) {
        const old = db.notifications.find((x) => x.user_id === a.id && x.ref_id === ref);
        if (old) { old.text = text; old.read = false; old.at = Date.now(); continue; }
        db.notifications.push({ id: rid('n'), tenant_id: T, user_id: a.id, ref_id: ref, text, at: Date.now(), read: false }); capNotices(db, T, a.id);
      }
      const hour = db.outbox.filter((o) => o.tenant_id === T && String(o.event_key).startsWith('sec-login:') && o.created_at > Date.now() - 3600e3).length;
      if (secTgOn(db, T) && hour < SEC_TG_PER_HOUR) enqueue(db, T, 'sec-login:' + scope + ':' + bucket, db.users.filter((u) => u.tenant_id === T && u.role === 'admin' && u.active && !isTestUser(u)).map((u) => u.tg_chat_id), text, undefined, { test: false }); // د17: لمسؤولي القسم الحقيقيين لو الإعداد شغّال
    }, T, ['users', 'notifications', 'outbox']);
    await deliver(init, T);
  }
}
// د16 (م9-1): بداية وضع الحماية ← تنبيه واحد لمسؤولي كل فندق الحقيقيين (داخل التطبيق + تلقرامهم عبر outbox المحروس).
// «واحد»: لو فيه تنبيه حماية خلال آخر ساعة لنفس الفندق ما يتكرر. حسابات الاختبار/التجريبية ما تستلمه، والـ dry: يبقى dry: (الحارس).
async function protectAlert(n: number) {
  const at = Date.now(); const ref = 'sec:protect:' + at;
  const text = `🛡️ تنبيه أمني في مكث: بدأ «وضع الحماية» بسبب محاولات دخول غلط كثيرة (${n} خلال ${tr(SOURCE, 'dur.m', { n: LOGIN.GLOBAL_WIN_MIN })}). الأجهزة الجديدة تنتظر ${LOGIN.PROTECT_WAIT_S} ثانية قبل فحص رمزها، والأجهزة الموثوقة تدخل عادي. ما يحتاج منك شي إلا لو تكرر.`;
  for (const T of await listTenants()) {
    await tx(init, (db: DB) => {
      const to = db.users.filter((a) => a.tenant_id === T && a.role === 'admin' && a.active && !isTestUser(a));
      if (!to.length || db.notifications.some((x) => x.tenant_id === T && String(x.ref_id).startsWith('sec:protect:') && x.at > at - 3600e3)) return NOOP;
      for (const a of to) { db.notifications.push({ id: rid('n'), tenant_id: T, user_id: a.id, ref_id: ref, text, at, read: false }); capNotices(db, T, a.id); }
      if (secTgOn(db, T)) enqueue(db, T, 'sec-protect:' + Math.floor(at / 3600e3), to.map((a) => a.tg_chat_id), text, undefined, { test: false }); // د17: تلقرام بس لو الإعداد شغّال
    }, T, ['users', 'notifications', 'outbox']);
    await deliver(init, T);
  }
}
// د19 (قرار 49.6%): بدأ وضع الحماية لنطاق ← تنبيه داخل التطبيق بس لمسؤولي الفنادق الحقيقيين (النطاق المشترك ← كل الفنادق، ونطاق فندق ← فندقه). بدون تلقرام.
async function pmAlert(scope: string) {
  const at = Date.now(); const ref = 'sec:pm:' + scope + ':' + Math.floor(at / 3600e3);
  const text = `🛡️ تنبيه أمني في مكث: بدأ «وضع الحماية» تلقائيًا (${scope === 's' ? 'للأجهزة الجديدة' : 'لأجهزة فندقك غير الموثوقة'}) بسبب محاولات رمز غلط كثيرة. خلاله الجهاز الجديد ما يقدر يجرّب رموز أبدًا: يدخل بس لما تعتمد رقم جهازه أو تعطيه رمز مؤقت من الإعدادات ← المستخدمين. الأجهزة الموثوقة تدخل عادي. الوضع ينتهي لحاله بعد ما توقف المحاولات.`;
  const ts = scope === 's' ? await listTenants() : [scope.slice(2)];
  for (const T of ts) {
    await tx(init, (db: DB) => {
      const to = db.users.filter((a) => a.tenant_id === T && a.role === 'admin' && a.active && !isTestUser(a));
      if (!to.length || db.notifications.some((x) => x.tenant_id === T && x.ref_id === ref)) return NOOP;
      for (const a of to) { db.notifications.push({ id: rid('n'), tenant_id: T, user_id: a.id, ref_id: ref, text, at, read: false }); capNotices(db, T, a.id); }
    }, T, ['users', 'notifications']);
  }
}
// د19 (ن11-2): احتياط الصور قرّب يمتلي (80% من سقف الفندق أو من السقف الكلّي) ← تنبيه داخل التطبيق لمسؤولي الفندق الحقيقيين، مرة باليوم لكل مستوى. ما فيه حذف تلقائي (القرار لغوجي)
async function fileAlert(T: string, usage: { tenant: number; all: number }) {
  const mb = (n: number) => Math.round(n / 1048576);
  const lv = usage.tenant >= FILE_CAP_TENANT * FILE_WARN ? 'tenant' : usage.all >= FILE_CAP_ALL * FILE_WARN ? 'all' : null; if (!lv) return;
  const at = Date.now(); const ref = 'sys:files:' + lv + ':' + Math.floor(at / 864e5);
  const text = lv === 'tenant' ? `📦 تنبيه في مكث: صور البلاغات المحفوظة احتياطيًا لفندقك وصلت ${mb(usage.tenant)} من ${mb(FILE_CAP_TENANT)} ميغا. لما توصل الحد، البلاغات تنرسل بدون صورة لين يرجع التخزين. ما ينحذف شي تلقائيًا.` : `📦 تنبيه في مكث: التخزين الاحتياطي للصور (لكل الفنادق) وصل ${mb(usage.all)} من ${mb(FILE_CAP_ALL)} ميغا. فندقك يقدر يكمل لين حصته، والفنادق اللي تعدّت حصتها تتوقف صورها بس. ما ينحذف شي تلقائيًا.`;
  await tx(init, (db: DB) => {
    const to = db.users.filter((a) => a.tenant_id === T && a.role === 'admin' && a.active && !isTestUser(a));
    if (!to.length || db.notifications.some((x) => x.tenant_id === T && x.ref_id === ref)) return NOOP;
    for (const a of to) { db.notifications.push({ id: rid('n'), tenant_id: T, user_id: a.id, ref_id: ref, text, at, read: false }); capNotices(db, T, a.id); }
  }, T, ['users', 'notifications']);
}
// ن10-1: تحقق سر الـ cron (Bearer). بدون السر بالبيئة أو بدون/غلط الهيدر ← 401
const cronAuthOk = (h: string | null) => { const s = process.env.CRON_SECRET || ''; return s.length >= 16 && safeEq(h || '', `Bearer ${s}`); };
// ن7-2 (الدفعة 13، شرط مفاضلة «مزدحم»): موظف حقيقي وصل حد الدخول الناجح من أجهزة جديدة ← تنبيه لمسؤولي فندقه الحقيقيين (مؤشر إن رمزه ممكن منكشف).
// حساب اختبار/تجريبي ما يطلّعه أبدًا، وما يستلمه أبدًا. مرة لكل (مستخدم، ساعة)، وتلقرام بحد CAP_TG_PER_HOUR للفندق بالساعة عبر outbox المحروس
const CAP_TG_PER_HOUR = 5;
async function capAlert(u: User) {
  if (isTestUser(u)) return;
  const T = u.tenant_id; const at = Date.now(); const bucket = 'h' + Math.floor(at / 3600e3); const ref = 'sec:cap:' + u.id + ':' + bucket;
  const text = `🔐 «${u.name}» دخل من أجهزة جديدة ${tr(SOURCE, 'd.times', { n: LOGIN.USER_OK_HOUR })} خلال ساعة، فانرفض دخوله اللي بعدها. إذا مو هو، ممكن رمزه منكشف: غيّر رمزه من «المستخدمين».`;
  await tx(init, (db: DB) => {
    const to = db.users.filter((a) => a.tenant_id === T && a.role === 'admin' && a.active && !isTestUser(a));
    if (!to.length || db.notifications.some((n) => n.tenant_id === T && n.ref_id === ref)) return NOOP;
    for (const a of to) { db.notifications.push({ id: rid('n'), tenant_id: T, user_id: a.id, ref_id: ref, text, at, read: false }); capNotices(db, T, a.id); }
    const hour = db.outbox.filter((o) => o.tenant_id === T && String(o.event_key).startsWith('sec-cap:') && o.created_at > at - 3600e3).length;
    if (secTgOn(db, T) && hour < CAP_TG_PER_HOUR) enqueue(db, T, 'sec-cap:' + u.id + ':' + bucket, to.map((a) => a.tg_chat_id), text, undefined, { test: false }); // د17: تلقرام بس لو الإعداد شغّال
  }, T, ['users', 'notifications', 'outbox']);
  await deliver(init, T);
}
// ح3-1 + ن5-4: دخول حساب مسؤول من جهاز جديد ← تنبيه أمني داخل التطبيق لمسؤولي نفس القسم، وتلقرام عبر نفس المسار المحروس (outbox).
// المستلمين مسؤولين حقيقيين (مو اختبار) لدخول حساب حقيقي. دخول حساب اختبار/تجريبي ما يوصل إلا لحسابات اختبار/تجريبية، وتلقرامه dry: بس (الحارس يمنع غيره).
// تلقرام مرة وحدة لكل (مستخدم، ساعة) بالأكثر
async function newDeviceAlert(u: User) {
  const T = u.tenant_id; const testy = isTestUser(u); const at = Date.now(); const bucket = 'h' + Math.floor(at / 3600e3);
  const text = `🔐 دخول جديد لحساب المسؤول «${u.name}» من جهاز ما دخل منه قبل. إذا مو أنت أو ما تعرفه، غيّر رمزه من «المستخدمين».`;
  await tx(init, (db: DB) => {
    const to = db.users.filter((a) => a.tenant_id === T && a.role === 'admin' && a.active && !!a.test === !!u.test && (testy ? isTestUser(a) : !isTestUser(a))); // ن6-1: دخول حقيقي ما يوصل لحسابات المثال/الاختبار
    if (!to.length) return NOOP;
    for (const a of to) { db.notifications.push({ id: rid('n'), tenant_id: T, user_id: a.id, ref_id: 'sec:dev:' + u.id + ':' + at, text, at, read: false, ...(testy ? { test: true } : {}) }); capNotices(db, T, a.id); }
    const chats = to.map((a) => a.tg_chat_id).filter((c): c is string => !!c && (!testy || isDry(c)));
    const key = 'sec-dev:' + u.id + ':' + bucket;
    if (chats.length && !db.outbox.some((o) => o.tenant_id === T && o.event_key === key)) enqueue(db, T, key, chats, text, undefined, { test: testy });
  }, T, ['users', 'notifications', 'outbox']);
  await deliver(init, T);
}

// د18: Turnstile اختياري (مفتاح بالبيئة بس). بدونه: المسار الأساسي هو بدائل المسؤول
async function turnstileOk(tok: string, ip: string): Promise<boolean> {
  if (!tok || tok.length > 2048) return false;
  try { const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY || '', response: tok, remoteip: ip }), signal: AbortSignal.timeout(5000) }); const d = await r.json(); return !!d?.success; } catch { return false; }
}
// د18 (م10-1): IP معروف لفندق وصل سقف الغلط بالساعة ← فقد ميزته (صار يمر على الدلو) + تنبيه داخل التطبيق لمسؤولي الفندق الحقيقيين. تلقرام بس لو sec_tg شغّال
async function knownCapAlert(T: string, n: number) {
  const at = Date.now(); const ref = 'sec:kcap:' + Math.floor(at / 3600e3);
  const text = `🔐 تنبيه أمني في مكث: ${tr(SOURCE, 'd.times', { n })} رمز غلط خلال ساعة من شبكة معروفة للفندق. الشبكة فقدت ميزتها مؤقتًا (الأجهزة الجديدة منها صارت تنتظر دورها)، والأجهزة الموثوقة ما تأثرت. إذا يتكرر، راجع مين يستخدم شبكة الفندق.`;
  await tx(init, (db: DB) => {
    const to = db.users.filter((a) => a.tenant_id === T && a.role === 'admin' && a.active && !isTestUser(a));
    if (!to.length || db.notifications.some((x) => x.tenant_id === T && x.ref_id === ref)) return NOOP;
    for (const a of to) { db.notifications.push({ id: rid('n'), tenant_id: T, user_id: a.id, ref_id: ref, text, at, read: false }); capNotices(db, T, a.id); }
    if (secTgOn(db, T)) enqueue(db, T, 'sec-kcap:' + Math.floor(at / 3600e3), to.map((a) => a.tg_chat_id), text, undefined, { test: false });
  }, T, ['users', 'notifications', 'outbox']);
  await deliver(init, T);
}

async function handle(req: NextRequest, path: string[]) {
  const route = path.join('/'); const method = req.method;
  if(!pgUrl())return err('قاعدة تشغيل مكث غير مهيأة',503);
  // Preview ما يلمس بيانات الإنتاج (لا القاعدة ولا Blob) إلا لو انضاف له فرع قاعدة منفصل
  if (process.env.VERCEL_ENV === 'preview' && !process.env.PREVIEW_DATABASE_URL) return err('نسخة المعاينة مفصولة عن بيانات التشغيل', 503);
  // CSRF: أي POST من المتصفح لازم يجي من نفس الموقع (تلقرام والـ cron ما يرسلون Origin)
  // أ1 جواب 9: مسار الجسر مستثنى — الحماية بالتوقيع. المرسل ما يرسل Origin ولا كوكيز.
  if(method==='POST'&&!route.startsWith('integrations/')&&!['tg/webhook','cron'].includes(route))assertSameOrigin(req);

  /* ---------- عام (بدون جلسة) ---------- */
  // روابط الدعوة القديمة انتهت: الدخول صار بالرمز بس
  if (route === 'invite/check' && method === 'POST') return err('روابط الدعوة ما عادت تُستخدم. اكتب رمزك بس.', 410, 'err.inviteGone');
  if (route === 'login' && method === 'POST') {
    const selectedCompany=companyScope(req.cookies.get(COMPANY_COOKIE)?.value);
    if(!selectedCompany)return err('افتح رابط شركتك ثم أدخل رمزك الشخصي.',400,'COMPANY_SCOPE_REQUIRED');
    await read(init,selectedCompany,['users']); // Approval, entitlement and binding are checked before PIN use.
    // الدخول بالرمز بس: أي تخمين ممكن يطابق رمز أي مستخدم. العدّ قبل التحقق بخطوة ذرّية بالقاعدة (جهاز + IP + عام)، ورسالة وحدة عامة، وما نقول إذا الرمز موجود
    const b = await body(req, 2000); const pin = String(b.pin || '');
    if (!pepperOk()) { try { pinHmac('0'); } catch {} return err(OFF, 503, 'err.loginOff'); } // ع3-3: fail closed (السجل يوضح السبب)
    const ip = clientIp(req); let dev = req.cookies.get(DEV)?.value || ''; const newDev = !/^[A-Za-z0-9_-]{20,40}$/.test(dev); if (newDev) dev = randomToken(18);
    // ح4-1 + م5-1: الثقة من القاعدة (بصمة توكن عشوائي من الخادم، مربوطة بمستخدم وبكوكي الجهاز)، وتنحجز ذرّيًا داخل خطوة العدّ لطلب واحد بس
    const ttok = req.cookies.get(TRUST)?.value || ''; const previousHotel=hotelVerify(req.cookies.get(HOTEL)?.value||'',dev); const th = previousHotel===selectedCompany?trustTok(ttok):null;
    const keys = throttleKeys(ip, dev); const out = (r: NextResponse) => (newDev ? withDev(r, dev) : r);
    // د18 (ع11-1): رمز مؤقت (9 أرقام، نفس الشاشة) أو جهاز اعتمده المسؤول ← ما يمر على الدلو. وفندق الجهاز (لو معروف) ← دلو فندقه
    const isCode = CODE_RE.test(pin); const pendingApproval = !isCode && !newDev ? await passApprGet(keys.dev) : null; const appr=pendingApproval?.tenant_id===selectedCompany?pendingApproval:null;
    const hint=selectedCompany;
    const mode = isCode ? 'code' : appr ? 'appr' : 'pin';
    // د19 (قرار 49.6%): وضع الحماية: الجهاز غير الموثوق ما يفحص رمز إطلاقًا خلاله. يطلع له رقم جهازه ورسالة «اطلب من المسؤول» (اعتماد أو رمز مؤقت)
    const pm = mode === 'pin' ? await pmCheck(keys, th, hint) : null; const pms = pm && !pm.trusted ? pm.scope : undefined;
    if (pm?.on && pm.scope) after(() => pmAlert(pm.scope!).catch((e) => console.warn('[sec-pm]', e?.message)));
    if (pm?.pm) { const num = await passPending(keys.dev); return out(err(tr(SOURCE, 'err.pm') + (num ? ' ' + tr(SOURCE, 'login.devNum', { d: num }) : ''), 429, 'err.pm', { n: 0, d: num || '' })); }
    const gate = await loginTry(keys, th, hint, mode);
    const trust = gate.trust || null;
    if (!gate.ok) await pmRefund(pms); // د19: ما وصل الفحص (دور/انتظار/قفل) ← ما ينحسب على وضع الحماية
    // الموثوق يتجاوز تأخير الـ IP بس، ويبقى على قفل (المستخدم) وسقف فندقه
    const cap = gate.scope?.startsWith('t:') ? LOGIN.TENANT_HARD : LOGIN.GLOBAL_HARD;
    // د16 (م9-1): تنبيه واحد لمسؤولي الفنادق الحقيقيين لما يبدأ وضع الحماية (العداد العام تعدّى السقف). عدّاد الموثوق لكل فندق (t:) مثل قبل
    if (gate.scope === 'g' && gate.global === cap + 1) after(() => protectAlert(gate.global).catch((e) => console.warn('[sec-protect]', e?.message)));
    else if (gate.scope?.startsWith('t:') && (gate.global === LOGIN.GLOBAL_MAX + 1 || gate.global === cap + 1)) after(() => securityAlert(gate.global, gate.scope).catch((e) => console.warn('[sec-alert]', e?.message)));
    if (!gate.ok && gate.why === 'full') { // د18: الحد الأعلى للانتظار: رقم الجهاز يظهر، والمسؤول يعتمده أو يعطيه رمز مؤقت (بدون كابتشا ولا روابط)
      const w = waitMsg(gate.wait_s, 'full');
      if (process.env.TURNSTILE_SECRET_KEY && !(await turnstileOk(String(b.ts || ''), ip))) return out(err(w.msg, 429, w.code, { ...w.vars, d: '', ts: 1 })); // اختياري: مطفي لين ينحط مفتاح حقيقي
      const num = await passPending(keys.dev);
      return out(err(w.msg, 429, w.code, { ...w.vars, d: num || '' }));
    }
    if (!gate.ok) return out(werr(waitMsg(gate.wait_s, gate.why))); // د16: 'protect' = وضع الحماية (60 ثانية قبل التحقق، عدّ تنازلي). د15: 'ip' رسالة «الشبكة»
    if (gate.global > LOGIN.GLOBAL_MAX) await new Promise((r) => setTimeout(r, LOGIN.GLOBAL_DELAY_MS)); // هجوم موزّع: نبطّئ شوي
    let u: User | null = null;
    try {
      if (isCode) { const r = await pgPassCodeScoped(codeHmac(pin),selectedCompany); if (r&&r.tenant_id===selectedCompany) { const d0 = await read(init, r.tenant_id, ['users']); u = d0.users.find((x) => x.id === r.user_id && x.tenant_id === r.tenant_id && x.active) || null; } }
      else { u = PIN_RE.test(pin) ? await findByPin(pin,selectedCompany) : (burn(), null); }
      if (appr) { if (u && (u.id !== appr.user_id || u.tenant_id !== appr.tenant_id)) u = null; await passApprDone(appr.h, !!u); } // الجهاز المعتمد: رمز نفس المستخدم بس، 3 محاولات
    } catch (e) { if (e instanceof PepperError) { await loginOk(keys, gate, th, false, null).catch(() => {}); await pmRefund(pms).catch(() => {}); return out(err(OFF, 503, 'err.loginOff')); } throw e; }
    if (!u) {
      const f = await loginBad(keys, gate, th);
      if (f.kt && f.kf === LOGIN.KNOWN_IP_FAIL_HOUR) after(() => knownCapAlert(f.kt!, f.kf!).catch((e) => console.warn('[sec-kcap]', e?.message))); // د18 (م10-1): سقف الغلط لـ IP معروف ← تنبيه بالتطبيق // رمز غلط من جهاز موثوق يلغي ثقته (الحجز يضمن إن طلب واحد بس مر بها)
      if (f.lock_s > 0) return out(werr(waitMsg(f.lock_s)));
      return out(err(BAD_PIN, 401, 'err.badPin'));
    }
    const nu = u as User;
    await pmRefund(pms); // الرمز الصحيح ما ينحسب على وضع الحماية
    const mine = !!trust && trust.user_id === nu.id && trust.tenant_id === nu.tenant_id; // الثقة لنفس المستخدم بس
    // م5-2 + م6-1: النجاح يرجّع محاولته هو من عداد الغلط، ويفك حجز الثقة. وللجهاز غير الموثوق: حد نجاح لكل مستخدم أول، وبعده لكل فندق
    const okr = await loginOk(keys, gate, th, mine, nu);
    if (!okr.ok) { if (okr.why === 'user' && !isTestUser(nu)) after(() => capAlert(nu).catch((e) => console.warn('[sec-cap]', e?.message))); return out(werr(waitMsg(okr.wait_s || 60, okr.why === 'global' ? 'global' : undefined))); }
    // تنبيه الجهاز الجديد يعتمد على (المستخدم، الجهاز): ثقة مستخدم ثاني على نفس المتصفح ما تمنعه
    if (nu.role === 'admin' && !mine) after(() => newDeviceAlert(nu).catch((e) => console.warn('[sec-dev]', e?.message)));
    const res = withSession(j({ ok: true }), nu); const hs = hotelSign(nu.tenant_id, dev); res.cookies.set(HOTEL, hs || '', { ...cookieOpts, maxAge: hs ? 365 * 864e2 : 0 }); // د19 (م11-1): موقّع ومربوط بكوكي الجهاز
    if (isTestUser(nu)) { if (ttok) res.cookies.set(TRUST, '', { ...cookieOpts, maxAge: 0 }); } // حسابات الاختبار والتجريبية ما تاخذ ثقة أبدًا
    else if (!mine) { const tok = randomToken(32); if (await trustAdd(tok, keys.dh, nu, (req.headers.get('user-agent') || '').slice(0, 120))) res.cookies.set(TRUST, tok, { ...cookieOpts, maxAge: TRUST_DAYS * 864e2 }); }
    return out(res);
  }
  if (route === 'logout' && method === 'POST') {
    // الخروج يلغي الجلسة فعلًا (session_v يزيد، فالكوكي القديمة ما تنفع حتى لو انسرقت)
    const ck = req.cookies.get(COOKIE)?.value; const tn = sessionTenant(ck);
    if(tn)await revokeOperationalSession(ck);
    const signedOut=withSession(j({ ok: true }), null);
    if((req.headers.get('cookie')||'').includes('makth.')){
      const authResult=await (await import('@/src/saas/auth')).getAuth().api.signOut({headers:req.headers,asResponse:true});
      for(const cookie of authResult.headers.getSetCookie())signedOut.headers.append('set-cookie',cookie);
    }
    return signedOut;
  }

  if (route === 'tg/webhook' && method === 'POST') {
    if (!webhookOk(req.headers.get('x-telegram-bot-api-secret-token'))) return err('no', 403);
    const up = await body(req, 100000);
    if (up.callback_query) {
      const cq = up.callback_query; let answer = tr(SOURCE, 'tg.cb.notLinked');
      const tn = await lookupTenant('chat', String(cq.from?.id ?? ''));
      // حارس الإرسال: answerCallbackQuery هنا صار dry بعد (tgCall يرجّع send_mode dry لين TELEGRAM_SEND_MODE='live' بالضبط). مقصود، حكم القائد 8ada98b7
      if (tn) { await tx(init, (db: DB) => { answer = tgCallback(db, String(cq.from?.id ?? ''), String(cq.data || '')); }, tn); flush(tn); } after(() => tgCall('answerCallbackQuery', { callback_query_id: cq.id, text: answer }).then((r) => { if (!r.ok) console.warn('[tg] answer failed', r.description); }));
      return j({ ok: true, answer });
    }
    const msg = up.message; if (!msg?.text) return j({ ok: true });
    const chatId = String(msg.chat.id); const m = /^\/start\s+l_([A-Za-z0-9_-]{16,40})$/.exec(msg.text.trim());
    let reply = tr(SOURCE, 'tg.start');
    const ltn = m ? await lookupTenant('tg_links', sha('tglink', m[1])) : null;
    if (m && !ltn) reply = tr(SOURCE, 'tg.linkOld');
    if (m && ltn) {
      await tx(init, (db: DB) => {
        const l = db.tg_links.find((x) => safeEq(x.token_hash, sha('tglink', m[1])));
        if (!l || l.used_at || l.expires_at < Date.now()) { reply = tr(SOURCE, 'tg.linkOld'); return; }
        const u = db.users.find((x) => x.id === l.user_id && x.tenant_id === l.tenant_id && x.active && !isTestUser(x)); // ن7-1
        l.used_at = Date.now(); if (!u) { reply = tr(SOURCE, 'tg.na'); return; }
        for (const x of db.users) if (x.tg_chat_id === chatId && x.id !== u.id && x.tenant_id === u.tenant_id) x.tg_chat_id = null; // نفس الحساب ما يرتبط بأكثر من مستخدم
        u.tg_chat_id = chatId; reply = tr(u.lang && hasLang(u.lang) ? u.lang : SOURCE, 'tg.linked', { name: u.name });
      }, ltn);
    }
    // حارس الإرسال: هذا الرد على مرسل الويبهوك نفسه داخل نطاق الحارس (ش4 انلغى، ea3e9765)، فصار dry بعد لين TELEGRAM_SEND_MODE='live' بالضبط. مقصود
    after(() => tgCall('sendMessage', { chat_id: chatId, text: reply }).then((r) => { if (!r.ok) console.warn('[tg] reply failed', r.description); }));
    return j({ ok: true });
  }
  // محاكاة زر [استلمت] بدون تلقرام حقيقي (للاختبار، محمي بسر)
  if (route === 'test/tg-callback' && method === 'POST') {
    const s = process.env.TEST_SECRET; if (!s || !safeEq(req.headers.get('x-test-secret') || '', s)) return err('no', 403);
    const b = await body(req, 2000); let answer = tr(SOURCE, 'tg.cb.notLinked'); const chat = String(b.chat_id || '');
    // بالسر هذا: حسابات اختبار بس، وبمحادثة وهمية dry: بس (يتحقق في الخادم)
    if (!isDry(chat)) return err('حسابات الاختبار بس', 403);
    const tn = await lookupTenant('chat', chat);
    if (tn) { await tx(init, (db: DB) => { const u = db.users.find((x) => x.tg_chat_id === chat && x.active); if (!isTestUser(u)) { answer = 'حسابات الاختبار بس'; return NOOP; } answer = tgCallback(db, chat, String(b.data || '')); }, tn); flush(tn); }
    return j({ ok: true, answer });
  }
  if (route === 'cron' && method === 'GET') {
    if (!cronAuthOk(req.headers.get('authorization'))) return err('no', 401); // د19: 401 بدون السر (كان 403)
    const ts = await listTenants(); const clean = await jobCleanup(/vercel-cron/i.test(req.headers.get('user-agent') || '') ? 'vercel-cron' : 'cron').catch((e) => ({ error: String(e?.message || e) })); // ن10-1: تنظيف يومي + سجل
    let completed=0,skipped=0,failed=0;
    for (const tn of ts) { try{
      await tx(init, (db: DB) => { const a = ensureDefaults(db); return housekeeping(db) || a ? undefined : NOOP; }, tn); await deliver(init, tn);completed++;
    }catch(e){const failure=operationalError(e);
      if(failure&&['COMPANY_BLOCKED','SUBSCRIPTION_REQUIRED','COMPANY_NOT_PROVISIONED'].includes(failure.code))skipped++;
      else {failed++;console.error('[makth-operations] scheduled company job failed',tn,failure?.code||'operation_failed');}
    }}
    return NextResponse.json({ ok:failed===0, tenants:ts.length,completed,skipped,failed,clean },{status:failed?503:200,headers:{'cache-control':'no-store'}});
  }

  // أ1: جسر النزلاء — قسم عام قبل فحص الجلسة (مثل tg/webhook). مطفي افتراضيًا.
  if (route.startsWith('integrations/')) {
    return handleGuestIntegration(req, route, method);
  }

  /* ---------- بجلسة ---------- */
  const ck = req.cookies.get(COOKIE)?.value; const T0 = sessionTenant(ck);
  if (!T0) return withSession(err('سجّل دخولك', 401), null);
  if(companyScope(req.cookies.get(COMPANY_COOKIE)?.value)!==T0)return err('افتح رابط شركتك الصحيح ثم سجل الدخول.',401,'COMPANY_SCOPE_REQUIRED');
  // قراءة موجّهة: الشاشة والملفات والإدارة تحتاج الكل، الباقي يكفيه المستخدم والصلاحية (الكتابة نفسها داخل tx)
  const needAll = route === 'state' || route === 'reports/export' || route.startsWith('files/') || route.startsWith('admin/') || route === 'tg/setup';
  const db0 = await read(init, T0, needAll ? undefined : ['users', 'memberships', 'tenant_modules']);
  const me0 = userFromSession(db0, ck);
  if (!me0) return withSession(err('سجّل دخولك', 401), null);
  const T = me0.tenant_id;
  const expectedActor=T+':'+me0.id,requestActor=req.headers.get('x-makth-actor');
  if((requestActor&&requestActor!==expectedActor)||(method==='POST'&&requestActor!==expectedActor))return err('تغير حساب الجلسة. حدّث الصفحة قبل المتابعة.',409,'ACTOR_CHANGED');
  const context={companyId:T,userId:me0.id};
  if (!moduleOn(db0, T)) return err('خدمة الصيانة غير متاحة للشركة. تواصل مع مالك الشركة.',403,'COMPANY_MODULE_DISABLED');
  // فحص المواعيد الكسول (cron المجاني مرة باليوم): مرة بالدقيقة لكل tenant كحد أقصى، بعد الرد
  const hk = (g.__hkAt ||= {} as Record<string, number>);
  if (Date.now() - (hk[T] || 0) > 60000) { hk[T] = Date.now(); after(async () => { try { await tx(init, (db: DB) => { const a = ensureDefaults(db); const tn = db.tenants.find((x) => x.id === T) as any; const now = Date.now(); if (tn && now - (+tn.settings?.hk_at || 0) < 60000) return a ? undefined : NOOP; if (tn) tn.settings = { ...(tn.settings || {}), hk_at: now }; housekeeping(db); }, T); await deliver(init, T); } catch (e: any) { console.warn('[sla]', e?.message); } }); }

  if (route === 'state' && method === 'GET') return j({ context,...view(db0, me0), storage: storageMode(), telegram: { enabled: tgEnabled() && !isTestUser(me0), bot: tgUsername() }, canReset: devOnly() });

  const fm = /^files\/(att_[a-z0-9]+)$/.exec(route);
  if (fm && method === 'GET') {
    const a = db0.attachments.find((x) => x.id === fm[1] && x.tenant_id === T); if (!a) return err('غير موجود', 404);
    // الصلاحية: صاحب الرفع، أو له وصول للبلاغ المرتبط
    if (a.uploaded_by !== me0.id) { const v = view(db0, me0); const ok = v.tickets.some((t: any) => t.id === a.ref_id); if (!ok) return err('غير موجود', 404); }
    const f = await getFile(a.path, T, isTestUser(me0)); if (!f) return err('غير موجود', 404); // د19 (ن11-1)
    return new NextResponse(f as any, { headers: { 'content-type': a.content_type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" } });
  }
  if (method !== 'POST') return err('غير موجود', 404);
  const b = await body(req);
  const currentOperator=(db:DB)=>{
    const user=userFromSession(db,ck);if(!user)throw new ApiError('سجّل دخولك',401);
    if(route.startsWith('admin/')&&(user.role!=='admin'||hotelScope(db,user)!==null&&route!=='admin/outbox'))throw new ApiError('للمسؤول العام فقط',403);
    return user;
  };

  if (route === 'upload') {
    if (ipLimited(req, 'up', 60, 600000)) return err('محاولات كثيرة', 429);
    let f: { path: string; content_type: string; usage?: { tenant: number; all: number } };
    try { f = await putFile(T, b.image, isTestUser(me0)); if ((f as any).usage) { const us = (f as any).usage; after(() => fileAlert(T, us).catch((e) => console.warn('[files-alert]', e?.message))); } } catch (e: any) { // د18 (UX v11-1): سبب مفهوم بدل 500 عام
      if (e instanceof StoreDown) { console.warn('[upload] store down:', String(e.message).slice(0, 80)); return err('ما قدرنا نحفظ الصورة الحين. أرسل البلاغ بدون صورة، وأضفها بعدين.', 503, 'err.uploadOff'); }
      return err(String(e?.message || 'الصورة لازم تكون JPG أو PNG'), 400, 'err.image');
    }
    const id = rid('att');
    const kind = ['report', 'before', 'after', 'invoice'].includes(b.kind) ? b.kind : 'report';
    await tx(init, (db: DB) => { const user=currentOperator(db);db.attachments.push({ id, tenant_id: T, ref_id: null, kind, path: f.path, content_type: f.content_type, uploaded_by:user.id, at: Date.now() }); }, T, ['attachments','users']);
    return j({ id });
  }

  // كل الكتابات داخل معاملة بكتابة مشروطة
  const run = async (fn: (db: DB, u: User) => any) => {
    let res: any; const { doc } = await tx(init, (db: DB) => { const u=currentOperator(db); const d = ensureDefaults(db); res = fn(db, u); return res === NOOP && !d ? NOOP : undefined; }, T);
    flush(T); const u = doc.users.find((x) => x.id === me0.id)!; return { doc, u, res };
  };
  const full = (doc: DB, u: User, extra: any = {}) => j({ context,...extra, ...view(doc, u), storage: storageMode(), telegram: { enabled: tgEnabled() && !isTestUser(u), bot: tgUsername() }, canReset: devOnly() });

  // م3-5: tick يمر على حد محفوظ بالقاعدة (tenants.settings.hk_at): مرة بالدقيقة لكل tenant مهما كثرت الطلبات أو الـ instances
  if (route === 'tick') { const { doc, u } = await run((db) => { const tn = db.tenants.find((x) => x.id === T) as any; if (!tn) return NOOP; const now = Date.now(); if (now - (+tn.settings?.hk_at || 0) < 60000) return NOOP; tn.settings = { ...(tn.settings || {}), hk_at: now }; housekeeping(db); }); return full(doc, u); }
  if (route === 'notices/read') { const { doc, u } = await run((db, u) => { let ch = false; db.notifications.forEach((n) => { if (n.user_id === u.id && !n.read) { n.read = true; ch = true; } }); return ch ? undefined : NOOP; }); return full(doc, u); }
  if (route === 'tickets') { const { doc, u, res } = await run((db, u) => createOperationalTicket(db, u, b)); const tk: any = view(doc, u).tickets.find((t: any) => t.id === res.id); const tn = tk?.tech_id ? doc.users.find((x) => x.id === tk.tech_id && x.tenant_id === u.tenant_id)?.name : undefined; return full(doc, u, { ticket: tk ? { ...tk, ...(tn ? { tech_name: tn } : {}) } : tk }); } // د20 (v13-1): اسم الفني اللي انسند له مع الرد
  const ta = /^tickets\/(t_[a-z0-9]+)\/action$/.exec(route);
  if (ta) { const { doc, u } = await run((db, u) => operationalTicketAction(db,u,ta[1],b).changed?undefined:NOOP); return full(doc, u, { ticket: view(doc, u).tickets.find((t: any) => t.id === ta[1]) }); }

  if (route === 'tg/link') {
    if (!tgEnabled() || !tgUsername()) return err('تلقرام غير مفعّل'); if (isTestUser(me0)) return err('حساب اختبار: تلقرامه وهمي'); // ن7-1: نفس تعريف الدخول
    const tok = randomToken(16);
    await run((db, u) => { db.tg_links = db.tg_links.filter((l) => l.expires_at > Date.now() - 864e5); db.tg_links.push({ id: rid('tgl'), tenant_id: T, user_id: u.id, token_hash: sha('tglink', tok), expires_at: Date.now() + 10 * 60000 }); });
    return j({ url: `https://t.me/${tgUsername()}?start=l_${tok}` });
  }

  if (route === 'me/lang') {
    const l = String(b.lang || ''); if (!hasLang(l)) return err('القيم غير صحيحة');
    const { doc, u } = await run((db, u) => { if (u.lang === l && u.lang_ok) return NOOP; u.lang = l; u.lang_ok = true; }); return full(doc, u);
  }

  /* ---------- المسؤول ---------- */
  if (me0.role !== 'admin') return err('للمسؤول فقط', 403);
  // تصدير التقارير CSV (يفتح في Excel). لأي مسؤول، بنطاق فنادقه نفسها اللي يشوفها، وبنفس فلتر «بدون بلاغات الاختبار»
  if (route === 'reports/export') {
    // Excel حقيقي (.xlsx). format=csv يبقى للتوافق
    const d = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
    if (b.format === 'csv') { const { csv, rows } = exportCsv(db0, me0, { noTest: !!b.noTest }); return new NextResponse(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="sura_reports_${d}.csv"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-rows': String(rows) } }); }
    const lang = me0.lang && hasLang(me0.lang) ? me0.lang : SOURCE;
    const { buf, rows } = await exportXlsx(db0, me0, { noTest: !!b.noTest, lang });
    const fn = tr(lang, 'r.expFile') + '_' + d + '.xlsx';
    return new NextResponse(new Uint8Array(buf), { headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': `attachment; filename="sura_reports_${d}.xlsx"; filename*=UTF-8''${encodeURIComponent(fn)}`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-rows': String(rows) } });
  }
  // إعدادات الحساب والمستخدمين للمسؤول العام بس (نطاقه كل الفنادق). مسؤول الفندق يدير بلاغات فندقه بس، وما يقدر يرفع نفسه أو غيره
  const fullAdmin = hotelScope(db0, me0) === null;
  if (!fullAdmin && route !== 'admin/outbox') return err('للمسؤول العام فقط', 403);
  const targetId=String(b.user_id||b.item?.id||'');
  if(isSystemOperator(T,targetId)&&/^admin\/(users|pin|invite|device-approve|temp-code)$/.test(route))return err('حساب النظام محمي ولا يمكن استخدامه لدخول موظف.',403,'SYSTEM_ACCOUNT');
  await protectOwnerOperator(T,me0.id,route,b);
  // ملفات v1 العامة: نسخ احتياطي خاص متحقق منه، وبعده حذف العام فقط (للمسؤول العام الحقيقي، مو حساب اختبار، وبعبارة تأكيد)
  if (route === 'admin/legacy-backup') { if (isTestUser(me0)) return err('حساب اختبار', 403); return j(await legacyBackup({ offset: b.offset, limit: b.limit })); }
  if (route === 'admin/legacy-check') { if (isTestUser(me0)) return err('حساب اختبار', 403); return j(await legacyCheckPublic({ offset: b.offset, limit: b.limit })); }
  if (route === 'admin/legacy-delete-public') {
    if (isTestUser(me0)) return err('حساب اختبار', 403);
    if (b.confirm !== 'احذف النسخ العامة بعد التحقق من الاحتياط') return err('ناقص التأكيد');
    return j(await legacyDeletePublic(db0, T, { limit: b.limit }));
  }
  if (route === 'tg/setup') {
    if (isTestUser(me0)) return err('غير مسموح', 403);
    // حارس الإرسال: setWebhook وsetMyName وgetMyName تمر على tgCall، فترجع send_mode dry لين 'live'
    const r = await tgCall('setWebhook', { url: `${appUrl()}/api/tg/webhook`, secret_token: process.env.TELEGRAM_WEBHOOK_SECRET, allowed_updates: ['message', 'callback_query'] });
    // اسم البوت الظاهر في تلقرام: «مكث» (المعرّف @username يبقى زي ما هو)
    const n = await tgCall('setMyName', { name: 'مكث' }); const nm = await tgCall('getMyName', {});
    return j({ ok: !!r.ok, description: r.description, name_ok: !!n.ok, name: nm?.result?.name || null });
  }
  if (route === 'admin/tg-status') return j({ token: tgEnabled(), adminChat: !!adminChat(), send: tgSendMode() }); // حارس الإرسال: booleans بس ووضع الإرسال، بدون أي قيمة. جلسة مسؤول عام (يشتغل لأدمن المثال)
  if (route === 'admin/dbinfo') { const pep = { pin_pepper_ok: pepperOk(), hotel_key_ok: hotelKeyOk(), cron_secret_ok: (process.env.CRON_SECRET || '').length >= 16, pm_quiet_s: pmQuiet(), pm: await pmStatus().catch(() => null), cleanup_runs: await jobLast().catch(() => null), files: pgUrl() ? await pgFileUsage(T).catch(() => null) : null, test_tg_real: db0.users.filter((u) => u.tenant_id === T && isTestUser(u) && !!u.tg_chat_id && !isDry(u.tg_chat_id)).length }; /* د12 (أ): عدد حسابات الاختبار/المثال المربوطة بمحادثة حقيقية، قراءة بس */ if (!pgUrl()) return j({ storage: storageMode(), build: BUILD, ...pep }); return j({ storage: 'postgres', build: BUILD, ...pep, ...sideInfo(await pgInfo(T), db0, me0) }); } // pin_pepper_ok: الطول ≥ 32 بس، بدون أي قيمة
  // م5-3 (د11): مسارا users-backup وpin-hash-clear انشالوا بعد التصفير (النسخة مشفّرة في مجلد الأسرار)
  if (route === 'admin/outbox') {
    const rows = db0.outbox.filter((o) => o.tenant_id === T).filter((o) => (isTestUser(me0) ? isDry(o.chat_id) && !!(o as any).test : true)) /* د13 (C): جلسة الاختبار/التجريبي: صفوف الاختبار dry: بس */.slice(-120).reverse()
      .map((o) => ({ id: o.id, at: o.created_at, status: o.status, to: o.chat_id.startsWith('dry:') ? o.chat_id : (db0.users.find((u) => u.tg_chat_id === o.chat_id) ? 'user' : 'admin'), to_name: o.chat_id.startsWith('dry:') ? undefined : db0.users.find((u) => u.tg_chat_id === o.chat_id)?.name, body: plain(o.body), buttons: o.buttons, blocked: o.error?.startsWith('blocked') || undefined, error: o.error, event: o.event_key.split('>')[0] }));
    return j({ rows });
  }
  // «إصدار رمز» / «تغيير الرمز»: رمز جديد فريد، يظهر للمسؤول مرة وحدة. الرمز القديم يوقف وأجهزته تطلع. (admin/invite اسم قديم لنفس الشي)
  if (route === 'admin/pin' || route === 'admin/invite') {
    const target = db0.users.find((x) => x.id === b.user_id && x.tenant_id === T); if (!target || (isTestUser(me0) && !isTestUser(target))) return err('المستخدم غير موجود', 404);
    const np = await uniquePin(db0, T, async () => false); // The database and PIN namespace are scoped to this company.
    const { doc, u } = await run((db) => {
      const t = db.users.find((x) => x.id === target.id)!; db.invites.forEach((i) => { if (i.user_id === t.id) i.revoked = true; }); // روابط الدعوة القديمة توقف
      if (db.users.some((x) => x.id !== t.id && x.pin_hmac === np.h)) throw new ApiError('صار تعارض، جرّب مرة ثانية', 409);
      setPin(t, np.pin, np.h); t.session_v = (t.session_v || 1) + 1; // الأجهزة القديمة تطلع
      if (hasLang(String(b.lang || ''))) t.lang = b.lang;
    });
    await trustRevokeUser(T, target.id, null, 'pin_reissued'); // ح4-1: رمز جديد ← أجهزته الموثوقة تنلغي
    const res = full(doc, u, { issued: { pin: np.pin, name: target.name, url: new URL(await companyStaffPath(T),appUrl()).toString() } });
    return target.id === me0.id ? withSession(res, u) : res;
  }
  if (route === 'admin/users') {
    const it = b.item || {}; let saved = '', off = '';
    const { doc, u } = await run((db, u) => {
      const row = it.id ? db.users.find((x) => x.id === it.id && x.tenant_id === T) : null;
      if (row && isTestUser(row) !== isTestUser(u)) throw new ApiError('غير مسموح', 403);
      const name = String(it.name || '').trim(); if (!name) throw new ApiError('اكتب الاسم');
      const role = ['reporter', 'tech', 'admin'].includes(it.role) ? it.role : 'reporter';
      if (row && row.id === u.id && (role !== 'admin' || it.active === false)) throw new ApiError('ما تقدر تغيّر صلاحيتك أو توقف حسابك');
      if(it.hotels!==undefined&&(!Array.isArray(it.hotels)||it.hotels.some((h:any)=>h!==null&&!db.hotels.some(x=>x.id===h&&x.tenant_id===T))))throw new ApiError('اختر فنادق موجودة داخل الشركة فقط.',400);
      const hotels: (string | null)[] = Array.isArray(it.hotels) && it.hotels.length ? it.hotels : [null];
      let target = row;
      if (!target) { target = { id: rid('u'), tenant_id: T, name, title: '', role, session_v: 1, tg_chat_id: null, active: true, ...(u.test || isTestUser({ id: '', name, test: false }) ? { test: true } : {}) }; db.users.push(target); } // د13: اسم اختبار/(مثال) = test من أول ما ينضاف
      target.name = name; target.title = String(it.title || '').trim().slice(0, 60); target.role = role; if (it.lang === null || it.lang === '') target.lang = null; else if (hasLang(String(it.lang || ''))) target.lang = it.lang; if (typeof it.active === 'boolean') { if (!it.active && target.active) target.session_v++; target.active = it.active; }
      db.memberships = db.memberships.filter((m) => m.user_id !== target!.id);
      for (const h of hotels.includes(null) ? [null] : hotels) db.memberships.push({ id: rid('m'), tenant_id: T, user_id: target.id, hotel_id: h, role });
      saved = target.id; if (target.active === false) off = target.id;
    });
    if (off) await trustRevokeUser(T, off, null, 'deactivated');
    return full(doc, u, { saved });
  }
  // ح4-1: الأجهزة الموثوقة لمستخدم (للمسؤول العام): قائمة وإلغاء. نفس قسم الاختبار/الحقيقي بس
  if (route === 'admin/devices' || route === 'admin/devices/revoke') {
    const target = db0.users.find((x) => x.id === b.user_id && x.tenant_id === T); if (!target || isTestUser(me0) !== isTestUser(target)) return err('المستخدم غير موجود', 404);
    if (route === 'admin/devices/revoke') { const n = await trustRevokeUser(T, target.id, b.id ? String(b.id) : null, 'admin:' + me0.id); return j({ ok: true, revoked: n, devices: await trustList(T, target.id) }); }
    return j({ devices: await trustList(T, target.id) });
  }
  // ع3-2: حسابات الاختبار والتجريبية (مثال) ما تكتب إعدادات الحساب ولا الكتالوج (أوقات، تصعيد، مستلمين، أماكن، تصنيفات)
  if (/^admin\/(places|categories|settings|timing)$/.test(route) && isTestUser(me0)) return err('حساب اختبار أو تجريبي: ما يقدر يغيّر إعدادات الحساب', 403);
  const ac = /^admin\/(places|categories)$/.exec(route);
  if (ac) { let saved: any; const { doc, u } = await run((db, u) => { saved = adminCatalog(db, u, ac[1], b.item || {}); }); return full(doc, u, { saved }); }
  if (route === 'admin/settings') { // توافق مع الواجهة الحالية: يكتب في الأوقات (بالدقائق)
    const r = +b.remind_h, a = +b.autoclose_h; if (!(r >= 1 && r <= 240 && a >= 2 && a <= 720 && a > r)) return err('القيم غير صحيحة');
    const { doc, u } = await run((db) => { const t = db.tenants.find((x) => x.id === T)!; t.settings.maint_timing = { ...t.settings.maint_timing, remind_m: Math.round(r * 60), autoclose_m: Math.round(a * 60) }; }); return full(doc, u);
  }
  // د18 (ع11-1): بدائل المسؤول الحقيقي: (أ) اعتماد جهاز برقمه الظاهر على شاشته لمستخدم محدد، (ب) رمز مؤقت لمستخدم محدد (9 أرقام، مرة وحدة، 15 دقيقة)
  if (route === 'admin/device-approve' || route === 'admin/temp-code') {
    if (isTestUser(me0) || me0.role !== 'admin') return err('غير مسموح', 403);
    const target = db0.users.find((x) => x.id === b.user_id && x.tenant_id === T && x.active); if (!target || isTestUser(target) !== isTestUser(me0)) return err('المستخدم غير موجود', 404);
    const sc0 = db0.memberships.filter((m) => m.user_id === me0.id && m.tenant_id === T && m.hotel_id).map((m) => m.hotel_id); // مسؤول محصور بفندق: لموظفي فندقه بس
    if (sc0.length) return err('يديره المسؤول الأساسي', 403, 'err.ownerOnly'); // د19 (UX v12-2): للمسؤول الأساسي بس (الواجهة تعرض سطر مقفول لغيره)
    if (route === 'admin/device-approve') { const num = String(b.num || '').replace(/\D/g, ''); if (!/^\d{6}$/.test(num)) return err('رقم الجهاز 6 أرقام', 400, 'err.devNum'); const okA = await passApprove(num, T, target.id, me0.id); return okA ? j({ ok: true }) : err('ما لقينا جهاز بهالرقم (أو انتهى). خلّه يحاول يدخل مرة ثانية ويعطيك الرقم الجديد.', 404, 'err.devNotFound'); }
    for (let i = 0; i < 5; i++) { const code = newCode(); if (await passIssue(codeHmac(code), T, target.id, me0.id)) return j({ ok: true, code, minutes: 15, name: target.name }); } // يظهر للمسؤول مرة وحدة، وما ينحفظ ولا ينسجل نصًا
    return err('صار تعارض، جرّب مرة ثانية', 409);
  }
  if (route === 'admin/sec-tg') { // د17: تلقرام تنبيهات الأمان للقسم (افتراضيًا مقفل). مسؤول حقيقي كامل بس
    if (isTestUser(me0) || me0.role !== 'admin' || db0.memberships.some((m) => m.user_id === me0.id && m.tenant_id === T && m.hotel_id)) return err('غير مسموح', 403);
    const on = b.on === true; const { doc, u } = await run((db) => { const t = db.tenants.find((x) => x.id === T)!; t.settings = { ...(t.settings || {}), sec_tg: on } as any; }); return full(doc, u);
  }
  if (route === 'admin/timing') {
    // scope: base | hotel | cat. timing=null يرجّع الفندق/التصنيف مثل الافتراضي
    const scope = String(b.scope || ''); const v = validTiming(b.timing, scope === 'base'); if (v !== true) return err(v);
    const { doc, u } = await run((db) => setTiming(db, T, scope, b.id, b.timing)); return full(doc, u);
  }
  // تنظيف الجرس (بدون حذف): apply=false يرجّع الصفوف قبل التغيير عشان النسخة الاحتياطية، وapply=true يطبّق. للمسؤول العام الحقيقي بس
  if (route === 'admin/notices-cleanup') {
    if (isTestUser(me0)) return err('حساب اختبار', 403);
    let out: any = null; await run((db, u) => { out = noticesCleanup(db, T, u.id, !!b.apply); return b.apply && out.counts.rows ? undefined : NOOP; });
    return j(out);
  }
  // د19 (ن10-1): فحص التنظيف اليومي من الخادم: يبني هيدر السر داخل الخادم (ما يطلع بأي رد ولا سجل) ويمر بنفس فحص /api/cron، وبعدها التنظيف بس
  // (بدون SLA/تلقرام). للمسؤول، مرة كل 10 دقائق. يثبت إن CRON_SECRET موجود بالإنتاج وإن app_login_cleanup يشتغل فعلًا ويتسجل.
  if (route === 'admin/cron-selftest') {
    if (me0.role !== 'admin') return err('للمسؤول', 403);
    if (ipLimited(req, 'cst', 1, 600000)) return err('مرة كل 10 دقائق', 429);
    const s = process.env.CRON_SECRET || ''; const authOk = cronAuthOk(s ? `Bearer ${s}` : null); const noSecretRejected = !cronAuthOk(null) && !cronAuthOk('Bearer x');
    if (!authOk) return j({ ok: false, cron_secret_present: false, no_secret_rejected: noSecretRejected });
    const clean = await jobCleanup('selftest'); return j({ ok: true, cron_secret_present: true, no_secret_rejected: noSecretRejected, clean, runs: await jobLast() });
  }
  if (route === 'admin/blobs') {
    if (isTestUser(me0)) return err('حساب اختبار', 403); // د17 (UX v10-1): جلسة الاختبار ما تشوف ملفات البلاغات الحقيقية
    // قراءة فقط: قائمة ملفات الـ Blob اللي تحتاج تنظيف (ما نحذف شي)
    return j(await blobInventory(db0, T));
  }
  if (route === 'admin/reset') {
    if (!devOnly()) return err('للتطوير المحلي بس', 403);
    const { doc, u } = await run((db, u) => { db.maint_tickets = db.maint_tickets.filter((t) => !!t.test !== !!u.test); seedCatalog(db); });
    return full(doc, u);
  }
  void enqueue;
  return err('غير موجود', 404);
}

const wrap = async (req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) => {
  const { path } = await ctx.params;
  try { return await handle(req, path); }
  catch (e: any) { const blocked=operationalError(e);if(blocked)return err(blocked.message,blocked.status,blocked.code); if(e instanceof StoreDown)return err('قاعدة تشغيل الشركة غير متاحة. حاول لاحقًا.',503); if (e instanceof ApiError) return err(e.message, e.status); if (/الصورة/.test(e?.message)) return err(e.message, 400); console.error('[api] request failed',e?.name||'Error'); return err('صار خطأ، جرّب مرة ثانية', 500); }
};
export const GET = wrap; export const POST = wrap;
