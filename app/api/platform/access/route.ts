import { requirePlatformAdmin } from "@/src/saas/context";
import { adminAccess, inviteAdmin } from "@/src/saas/admin-access";
import { apiError, assertSameOrigin, json, readJson } from "@/src/saas/http";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    return json(await adminAccess(await requirePlatformAdmin(request)));
  } catch (error) {
    return apiError(error);
  }
}
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requirePlatformAdmin(request);
    return json(await inviteAdmin(actor, await readJson(request)));
  } catch (error) {
    return apiError(error);
  }
}
