import crypto from 'crypto';
import type { PlatformDB, User } from './types';
import { newPin, sha, safeEq } from './auth';
import { pgUrl, pgPmCheck, pgPmRefund, pgPmStatus, pgJobCleanup, pgJobLast, type PmCheck, pgLoginTry, pgLoginBad, pgLoginOk, pgPassPending, pgPassApprove, pgPassApprGet, pgPassApprDone, pgPassIssue, pgPassCode, pgLoginCleanup, pgTrustAdd, pgTrustRevoke, pgTrustList, pgTrustRevokeId, type LoginTry, type LoginOk } from './pg';
import { isTestUser } from './guard';
import { t as tr, SOURCE } from './i18n';

// الدخول بالرمز بس (الدفعة 6، طلب أبو عمر): المستخدم يكتب رمزه الشخصي وبس.
// - الرمز مربوط بحساب وفريد داخل الـ tenant (فهرس فريد على pin_hmac في القاعدة).
// - البصمة HMAC-SHA256 بمفتاح سري مستقل على الخادم (PIN_PEPPER، إلزامي ≥ 32 حرف، ومنفصل عن AUTH_SECRET)، فالبحث بالفهرس. ما فيه رمز نصي ولا يتسجل أبدًا.
// - الدفعة 20: مفتاح pin_hash (scrypt القديم) انشال من البيانات والكود. التحقق بالبصمة بس (مقارنة ثابتة الوقت).
export const PIN_RE = /^\d{6}$/;
// ع3-3: بدون PIN_PEPPER صالح نوقف الدخول بالرمز (fail closed) مع سطر واضح بسجل الخادم. ما فيه رجوع لـ AUTH_SECRET
export const PEPPER_MIN = 32;
export class PepperError extends Error {}
export const pepperOk = () => (process.env.PIN_PEPPER || '').length >= PEPPER_MIN;
let warned = false;
function pepper(): { key: Buffer; kid: string } {
  if (!pepperOk()) { if (!warned) { warned = true; console.error('[pin] PIN_PEPPER missing or shorter than 32 chars: PIN login and PIN issue are disabled (fail closed)'); } throw new PepperError('PIN_PEPPER'); }
  return { key: Buffer.from(process.env.PIN_PEPPER!), kid: 'p1' };
}
export const pinKid = () => pepper().kid;
export const pinHmac = (pin: string) => { const { key, kid } = pepper(); return kid + '_' + crypto.createHmac('sha256', key).update('pin\u0000' + pin).digest('hex'); };
// د18: الرمز المؤقت (9 أرقام) ينحفظ بصمة HMAC بمجال منفصل عن الرموز، وما ينحفظ ولا ينطبع نصًا
export const CODE_RE = /^\d{9}$/;
export const codeHmac = (code: string) => { const { key, kid } = pepper(); return 'tc:' + kid + '_' + crypto.createHmac('sha256', key).update('tcode\u0000' + code).digest('hex'); };
export const newCode = () => String(crypto.randomInt(0, 1e9)).padStart(9, '0');
const hmacOk = (u: Pick<User, 'pin_hmac'>) => !!u.pin_hmac && u.pin_hmac.startsWith(pinKid() + '_');
export const hasPin = (u: Pick<User, 'pin_hmac'>) => !!u.pin_hmac;
// الدفعة 12 (ن6-3)/الدفعة 20: النظام القديم (scrypt) انشال. بصمة بمفتاح قديم (kid مختلف) = يحتاج إعادة إصدار ('legacy')
export const pinScheme = (u: Pick<User, 'pin_hmac'>) => (!hasPin(u) ? null : hmacOk(u) ? 'hmac' : 'legacy');
export const burn = () => { try { pinHmac('000000'); } catch {} }; // نفس كلفة البصمة لما الرمز شكله غلط

// المستخدمين اللي يطابقهم الرمز داخل tenant (بالبصمة HMAC بس، الدفعة 12)
export function matchPin(db: PlatformDB, tenant: string, pin: string, h = pinHmac(pin)): User[] {
  return db.users.filter((u) => u.tenant_id === tenant && u.active && !!u.pin_hmac && safeEq(u.pin_hmac, h));
}
// رمز جديد فريد (ما يطابق أي مستخدم ثاني ولا أي بصمة مسجلة)
export async function uniquePin(db: PlatformDB, tenant: string, taken: (h: string) => Promise<boolean>) {
  for (let i = 0; i < 25; i++) {
    const pin = newPin(); const h = pinHmac(pin);
    if (db.users.some((u) => u.pin_hmac === h)) continue;
    if (await taken(h)) continue;
    return { pin, h };
  }
  throw new Error('pin space');
}
// الدفعة 10: الرمز الجديد بصمة HMAC بس. ما نكتب pin_hash (scrypt) أبدًا (القديم ينشال مع الرمز القديم لأنه ما عاد صالح)
export function setPin(u: User, pin: string, h: string) { u.pin_hmac = h; u.pin_set_at = Date.now(); }

