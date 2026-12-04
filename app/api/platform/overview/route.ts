import { requirePlatformAdmin } from "@/src/saas/context";
import { platformOverview } from "@/src/saas/admin";
import { apiError, json } from "@/src/saas/http";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    await requirePlatformAdmin(request);
    return json(await platformOverview());
  } catch (error) {
    return apiError(error);
  }
}
