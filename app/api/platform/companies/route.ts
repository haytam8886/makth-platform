import { requirePlatformAdmin } from '@/src/saas/context';
import { listCompanies } from '@/src/saas/company';
import { apiError, json } from '@/src/saas/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  try { await requirePlatformAdmin(request); return json(await listCompanies(request)); } catch (error) { return apiError(error); }
}
