import { requirePlatformAdmin } from "@/src/saas/context";
import { updateInquiry } from "@/src/saas/inquiries";
import { apiError, assertSameOrigin, json, readJson } from "@/src/saas/http";
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    return json(
      await updateInquiry(
        await requirePlatformAdmin(request),
        (await context.params).id,
        await readJson(request),
      ),
    );
  } catch (error) {
    return apiError(error);
  }
}
