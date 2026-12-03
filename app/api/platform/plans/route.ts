import { requirePlatformAdmin } from '@/src/saas/context';
import { apiError, assertSameOrigin, json, readJson } from '@/src/saas/http';
import { listPlans, savePlan } from '@/src/billing/service';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  try { await requirePlatformAdmin(request); return json({ plans: await listPlans(true) }); }
  catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try { assertSameOrigin(request); const actor = await requirePlatformAdmin(request); return json({ plan: await savePlan(await readJson(request), actor.userId) }, 201); }
  catch (error) { return apiError(error); }
}
