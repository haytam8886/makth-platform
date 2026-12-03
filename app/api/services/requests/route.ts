import { apiError, assertSameOrigin } from '@/src/saas/http';
import { guestJson, readGuestBody } from '@/src/guest/http';
import { listServiceRequests, updateServiceRequest } from '@/src/guest/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try { return guestJson(await listServiceRequests(request)); }
  catch (error) { return apiError(error); }
}

export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request);
    return guestJson(await updateServiceRequest(request, await readGuestBody(request)));
  } catch (error) { return apiError(error); }
}
