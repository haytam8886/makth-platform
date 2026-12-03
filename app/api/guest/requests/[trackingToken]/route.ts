import { apiError, assertSameOrigin } from '@/src/saas/http';
import { guestJson, readGuestBody } from '@/src/guest/http';
import { getGuestRequest, reviewGuestRequest } from '@/src/guest/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, context: { params: Promise<{ trackingToken: string }> }) {
  try { return guestJson(await getGuestRequest((await context.params).trackingToken)); }
  catch (error) { return apiError(error); }
}

export async function POST(request: Request, context: { params: Promise<{ trackingToken: string }> }) {
  try {
    assertSameOrigin(request);
    return guestJson(await reviewGuestRequest((await context.params).trackingToken, await readGuestBody(request)));
  } catch (error) { return apiError(error); }
}
