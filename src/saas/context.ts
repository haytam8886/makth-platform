import { COOKIE, sessionTenant, userFromSession } from '@/src/platform/auth';
import type { PlatformDB, User } from '@/src/platform/types';
import { assertCompanyAccess } from '@/src/billing/access';
import { getAuth } from './auth';
import { query, transaction, scopeTenant } from './db';
import { ApiError } from './http';

export type Actor = {
  userId: string; companyId: string | null; legacyUserId: string | null;
  role: 'platform_admin' | 'owner' | 'manager' | 'tech' | 'reporter' | 'service';
  email?: string; name: string; department?: string | null; hotelIds?: string[];
};

function cookies(request: Request) {
  return new Map((request.headers.get('cookie') || '').split(';').map(x => {
    const p = x.indexOf('='); return [x.slice(0, p).trim(), x.slice(p + 1)];
  }));
}

async function accountSession(request: Request) {
  if (!(request.headers.get('cookie') || '').includes('makth.')) return null;
  return getAuth().api.getSession({ headers: request.headers, query: { disableCookieCache: true } });
}

export async function getActor(request: Request): Promise<Actor | null> {
  const session = await accountSession(request);
  if (session) {
    if (!session.user.emailVerified) throw new ApiError(403, 'email_verification_required', 'تحقق من البريد الإلكتروني أولًا');
    const admin = await query('SELECT user_id FROM mk_platform_admins WHERE user_id=$1', [session.user.id]);
    if (admin.length) return { userId: session.user.id, companyId: null, legacyUserId: null, role: 'platform_admin', email: session.user.email, name: session.user.name };
    const [membership] = await query<{ company_id: string; legacy_user_id: string | null; role: Actor['role'] }>(
      'SELECT company_id,legacy_user_id,role FROM mk_memberships WHERE user_id=$1', [session.user.id]);
    return { userId: session.user.id, companyId: membership?.company_id || null, legacyUserId: membership?.legacy_user_id || null,
      role: membership?.role || 'owner', email: session.user.email, name: session.user.name };
  }
  const token = cookies(request).get(COOKIE);
  const companyId = sessionTenant(token);
  if (!companyId) return null;
  // Authenticate the signed company before looking at operational data. The cookie's session
  // version must still match an active user row, so disabling a PIN account revokes access.
  const [company] = await query('SELECT id FROM mk_companies WHERE id=$1', [companyId]);
  if (!company) return null;
  return transaction(async client => {
    const owners = (await client.query<{ legacy_user_id: string }>('SELECT legacy_user_id FROM mk_memberships WHERE company_id=$1 AND role=$2', [companyId, 'owner'])).rows;
    await scopeTenant(client, companyId);
    const result = await client.query<{ data: User }>('SELECT data FROM users WHERE tenant_id=$1', [companyId]);
    const user = userFromSession({ users: result.rows.map(x => x.data) } as PlatformDB, token);
    if (!user) return null;
    if (owners.some(owner => owner.legacy_user_id === user.id) || (user as User & { internal?: boolean }).internal) return null;
    const memberships = (await client.query<{ hotel_id: string | null }>('SELECT hotel_id FROM memberships WHERE tenant_id=$1 AND user_id=$2', [companyId, user.id])).rows;
    const hotelIds = memberships.some(x => x.hotel_id === null)
      ? (await client.query<{ id: string }>('SELECT id FROM hotels WHERE tenant_id=$1', [companyId])).rows.map(x => x.id)
      : memberships.map(x => x.hotel_id!).filter(Boolean);
    const role = (user as User & { saas_role?: Actor['role'] }).saas_role || (user.role === 'admin' ? 'manager' : user.role as Actor['role']);
    if (!['manager', 'tech', 'reporter', 'service'].includes(role)) return null;
    return { userId: user.id, legacyUserId: user.id, companyId, role, name: user.name,
      department: (user as User & { department?: string }).department || null,
      hotelIds };
  });
}

export async function requireActor(request: Request): Promise<Actor> {
  const actor = await getActor(request);
  if (!actor) throw new ApiError(401, 'unauthenticated', 'سجل الدخول أولًا');
  return actor;
}
export async function requireOwner(request: Request): Promise<Actor> {
  const actor = await requireActor(request);
  // Financial/company ownership actions require the verified email account, never a PIN cookie.
  if (actor.role !== 'owner' || !actor.email) throw new ApiError(403, 'owner_required', 'هذه الصلاحية لمالك الشركة');
  return actor;
}
export async function requirePlatformAdmin(request: Request): Promise<Actor> {
  const actor = await requireActor(request);
  if (actor.role !== 'platform_admin') throw new ApiError(403, 'admin_required', 'هذه الصلاحية لإدارة مكث');
  const session = await accountSession(request);
  const [proof] = session ? await query<{ mfa_verified_at: Date }>('SELECT mfa_verified_at FROM mk_auth_session WHERE id=$1 AND "userId"=$2 AND "expiresAt">now()', [session.session.id, actor.userId]) : [];
  if (!session?.user.twoFactorEnabled || !proof?.mfa_verified_at) throw new ApiError(403, 'mfa_required', 'فعّل التحقق بخطوتين وأكد رمز التحقق للدخول إلى إدارة مكث');
  return actor;
}
export async function assertCompanyOperational(companyId: string): Promise<void> {
  const [company] = await query<{ status: string }>('SELECT status FROM mk_companies WHERE id=$1', [companyId]);
  if (!company || company.status !== 'approved') throw new ApiError(403, 'company_unavailable', 'تشغيل الشركة غير متاح');
  await assertCompanyAccess(companyId);
}
export async function requireOperational(actor: Actor): Promise<void> {
  if (!actor.companyId || actor.role === 'platform_admin') throw new ApiError(403, 'company_required', 'يلزم حساب شركة للتشغيل');
  await assertCompanyOperational(actor.companyId);
}
