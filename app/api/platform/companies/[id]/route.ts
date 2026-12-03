import { requirePlatformAdmin } from '@/src/saas/context';
import { reviewCompany } from '@/src/saas/company';
import { apiError, assertSameOrigin, json, readJson } from '@/src/saas/http';
export const runtime = 'nodejs';
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try { assertSameOrigin(request); const actor = await requirePlatformAdmin(request); const { id } = await context.params;
    return json(await reviewCompany(actor, id, await readJson(request))); } catch (error) { return apiError(error); }
}
