import { ApiError } from "@/src/saas/http";
import { getSecrets, getSettings } from "@/src/saas/settings";

const BASE = "https://stream-app-service.streampay.sa/api/v2";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function providerId(id: unknown): string {
  if (typeof id !== "string" || !UUID.test(id))
    throw new Error("INVALID_PROVIDER_ID");
  return id;
}

export class StreamPay {
  constructor(
    private readonly transport: typeof fetch = (input, init) =>
      fetch(input, init),
  ) {}
  async request<T = any>(
    path: string,
    method = "GET",
    body?: unknown,
  ): Promise<T> {
    const [settings, secrets] = await Promise.all([
      getSettings(),
      getSecrets(["STREAM_API_KEY", "STREAM_API_SECRET"]),
    ]);
    const key = secrets.STREAM_API_KEY;
    const secret = secrets.STREAM_API_SECRET;
    if (!key || !secret)
      throw new ApiError(503, "BILLING_NOT_CONFIGURED", "الدفع غير مهيأ بعد.");
    const headers: Record<string, string> = {
      "x-api-key": Buffer.from(`${key}:${secret}`).toString("base64"),
      "Content-Type": "application/json",
    };
    if (settings.streamBranchId)
      headers["x-branch-id"] = providerId(settings.streamBranchId);
    const response = await this.transport(BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
      cache: "no-store",
    });
    if (!response.ok) {
      // Never echo raw provider bodies (they may contain payer information or authorization URLs).
      throw new ApiError(
        502,
        `STREAM_HTTP_${response.status}`,
        "تعذر تأكيد عملية الدفع. ستظهر نتيجة المطابقة في صفحة الاشتراك.",
      );
    }
    return response.json() as Promise<T>;
  }
  product(id: string) {
    return this.request(`/products/${providerId(id)}`);
  }
  subscription(id: string) {
    return this.request(`/subscriptions/${providerId(id)}`);
  }
  invoice(id: string) {
    return this.request(`/invoices/${providerId(id)}`);
  }
  payment(id: string) {
    return this.request(`/payments/${providerId(id)}`);
  }
  link(id: string) {
    return this.request(`/payment_links/${providerId(id)}`);
  }
  cancel(id: string) {
    return this.request(`/subscriptions/${providerId(id)}/cancel`, "POST", {
      cancel_related_invoices: true,
    });
  }
  listSubscriptions(customer: string) {
    return this.request(
      `/subscriptions?organization_consumer_id=${providerId(customer)}&limit=100`,
    );
  }
}

export function applicationUrl(): string {
  const value =
    process.env.BETTER_AUTH_URL ||
    process.env.APP_URL ||
    process.env.NEXT_PUBLIC_APP_URL;
  if (!value)
    throw new ApiError(503, "APP_URL_MISSING", "عنوان المنصة غير مهيأ.");
  const url = new URL(value);
  if (
    url.protocol !== "https:" &&
    url.hostname !== "localhost" &&
    url.hostname !== "127.0.0.1"
  )
    throw new Error("HTTPS_APP_URL_REQUIRED");
  return url.origin;
}

export function hostedUrl(value: unknown): string {
  const url = new URL(String(value));
  const configured = (
    process.env.STREAM_HOSTED_DOMAINS || "streampay.sa,stream.sa"
  )
    .split(",")
    .map((s) => s.trim());
  if (
    url.protocol !== "https:" ||
    !configured.some(
      (domain) =>
        domain &&
        (url.hostname === domain || url.hostname.endsWith("." + domain)),
    )
  )
    throw new Error("UNEXPECTED_PROVIDER_HOST");
  return url.toString();
}
