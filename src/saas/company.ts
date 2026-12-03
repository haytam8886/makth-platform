import { randomUUID } from 'node:crypto';
import { getCompanyAccess } from '@/src/billing/access';
import { scheduleCompanyCancellation } from '@/src/billing/service';
import type { Actor } from './context';
import { query, scopeTenant, transaction } from './db';
import { writeAudit } from './audit';
import { ApiError } from './http';
import { MAINTENANCE_TIMING } from './defaults';
import { companyInput, reviewInput } from './validation';

export async function companyOverview(actor: Actor) {
  const [company] = actor.companyId ? await query('SELECT * FROM mk_companies WHERE id=$1', [actor.companyId]) : [];
  const access = actor.companyId ? await getCompanyAccess(actor.companyId) : { allowed: false, reason: 'company_required' };
  if (actor.role !== 'owner' && actor.role !== 'platform_admin')
    return { actor, company: company ? { id: company.id, name: company.name, slug: company.slug, status: company.status } : null,
      access: { allowed: access.allowed, reason: access.reason } };
  return { actor, company: company || null, access };
}

export async function createCompany(actor: Actor, body: Record<string, unknown>) {
  if (actor.companyId) throw new ApiError(409, 'company_exists', 'الحساب مرتبط بشركة بالفعل');
  const { name, slug } = companyInput(body);
  const companyId = `mk_${randomUUID().replaceAll('-', '')}`;
  const legacyUserId = `u_${randomUUID().replaceAll('-', '')}`;
  try {
    return await transaction(async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`makth:account:${actor.userId}`]);
      const existing = await client.query('SELECT user_id FROM mk_memberships WHERE user_id=$1', [actor.userId]);
      if (existing.rows.length) throw new ApiError(409, 'company_exists', 'الحساب مرتبط بشركة بالفعل');
      const result = await client.query('INSERT INTO mk_companies(id,name,slug,owner_user_id) VALUES($1,$2,$3,$4) RETURNING *', [companyId, name, slug, actor.userId]);
      await client.query('INSERT INTO mk_memberships(user_id,company_id,legacy_user_id,role) VALUES($1,$2,$3,$4)', [actor.userId, companyId, legacyUserId, 'owner']);
      await writeAudit(client, companyId, actor.userId, 'company.created', { slug });
      await scopeTenant(client, companyId);
      const rows: [string, string, object][] = [
        ['tenants', companyId, { id: companyId, tenant_id: companyId, name, seq: 1000, settings: { maint_timing: MAINTENANCE_TIMING } }],
        ['users', legacyUserId, { id: legacyUserId, tenant_id: companyId, name: actor.name, role: 'admin', active: true, session_v: 1, pin_hmac: null, test: false }],
        ['memberships', `m_${randomUUID()}`, { id: `m_owner_${companyId}`, tenant_id: companyId, user_id: legacyUserId, hotel_id: null, role: 'admin' }],
        ['tenant_modules', 'tm_maint', { id: 'tm_maint', tenant_id: companyId, module: 'maintenance', enabled: true, hotel_id: null }],
      ];
      for (const [table, id, data] of rows) await client.query(`INSERT INTO ${table}(tenant_id,id,data) VALUES($1,$2,$3)`, [companyId, id, JSON.stringify({ ...data, id })]);
      await client.query('SELECT app_set_lookup($1,$2)', ['tenant', companyId]);
      return result.rows[0];
    });
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw new ApiError(409, 'company_conflict', 'رابط الشركة مستخدم أو الحساب مرتبط بشركة أخرى');
    throw error;
  }
}

export async function listCompanies(request: Request) {
  const url = new URL(request.url);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
  const offset = Math.min(100_000, Math.max(0, Number(url.searchParams.get('offset')) || 0));
  const status = url.searchParams.get('status');
  if (status && !['pending', 'approved', 'suspended', 'rejected'].includes(status)) throw new ApiError(400, 'invalid_status', 'حالة الشركة غير صحيحة');
  const companies = await query(`SELECT c.*,u.email AS owner_email,u.name AS owner_name
    FROM mk_companies c JOIN mk_auth_user u ON u.id=c.owner_user_id
    WHERE ($1::text IS NULL OR c.status=$1) ORDER BY c.created_at DESC,c.id LIMIT $2 OFFSET $3`, [status, limit, offset]);
  return { companies, limit, offset };
}

export async function reviewCompany(actor: Actor, companyId: string, body: Record<string, unknown>) {
  const { action, trialDays } = reviewInput(body);
  const company = await transaction(async client => {
    const [current] = (await client.query('SELECT * FROM mk_companies WHERE id=$1 FOR UPDATE', [companyId])).rows;
    if (!current) throw new ApiError(404, 'company_not_found', 'الشركة غير موجودة');
    if (action === 'reject' && !['pending', 'rejected'].includes(current.status)) throw new ApiError(409, 'invalid_transition', 'استخدم التعليق لإيقاف شركة سبق تفعيلها');
    if (trialDays !== undefined && trialDays !== current.trial_days) {
      const [used] = (await client.query(`SELECT EXISTS(SELECT 1 FROM mk_subscriptions WHERE company_id=$1)
        OR EXISTS(SELECT 1 FROM mk_billing_orders WHERE company_id=$1) AS started`, [companyId])).rows;
      if (used.started) throw new ApiError(409, 'trial_already_configured', 'لا يمكن تعديل التجربة بعد بدء إعداد اشتراك البوابة');
    }
    const status = { approve: 'approved', reject: 'rejected', suspend: 'suspended' }[action];
    const result = await client.query('UPDATE mk_companies SET status=$2,trial_days=COALESCE($3,trial_days),updated_at=now() WHERE id=$1 RETURNING *', [companyId, status, trialDays ?? null]);
    await writeAudit(client, companyId, actor.userId, `company.${action}`, { previousStatus: current.status, trialDays: trialDays ?? current.trial_days });
    return result.rows[0];
  });
  if (action !== 'suspend') return { company };
  // Administrative suspension is already durable even if the provider is unavailable.
  try {
    const cancellation = await scheduleCompanyCancellation(companyId, actor.userId);
    await query('UPDATE mk_companies SET cancel_follow_up=$2 WHERE id=$1', [companyId, cancellation.followUpRequired]);
    return { company: { ...company, cancel_follow_up: cancellation.followUpRequired }, cancellation };
  } catch {
    await transaction(async client => {
      await client.query('UPDATE mk_companies SET cancel_follow_up=true WHERE id=$1', [companyId]);
      await writeAudit(client, companyId, actor.userId, 'company.cancellation_follow_up', { reason: 'scheduling_failed' });
    });
    return { company: { ...company, cancel_follow_up: true }, cancellation: { queued: false, followUpRequired: true } };
  }
}
