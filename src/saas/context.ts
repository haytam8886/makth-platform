import { getAuth } from './auth';
import { query } from './db';
import { ApiError } from './http';

export type Actor = {
  userId: string; companyId: string | null; legacyUserId: string | null;
  role: 'platform_admin' | 'owner' | 'manager' | 'tech' | 'reporter' | 'service';
  email?: string; name: string; department?: string | null; hotelIds?: string[];
};

async function accountSession(request: Request) {
  if (!(request.headers.get('cookie') || '').includes('makth.')) return null;
  return getAuth().api.getSession({ headers: request.headers, query: { disableCookieCache: true } });
}

export async function getActor(request: Request): Promise<Actor | null> {
  const session = await accountSession(request);
  if (!session) return null;
  if (!session.user.emailVerified) throw new ApiError(403, 'email_verification_required', 'تحقق من البريد الإلكتروني أولًا');
  const admin = await query('SELECT user_id FROM mk_platform_admins WHERE user_id=$1', [session.user.id]);
  if (admin.length) return { userId: session.user.id, companyId: null, legacyUserId: null, role: 'platform_admin', email: session.user.email, name: session.user.name };
  const [membership] = await query<{ company_id: string; role: Actor['role'] }>(
    'SELECT company_id,role FROM mk_memberships WHERE user_id=$1', [session.user.id]);
  return { userId: session.user.id, companyId: membership?.company_id || null, legacyUserId: null,
    role: membership?.role || 'owner', email: session.user.email, name: session.user.name };
}

export async function requireActor(request: Request): Promise<Actor> {
  const actor = await getActor(request);
  if (!actor) throw new ApiError(401, 'unauthenticated', 'سجل الدخول أولًا');
  return actor;
}
export async function requireOwner(request: Request): Promise<Actor> {
  const actor = await requireActor(request);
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
