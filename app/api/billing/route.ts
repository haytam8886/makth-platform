import { requireOwner } from '@/src/saas/context';
import { apiError, ApiError, json } from '@/src/saas/http';
import { billingOverview } from '@/src/billing/service';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  try {
    const actor = await requireOwner(request);
    if (!actor.companyId) throw new ApiError(409, 'COMPANY_REQUIRED', 'أنشئ شركة أولًا.');
    return json(await billingOverview(actor.companyId));
  } catch (error) { return apiError(error); }
}
