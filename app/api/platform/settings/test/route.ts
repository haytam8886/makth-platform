import { requirePlatformAdmin } from "@/src/saas/context";
import { testIntegration } from "@/src/saas/admin-access";
import { apiError, assertSameOrigin, json, readJson } from "@/src/saas/http";
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requirePlatformAdmin(request);
    return json(
      await testIntegration(actor, (await readJson(request)).service),
    );
  } catch (error) {
    return apiError(error);
  }
}