// الحماية من التخمين (الدفعات 9 و10 و11)، بالقاعدة وبخطوة ذرّية قبل التحقق:
// - الجهاز (كوكي sora_d): 5 محاولات ← قفل كامل 15 دقيقة، وبعدها ساعة. للجهاز الموثوق القفل على مفتاح مربوط بالمستخدم ('tu:')، مو بالكوكي.
// - الـ IP: أول 5 محاولات حرة، وبعدها تأخير متصاعد بالثواني (5، 10، 20 … لين 10 دقايق) بدل قفل كامل، فشبكة الفندق ما تنقفل كلها.
// - الثقة (م5-1/ن5-2): توكن عشوائي من الخادم مربوط بالمستخدم وبكوكي الجهاز وقت الإصدار، وينحجز ذرّيًا بالقاعدة لطلب واحد بس.
//   الموثوق يتجاوز تأخير الـ IP بس، ورمز غلط منه يلغي ثقته.
// - السقوف (م5-2): 'g' للمحاولات غير الناجحة من أجهزة غير موثوقة (سقف 40 بكل 10 دقائق، تنبيه وتبطيء فوق 30)،
//   و'gs' صف منفصل للدخول الناجح بسقف أعلى بكثير (400)، و't:<tenant>' للأجهزة الموثوقة لفندقها (40).
// - النجاح يرجّع محاولته هو بس (−1، مو تصفير) من الجهاز والعداد والـ IP. ما يصفّر الأقفال.
// الدفعة 12 (م6-1): حد النجاح بعد التحقق، للأجهزة غير الموثوقة بس: لكل مستخدم أول (USER_OK_HOUR بكل ساعة)، وبعده لكل فندق (SUCCESS_HARD بكل 10 دقائق).
//   ليش 10 بالساعة للحقيقي: الدخول الناجح الأول من جهاز يصدر له ثقة، وبعدها دخوله من نفس الجهاز موثوق وما ينحسب. التحديث ما يسوي دخول (الجلسة باقية).
//   فبداية الدوام = دخول واحد لكل جهاز (حد الأجهزة الموثوقة 3)، وحتى لو مسح الكوكيز مرتين بالساعة يبقى تحت 10.
//   حسابات الاختبار/التجريبية ما تاخذ ثقة أبدًا (كل دخول لها ينحسب) وتنشارك بين المستشار والاختبارات، فحدها للمستخدم 30 بالساعة، وصف فندقها منفصل (TEST_SUCCESS_HARD) فما تعبّي صف الموظفين.
export const LOGIN = { PER_KEY: 5, LOCK1_MIN: 15, LOCK2_MIN: 60, IP_DELAY_S: 5, IP_DELAY_MAX_S: 600, GLOBAL_MAX: 30, GLOBAL_HARD: 40, SUCCESS_HARD: 400, TEST_SUCCESS_HARD: 100, USER_OK_HOUR: 10, TEST_USER_OK_HOUR: 30, TENANT_HARD: 40, GLOBAL_WIN_MIN: 10, GLOBAL_DELAY_MS: 2000, TRUST_MAX: 3, TRUST_RATE: 60, TRUST_DAYS: 90, PROTECT_WAIT_S: 60, NEW_RATE_S: 30, NEW_BURST: 20, MAX_WAIT_S: 600, KNOWN_IP_FAIL_HOUR: 20, ADMIN_OK_HOUR: 4, PM_HOUR: 10, PM_DAY: 30, PM_QUIET_S: 1800, CODE_LEN: 9, NET_FREE_HOUR: 20, NET_WAIT_MAX_S: 900, KNOWN_FAIL_HARD: 100, KNOWN_IP_DELAY_MAX_S: 60, KNOWN_IP_DAYS: 7, KNOWN_NEW_USER_DAY: 3, KNOWN_NEW_TENANT_DAY: 30 };
// v21-r2 (حكم_سقف_الدخول_ebdf363، ف1-ب): قيمة p_ulim اللي تعني «بلا حد نجاح للحساب» لحسابات العرض والاختبار بس (أكبر int4، فدالة القاعدة app_login_ok5 ما تحتاج تعديل ولا ترحيل).
//   الحساب الحقيقي يبقى على USER_OK_HOUR (10) والمسؤول الحقيقي على ADMIN_OK_HOUR (4). TEST_USER_OK_HOUR (30) باقي معرّف بس ما يُستخدم من v21-r2. العدّاد 'us:' يبقى يزيد للسجل
export const OK_NO_USER_CAP = 2147483647;
// الدفعة 16 (ع9-1 + م9-1، بدل الدفعة 14): ما فيه رفض «مزدحم». بوضع الحماية كل محاولة من IP جديد بجهاز غير موثوق تنتظر PROTECT_WAIT_S ثابتة قبل فحص الرمز.
//   IP «معروف» = دخول صحيح لحساب حقيقي انحسب على حده (جهاز غير موثوق) خلال KNOWN_IP_DAYS، بحد KNOWN_NEW_USER_DAY للحساب وKNOWN_NEW_TENANT_DAY للفندق باليوم.
//   غلطات المعروف لها عدّاد كلّي KNOWN_FAIL_HARD بكل 10 دقائق: فوقه يتبطّأ مثل الجديد (ما ينرفض). أقصى تأخير المعروف KNOWN_IP_DELAY_MAX_S (فوق العدّاد يرجع 600). الموثوق ما تغيّر
// د17 (ع10-1): نطاق الشبكة: IPv4 أول 3 أجزاء (/24)، وIPv6 أول 3 مجموعات (/48). يتخزّن كبصمة مثل الـ IP
export const netOf = (ip: string) => { const v4 = /^(\d+\.\d+\.\d+)\.\d+$/.exec(ip.replace(/^::ffff:/, '')); if (v4) return v4[1] + '.0/24'; if (ip.includes(':')) return ip.toLowerCase().split(':').slice(0, 3).join(':') + '::/48'; return ip; };
export const throttleKeys = (ip: string, dev: string) => ({ ip: 'ip:' + sha('ip', ip), net: 'nt:' + sha('net', netOf(ip)), dev: 'd:' + sha('dev', dev), dh: sha('trustdev', dev) });
type Keys = ReturnType<typeof throttleKeys>;
export type { LoginTry };
export const TRUST_RE = /^[A-Za-z0-9_-]{43}$/;
export const trustHash = (tok: string) => sha('trust', tok);
export const trustTok = (tok?: string | null) => (tok && TRUST_RE.test(tok) ? trustHash(tok) : null);
const g = globalThis as any; // احتياط بدون قاعدة (تطوير محلي بس): نفس المنطق بالذاكرة
const mem = (): Map<string, any> => (g.__loginThr ||= new Map());
const tmem = (): Map<string, any> => (g.__trust ||= new Map());
const kmem = (): Map<string, { at: number; tenants: Set<string> }> => (g.__knownIp16 ||= new Map()); // الـ IP المعروفة (احتياط الذاكرة)
const row = (k: string) => { let r = mem().get(k); if (!r) { r = { fails: 0, start: Date.now(), locks: 0, until: 0, at: 0 }; mem().set(k, r); } return r; };
const dec = (k: string) => { const r = mem().get(k); if (r) r.fails = Math.max(0, r.fails - 1); };
// د18: hint = فندق الجهاز (لو معروف من دخول سابق بنفس الجهاز) ← دلو لكل فندق والفحص على مستخدمي الفندق بس. mode: 'pin' عادي، 'code' رمز مؤقت، 'appr' جهاز معتمد
export async function loginTry(k: Keys, th: string | null, hint: string | null = null, mode: 'pin' | 'code' | 'appr' = 'pin'): Promise<LoginTry> {
  if (pgUrl()) return pgLoginTry(k.dev, k.ip, k.net, mode === 'pin' ? th : null, k.dh, LOGIN.PER_KEY, LOGIN.GLOBAL_HARD, LOGIN.TENANT_HARD, LOGIN.KNOWN_FAIL_HARD, LOGIN.PROTECT_WAIT_S, LOGIN.KNOWN_IP_DELAY_MAX_S, LOGIN.NEW_RATE_S, LOGIN.NEW_BURST, LOGIN.NET_FREE_HOUR, LOGIN.NET_WAIT_MAX_S, hint, LOGIN.MAX_WAIT_S, LOGIN.KNOWN_IP_FAIL_HOUR, mode);
  if (mode !== 'pin') th = null;
  const now = Date.now(); let tr: any = null;
  const t = th ? tmem().get(th) : null;
  if (t && t.dh === k.dh && !t.revoked_at && now - t.created_at < LOGIN.TRUST_DAYS * 864e5 && !(t.busy > now)) { t.busy = now + 30000; tr = { tenant_id: t.tenant_id, user_id: t.user_id }; }
  const free = () => { if (tr && t) t.busy = 0; };
  const dk = tr ? 'tu:' + sha('tu', tr.tenant_id + '|' + tr.user_id) : k.dev; const d = row(dk);
  if (!(d.until > now)) { if (now - d.start > 15 * 60000) { d.fails = 0; d.start = now; } d.fails++; if (d.fails > LOGIN.PER_KEY) { d.locks++; d.fails = 0; d.start = now; d.until = now + (d.locks === 1 ? LOGIN.LOCK1_MIN : LOGIN.LOCK2_MIN) * 60000; } }
  if (d.until > now) { free(); return { ok: false, why: 'dev', wait_s: Math.ceil((d.until - now) / 1000), global: 0 }; }
  let i: any = null; let known = false; let kc = false; let kn = 0; let slow = false; let prot = false; let nb = false; let kt: string | null = null; let kcap = false; let gkr: string | null = null;
  if (!tr) {
    const ke = kmem().get(k.ip); known = mode === 'pin' && !!ke && now - ke.at < LOGIN.KNOWN_IP_DAYS * 864e5; if (known) kt = [...ke!.tenants][0] || null;
    if (known) { const f = mem().get('kf:' + k.ip); if (f && now - f.start < 3600e3 && f.fails >= LOGIN.KNOWN_IP_FAIL_HOUR) { known = false; kcap = true; } } const gkk = 'gk:' + kt;
    const g0 = mem().get('g'); const gp0 = mem().get('gp'); const hotg = !!g0 && now - g0.start <= LOGIN.GLOBAL_WIN_MIN * 60000 && g0.fails >= LOGIN.GLOBAL_HARD; const hotp = hotg || (!!gp0 && gp0.until > now);
    i = row(k.ip); if (i.until > now) { d.fails--; return { ok: false, why: 'ip', wait_s: Math.ceil((i.until - now) / 1000), global: 0 }; } if (now - i.at > 3600e3) i.fails = 0; i.fails++; i.at = now;
    if (mode !== 'pin') { const gt = row('gt'); if (now - gt.start > 600e3) { gt.fails = 0; gt.start = now; } gt.fails++; if (gt.fails > LOGIN.GLOBAL_HARD) { d.fails--; i.fails--; gt.fails--; return { ok: false, why: 'protect', wait_s: Math.max(1, Math.ceil((gt.start + 600e3 - now) / 1000)), global: 0 }; } }
    else {
    if (known) { gkr = gkk; const gr = row(gkk); if (now - gr.start > LOGIN.GLOBAL_WIN_MIN * 60000) { gr.fails = 0; gr.start = now; } gr.fails++; kn = gr.fails; kc = true; if (kn > LOGIN.KNOWN_FAIL_HARD) { known = false; slow = true; } } // ع9-1 (4)
    if (!known) { // ع10-1 (احتياط الذاكرة، نفس try7): نطاق /24 + سقف كلّي (دلو رموز) يبطّئ وما يرفض، 60 ← 120 ← 300
      nb = true; const refund = () => { d.fails--; i.fails--; if (kc) dec(gkk); }; const bk = hint ? 'gb:' + hint : 'gb'; const gpk = hint ? 'gp:' + hint : 'gp'; const gpa = mem().get(gpk); const hotp2 = (!hint && hotg) || (!!gpa && gpa.until > now); const hotg2 = !hint && hotg;
      const nt = row(k.net); if (nt.until > now) { refund(); return { ok: false, why: 'new', wait_s: Math.max(1, Math.ceil((nt.until - now) / 1000)), global: 0 }; }
      const I = LOGIN.NEW_RATE_S * 1000; const q = mem().get('n:' + k.ip);
      if (q && q.fails === 0 && q.until > now) { refund(); return { ok: false, why: q.until - now <= 300e3 ? 'protect' : 'queue', wait_s: Math.max(1, Math.ceil((q.until - now) / 1000)), global: 0 }; }
      if (q && q.fails === 0 && now - q.until < 600e3) { q.fails = 1; prot = true; }
      else {
        const b = row(bk); const tat = Math.max(b.until || 0, now);
        const room = tat + I - now <= I * LOGIN.NEW_BURST;
        if (!hotp2 && !slow && room) b.until = tat + I;
        else {
          const gp = row(gpk); let lvl: number;
          if (hotg2 || slow || !room) { if (!(gp.until >= now)) lvl = 1; else if (now - gp.start > 600e3) lvl = Math.min(gp.fails + 1, 3); else lvl = gp.fails || 1; if (lvl !== gp.fails || !(gp.until >= now)) gp.start = now; gp.fails = lvl; gp.until = now + 600e3; } else lvl = gp.fails || 1;
          const slot = Math.max(tat + I - I * LOGIN.NEW_BURST, now + LOGIN.PROTECT_WAIT_S * [1, 2, 5][lvl - 1] * 1000);
          if (slot - now > LOGIN.MAX_WAIT_S * 1000) { refund(); return { ok: false, why: 'full', wait_s: LOGIN.MAX_WAIT_S, global: 0 }; } // د18: حد أعلى صلب
          b.until = tat + I;
          mem().set('n:' + k.ip, { fails: 0, start: now, locks: 0, until: slot, at: now }); refund();
          return { ok: false, why: slot - now <= 300e3 ? 'protect' : 'queue', wait_s: Math.max(1, Math.ceil((slot - now) / 1000)), global: 0 };
        }
      }
      if (now - nt.start > 3600e3) { nt.fails = 0; nt.start = now; } nt.fails++; if (nt.fails > LOGIN.NET_FREE_HOUR) nt.until = now + Math.min(15 * 2 ** Math.min(nt.fails - LOGIN.NET_FREE_HOUR - 1, 12), LOGIN.NET_WAIT_MAX_S) * 1000;
    }
    }
  }
  const sk = tr ? 't:' + tr.tenant_id : 'g'; const cap = tr ? LOGIN.TENANT_HARD : LOGIN.GLOBAL_HARD;
  const gl = row(sk); if (now - gl.start > LOGIN.GLOBAL_WIN_MIN * 60000) { gl.fails = 0; gl.start = now; } gl.fails++;
  // م7-1: فوق السقف ما نرفض أحد. كل IP ياخذ تأخير من أول محاولة والنجاح يفكه، فاللي عليه غلط بس يتأخر
  const hot = gl.fails > cap; const fr = hot ? 0 : LOGIN.PER_KEY; // وضع الحماية: تأخير من أول محاولة، والنجاح يفكه
  const prot2 = hot || (!!mem().get('gp') && mem().get('gp').until > now);
  if (i && i.fails > fr) i.until = now + Math.min(LOGIN.IP_DELAY_S * 2 ** (i.fails - fr - 1), known ? LOGIN.KNOWN_IP_DELAY_MAX_S : LOGIN.IP_DELAY_MAX_S) * 1000; // د18: المعروف أقصاه 60 ث دايمًا
  return { ok: true, wait_s: 0, global: gl.fails, hot: prot2, scope: sk, dk, trust: tr, new: !tr && !known, known, kc, kn, slow, protect: prot, nb, kt, gkk: gkr, kcap, bk: nb ? (hint ? 'gb:' + hint : 'gb') : null };
}
// رمز غلط: يلغي الثقة المحجوزة (لو فيه)، وبعدها يقفل الجهاز/المستخدم لو خلّص محاولاته
export async function loginBad(k: Keys, r: LoginTry, th: string | null): Promise<{ lock_s: number; kf?: number; kt?: string }> {
  const tth = r.trust ? th : null; const dk = r.dk || k.dev; const kt = r.kc && r.kt ? r.kt : null; // د18: غلط من IP معروف ينحسب على سقفه (kf:)
  if (pgUrl()) return pgLoginBad(dk, tth, LOGIN.PER_KEY, kt ? k.ip : null, kt);
  let kf: number | undefined; if (kt) { const f = row('kf:' + k.ip); if (Date.now() - f.start > 3600e3) { f.fails = 0; f.start = Date.now(); } kf = ++f.fails; }
  if (tth) { const t = tmem().get(tth); if (t && !t.revoked_at) { t.revoked_at = Date.now(); t.revoked_why = 'bad_pin'; t.busy = 0; } }
  const now = Date.now(); const d = row(dk); const kx = kt ? { kf, kt } : {}; if (d.fails < LOGIN.PER_KEY || d.until > now) return { lock_s: 0, ...kx };
  d.locks++; d.fails = 0; d.start = now; d.until = now + (d.locks === 1 ? LOGIN.LOCK1_MIN : LOGIN.LOCK2_MIN) * 60000; return { lock_s: Math.ceil((d.until - now) / 1000), ...kx };
}
export async function loginOk(k: Keys, r: LoginTry, th: string | null, mine: boolean, u?: Pick<User, 'id' | 'tenant_id' | 'name' | 'test' | 'role'> | null): Promise<LoginOk> {
  const tth = r.trust ? th : null; const dk = r.dk || k.dev; const scope = r.scope || 'g';
  // v21-r2 (حكم_سقف_الدخول_ebdf363 ف1-ب، قرار غوجي 07:12): حد الدخول الصحيح للحساب ('us:') ينشال لحسابات العرض والاختبار بس (كان 30/ساعة، وكل دخول لها ينحسب لأنها ما تاخذ ثقة).
  //   الموظف الحقيقي يبقى 10 والمسؤول الحقيقي 4 من أجهزة غير موثوقة، فرفض why:'user' وتنبيه «الرمز ممكن مسرّب» (capAlert في route.ts) يبقون شغالين للحسابات الحقيقية ويوقفون للعرض والاختبار بس.
  //   التصنيف من السيرفر بس: isTestUser على u المحمّل من القاعدة (DEMO_IDS / اسم فيه «(مثال)» / test)، وممنوع أي قراءة من جسم الطلب أو الهيدر أو الكوكي. حدود الغلط وPM_HOUR/PM_DAY وgs/gst ما تغيّرت.
  const test = !!u && isTestUser(u); const ulim = test ? OK_NO_USER_CAP : u?.role === 'admin' ? LOGIN.ADMIN_OK_HOUR : LOGIN.USER_OK_HOUR; const shard = test ? LOGIN.TEST_SUCCESS_HARD : LOGIN.SUCCESS_HARD;
  // د18: حد أشد للمسؤول (نجاحات بالساعة) + تنبيه الجهاز غير الموثوق (newDeviceAlert) موجود
  if (pgUrl()) return u ? pgLoginOk(dk, k.ip, k.net, scope, tth, mine, LOGIN.PER_KEY, u.tenant_id, u.id, test, ulim, shard, r.kc ? r.gkk || null : null, LOGIN.KNOWN_NEW_USER_DAY, LOGIN.KNOWN_NEW_TENANT_DAY, !!r.nb, r.nb ? r.bk || null : null, LOGIN.NEW_RATE_S) : pgLoginOk(dk, k.ip, k.net, scope, tth, mine, LOGIN.PER_KEY, '', '', false, 0, 0, null, 0, 0, false);
  dec(dk); dec(scope); if (r.kc && u && r.gkk) dec(r.gkk); if (r.nb && u) { dec(k.net); const bk = r.bk && mem().get(r.bk); if (bk && bk.until > Date.now()) { bk.until = Math.max(Date.now(), bk.until - LOGIN.NEW_RATE_S * 1000); bk.fails = Math.max(0, bk.fails - 1); } } // د18: الدخول الصحيح يرجّع رمز الدلو
  // ع9-1: المعروف يتسجل بعد نجاح بنطاق 'g' انحسب على 'us:' لحساب حقيقي، بحد للحساب وللفندق باليوم
  const known = (res: LoginOk): LoginOk => {
    if (!res.ok || !u || test || scope !== 'g') return res;
    mem().delete('n:' + k.ip); const now = Date.now(); const e = kmem().get(k.ip);
    if (e && e.tenants.has(u.tenant_id) && now - e.at < LOGIN.KNOWN_IP_DAYS * 864e5) { e.at = now; return { ...res, known: 'refresh' }; }
    const day = (key: string) => { const x = row(key); if (now - x.start > 864e5) { x.fails = 0; x.start = now; } return x; };
    const ku = day('ku:' + u.tenant_id + '|' + u.id); const kt = day('kt:' + u.tenant_id);
    if (ku.fails >= LOGIN.KNOWN_NEW_USER_DAY || kt.fails >= LOGIN.KNOWN_NEW_TENANT_DAY) return { ...res, known: 'limit' };
    ku.fails++; kt.fails++; const ne = e && now - e.at < LOGIN.KNOWN_IP_DAYS * 864e5 ? e : { at: now, tenants: new Set<string>() }; ne.at = now; ne.tenants.add(u.tenant_id); kmem().set(k.ip, ne); return { ...res, known: 'new' };
  };
  if (tth) { const t = tmem().get(tth); if (t) { t.busy = 0; if (mine) t.last_used_at = Date.now(); } }
  if (scope !== 'g' || !u) return known({ ok: true });
  const i = row(k.ip); i.fails = Math.max(0, i.fails - 1); if (i.fails <= LOGIN.PER_KEY) i.until = 0;
  const now = Date.now(); const ur = row('us:' + u.tenant_id + '|' + u.id); if (now - ur.start > 3600e3) { ur.fails = 0; ur.start = now; }
  if (ur.fails >= ulim) return { ok: false, why: 'user', wait_s: Math.ceil((ur.start + 3600e3 - now) / 1000) };
  const sr = row((test ? 'gst:' : 'gs:') + u.tenant_id); if (now - sr.start > 600e3) { sr.fails = 0; sr.start = now; }
  if (sr.fails >= shard) return { ok: false, why: 'global', wait_s: Math.ceil((sr.start + 600e3 - now) / 1000) };
  ur.fails++; sr.fails++; return known({ ok: true });
}
// إصدار ثقة جديدة مربوطة بالمستخدم وبكوكي الجهاز (dh). false لو صنع الثقة تجاوز حده بالفندق
export async function trustAdd(tok: string, dh: string, u: Pick<User, 'id' | 'tenant_id'>, ua: string): Promise<boolean> {
  const h = trustHash(tok);
  if (pgUrl()) return pgTrustAdd(h, dh, u.tenant_id, u.id, ua, LOGIN.TRUST_MAX, LOGIN.TRUST_RATE);
  const now = Date.now();
  if ([...tmem().values()].filter((r) => r.tenant_id === u.tenant_id && now - r.created_at < 600e3).length >= LOGIN.TRUST_RATE) return false;
  tmem().set(h, { id: 'dt_' + h.slice(0, 16), dh, tenant_id: u.tenant_id, user_id: u.id, ua: ua.slice(0, 120), created_at: now, last_used_at: null, revoked_at: null, busy: 0 });
  const live = [...tmem().values()].filter((r) => r.user_id === u.id && r.tenant_id === u.tenant_id && !r.revoked_at).sort((a, b) => b.created_at - a.created_at);
  for (const r of live.slice(LOGIN.TRUST_MAX)) { r.revoked_at = now; r.revoked_why = 'evicted'; }
  return true;
}
export async function trustRevoke(tok: string, why: string) { const h = trustHash(tok); if (pgUrl()) return pgTrustRevoke(h, why); const r = tmem().get(h); if (r && !r.revoked_at) { r.revoked_at = Date.now(); r.revoked_why = why; } }
export async function trustList(tenant: string, user: string): Promise<any[]> {
  if (pgUrl()) return pgTrustList(tenant, user);
  return [...tmem().values()].filter((r) => r.tenant_id === tenant && r.user_id === user && !r.revoked_at).sort((a, b) => b.created_at - a.created_at).map(({ id, ua, created_at, last_used_at }) => ({ id, ua, created_at, last_used_at }));
}
export async function trustRevokeUser(tenant: string, user: string, id: string | null, why: string): Promise<number> {
  if (pgUrl()) return pgTrustRevokeId(tenant, user, id, why);
  let n = 0; for (const r of tmem().values()) if (r.tenant_id === tenant && r.user_id === user && !r.revoked_at && (!id || r.id === id)) { r.revoked_at = Date.now(); r.revoked_why = why; n++; } return n;
}
// رسالة الانتظار: بالثواني لو أقل من دقيقة، وإلا بالدقايق، ومع مين يكلم. نرجّع رمز (code) تترجمه الواجهة، والنص العربي احتياط
export function waitMsg(s: number, why?: string): { msg: string; code: string; vars: { n: number } } {
  // الدفعة 13: النص العربي من القاموس بصيغ الجمع (دقيقة / دقيقتين / 3–10 دقائق / 11+ دقيقة)
  const m = (code: string, n: number) => ({ msg: tr(SOURCE, code, { n }), code, vars: { n } });
  if (why === 'global') return m('err.busy', Math.max(1, Math.ceil(s / 60)));
  if (why === 'full') return m('err.full', Math.ceil(s / 60)); // د18: الحد الأعلى للانتظار (10 دقائق) + بدائل المسؤول
  if (why === 'queue') return s < 60 ? m('err.queueS', Math.max(1, s)) : m('err.queueM', Math.ceil(s / 60)); // د17 (ع10-1): دور بالدلو الكلّي/النطاق، عدّ تنازلي (7 لغات)
  if (why === 'protect') return m('err.protect', Math.max(1, s)); // د16 (م9-1): وضع الحماية، انتظار ثابت قبل التحقق بعدّ تنازلي (7 لغات)
  // الدفعة 15 (v9-2): انتظار الـ IP (أو IP جديد بوضع الحماية) على الشبكة/الاتصال مو على الشخص، فالرسالة تقول كذا (7 لغات)
  if (why === 'ip' || why === 'new') return s < 60 ? m('err.netS', Math.max(1, s)) : m('err.netM', Math.ceil(s / 60));
  if (s < 60) return m('err.waitS', Math.max(1, s));
  return m('err.waitM', Math.ceil(s / 60));
}

