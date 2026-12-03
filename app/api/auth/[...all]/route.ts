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
    if (response.ok && new URL(request.url).pathname === '/api/auth/sign-out')
      response.headers.append('Set-Cookie', `sora_s=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
    return response;
  } catch (error) { return apiError(error); }
}
