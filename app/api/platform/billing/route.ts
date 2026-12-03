import { requirePlatformAdmin } from '@/src/saas/context';
import { apiError, ApiError, assertSameOrigin, json, readJson } from '@/src/saas/http';
import { platformBilling, retryBillingAction } from '@/src/billing/admin';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request) {
  try {
    const actor=await requirePlatformAdmin(request);
    const companyId=new URL(request.url).searchParams.get('companyId');
    if (companyId && companyId.length>200) throw new ApiError(400,'INVALID_COMPANY','معرف الشركة غير صحيح.');
    return json(await platformBilling(actor.userId,companyId));
  } catch(error) { return apiError(error); }
}
export async function POST(request:Request) {
  try {
    assertSameOrigin(request);
    const actor=await requirePlatformAdmin(request);
    return json(await retryBillingAction(actor.userId,await readJson(request)));
  } catch(error) { return apiError(error); }
}