// د18 (ع11-1، أمر 9:09): بدائل المسؤول بعد الحد الأعلى للانتظار. بدون روابط وبدون كابتشا. (احتياط الذاكرة للتطوير المحلي بدون قاعدة)
const pmem = (): Map<string, any> => (g.__pass18 ||= new Map());
const P_TTL = 15 * 60000;
export async function passPending(devKey: string): Promise<string | null> {
  if (pgUrl()) return pgPassPending(devKey);
  const now = Date.now(); for (const [h, r] of pmem()) if (r.dev === devKey && (r.kind === 'pend' || r.kind === 'appr') && !r.used && r.exp > now) return h.slice(3);
  for (let i = 0; i < 20; i++) { const num = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); const h = 'pd:' + num; const o = pmem().get(h); if (!o || o.exp <= now) { pmem().set(h, { kind: 'pend', dev: devKey, exp: now + P_TTL, tries: 0 }); return num; } }
  return null;
}
export async function passApprove(num: string, tenant: string, user: string, by: string): Promise<boolean> {
  if (pgUrl()) return pgPassApprove(num, tenant, user, by);
  const r = pmem().get('pd:' + num); if (!r || r.kind !== 'pend' || r.used || r.exp <= Date.now()) return false;
  Object.assign(r, { kind: 'appr', tenant_id: tenant, user_id: user, by, tries: 0, exp: Date.now() + P_TTL }); return true;
}
export async function passApprGet(devKey: string): Promise<{ h: string; tenant_id: string; user_id: string } | null> {
  if (pgUrl()) return pgPassApprGet(devKey);
  for (const [h, r] of pmem()) if (r.dev === devKey && r.kind === 'appr' && !r.used && r.exp > Date.now() && r.tries < 3) return { h, tenant_id: r.tenant_id, user_id: r.user_id };
  return null;
}
export async function passApprDone(h: string, ok: boolean) {
  if (pgUrl()) return pgPassApprDone(h, ok);
  const r = pmem().get(h); if (!r) return null; if (!ok) r.tries++; if (ok || r.tries >= 3) r.used = Date.now(); return null;
}
export async function passIssue(h: string, tenant: string, user: string, by: string): Promise<boolean> {
  if (pgUrl()) return pgPassIssue(h, tenant, user, by);
  for (const r of pmem().values()) if (r.kind === 'code' && r.tenant_id === tenant && r.user_id === user && !r.used) r.used = Date.now();
  if (pmem().has(h)) return false; pmem().set(h, { kind: 'code', tenant_id: tenant, user_id: user, by, exp: Date.now() + P_TTL, tries: 0 }); return true;
}
export async function passCode(h: string): Promise<{ tenant_id: string; user_id: string } | null> {
  if (pgUrl()) return pgPassCode(h);
  const r = pmem().get(h); if (!r || r.kind !== 'code' || r.used || r.exp <= Date.now()) return null; r.used = Date.now(); return { tenant_id: r.tenant_id, user_id: r.user_id };
}
// ن10-1 (د18): تنظيف يومي من الـ cron
export async function loginCleanup(): Promise<{ known_ip: number; pass: number }> {
  if (pgUrl()) return pgLoginCleanup();
  const now = Date.now(); let a = 0, b = 0;
  for (const [k, e] of kmem()) if (now - e.at > LOGIN.KNOWN_IP_DAYS * 864e5) { kmem().delete(k); a++; }
  for (const [h, r] of pmem()) if (r.exp < now - 864e5) { pmem().delete(h); b++; }
  return { known_ip: a, pass: b };
}

