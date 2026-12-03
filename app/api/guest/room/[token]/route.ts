import { apiError } from '@/src/saas/http';
import { guestJson } from '@/src/guest/http';
import { getGuestRoom } from '@/src/guest/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  try { return guestJson(await getGuestRoom((await context.params).token)); }
  catch (error) { return apiError(error); }
}
