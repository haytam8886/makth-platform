"use client";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "./client";
import {
  date,
  Field,
  Info,
  ResourceState,
  Table,
  useResource,
  type Perform,
  type Row,
} from "./admin-shared";
import { Plans } from "./AdminViews";
import {
  SECRET_KEYS,
  type SecretKey,
  type PlatformSettings as Config,
} from "@/src/settings/schema";
const tabs = [
  ["general", "الهوية والتواصل"],
  ["registration", "التسجيل والتجربة"],
  ["support", "الاستعلامات"],
  ["email", "البريد"],
  ["payments", "الدفع والتنبيهات"],
  ["reports", "التقارير"],
  ["plans", "الباقات والحدود"],
  ["access", "حسابات الإدارة"],
  ["paths", "المسارات والربط"],
] as const;
type Tab = (typeof tabs)[number][0];
type SecretChange = { value?: string; clear?: boolean };
export default function PlatformSettings({
  revision,
  perform,
  busy,
}: {
  revision: number;
  perform: Perform;
  busy: boolean;
}) {
  const { data, error } = useResource("/api/platform/settings", revision);
  const [tab, setTab] = useState<Tab>("general"),
    [draft, setDraft] = useState<Config | null>(null),
    [secrets, setSecrets] = useState<Partial<Record<SecretKey, SecretChange>>>(
      {},
    ),
    [testing, setTesting] = useState(false),
    [testResult, setTestResult] = useState(""),
    [reminderText, setReminderText] = useState("");
  useEffect(() => {
    if (data) {
      setDraft(data.config);
      setReminderText(data.config.reminderDays.join(", "));
      setSecrets({});
    }
  }, [data]);
  if (!data || !draft) return <ResourceState error={error} />;
  const set = <K extends keyof Config>(key: K, value: Config[K]) =>
    setDraft({ ...draft, [key]: value });
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(data.config) ||
    reminderText !== data.config.reminderDays.join(", ") ||
    Object.values(secrets).some((s) => s.clear || s.value);
  async function test(service: "email" | "payments") {
    setTesting(true);
    setTestResult("");
    try {
      const result = await api("/api/platform/settings/test", { service });
      setTestResult(result.message);
    } catch (e) {
      setTestResult((e as Error).message);
    } finally {
      setTesting(false);
    }
  }
  const input = (
    key: keyof Config,
    label: string,
    type = "text",
    options: Row = {},
  ) => (
    <label className="mk-label">
      {label}
      <input
        className="mk-input"
        type={type}
        value={String(draft[key] ?? "")}
        onChange={(e) =>
          set(
            key,
            (type === "number"
              ? Number(e.target.value)
              : e.target.value) as never,
          )
        }
        {...options}
      />
      <small className="mks-effect">{data.bindings[key]}</small>
    </label>
  );
  const toggle = (key: keyof Config, label: string) => (
    <label className="mk-check mks-toggle">
      <input
        type="checkbox"
        checked={Boolean(draft[key])}
        onChange={(e) => set(key, e.target.checked as never)}
      />
      <span>
        <strong>{label}</strong>
        <small className="mks-effect">{data.bindings[key]}</small>
      </span>
    </label>
  );
  const secret = (key: SecretKey, label: string) => {
    const state = data.secrets[key];
    return (
      <div className="mks-secret">
        <label className="mk-label">
          {label}
          <input
            className="mk-input"
            type="password"
            name={key}
            autoComplete="new-password"
            value={secrets[key]?.value || ""}
            placeholder={
              state.configured
                ? "مهيأ ••••" + state.lastFour + " — اتركه فارغًا للإبقاء عليه"
                : "لم يُضبط بعد"
            }
            onChange={(e) =>
              setSecrets({ ...secrets, [key]: { value: e.target.value } })
            }
          />
        </label>
        <small>
          {state.source === "stored"
            ? "محفوظ مشفرًا"
            : state.source === "environment"
              ? "مهيأ من بيئة التشغيل"
              : state.source === "disabled"
                ? "معطّل من اللوحة"
                : "غير مهيأ"}
          {state.updatedAt ? " · " + date(state.updatedAt) : ""}
        </small>
        {state.configured && (
          <label className="mk-check">
            <input
              type="checkbox"
              checked={secrets[key]?.clear === true}
              onChange={(e) =>
                setSecrets({
                  ...secrets,
                  [key]: e.target.checked ? { clear: true } : {},
                })
              }
            />
            تعطيل هذا المفتاح عند الحفظ
          </label>
        )}
      </div>
    );
  };
  return (
    <>
      <section className="mk-panel">
        <div className="mk-panel-title">
          <div>
            <h2>إعدادات المنصة</h2>
            <p>إعدادات محفوظة في قاعدة البيانات. كل حقل يوضح موضع تأثيره.</p>
          </div>
          <small>الإصدار {data.version}</small>
        </div>
        <div
          className="mka-tabs mks-tabs"
          role="group"
          aria-label="أقسام الإعدادات"
        >
          {tabs.map(([id, label]) => (
            <button
              type="button"
              key={id}
              aria-pressed={tab === id}
              onClick={() => {
                setTab(id);
                setTestResult("");
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {dirty && (
          <p className="mk-message" role="status">
            لديك تغييرات غير محفوظة. احفظها لتصبح فعالة في المنصة.
          </p>
        )}
        {tab === "plans" ? (
          <p>
            أسعار الباقات وحدودها في القسم أدناه. إصدار جديد يحفظ شروط
            الاشتراكات السابقة.
          </p>
        ) : tab === "access" ? (
          <AdminAccess
            revision={revision}
            perform={perform}
            busy={busy || dirty}
          />
        ) : tab === "paths" ? (
          <Paths data={data} />
        ) : (
          <form
            className="mk-form"
            onSubmit={(e) => {
              e.preventDefault();
              perform(async () => {
                await api(
                  "/api/platform/settings",
                  {
                    version: data.version,
                    config: {
                      ...draft,
                      reminderDays: reminderText
                        .split(/[،,]/)
                        .map((s) => s.trim())
                        .filter(Boolean)
                        .map(Number),
                    },
                    secrets,
                  },
                  "PATCH",
                );
                setSecrets({});
                window.dispatchEvent(new Event("makth-settings-updated"));
              });
            }}
          >
            {tab === "general" && (
              <>
                <div className="mk-inline-form">
                  {input("platformName", "اسم المنصة", "text", {
                    minLength: 2,
                    maxLength: 60,
                    required: true,
                  })}
                  {input("supportEmail", "بريد الدعم المنشور", "email", {
                    maxLength: 254,
                    dir: "ltr",
                  })}
                </div>
                <label className="mk-label">
                  تعريف المنصة
                  <textarea
                    className="mk-input"
                    value={draft.platformDescription}
                    minLength={5}
                    maxLength={400}
                    required
                    onChange={(e) => set("platformDescription", e.target.value)}
                  />
                  <small className="mks-effect">
                    {data.bindings.platformDescription}
                  </small>
                </label>
                {input("supportPhone", "رقم التواصل المنشور", "tel", {
                  maxLength: 40,
                  dir: "ltr",
                })}
              </>
            )}
            {tab === "registration" && (
              <>
                {toggle("registrationEnabled", "استقبال حسابات شركات جديدة")}
                {input(
                  "defaultTrialDays",
                  "التجربة الافتراضية بالأيام",
                  "number",
                  { min: 0, max: 90, step: 1, required: true },
                )}
                <p className="mka-note">
                  القيمة الجديدة تخص الشركات التي تُنشأ لاحقًا. لا تغيّر تجربة شركة
                  قائمة أو مواعيد بوابة الدفع. صفر يلغي عرض التجربة للحسابات
                  الجديدة. موافقة الإدارة وتأكيد إعداد الدفع مطلوبان دائمًا.
                  الدعوات الإدارية تبقى قابلة للتسجيل عند إغلاق تسجيل الشركات.
                </p>
              </>
            )}
            {tab === "support" && (
              <>
                {toggle("contactEnabled", "تفعيل نموذج التواصل في صفحة الهبوط")}
                {toggle(
                  "companyInquiriesEnabled",
                  "السماح بإرسال دعم من حساب الشركة",
                )}
                {input(
                  "inquiryHourlyLimit",
                  "الحد الأعلى للطلبات لكل صاحب حساب / عنوان اتصال في الساعة",
                  "number",
                  { min: 1, max: 50, step: 1, required: true },
                )}
                <p className="mka-note">
                  إيقاف الاستقبال لا يخفي الطلبات السابقة أو ردودها.
                </p>
              </>
            )}
            {tab === "email" && (
              <>
                <div className="mk-inline-form">
                  {input("emailFrom", "مرسل البريد الموثق لدى Resend", "text", {
                    maxLength: 320,
                    placeholder: "Makth <hello@your-domain.com>",
                    dir: "ltr",
                  })}
                  {input("emailReplyTo", "بريد الرد (اختياري)", "email", {
                    maxLength: 254,
                    dir: "ltr",
                  })}
                </div>
                {secret("RESEND_API_KEY", "مفتاح Resend API")}
                <p className="mka-note">
                  المفتاح الجديد يُحفظ مشفرًا ولا يُعاد إلى المتصفح. يجب توثيق نطاق
                  المرسل لدى Resend. اختيار التعطيل يمنع استخدام قيمة البيئة
                  أيضًا، حتى تضبط مفتاحًا جديدًا.
                </p>
                <button
                  type="button"
                  className="mk-button secondary"
                  disabled={busy || testing || dirty}
                  onClick={() => test("email")}
                >
                  {testing ? "جارٍ الاختبار…" : "إرسال اختبار إلى بريد حسابي"}
                </button>
                <p className="mka-note">
                  احفظ الإعدادات أولًا. يُرسل الاختبار إلى بريد الإدارة الحالي
                  فقط، ولا يرسل رسائل إلى العملاء.
                </p>
              </>
            )}
            {tab === "payments" && (
              <>
                {toggle("checkoutEnabled", "السماح بإعداد اشتراكات جديدة")}
                <p className="mka-note">
                  هذا المفتاح لا يلغي أو يوقف الخصومات والتجديدات القائمة. إيقاف
                  تجديد شركة يتم من ملف الاشتراك أو بوابة العميل.
                </p>
                <div className="mk-inline-form">
                  {secret("STREAM_API_KEY", "مفتاح StreamPay API")}
                  {secret("STREAM_API_SECRET", "سر StreamPay API")}
                </div>
                {secret("STREAM_WEBHOOK_SECRET", "سر توقيع Webhook")}
                {input(
                  "streamBranchId",
                  "معرّف فرع StreamPay (اختياري)",
                  "text",
                  { maxLength: 36, dir: "ltr" },
                )}
                <Info
                  items={[
                    [
                      "رابط Webhook",
                      <code dir="ltr">
                        {data.canonicalOrigin}/api/webhooks/streampay
                      </code>,
                    ],
                    ["العملة", "SAR — الريال السعودي"],
                    [
                      "حالة Webhook",
                      "حفظ السر لا يثبت وصول الأحداث؛ اختبر حدثًا من لوحة البوابة.",
                    ],
                  ]}
                />
                <button
                  type="button"
                  className="mk-button secondary"
                  disabled={busy || testing || dirty}
                  onClick={() => test("payments")}
                >
                  {testing ? "جارٍ الاختبار…" : "اختبار قراءة المنتجات دون خصم"}
                </button>
                {toggle(
                  "billingNoticesEnabled",
                  "إرسال تنبيهات التجربة والتجديد وتعثر السداد",
                )}
                <label className="mk-label">
                  أيام التذكير قبل الموعد
                  <input
                    className="mk-input"
                    value={reminderText}
                    onChange={(e) => setReminderText(e.target.value)}
                    placeholder="7, 3, 1"
                  />
                  <small className="mks-effect">
                    {data.bindings.reminderDays} · من 1 إلى 90 يومًا، دون تكرار.
                  </small>
                </label>
                <p className="mka-note">
                  التنبيهات تحتاج تشغيل عامل الفوترة المجدول. تردد Vercel
                  والأسرار الجذرية لا تُغيّر من هذه الصفحة.
                </p>
              </>
            )}
            {tab === "reports" && (
              <>
                {input(
                  "reportRangeDays",
                  "عدد أيام التقرير الافتراضي",
                  "number",
                  { min: 1, max: 365, step: 1, required: true },
                )}
                <label className="mk-label">
                  المنطقة الزمنية لأيام التقارير
                  <select
                    className="mk-input"
                    value={draft.reportTimeZone}
                    onChange={(e) =>
                      set(
                        "reportTimeZone",
                        e.target.value as Config["reportTimeZone"],
                      )
                    }
                  >
                    <option value="UTC">UTC</option>
                    <option value="Asia/Riyadh">توقيت الرياض</option>
                  </select>
                  <small className="mks-effect">
                    {data.bindings.reportTimeZone}
                  </small>
                </label>
                <p className="mka-note">
                  يؤثر التغيير في حدود اليوم والتوزيع اليومي وتصدير CSV. مبالغ
                  وتواريخ بوابة الدفع الأصلية لا تُعدّل.
                </p>
              </>
            )}
            {testResult && (
              <p className="mk-message" role="status">
                {testResult}
              </p>
            )}
            <div className="mks-save">
              <button
                className="mk-button"
                disabled={busy || testing || !dirty}
              >
                {busy ? "جارٍ الحفظ…" : "حفظ إعدادات المنصة"}
              </button>
              <span>
                تظهر القيم الجديدة بعد حفظها وإعادة تحميل الصفحات المفتوحة.
              </span>
            </div>
          </form>
        )}
      </section>
      {tab === "plans" && (
        <Plans revision={revision} perform={perform} busy={busy} />
      )}
    </>
  );
}
function AdminAccess({
  revision,
  perform,
  busy,
}: {
  revision: number;
  perform: Perform;
  busy: boolean;
}) {
  const { data, error } = useResource("/api/platform/access", revision);
  if (!data) return <ResourceState error={error} />;
  return (
    <>
      <h3>حسابات إدارة المنصة</h3>
      <Table
        head={[
          "الاسم",
          "البريد",
          "البريد موثق",
          "المصادقة",
          "تاريخ منح الإدارة",
        ]}
        rows={data.admins.map((a: Row) => [
          a.name,
          a.email,
          a.email_verified ? "نعم" : "لا",
          a.mfa_enabled ? "مفعّلة" : "بانتظار التفعيل",
          date(a.created_at),
        ])}
      />
      <form
        className="mk-form mka-section-gap"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget,
            email = String(new FormData(form).get("email"));
          perform(async () => {
            await api("/api/platform/access", { email });
            form.reset();
          });
        }}
      >
        <Field
          label="بريد حساب الإدارة الجديد"
          name="email"
          required
          type="email"
          maxLength={254}
          dir="ltr"
        />
        <p className="mka-note">
          يصل رابط لمدة 24 ساعة. لا تُمنح الصلاحية حتى يتحقق البريد وتُقبل الدعوة،
          ويتطلب الدخول إلى البيانات مصادقة إضافية لكل جلسة.
        </p>
        <button className="mk-button" disabled={busy}>
          إرسال دعوة إدارة
        </button>
      </form>
      <h3>آخر الدعوات</h3>
      <Table
        head={["البريد", "تنتهي في", "الحالة", ""]}
        rows={data.invites.map((i: Row) => [
          i.email,
          date(i.expires_at),
          i.used_at
            ? "مقبولة"
            : i.revoked_at
              ? "ملغاة"
              : new Date(i.expires_at).getTime() < Date.now()
                ? "منتهية"
                : "بانتظار القبول",
          !i.used_at && !i.revoked_at && (
            <button
              className="mk-textlink"
              disabled={busy}
              onClick={() =>
                perform(async () => {
                  await api("/api/platform/access", {
                    action: "revoke",
                    id: i.id,
                  });
                })
              }
            >
              إلغاء الدعوة
            </button>
          ),
        ])}
      />
    </>
  );
}
function Paths({ data }: { data: Row }) {
  const origin = data.canonicalOrigin;
  return (
    <>
      <h3>الدخول والمسارات المرتبطة</h3>
      <Info
        items={[
          ["بريد جلستي", data.actor.email],
          ["العنوان المعتمد", <span dir="ltr">{origin}</span>],
          ["حماية الإدارة", "بريد موثق + مصادقة إضافية"],
          [
            "كلمة المرور",
            "يختارها صاحب الحساب. لا تُحفظ أو تُعرض كنص في اللوحة.",
          ],
        ]}
      />
      <Table
        head={["المسار", "الوظيفة", "الوصول"]}
        rows={[
          [
            "/landing",
            "الهبوط والتسجيل والتواصل",
            <a href="/landing" target="_blank" rel="noreferrer">
              فتح الهبوط
            </a>,
          ],
          [
            "/account",
            "تسجيل الدخول والتحقق والاستعادة",
            <a href="/account" target="_blank" rel="noreferrer">
              فتح الدخول
            </a>,
          ],
          [
            "/account?mode=register",
            "تسجيل شركة جديدة وفق إعداد الاستقبال",
            <a href="/account?mode=register" target="_blank" rel="noreferrer">
              فتح التسجيل
            </a>,
          ],
          [
            "/workspace",
            "الإدارة أو شركة المالك حسب هويته",
            "محمي بالجلسة والصلاحية",
          ],
          [
            "/company/[slug]",
            "دخول الموظفين بـPIN ضمن الشركة المحددة",
            "الرابط في ملف كل شركة",
          ],
          [
            "/api/company/launch",
            "تهيئة التشغيل ودخول المالك إليه",
            "بريد المالك الموثق + موافقة الشركة + اشتراك صالح",
          ],
          [
            "/api/platform/settings",
            "قراءة وحفظ الإعدادات",
            "إدارة + مصادقة + فحص مصدر الطلب",
          ],
          [
            "/api/webhooks/streampay",
            "تأكيد أحداث الدفع من جسم الطلب الخام",
            "توقيع البوابة",
          ],
          [
            "/api/jobs/billing",
            "المطابقة والتنبيهات دون خصم مستقل",
            "سر المجدول",
          ],
          [
            "/",
            "تطبيق الصيانة الأصلي المستقل",
            <a href="/" target="_blank" rel="noreferrer">
              فتح التطبيق
            </a>,
          ],
        ]}
      />
      <h3 className="mka-section-gap">مواضع تأثير الإعدادات في الكود</h3>
      <Table
        head={["المفتاح", "موضع التأثير"]}
        rows={Object.entries(data.bindings).map(([key, value]) => [
          <code dir="ltr">{key}</code>,
          value as ReactNode,
        ])}
      />
      <p className="mka-note">
        إعدادات التشغيل وPIN وتواتر المجدول وعنوان الجلسات ومفتاح التشفير الجذري
        تبقى ضمن إعداد التطبيق وبيئة الاستضافة. هذه الصفحة لا تدّعي تغييرها من
        اللوحة.
      </p>
    </>
  );
}
