import { requirePlatformAdmin } from "@/src/saas/context";
import { adminSettings, saveSettings } from "@/src/saas/settings";
import { apiError, assertSameOrigin, json, readJson } from "@/src/saas/http";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    return json(await adminSettings(await requirePlatformAdmin(request)));
  } catch (error) {
    return apiError(error);
  }
}
export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requirePlatformAdmin(request);
    return json(await saveSettings(actor, await readJson(request)));
  } catch (error) {
    return apiError(error);
  }
}
