import { json } from "@/src/saas/http";
import { publicConfiguration } from "@/src/saas/settings";
import { apiError } from "@/src/saas/http";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    return json(await publicConfiguration());
  } catch (error) {
    return apiError(error);
  }
}
