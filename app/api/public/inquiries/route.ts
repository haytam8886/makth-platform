import { createInquiry } from "@/src/saas/inquiries";
import { apiError, assertSameOrigin, json, readJson } from "@/src/saas/http";
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    return json(
      await createInquiry(await readJson(request), null, request),
      201,
    );
  } catch (error) {
    return apiError(error);
  }
}
