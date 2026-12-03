import type { PoolClient } from 'pg';
import { ApiError } from './http';

/**
 * Recheck access at the transaction boundary after any application queue/lock.
 * Call as makth_app before SET LOCAL ROLE sora_app. The company row lock keeps
 * administrative suspension ordered with the operational transaction. The clock
 * must be wall time: PostgreSQL now() stays at BEGIN while a lock is awaited.
 */
export async function assertOperationalTransaction(client: PoolClient, companyId: string): Promise<void> {
  const company = await client.query<{ status: string }>('SELECT status FROM mk_companies WHERE id=$1 FOR SHARE', [companyId]);
  if (company.rows[0]?.status !== 'approved')
    throw new ApiError(403, 'company_unavailable', 'تشغيل الشركة غير متاح');
  const entitlement = await client.query<{ allowed: boolean }>(`SELECT EXISTS (
    SELECT 1 FROM mk_subscriptions WHERE company_id=$1
      AND (paid_through>clock_timestamp() OR trial_end>clock_timestamp())
  ) AS allowed`, [companyId]);
  if (!entitlement.rows[0]?.allowed)
    throw new ApiError(402, 'SUBSCRIPTION_REQUIRED', 'التشغيل غير متاح. يمكن للمالك إدارة الاشتراك ووسيلة الدفع.');
}
