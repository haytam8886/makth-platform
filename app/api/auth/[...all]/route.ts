import { getAuth, recordMfaResponse } from '@/src/saas/auth';
import { apiError, assertSameOrigin } from '@/src/saas/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  try { return await getAuth().handler(request); } catch (error) { return apiError(error); }
}
export async function POST(request: Request) {
  try {
    assertSameOrigin(request); const response = await getAuth().handler(request); await recordMfaResponse(request, response);
    return response;
  } catch (error) { return apiError(error); }
}
