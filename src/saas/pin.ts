import { createHmac, randomInt } from 'node:crypto';
import type { PoolClient } from 'pg';
import { COOKIE, COOKIE_MAX_AGE, sessionToken } from '@/src/platform/auth';
import type { User } from '@/src/platform/types';
import { assertCompanyOperational } from './context';
import { getAuth } from './auth';
import { query, scopeTenant, transaction } from './db';
import { ApiError, json } from './http';
import { assertOperationalTransaction } from './entitlement';

export function pinDigest(pin: string): string {
  const pepper = process.env.PIN_PEPPER;
  if (!pepper || pepper.length < 32) throw new ApiError(503, 'pin_unavailable', 'الدخول برمز الموظف غير مهيأ');
  return `p1_${createHmac('sha256', pepper).update('pin\u0000' + pin).digest('hex')}`;
}
export function freshPin() { return String(randomInt(0, 1_000_000)).padStart(6, '0'); }

/** Atomic DB counters work across serverless instances; raw IP addresses are not retained. */
export async function consumeLimit(client: PoolClient, key: string, max: number, seconds: number): Promise<void> {
  const [row] = (await client.query<{ attempts: number }>(`INSERT INTO mk_rate_limits(key,window_start,attempts) VALUES($1,now(),1)
    ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN mk_rate_limits.window_start<=now()-($2 * interval '1 second') THEN 1 ELSE mk_rate_limits.attempts+1 END,
    window_start=CASE WHEN mk_rate_limits.window_start<=now()-($2 * interval '1 second') THEN now() ELSE mk_rate_limits.window_start END
    RETURNING attempts`, [key, seconds])).rows;
  if (row.attempts > max) throw new ApiError(429, 'rate_limited', 'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة');
}

export async function signInPin(request: Request, body: Record<string, unknown>): Promise<Response> {
  const slug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase() : '';
  const pin = typeof body.pin === 'string' ? body.pin : '';
  if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug) || !/^\d{6}$/.test(pin)) throw new ApiError(401, 'invalid_pin', 'بيانات دخول الموظف غير صحيحة');
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new ApiError(503, 'pin_unavailable', 'الدخول برمز الموظف غير مهيأ');
  // Vercel overwrites x-real-ip; the company-wide limit also applies across distinct IPs.
  const ip = request.headers.get('x-real-ip') || 'unknown';
  const hash = createHmac('sha256', secret).update(`pin-ip:${ip}`).digest('hex');
  // Commit limit increments even on failure; rolling them back would remove the protection.
  const limited = await transaction(async client => {
    try { await consumeLimit(client, `pin:${slug}:${hash}`, 10, 900); await consumeLimit(client, `pin-company:${slug}`, 120, 60); return false; }
    catch (error) { if (error instanceof ApiError && error.status === 429) return true; throw error; }
  });
  if (limited) throw new ApiError(429, 'rate_limited', 'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة');
  const [company] = await query<{ id: string }>('SELECT id FROM mk_companies WHERE slug=$1', [slug]);
  const digest = pinDigest(pin);
  if (!company) throw new ApiError(401, 'invalid_pin', 'بيانات دخول الموظف غير صحيحة');
  await assertCompanyOperational(company.id);
  const user = await transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [company.id]);
    await assertOperationalTransaction(client, company.id);
    const owners = (await client.query<{ legacy_user_id: string }>('SELECT legacy_user_id FROM mk_memberships WHERE company_id=$1 AND role=$2', [company.id, 'owner'])).rows;
    await scopeTenant(client, company.id);
    const [row] = (await client.query<{ data: User }>('SELECT data FROM users WHERE tenant_id=$1 AND pin_hmac=$2 FOR UPDATE', [company.id, digest])).rows;
    if (!row?.data.active || (row.data as User & { internal?: boolean }).internal) return null;
    if (owners.some(owner => owner.legacy_user_id === row.data.id)) return null;
    const next = { ...row.data, last_login_at: Date.now() };
    await client.query('UPDATE users SET data=$3,updated_at=now() WHERE tenant_id=$1 AND id=$2', [company.id, next.id, JSON.stringify(next)]);
    return next;
  });
  if (!user) throw new ApiError(401, 'invalid_pin', 'بيانات دخول الموظف غير صحيحة');
  const response = json({ ok: true, company: { slug }, redirect: (user as User & { saas_role?: string }).saas_role === 'service' ? '/workspace' : '/maintenance' });
  // A successful employee switch must not keep a higher-privilege email session active.
  if ((request.headers.get('cookie') || '').includes('makth.')) {
    const logout = await getAuth().handler(new Request(new URL('/api/auth/sign-out', request.url), { method: 'POST', headers: request.headers }));
    if (!logout.ok) throw new ApiError(503, 'session_switch_failed', 'تعذر تبديل الحساب. سجل الخروج ثم حاول مجددًا');
    for (const cookie of logout.headers.getSetCookie()) response.headers.append('Set-Cookie', cookie);
  }
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  response.headers.append('Set-Cookie', `${COOKIE}=${sessionToken(user)}; Path=/; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; SameSite=Lax${secure}`);
  return response;
}
