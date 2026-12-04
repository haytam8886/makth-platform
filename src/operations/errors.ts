import { ApiError } from "@/src/saas/http";
export function operationalError(error: unknown): ApiError | null {
  const message = (error as { message?: string })?.message;
  const codes: Record<string, [number, string, string]> = {
    MAKTH_SCOPE_REQUIRED: [
      403,
      "COMPANY_SCOPE_REQUIRED",
      "افتح رابط شركتك الصحيح ثم سجل الدخول.",
    ],
    MAKTH_COMPANY_UNAVAILABLE: [
      403,
      "COMPANY_NOT_PROVISIONED",
      "حساب تشغيل الشركة غير مهيأ. افتح حساب المالك للمتابعة.",
    ],
    MAKTH_COMPANY_BLOCKED: [
      403,
      "COMPANY_BLOCKED",
      "تشغيل الشركة متوقف بقرار الإدارة. تواصل مع مالك الشركة.",
    ],
    MAKTH_SUBSCRIPTION_REQUIRED: [
      402,
      "SUBSCRIPTION_REQUIRED",
      "انتهت صلاحية التشغيل. يمكن للمالك إدارة الاشتراك والفواتير من حسابه.",
    ],
    MAKTH_PLAN_INCOMPLETE: [
      403,
      "PLAN_INCOMPLETE",
      "حدود باقة الشركة غير مكتملة. تواصل مع إدارة مكث.",
    ],
    MAKTH_PLAN_LIMIT: [
      409,
      "PLAN_LIMIT",
      "وصلت الشركة إلى حد الباقة. قلل الموارد النشطة أو تواصل مع الإدارة.",
    ],
    MAKTH_SYSTEM_ACCOUNT: [
      403,
      "SYSTEM_ACCOUNT",
      "حساب النظام محمي ولا يمكن استخدامه لدخول موظف.",
    ],
  };
  const match = message && codes[message];
  return match
    ? new ApiError(...match)
    : error instanceof ApiError
      ? error
      : null;
}
