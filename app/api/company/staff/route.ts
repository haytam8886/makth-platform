import { requireOperational, requireOwner } from '@/src/saas/context';
import { createStaff, listStaff } from '@/src/saas/staff';
import { apiError, assertSameOrigin, json, readJson } from '@/src/saas/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  try { const actor = await requireOwner(request); await requireOperational(actor); return json(await listStaff(actor)); } catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try { assertSameOrigin(request); const actor = await requireOwner(request); await requireOperational(actor); return json(await createStaff(actor, await readJson(request)), 201); } catch (error) { return apiError(error); }
}
