import crypto from 'crypto';
import type { PlatformDB, User } from './types';

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error('AUTH_SECRET missing or too short'); // التشغيل يفشل بدل سر احتياطي
  return s;
}
const mac = (scope: string, v: string) => crypto.createHmac('sha256', secret()).update(scope + '\u0000' + v).digest();
export const safeEq = (a: string | Buffer, b: string | Buffer) => {
  const x = Buffer.isBuffer(a) ? a : Buffer.from(a); const y = Buffer.isBuffer(b) ? b : Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
export const COOKIE = 'sora_s';
export const SESSION_DAYS = 30; // الخروج يلغي الجلسة بزيادة session_v
export const COOKIE_MAX_AGE = SESSION_DAYS * 24 * 3600;
// الجلسة: tenant.uid.ver.exp.sig ، تنتهي وتنلغي بزيادة session_v
export function sessionToken(u: User) {
  const exp = Date.now() + COOKIE_MAX_AGE * 1000; const body = `${u.tenant_id}.${u.id}.${u.session_v}.${exp}`;
  return body + '.' + mac('session', body).toString('base64url');
}
function parseSession(tok?: string | null) {
  if (!tok) return null; const parts = tok.split('.'); if (parts.length !== 5) return null;
  const [tenant, uid, v, exp, sig] = parts; const body = `${tenant}.${uid}.${v}.${exp}`;
  if (!safeEq(mac('session', body).toString('base64url'), sig) || +exp < Date.now()) return null;
  return { tenant, uid, v };
}
// الـ tenant من الكوكي الموقّعة، قبل ما نقرا أي بيانات
export const sessionTenant = (tok?: string | null) => parseSession(tok)?.tenant || null;
export function userFromSession(db: PlatformDB, tok?: string | null): User | null {
  const p = parseSession(tok); if (!p) return null; const { tenant, uid, v } = p;
  const u = db.users.find((x) => x.id === uid && x.tenant_id === tenant && x.active);
  return u && String(u.session_v) === v ? u : null;
}
// الدفعة 12 (ن6-3): hashPin/checkPin (scrypt للنظام القديم) انشالوا. وحقل pin_hash انشال بالدفعة 20
export const sha = (scope: string, v: string) => crypto.createHash('sha256').update(scope + ':' + v).digest('hex');
export const randomToken = (bytes = 16) => crypto.randomBytes(bytes).toString('base64url');
export const newPin = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
export const rid = (p: string) => p + '_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
