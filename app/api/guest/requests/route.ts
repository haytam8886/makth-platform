import { apiError, assertSameOrigin } from '@/src/saas/http';
import { guestJson, readGuestBody } from '@/src/guest/http';
import { createGuestRequest } from '@/src/guest/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const result = await createGuestRequest(await readGuestBody(request), request.headers.get('idempotency-key'));
    return guestJson(result, result.replayed ? 200 : 201);
  } catch (error) { return apiError(error); }
}
