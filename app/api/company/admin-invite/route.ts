import { requireActor } from '@/src/saas/context';
import { acceptAdminInvite } from '@/src/saas/admin-invite';
import { apiError, assertSameOrigin, json, readJson } from '@/src/saas/http';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  try { assertSameOrigin(request); const actor = await requireActor(request); const body = await readJson(request);
    return json(await acceptAdminInvite(actor, body.token)); } catch (error) { return apiError(error); }
}
