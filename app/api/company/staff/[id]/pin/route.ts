import { requireOperational, requireOwner } from '@/src/saas/context';
import { resetStaffPin } from '@/src/saas/staff';
import { apiError, assertSameOrigin, json } from '@/src/saas/http';
export const runtime = 'nodejs';
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try { assertSameOrigin(request); const actor = await requireOwner(request); await requireOperational(actor);
    return json(await resetStaffPin(actor, (await context.params).id)); } catch (error) { return apiError(error); }
}
