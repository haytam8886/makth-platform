import { requirePlatformAdmin } from "@/src/saas/context";
import { reviewCompany } from "@/src/saas/company";
import { companyDetails } from "@/src/saas/admin";
import { apiError, assertSameOrigin, json, readJson } from "@/src/saas/http";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    await requirePlatformAdmin(request);
    return json(await companyDetails((await context.params).id));
  } catch (error) {
    return apiError(error);
  }
}
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const actor = await requirePlatformAdmin(request);
    const { id } = await context.params;
    return json(await reviewCompany(actor, id, await readJson(request)));
  } catch (error) {
    return apiError(error);
  }
}
