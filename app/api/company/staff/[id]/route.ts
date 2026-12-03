import { requireOperational, requireOwner } from '@/src/saas/context';
import { updateStaff } from '@/src/saas/staff';
import { apiError, assertSameOrigin, json, readJson } from '@/src/saas/http';
export const runtime = 'nodejs';
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try { assertSameOrigin(request); const actor = await requireOwner(request); await requireOperational(actor);
    return json(await updateStaff(actor, (await context.params).id, await readJson(request))); } catch (error) { return apiError(error); }
}
