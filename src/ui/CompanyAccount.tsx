"use client";
import { useState } from "react";
import { api } from "./client";
import {
  date,
  Field,
  Info,
  ResourceState,
  Table,
  Tag,
  useResource,
  type Row,
} from "./admin-shared";
import "./admin.css";
import { usePlatform } from "./PlatformContext";
import OperationsUsage from "./OperationsUsage";
type Run = (fn: () => Promise<void>) => Promise<void>;
export default function CompanyAccount({
  company,
  actor,
  run,
  busy,
  openBilling,
  operations,
}: {
  company: Row | null;
  actor: Row;
  run: Run;
  busy: boolean;
  openBilling: () => void;
  operations?: Row | null;
}) {
  const { settings } = usePlatform();
  const trialDays = company?.trial_days ?? settings.defaultTrialDays;
  return (
    <>
      {trialDays > 0 ? (
        <div className="mko-trial">
          <b>{trialDays}</b>
          <div>
            <h2>يومًا تجربة مجانية</h2>
            <p>
              تبدأ بعد موافقة الإدارة وإكمال إعداد وسيلة الدفع، لمرة واحدة
              للشركة. لا يُخصم مبلغ الاشتراك أثناء التجربة.
            </p>
          </div>
        </div>
      ) : (
        <section className="mk-panel">
          <h2>إعداد حساب الشركة والاشتراك</h2>
          <p>
            أرسل بيانات شركتك للمراجعة ثم اختر الباقة المناسبة بعد موافقة
            الإدارة.
          </p>
        </section>
      )}
      <ol className="mko-steps">
        <li data-done="true">
          <strong>1. تحقق البريد</strong>تم تأكيد بريد حسابك
        </li>
        <li data-done={Boolean(company)}>
          <strong>2. طلب الشركة</strong>
          {company ? "وصل طلبك للإدارة" : "أكمل بيانات شركتك أدناه"}
        </li>
        <li data-done={company?.status === "approved"}>
          <strong>3. موافقة الإدارة</strong>
          {company ? <Tag value={company.status} /> : "بانتظار طلب الشركة"}
        </li>
        <li>
          <strong>4. إعداد الدفع والتجربة</strong>اختر الباقة وأكمل إعداد الدفع
          بعد الموافقة
        </li>
      </ol>
      {!company ? (
        <section className="mk-panel">
          <h2>إنشاء حساب شركة</h2>
          <p>
            كل حساب مالك يرتبط بشركة واحدة، ولكل شركة بيانات واشتراك وفواتير
            مستقلة.
          </p>
          {!settings.registrationEnabled ? (
            <p role="status" className="mk-message">
              استقبال شركات جديدة متوقف مؤقتًا. تواصل مع إدارة المنصة للمتابعة.
            </p>
          ) : (
            <form
              className="mk-form"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                run(async () => {
                  await api("/api/company", Object.fromEntries(f));
                });
              }}
            >
              <div className="mk-inline-form">
                <Field
                  label="اسم الشركة"
                  name="name"
                  required
                  minLength={2}
                  maxLength={120}
                />
                <Field
                  label="معرّف رابط الشركة"
                  name="slug"
                  required
                  minLength={3}
                  maxLength={48}
                  pattern="[a-z0-9][a-z0-9-]{1,46}[a-z0-9]"
                  dir="ltr"
                  placeholder="my-company"
                />
              </div>
              <ProfileFields actor={actor} />
              <button className="mk-button" disabled={busy}>
                إرسال طلب الشركة للمراجعة
              </button>
            </form>
          )}
        </section>
      ) : (
        <>
          <section className="mk-panel">
            <div className="mk-panel-title">
              <h2>{company.name}</h2>
              <Tag value={company.status} />
            </div>
            <Info
              items={[
                ["المالك", actor.name],
                ["البريد", actor.email],
                ["تاريخ إنشاء الشركة", date(company.created_at)],
                ["آخر مراجعة", date(company.reviewed_at)],
                [
                  "رابط دخول الشركة",
                  <a href={"/company/" + company.slug} dir="ltr">
                    {typeof location === "undefined" ? "" : location.origin}
                    /company/{company.slug}
                  </a>,
                ],
              ]}
            />
            {company.review_note && (
              <p className="mk-message">
                ملاحظة الإدارة: {company.review_note}
              </p>
            )}
            <div className="mk-actions">
              <button
                className="mk-button"
                disabled={busy || !operations?.access?.allowed}
                onClick={() =>
                  run(async () => {
                    const result = await api("/api/company/launch", {});
                    location.assign(result.url);
                  })
                }
              >
                {operations?.linked
                  ? "فتح تطبيق الصيانة"
                  : "تهيئة وفتح تطبيق الصيانة"}
              </button>
              <button className="mk-button" onClick={openBilling}>
                الاشتراك والتجربة والفواتير
              </button>
            </div>
            <p className="mka-note">
              التعليق أو انتهاء الاشتراك لا يحذف سجلات الشركة. لا تُنقل لك بيانات
              شركات أخرى بتغيير الرابط.
            </p>
          </section>
          <section className="mk-panel">
            <h2>بيانات التواصل</h2>
            <form
              className="mk-form"
              key={company.updated_at}
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                run(async () => {
                  await api("/api/company", Object.fromEntries(f), "PATCH");
                });
              }}
            >
              <ProfileFields actor={actor} company={company} />
              <button className="mk-button" disabled={busy}>
                حفظ بيانات التواصل
              </button>
            </form>
          </section>
          <OperationsUsage operations={operations} />
        </>
      )}
    </>
  );
}
function ProfileFields({ actor, company }: { actor: Row; company?: Row }) {
  return (
    <>
      <div className="mk-inline-form">
        <Field
          label="مسؤول التواصل"
          name="contactName"
          maxLength={120}
          defaultValue={company?.contact_name || actor.name}
        />
        <Field
          label="رقم التواصل"
          name="contactPhone"
          type="tel"
          maxLength={40}
          dir="ltr"
          defaultValue={company?.contact_phone || ""}
        />
      </div>
      <div className="mk-inline-form">
        <Field
          label="المدينة"
          name="city"
          maxLength={100}
          defaultValue={company?.city || ""}
        />
        <Field
          label="نشاط الشركة"
          name="activity"
          maxLength={120}
          defaultValue={company?.activity || ""}
          placeholder="فنادق، شقق مخدومة…"
        />
      </div>
    </>
  );
}
export function OwnerSupport({ run, busy }: { run: Run; busy: boolean }) {
  const { settings } = usePlatform();
  const [revision, setRevision] = useState(0),
    { data, error } = useResource("/api/company/inquiries", revision);
  return (
    <>
      <section className="mk-panel">
        <h2>استعلامات ودعم الشركة</h2>
        <p>تظهر طلبات شركتك فقط، حتى لو غُيّر معرّف الشركة في الرابط.</p>
        {!data ? (
          <ResourceState error={error} />
        ) : (
          <Table
            head={["الموضوع", "طلبك", "الحالة", "رد إدارة مكث", "التاريخ"]}
            rows={data.inquiries.map((i: Row) => [
              i.subject,
              <span className="mka-request-text">{i.message}</span>,
              <Tag value={i.status} />,
              i.response || "بانتظار الرد",
              date(i.created_at),
            ])}
          />
        )}
      </section>
      <section className="mk-panel">
        <h2>إرسال استعلام جديد</h2>
        {!settings.companyInquiriesEnabled ? (
          <p role="status">
            استقبال طلبات الدعم متوقف مؤقتًا. الطلبات السابقة وردودها تبقى متاحة.
          </p>
        ) : (
          <>
            <form
              className="mk-form"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget,
                  f = new FormData(form);
                run(async () => {
                  await api("/api/company/inquiries", Object.fromEntries(f));
                  form.reset();
                  setRevision((r) => r + 1);
                });
              }}
            >
              <label className="mk-label">
                نوع الطلب
                <select className="mk-input" name="kind">
                  <option value="support">دعم الحساب</option>
                  <option value="billing">الاشتراك والفواتير</option>
                  <option value="sales">استفسار عن الخدمة</option>
                </select>
              </label>
              <Field
                label="الموضوع"
                name="subject"
                required
                minLength={3}
                maxLength={160}
              />
              <label className="mk-label">
                تفاصيل الاستعلام
                <textarea
                  className="mk-input"
                  name="message"
                  required
                  minLength={10}
                  maxLength={4000}
                />
              </label>
              <button className="mk-button" disabled={busy}>
                إرسال الاستعلام
              </button>
            </form>
          </>
        )}
      </section>
    </>
  );
}
