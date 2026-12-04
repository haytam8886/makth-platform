import { requirePlatformAdmin } from "@/src/saas/context";
import { listInquiries } from "@/src/saas/inquiries";
import { apiError, json } from "@/src/saas/http";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    return json(
      await listInquiries(request, await requirePlatformAdmin(request)),
    );
  } catch (error) {
    return apiError(error);
  }
}
