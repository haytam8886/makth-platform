import { query, type PoolClient } from '@/src/saas/db';
import { ApiError } from '@/src/saas/http';
import { accessDecision } from './policy';
import type { Limits } from './policy';

export async function getCompanyAccess(companyId: string): Promise<{ allowed: boolean; reason: string; trialEnd?: string; paidThrough?: string }> {
  const rows = await query<any>(`SELECT c.status, max(s.trial_end) AS trial_end, max(s.paid_through) AS paid_through
    FROM mk_companies c LEFT JOIN mk_subscriptions s ON s.company_id=c.id WHERE c.id=$1 GROUP BY c.id`, [companyId]);
  const row = rows[0];
  if (!row) return { allowed: false, reason: 'company_missing' };
  return {
    ...accessDecision(row.status, row.trial_end, row.paid_through),
    ...(row.trial_end ? { trialEnd: new Date(row.trial_end).toISOString() } : {}),
    ...(row.paid_through ? { paidThrough: new Date(row.paid_through).toISOString() } : {}),
  };
}

export async function assertCompanyAccess(companyId: string): Promise<void> {
  const access = await getCompanyAccess(companyId);
  if (!access.allowed) throw new ApiError(402, 'SUBSCRIPTION_REQUIRED', 'التشغيل غير متاح. يمكن للمالك إدارة الاشتراك ووسيلة الدفع.');
}

export async function assertPlanLimit(companyId: string, kind: 'hotels' | 'rooms' | 'users', usedCount: number): Promise<void> {
  return assertResourceCapacity(companyId, kind, usedCount);
}

/** Caller holds the shared per-company write lock while counting and inserting resources. */
export async function assertResourceCapacity(companyId: string, kind: 'hotels' | 'rooms' | 'users', usedCount: number, increment = 1, client?: PoolClient): Promise<void> {
  const limits = await getPlanLimits(companyId, client);
  validateResourceCapacity(limits, kind, usedCount, increment);
}

/** Read on the current transaction BEFORE SET LOCAL ROLE sora_app. */
export async function getPlanLimits(companyId: string, client?: PoolClient): Promise<Limits | null> {
  const sql = `SELECT p.limits FROM mk_subscriptions s JOIN mk_plans p ON p.id=s.plan_id
    WHERE s.company_id=$1 AND (s.paid_through>now() OR s.trial_end>now()) ORDER BY s.created_at DESC LIMIT 1`;
  const rows = client ? (await client.query(sql, [companyId])).rows : await query<any>(sql, [companyId]);
  return rows[0]?.limits || null;
}

export function validateResourceCapacity(limits: Limits | null, kind: 'hotels' | 'rooms' | 'users', usedCount: number, increment = 1): void {
  if (!Number.isSafeInteger(usedCount) || usedCount < 0 || !Number.isSafeInteger(increment) || increment < 1) throw new Error('INVALID_RESOURCE_COUNT');
  const maximum = Number(limits?.[kind]);
  if (!Number.isSafeInteger(maximum) || usedCount + increment > maximum) throw new ApiError(409, 'PLAN_LIMIT', 'وصلت الشركة إلى حد الباقة. تواصل مع إدارة مكث.');
}
