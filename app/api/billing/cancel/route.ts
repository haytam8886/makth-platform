import { requireOwner } from '@/src/saas/context';
import { apiError, ApiError, assertSameOrigin, json } from '@/src/saas/http';
import { scheduleCompanyCancellation } from '@/src/billing/service';
import { processCancellations } from '@/src/billing/events';
export const runtime = 'nodejs';
export const maxDuration = 60;
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireOwner(request);
    if (!actor.companyId) throw new ApiError(409, 'COMPANY_REQUIRED', 'أنشئ شركة أولًا.');
    const result = await scheduleCompanyCancellation(actor.companyId, actor.userId);
    // Cancellation is durable before the outbound request. The job retries interruptions/failures.
    await processCancellations(1);
    return json({ ...result, message: 'سجل طلب إلغاء التجديد؛ تعرض صفحة الاشتراك تأكيد البوابة أو حالة المتابعة.' }, 202);
  } catch (error) { return apiError(error); }
}
