import { signInPin } from '@/src/saas/pin';
import { apiError, assertSameOrigin, readJson } from '@/src/saas/http';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  try { assertSameOrigin(request); return await signInPin(request, await readJson(request)); } catch (error) { return apiError(error); }
}
