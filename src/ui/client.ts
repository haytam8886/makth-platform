"use client";
export async function api(path: string, body?: unknown, method?: string) {
  // The public design preview uses fixtures only. Server authorization is unchanged.
  if (
    typeof window !== "undefined" &&
    window.location.pathname === "/admin-preview"
  ) {
    const { adminPreviewApi } = await import("./admin-preview-data");
    return adminPreviewApi(path, body, method);
  }
  const response = await fetch(path, {
    method: method || (body === undefined ? "GET" : "POST"),
    credentials: "same-origin",
    cache: "no-store",
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw Object.assign(
      new Error(
        data.error?.message ||
          data.error ||
          data.message ||
          "تعذر إكمال الطلب. حاول مجددًا.",
      ),
      { status: response.status, code: data.code },
    );
  return data;
}
export function date(value?: string | number | null) {
  return value
    ? new Intl.DateTimeFormat("ar-SA", {
        dateStyle: "medium",
        timeStyle: "short",
        calendar: "gregory",
        numberingSystem: "latn",
      }).format(new Date(value))
    : "—";
}
export const statuses: Record<string, string> = {
  pending: "بانتظار الموافقة",
  approved: "معتمدة",
  suspended: "معلّقة",
  rejected: "مرفوضة",
  TRIALING: "فترة التجربة",
  ACTIVE: "نشط",
  CANCELLED: "ملغي",
  EXPIRED: "منتهي",
  PAST_DUE: "سداد متأخر",
  new: "جديد",
  accepted: "تم الاستلام",
  in_progress: "قيد التنفيذ",
  done: "بانتظار المراجعة",
  closed: "مكتمل",
  cancelled: "ملغي",
  maintenance: "صيانة",
  cleaning: "نظافة",
  hospitality: "ضيافة",
  reception: "استقبال",
  owner: "مالك الشركة",
  manager: "مدير التشغيل",
  tech: "فني",
  reporter: "مبلّغ",
  service: "موظف خدمات",
};
