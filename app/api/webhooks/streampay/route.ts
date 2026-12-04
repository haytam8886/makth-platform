import { apiError, ApiError, json } from "@/src/saas/http";
import { verifySignature } from "@/src/billing/policy";
import { receiveEvent } from "@/src/billing/events";
import { getSecrets } from "@/src/saas/settings";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    const { STREAM_WEBHOOK_SECRET: secret } = await getSecrets([
      "STREAM_WEBHOOK_SECRET",
    ]);
    if (!secret)
      throw new ApiError(
        503,
        "WEBHOOK_NOT_CONFIGURED",
        "Webhook is not configured.",
      );
    if (Number(request.headers.get("content-length") || 0) > 1024 * 1024)
      throw new ApiError(413, "EVENT_TOO_LARGE", "Event too large.");
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.byteLength > 1024 * 1024)
      throw new ApiError(413, "EVENT_TOO_LARGE", "Event too large.");
    if (
      !verifySignature(raw, request.headers.get("x-webhook-signature"), secret)
    )
      throw new ApiError(
        401,
        "INVALID_WEBHOOK_SIGNATURE",
        "Invalid signature.",
      );
    let body;
    try {
      body = JSON.parse(Buffer.from(raw).toString("utf8"));
    } catch {
      throw new ApiError(400, "INVALID_EVENT", "Invalid JSON.");
    }
    // Return 2xx only once the authenticated event has been durably committed. No checkout URL can grant access.
    return json(await receiveEvent(body, raw), 202);
  } catch (error) {
    return apiError(error);
  }
}
