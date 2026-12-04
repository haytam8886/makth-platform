import { requirePlatformAdmin } from "@/src/saas/context";
import { apiError, ApiError, json } from "@/src/saas/http";
import { platformAudit } from "@/src/billing/admin";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    await requirePlatformAdmin(request);
    const params = new URL(request.url).searchParams,
      companyId = params.get("companyId"),
      before = params.get("before"),
      beforeId = params.get("beforeId");
    if (
      (companyId && companyId.length > 200) ||
      (before && !Number.isFinite(Date.parse(before)))
    )
      throw new ApiError(400, "INVALID_FILTER", "مرشح السجل غير صحيح.");
    if (beforeId && beforeId.length > 100)
      throw new ApiError(400, "INVALID_FILTER", "مرشح السجل غير صحيح.");
    return json(await platformAudit(companyId, before, beforeId));
  } catch (error) {
    return apiError(error);
  }
}
