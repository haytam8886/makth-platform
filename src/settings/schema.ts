export const DEFAULT_SETTINGS = {
  platformName: "مكث",
  platformDescription:
    "بلاغات الصيانة، فريق العمل، وصور الإنجاز في مكان واحد. تابع صيانة فندقك من تسجيل العطل وإسناده للفني، حتى مراجعة الإصلاح وإغلاق البلاغ.",
  supportEmail: "",
  supportPhone: "",
  registrationEnabled: true,
  defaultTrialDays: 14,
  contactEnabled: true,
  companyInquiriesEnabled: true,
  inquiryHourlyLimit: 5,
  checkoutEnabled: true,
  billingNoticesEnabled: true,
  reminderDays: [7, 3, 1],
  reportRangeDays: 30,
  reportTimeZone: "UTC" as "UTC" | "Asia/Riyadh",
  emailFrom: "",
  emailReplyTo: "",
  streamBranchId: "",
};
export type PlatformSettings = typeof DEFAULT_SETTINGS;
export type PublicSettings = Pick<
  PlatformSettings,
  | "platformName"
  | "platformDescription"
  | "supportEmail"
  | "supportPhone"
  | "registrationEnabled"
  | "defaultTrialDays"
  | "contactEnabled"
  | "companyInquiriesEnabled"
  | "checkoutEnabled"
  | "reportRangeDays"
  | "reportTimeZone"
>;
export const PUBLIC_SETTING_KEYS = [
  "platformName",
  "platformDescription",
  "supportEmail",
  "supportPhone",
  "registrationEnabled",
  "defaultTrialDays",
  "contactEnabled",
  "companyInquiriesEnabled",
  "checkoutEnabled",
  "reportRangeDays",
  "reportTimeZone",
] as const;
export const SECRET_KEYS = [
  "RESEND_API_KEY",
  "STREAM_API_KEY",
  "STREAM_API_SECRET",
  "STREAM_WEBHOOK_SECRET",
] as const;
export type SecretKey = (typeof SECRET_KEYS)[number];
export const SETTING_BINDINGS: Record<keyof PlatformSettings, string> = {
  platformName: "اسم المنصة في الهبوط والحسابات ورسائل البريد",
  platformDescription: "تعريف المنصة في واجهة الهبوط",
  supportEmail: "رابط بريد الدعم في الهبوط",
  supportPhone: "رقم التواصل في الهبوط",
  registrationEnabled: "بوابة التسجيل في الخادم وإنشاء حسابات الشركات",
  defaultTrialDays:
    "التجربة الافتراضية عند إنشاء شركة جديدة، ونص التسجيل والهبوط",
  contactEnabled: "نموذج التواصل العام وواجهة API الخاصة به",
  companyInquiriesEnabled: "إرسال الدعم من حساب الشركة وواجهة API الخاصة به",
  inquiryHourlyLimit: "حد إرسال الاستعلامات في الخادم لكل ساعة",
  checkoutEnabled:
    "إنشاء جلسة إعداد اشتراك جديدة فقط؛ لا يوقف التجديدات القائمة",
  billingNoticesEnabled: "إنشاء وإرسال التنبيهات المجدولة من عامل الفوترة",
  reminderDays: "مواعيد التنبيه قبل نهاية التجربة أو موعد الخصم",
  reportRangeDays: "الفترة الافتراضية للتقارير والتصدير",
  reportTimeZone: "حدود الأيام والتجميع اليومي للتقارير",
  emailFrom: "مرسل رسائل التحقق والاستعادة والدعوات والتنبيهات",
  emailReplyTo: "بريد الرد على رسائل المنصة",
  streamBranchId: "ترويسة الفرع عند استدعاء StreamPay",
};
