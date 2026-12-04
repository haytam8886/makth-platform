"use client";
import { useState } from "react";
import { api } from "./client";
import OperationsUsage from "./OperationsUsage";
import {
  date,
  Empty,
  Field,
  Info,
  money,
  ResourceState,
  Table,
  Tag,
  useResource,
  type Perform,
  type Row,
} from "./admin-shared";

export default function CompanyDetail({
  id,
  revision,
  busy,
  perform,
  onBack,
}: {
  id: string;
  revision: number;
  busy: boolean;
  perform: Perform;
  onBack: () => void;
}) {
  const { data, error } = useResource(
    "/api/platform/companies/" + encodeURIComponent(id),
    revision,
  );
  const [tab, setTab] = useState("profile");
  if (!data) return <ResourceState error={error} />;
  const c = data.company;
  const login =
    typeof window === "undefined"
      ? "/company/" + c.slug
      : location.origin + "/company/" + c.slug;
  return (
    <>
      <button className="mk-textlink mka-back" onClick={onBack}>
        العودة إلى الشركات
      </button>
      <section className="mk-panel">
        <div className="mk-panel-title">
          <div>
            <h2>{c.name}</h2>
            <p>{c.owner_email}</p>
          </div>
          <Tag value={c.status} />
        </div>
        <div className="mka-tabs" role="group" aria-label="تفاصيل الشركة">
          {[
            ["profile", "بيانات الشركة"],
            ["operations", "التشغيل والاستخدام"],
            ["subscriptions", "الاشتراكات"],
            ["finance", "الفواتير والمدفوعات"],
            ["inquiries", "الاستعلامات"],
            ["history", "سجل الإجراءات"],
          ].map(([key, label]) => (
            <button
              key={key}
              aria-pressed={tab === key}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "operations" && (
          <OperationsUsage embedded operations={data.operations} />
        )}
        {tab === "profile" && (
          <>
            <Info
              items={[
                ["المالك", c.owner_name],
                ["البريد", c.owner_email],
                ["تحقق البريد", c.email_verified ? "موثّق" : "غير موثّق"],
                ["تاريخ تسجيل العميل", date(c.customer_created_at)],
                ["تاريخ إنشاء الشركة", date(c.created_at)],
                ["آخر مراجعة", date(c.reviewed_at)],
                ["مسؤول التواصل", c.contact_name],
                ["رقم التواصل", c.contact_phone],
                ["المدينة", c.city],
                ["النشاط", c.activity],
                ["مدة التجربة", c.trial_days + " يومًا"],
                [
                  "رابط دخول الشركة",
                  <a href={login} target="_blank" rel="noreferrer" dir="ltr">
                    {login}
                  </a>,
                ],
              ]}
            />
            <p className="mka-note">
              الرابط يفتح دخول الموظفين برمز PIN داخل الشركة فقط. يفتح المالك
              التطبيق من حسابه بعد التحقق من الاشتراك.
            </p>
            <form
              className="mk-form mka-review"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                perform(async () => {
                  await api(
                    "/api/platform/companies/" + encodeURIComponent(id),
                    {
                      action: f.get("action"),
                      ...(!c.trial_locked
                        ? { trialDays: Number(f.get("trialDays")) }
                        : {}),
                      note: f.get("note"),
                    },
                  );
                });
              }}
            >
              <h3>مراجعة وتفعيل الشركة</h3>
              <div className="mk-inline-form">
                <label className="mk-label">
                  القرار
                  <select
                    className="mk-input"
                    name="action"
                    defaultValue={
                      c.status === "suspended"
                        ? "approve"
                        : c.status === "approved"
                          ? "suspend"
                          : "approve"
                    }
                  >
                    <option value="approve">الموافقة / إعادة التفعيل</option>
                    {["pending", "rejected"].includes(c.status) && (
                      <option value="reject">رفض الطلب</option>
                    )}
                    <option value="suspend">تعليق الشركة وإيقاف التجديد</option>
                  </select>
                </label>
                <Field
                  label="أيام التجربة المجانية"
                  type="number"
                  name="trialDays"
                  min={0}
                  max={90}
                  defaultValue={c.trial_days}
                  disabled={c.trial_locked}
                />
              </div>
              <label className="mk-label">
                سبب القرار / ملاحظة المراجعة
                <textarea
                  className="mk-input"
                  name="note"
                  maxLength={2000}
                  defaultValue={c.review_note || ""}
                />
              </label>
              <p className="mka-note">
                {c.trial_locked
                  ? "مدة التجربة مقفلة لأن إعداد الاشتراك بدأ بالفعل."
                  : "تبدأ التجربة بعد الموافقة وتأكيد إعداد وسيلة الدفع لدى البوابة. المدة الظاهرة محفوظة لهذه الشركة."}{" "}
                التعليق لا يحذف بيانات الشركة، ولا يمنح دفع لاحق إعادة تفعيل
                تلقائية.
              </p>
              {c.cancel_follow_up && (
                <p className="mk-message error">
                  يلزم متابعة تأكيد إيقاف الخصم لدى بوابة الدفع.
                </p>
              )}
              <button className="mk-button" disabled={busy}>
                حفظ قرار المراجعة
              </button>
            </form>
          </>
        )}
        {tab === "subscriptions" && (
          <Table
            head={[
              "الباقة",
              "الحالة",
              "إنشاء الاشتراك",
              "بداية التجربة",
              "نهاية التجربة",
              "بداية أول فترة مسددة",
              "مسدد حتى",
              "الخصم القادم",
              "التجديد",
            ]}
            rows={data.subscriptions.map((s: Row) => [
              s.plan_name,
              <Tag value={s.provider_status} />,
              date(s.created_at),
              date(s.trial_start),
              date(s.trial_end),
              date(s.paid_from),
              date(s.paid_through),
              date(s.next_charge_at),
              s.cancel_at_period_end ? "متوقف" : "تلقائي",
            ])}
            empty="لم يبدأ إعداد اشتراك لهذه الشركة بعد. لا توجد تواريخ تجربة مؤكدة."
          />
        )}
        {tab === "finance" && (
          <>
            <h3>الفواتير · أحدث 100</h3>
            <Table
              head={[
                "المرجع",
                "الحالة",
                "المستحق",
                "المسدد",
                "بداية الفترة",
                "نهاية الفترة",
                "تاريخ الإصدار",
              ]}
              rows={data.invoices.map((i: Row) => [
                i.provider_invoice_id,
                <Tag value={i.status} />,
                money(i.amount_halalas),
                money(i.paid_halalas),
                date(i.period_start),
                date(i.period_end),
                date(i.created_at),
              ])}
            />
            <h3 className="mka-section-gap">المدفوعات · أحدث 100</h3>
            <Table
              head={[
                "المرجع",
                "الحالة",
                "المبلغ",
                "المسترجع",
                "تاريخ الرصد",
                "آخر مطابقة",
              ]}
              rows={data.payments.map((p: Row) => [
                p.provider_payment_id,
                <Tag value={p.status} />,
                money(p.amount_halalas),
                money(p.refund_halalas),
                date(p.first_seen_at),
                date(p.verified_at),
              ])}
            />
          </>
        )}
        {tab === "inquiries" && (
          <Table
            head={["الموضوع", "الحالة", "التاريخ"]}
            rows={data.inquiries.map((i: Row) => [
              i.subject,
              <Tag value={i.status} />,
              date(i.created_at),
            ])}
          />
        )}
        {tab === "history" && (
          <Table
            head={["الإجراء", "المنفذ", "التاريخ"]}
            rows={data.events.map((e: Row) => [
              e.action,
              e.actor_name || "النظام",
              date(e.created_at),
            ])}
          />
        )}
      </section>
    </>
  );
}
