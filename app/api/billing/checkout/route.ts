import { requireOwner } from '@/src/saas/context';
import { apiError, ApiError, assertSameOrigin, json, readJson } from '@/src/saas/http';
import { createCheckout } from '@/src/billing/service';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireOwner(request);
    if (!actor.companyId) throw new ApiError(409, 'COMPANY_REQUIRED', 'أنشئ شركة أولًا.');
    return json(await createCheckout(actor.companyId, actor.userId, actor.email || '', await readJson(request)));
  } catch (error) { return apiError(error); }
}
