import { requireOwner } from "@/src/saas/context";
import { createInquiry, listInquiries } from "@/src/saas/inquiries";
import { apiError, assertSameOrigin, json, readJson } from "@/src/saas/http";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    return json(await listInquiries(request, await requireOwner(request)));
  } catch (error) {
    return apiError(error);
  }
}
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireOwner(request);
    return json(
      await createInquiry(await readJson(request), actor, request),
      201,
    );
  } catch (error) {
    return apiError(error);
  }
}
