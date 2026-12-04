import { requirePlatformAdmin } from "@/src/saas/context";
import { listCustomers } from "@/src/saas/admin";
import { apiError, json } from "@/src/saas/http";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    await requirePlatformAdmin(request);
    return json(await listCustomers(request));
  } catch (error) {
    return apiError(error);
  }
}