// ===== د19 =====
// م11-1: كوكي فندق الجهاز (sora_h) موقّع HMAC بمفتاح مستقل (SORA_HOTEL_KEY، ≥ 32 حرف، مو PIN_PEPPER) ومربوط بكوكي الجهاز (sora_d).
//  الصيغة: <فندق>.<توقيع>. أي كوكي بدون توقيع، أو توقيعه غلط، أو لجهاز ثاني، أو بدون مفتاح بالبيئة ← كأنه ما فيه فندق (الدلو المشترك). ما يفتح دلو فندق أبدًا.
export const HOTEL_KEY_MIN = 32;
export const hotelKeyOk = () => (process.env.SORA_HOTEL_KEY || '').length >= HOTEL_KEY_MIN;
const hotelSig = (tenant: string, dev: string) => crypto.createHmac('sha256', Buffer.from(process.env.SORA_HOTEL_KEY!)).update('sora_h\u0000' + tenant + '\u0000' + dev).digest('base64url');
export function hotelSign(tenant: string, dev: string): string | null { if (!hotelKeyOk() || !/^[a-z0-9_-]{1,40}$/i.test(tenant) || !dev) return null; return tenant + '.' + hotelSig(tenant, dev); }
export function hotelVerify(v: string, dev: string): string | null {
  if (!hotelKeyOk() || !v || !dev || v.length > 100) return null;
  const m = /^([a-z0-9_-]{1,40})\.([A-Za-z0-9_-]{43})$/i.exec(v); if (!m) return null;
  return safeEq(m[2], hotelSig(m[1], dev)) ? m[1] : null;
}
// قرار 49.6% (أمر 10:24): وضع الحماية لكل نطاق (فندق 'h:<فندق>' أو المشترك 's'). خلاله الجهاز الجديد/غير الموثوق ما يفحص رمز إطلاقًا:
//  يدخل بس باعتماد المسؤول لرقم جهازه أو برمز مؤقت. التشغيل تلقائي (PM_HOUR بالساعة أو PM_DAY باليوم)، والخروج بعد PM_QUIET_S بدون أي محاولة
//  وتحت الحدّين. العدّ يستمر خلال الحماية. التفاصيل في schema.sql (app_pm_check). خارج وضع الحماية ما تغيّر شي.
// للاختبار المحلي بس (مو بالإنتاج): مدة الهدوء تتقصّر بمتغير عشان اختبار الوقت الحقيقي
export const pmQuiet = () => (process.env.VERCEL ? LOGIN.PM_QUIET_S : Math.max(1, Number(process.env.SORA_TEST_PM_QUIET_S) || LOGIN.PM_QUIET_S));
const pmmem = (): Map<string, any> => (g.__pm19 ||= new Map());
export async function pmCheck(k: Keys, th: string | null, hint: string | null): Promise<PmCheck> {
  if (!process.env.VERCEL && process.env.SORA_TEST_PM_OFF === '1') return { pm: false }; // اختبار محلي بس: مجموعات الاختبار القديمة (قبل د19) تختبر الطبقات تحت وضع الحماية. بالإنتاج ما ينطفي
  if (pgUrl()) return pgPmCheck(th, k.dh, hint, k.ip, LOGIN.PM_HOUR, LOGIN.PM_DAY, pmQuiet());
  const now = Date.now(); const t = th ? tmem().get(th) : null;
  if (t && t.dh === k.dh && !t.revoked_at && now - t.created_at < LOGIN.TRUST_DAYS * 864e5) return { pm: false, trusted: true };
  const s = hint ? 'h:' + hint : (() => { const e = kmem().get(k.ip); const tn = e && now - e.at < LOGIN.KNOWN_IP_DAYS * 864e5 ? [...e.tenants][0] : null; return tn ? 'h:' + tn : 's'; })();
  let r = pmmem().get(s); if (!r) { r = { h: 0, hs: now, d: 0, ds: now, until: 0, blocked: 0, since: 0 }; pmmem().set(s, r); }
  if (now - r.hs >= 3600e3) { r.h = 0; r.hs = now; } if (now - r.ds >= 864e5) { r.d = 0; r.ds = now; }
  const was = r.until > now; const act = was || r.h >= LOGIN.PM_HOUR || r.d >= LOGIN.PM_DAY; r.h++; r.d++;
  if (act) { if (!was) { r.blocked = 0; r.since = now; } r.blocked++; r.until = now + pmQuiet() * 1000; return { pm: true, scope: s, on: !was, blocked: r.blocked, since: new Date(r.since).toISOString(), h: r.h, d: r.d }; }
  return { pm: false, scope: s, h: r.h, d: r.d };
}
export async function pmRefund(scope?: string) { if (!scope) return; if (pgUrl()) return pgPmRefund(scope); const r = pmmem().get(scope); if (r) { r.h = Math.max(0, r.h - 1); r.d = Math.max(0, r.d - 1); } }
export async function pmStatus(): Promise<any[]> {
  if (pgUrl()) return pgPmStatus(LOGIN.PM_HOUR, LOGIN.PM_DAY);
  const now = Date.now(); return [...pmmem().entries()].map(([s, r]) => ({ scope: s, on: r.until > now || r.h >= LOGIN.PM_HOUR || r.d >= LOGIN.PM_DAY, blocked: r.until > now ? r.blocked : 0, h: r.h, d: r.d }));
}
// ن10-1: التنظيف + سجله (المصدر بس، بدون أي سر)
export async function jobCleanup(src: string): Promise<any> { if (pgUrl()) return pgJobCleanup(src); const r = await loginCleanup(); (g.__jobs19 ||= []).unshift({ src, at: new Date().toISOString(), result: r }); return r; }
export async function jobLast(): Promise<any[]> { return pgUrl() ? pgJobLast() : (g.__jobs19 || []).slice(0, 5); }
