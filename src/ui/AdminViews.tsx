"use client";
import { useState } from "react";
import { api } from "./client";
import { usePlatform, reportDefaults } from "./PlatformContext";
import {
  date,
  Empty,
  Field,
  Filter,
  Info,
  money,
  Pager,
  ResourceState,
  Stat,
  Table,
  Tag,
  useResource,
  type Perform,
  type Row,
} from "./admin-shared";
const companyStates: [string, string][] = [
  ["pending", "بانتظار الموافقة"],
  ["approved", "معتمدة"],
  ["suspended", "معلّقة"],
  ["rejected", "مرفوضة"],
];
const paymentStates: [string, string][] = [
  ["COMPLETED", "مكتمل"],
  ["PENDING", "قيد الانتظار"],
  ["FAILED", "فشل"],
  ["REFUNDED", "مسترجع"],
];
const inquiryStates: [string, string][] = [
  ["open", "جديد"],
  ["in_progress", "قيد المتابعة"],
  ["waiting", "بانتظار العميل"],
  ["resolved", "تم الحل"],
];
type Props = { revision: number; openCompany: (id: string) => void };

export function Overview({
  revision,
  openCompany,
}: {
  revision: number;
  openCompany: (id: string) => void;
}) {
  const { data, error } = useResource("/api/platform/overview", revision);
  if (!data) return <ResourceState error={error} />;
  const s = data.summary;
  return (
    <>
      <div className="mka-stats">
        {[
          ["العملاء المسجلون", s.customers],
          ["الشركات", s.companies],
          ["بانتظار الموافقة", s.pending_companies],
          ["استعلامات مفتوحة", s.open_inquiries],
          ["شركات في التجربة", s.trialing],
          ["اشتراكات مسددة وسارية", s.paid_active],
          ["شركات معتمدة", s.approved_companies],
          ["المسدد المؤكد في الفواتير", money(s.confirmed_paid_halalas)],
        ].map(([label, value]) => (
          <Stat key={label} label={label} value={value} />
        ))}
      </div>
      <section className="mk-panel">
        <div className="mk-panel-title">
          <h2>أحدث طلبات الشركات</h2>
          <a
            href="/account?mode=register"
            className="mk-textlink"
            target="_blank"
            rel="noreferrer"
          >
            رابط تسجيل شركة جديدة
          </a>
        </div>
        <Table
          head={["الشركة", "المالك", "الحالة", "تاريخ الطلب", ""]}
          rows={data.recent.map((c: Row) => [
            c.name,
            c.owner_email,
            <Tag value={c.status} />,
            date(c.created_at),
            <button className="mk-textlink" onClick={() => openCompany(c.id)}>
              ملف الشركة
            </button>,
          ])}
        />
      </section>
      <section className="mk-panel">
        <h2>تجارب وخصومات خلال 7 أيام</h2>
        <Table
          head={[
            "الشركة",
            "الباقة",
            "نهاية التجربة",
            "مسدد حتى",
            "الخصم القادم",
          ]}
          rows={data.upcoming.map((s: Row) => [
            <button
              className="mk-textlink"
              onClick={() => openCompany(s.company_id)}
            >
              {s.company_name}
            </button>,
            s.plan_name,
            date(s.trial_end),
            date(s.paid_through),
            date(s.next_charge_at),
          ])}
        />
      </section>
      <section className="mk-panel">
        <h2>جاهزية استقبال الشركات</h2>
        <Info
          items={[
            [
              "التجربة الافتراضية",
              data.readiness.defaultTrialDays + " يومًا مجانًا",
            ],
            [
              "البريد والتحقق",
              data.readiness.email
                ? "مهيأ — يحتاج اختبار وصول فعلي"
                : "بانتظار ربط خدمة البريد",
            ],
            [
              "بوابة الدفع",
              data.readiness.payments
                ? "مفاتيح مهيأة — يلزم قبول البوابة"
                : "بانتظار حساب StreamPay",
            ],
            ["بداية التجربة", "موافقة الإدارة ثم تأكيد إعداد وسيلة الدفع"],
            ["الموافقة على الشركة", "لا تبدأ اشتراكًا أو خصمًا بمفردها"],
          ]}
        />
      </section>
    </>
  );
}

export function Companies({ revision, openCompany }: Props) {
  const [filter, setFilter] = useState({ q: "", status: "", offset: 0 });
  const { data, error } = useResource(
    "/api/platform/companies?" +
      new URLSearchParams({ ...filter, offset: String(filter.offset) }),
    revision,
  );
  return (
    <section className="mk-panel">
      <div className="mk-panel-title">
        <h2>الشركات وطلبات التفعيل</h2>
        <a
          href="/account?mode=register"
          target="_blank"
          rel="noreferrer"
          className="mk-button secondary"
        >
          تسجيل شركة جديدة
        </a>
      </div>
      <Filter
        statuses={companyStates}
        onChange={(q, status) => setFilter({ q, status, offset: 0 })}
      />
      {!data ? (
        <ResourceState error={error} />
      ) : (
        <>
          <Table
            head={[
              "الشركة والمالك",
              "الحالة",
              "التجربة",
              "تاريخ الإنشاء",
              "الباقة",
              "نهاية التجربة",
              "مسدد حتى",
              "",
            ]}
            rows={data.companies.map((c: Row) => [
              <>
                <strong>{c.name}</strong>
                <small className="mka-block">{c.owner_email}</small>
              </>,
              <Tag value={c.status} />,
              c.trial_days + " يومًا",
              date(c.created_at),
              c.plan_name || "لم تُحدد",
              date(c.trial_end),
              date(c.paid_through),
              <button className="mk-textlink" onClick={() => openCompany(c.id)}>
                ملف الشركة
              </button>,
            ])}
          />
          <Pager
            total={data.total}
            offset={filter.offset}
            onChange={(offset) => setFilter({ ...filter, offset })}
          />
        </>
      )}
    </section>
  );
}

export function Customers({ revision, openCompany }: Props) {
  const [filter, setFilter] = useState({ q: "", offset: 0 });
  const { data, error } = useResource(
    "/api/platform/customers?" +
      new URLSearchParams({ ...filter, offset: String(filter.offset) }),
    revision,
  );
  return (
    <section className="mk-panel">
      <h2>العملاء وحسابات الملاك</h2>
      <p>
        يشمل الحسابات التي لم تُنشئ شركة بعد. حسابات إدارة المنصة مستبعدة من هذه
        القائمة.
      </p>
      <Filter onChange={(q) => setFilter({ q, offset: 0 })} />
      {!data ? (
        <ResourceState error={error} />
      ) : (
        <>
          <Table
            head={[
              "العميل",
              "البريد",
              "توثيق البريد",
              "الشركة",
              "الحالة",
              "التواصل",
              "تاريخ التسجيل",
              "آخر جلسة مسجلة",
            ]}
            rows={data.customers.map((u: Row) => [
              u.name,
              u.email,
              u.email_verified ? "موثّق" : "غير موثّق",
              u.company_id ? (
                <button
                  className="mk-textlink"
                  onClick={() => openCompany(u.company_id)}
                >
                  {u.company_name}
                </button>
              ) : (
                "لم ينشئ شركة"
              ),
              u.company_status ? <Tag value={u.company_status} /> : "—",
              u.contact_phone || "—",
              date(u.created_at),
              date(u.last_session_at),
            ])}
          />
          <Pager
            total={data.total}
            offset={filter.offset}
            onChange={(offset) => setFilter({ ...filter, offset })}
          />
        </>
      )}
    </section>
  );
}

export function Ledger({
  kind,
  revision,
  openCompany,
}: Props & { kind: "subscriptions" | "payments" | "invoices" }) {
  const [filter, setFilter] = useState({ q: "", status: "", offset: 0 });
  const { data, error } = useResource(
    "/api/platform/ledger?" +
      new URLSearchParams({ ...filter, kind, offset: String(filter.offset) }),
    revision,
  );
  const subs = kind === "subscriptions";
  return (
    <section className="mk-panel">
      <h2>
        {subs
          ? "الاشتراكات والتجارب"
          : kind === "payments"
            ? "المدفوعات والاسترجاعات"
            : "فواتير الاشتراك"}
      </h2>
      <p>
        {subs
          ? "التواريخ مؤكدة من البوابة؛ إنشاء الشركة أو إصدار فاتورة لا يمدد الفترة المسددة."
          : "السجلات الفعلية من بوابة الدفع. فواتير الصيانة منفصلة عن فواتير اشتراك المنصة."}
      </p>
      <Filter
        key={kind}
        statuses={
          subs
            ? [
                ["TRIALING", "تجربة"],
                ["ACTIVE", "نشط"],
                ["PAST_DUE", "سداد متأخر"],
                ["CANCELLED", "ملغي"],
                ["EXPIRED", "منتهي"],
              ]
            : paymentStates
        }
        onChange={(q, status) => setFilter({ q, status, offset: 0 })}
      />
      {!data ? (
        <ResourceState error={error} />
      ) : (
        <>
          <Table
            head={
              subs
                ? [
                    "الشركة",
                    "الباقة",
                    "الحالة",
                    "إنشاء الاشتراك",
                    "بداية التجربة",
                    "نهاية التجربة",
                    "مسدد حتى",
                    "الخصم القادم",
                    "التجديد",
                  ]
                : kind === "payments"
                  ? [
                      "الشركة",
                      "مرجع التحصيل",
                      "الحالة",
                      "المبلغ",
                      "المسترجع",
                      "تاريخ الرصد",
                      "آخر مطابقة",
                    ]
                  : [
                      "الشركة",
                      "مرجع الفاتورة",
                      "الحالة",
                      "المستحق",
                      "المسدد",
                      "بداية الفترة",
                      "نهاية الفترة",
                      "الإصدار",
                    ]
            }
            rows={data.rows.map((r: Row) => {
              const company = (
                <button
                  className="mk-textlink"
                  onClick={() => openCompany(r.company_id)}
                >
                  {r.company_name}
                </button>
              );
              return subs
                ? [
                    company,
                    r.plan_name,
                    <Tag value={r.status} />,
                    date(r.created_at),
                    date(r.trial_start),
                    date(r.trial_end),
                    date(r.paid_through),
                    date(r.next_charge_at),
                    r.cancel_at_period_end ? "متوقف" : "تلقائي",
                  ]
                : kind === "payments"
                  ? [
                      company,
                      r.provider_payment_id,
                      <>
                        <Tag value={r.status} />
                        {r.needs_review && <small>تحتاج مراجعة</small>}
                      </>,
                      money(r.amount_halalas),
                      money(r.refund_halalas),
                      date(r.first_seen_at),
                      date(r.verified_at),
                    ]
                  : [
                      company,
                      r.provider_invoice_id,
                      <Tag value={r.status} />,
                      money(r.amount_halalas),
                      money(r.paid_halalas),
                      date(r.period_start),
                      date(r.period_end),
                      date(r.created_at),
                    ];
            })}
          />
          <Pager
            total={data.total}
            offset={filter.offset}
            onChange={(offset) => setFilter({ ...filter, offset })}
          />
        </>
      )}
    </section>
  );
}

export function Inquiries({
  revision,
  perform,
  busy,
}: {
  revision: number;
  perform: Perform;
  busy: boolean;
}) {
  const [filter, setFilter] = useState({ q: "", status: "", offset: 0 });
  const [selected, setSelected] = useState<string | null>(null);
  const { data, error } = useResource(
    "/api/platform/inquiries?" +
      new URLSearchParams({ ...filter, offset: String(filter.offset) }),
    revision,
  );
  const current = data?.inquiries.find((i: Row) => i.id === selected);
  return (
    <>
      <section className="mk-panel">
        <h2>استعلامات العملاء وطلبات التواصل</h2>
        <Filter
          statuses={inquiryStates}
          onChange={(q, status) => {
            setSelected(null);
            setFilter({ q, status, offset: 0 });
          }}
        />
        {!data ? (
          <ResourceState error={error} />
        ) : (
          <>
            <Table
              head={[
                "الموضوع",
                "العميل",
                "الشركة",
                "النوع",
                "الحالة",
                "التاريخ",
                "",
              ]}
              rows={data.inquiries.map((i: Row) => [
                i.subject,
                <>
                  {i.name}
                  <small className="mka-block">{i.email}</small>
                </>,
                i.company_name || "استفسار قبل التسجيل",
                i.kind === "sales"
                  ? "تواصل ومبيعات"
                  : i.kind === "billing"
                    ? "فوترة"
                    : "دعم",
                <Tag value={i.status} />,
                date(i.created_at),
                <button
                  className="mk-textlink"
                  onClick={() => setSelected(i.id)}
                >
                  عرض ومتابعة
                </button>,
              ])}
            />
            <Pager
              total={data.total}
              offset={filter.offset}
              onChange={(offset) => {
                setSelected(null);
                setFilter({ ...filter, offset });
              }}
            />
          </>
        )}
      </section>
      {current && (
        <section className="mk-panel">
          <h2>{current.subject}</h2>
          <Info
            items={[
              ["العميل", current.name],
              ["البريد", current.email],
              ["التواصل", current.phone],
              ["تاريخ الطلب", date(current.created_at)],
            ]}
          />
          <p className="mka-request-text">{current.message}</p>
          <form
            className="mk-form"
            key={current.id + revision}
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              perform(async () => {
                await api(
                  "/api/platform/inquiries/" + encodeURIComponent(current.id),
                  {
                    status: f.get("status"),
                    response: f.get("response"),
                    internalNote: f.get("internalNote"),
                  },
                );
              });
            }}
          >
            <label className="mk-label">
              حالة المتابعة
              <select
                className="mk-input"
                name="status"
                defaultValue={current.status}
              >
                {inquiryStates.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="mk-label">
              الرد الظاهر لصاحب الطلب داخل حسابه
              <textarea
                className="mk-input"
                name="response"
                maxLength={4000}
                defaultValue={current.response || ""}
              />
            </label>
            <label className="mk-label">
              ملاحظة داخلية للإدارة
              <textarea
                className="mk-input"
                name="internalNote"
                maxLength={2000}
                defaultValue={current.internal_note || ""}
              />
            </label>
            <p className="mka-note">
              حفظ الرد لا يرسل بريدًا خارجيًا. طلب التواصل قبل التسجيل يتطلب
              التواصل مع العميل عبر وسيلة الاتصال المرفقة.
            </p>
            <button className="mk-button" disabled={busy}>
              حفظ المتابعة
            </button>
          </form>
        </section>
      )}
    </>
  );
}

export function Plans({
  revision,
  perform,
  busy,
}: {
  revision: number;
  perform: Perform;
  busy: boolean;
}) {
  const { data, error } = useResource("/api/platform/plans", revision);
  const [draft, setDraft] = useState<Row | null>(null);
  return (
    <>
      <section className="mk-panel">
        <h2>الباقات وإصدارات الأسعار</h2>
        <p>
          الأسعار الحالية لا تتغير عند إنشاء إصدار جديد. الباقة غير المكتملة
          تبقى مسودة.
        </p>
        {!data ? (
          <ResourceState error={error} />
        ) : (
          <Table
            head={[
              "الباقة",
              "الإصدار",
              "المدة",
              "السعر",
              "الفنادق / الغرف / المستخدمون",
              "الحالة",
              "",
            ]}
            rows={data.plans.map((p: Row) => [
              p.name,
              p.version,
              p.months + " أشهر",
              money(p.price_halalas),
              [p.limits?.hotels, p.limits?.rooms, p.limits?.users]
                .map((n) => n ?? "—")
                .join(" / "),
              p.enabled ? "متاحة" : <Tag value={p.provisioning_state} />,
              <div className="mk-actions">
                <button className="mk-textlink" onClick={() => setDraft(p)}>
                  إنشاء إصدار جديد
                </button>
                {p.enabled && (
                  <button
                    className="mk-textlink"
                    disabled={busy}
                    onClick={() =>
                      perform(async () => {
                        await api("/api/platform/plans", {
                          action: "disable",
                          planId: p.id,
                        });
                      })
                    }
                  >
                    إيقاف الإتاحة
                  </button>
                )}
              </div>,
            ])}
          />
        )}
      </section>
      <section className="mk-panel">
        <div className="mk-panel-title">
          <h2>{draft ? "إصدار جديد من " + draft.name : "إنشاء باقة"}</h2>
          {draft && (
            <button className="mk-textlink" onClick={() => setDraft(null)}>
              باقة مختلفة
            </button>
          )}
        </div>
        <form
          className="mk-form"
          key={draft?.id || "new"}
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget,
              f = new FormData(form);
            perform(async () => {
              await api("/api/platform/plans", {
                planKey: f.get("planKey"),
                name: f.get("name"),
                months: Number(f.get("months")),
                priceHalalas: Math.round(Number(f.get("price")) * 100),
                limits: {
                  hotels: Number(f.get("hotels")),
                  rooms: Number(f.get("rooms")),
                  users: Number(f.get("users")),
                },
                vatExempt: f.get("vatExempt") === "on",
                enabled: f.get("enabled") === "on",
              });
              form.reset();
              setDraft(null);
            });
          }}
        >
          <div className="mk-inline-form">
            <Field
              label="مفتاح الباقة بالإنجليزية"
              name="planKey"
              pattern="[a-z][a-z0-9-]{1,50}"
              dir="ltr"
              required
              defaultValue={draft?.plan_key}
            />
            <Field
              label="اسم الباقة"
              name="name"
              maxLength={160}
              required
              defaultValue={draft?.name}
            />
            <label className="mk-label">
              المدة
              <select
                className="mk-input"
                name="months"
                defaultValue={draft?.months || 3}
              >
                {[3, 6, 12].map((m) => (
                  <option key={m} value={m}>
                    {m} أشهر
                  </option>
                ))}
              </select>
            </label>
            <Field
              label="السعر بالريال"
              name="price"
              type="number"
              min="1"
              step="0.01"
              required
              defaultValue={
                draft?.price_halalas ? draft.price_halalas / 100 : undefined
              }
            />
          </div>
          <div className="mk-inline-form">
            {[
              ["hotels", "حد الفنادق / الفروع"],
              ["rooms", "حد الغرف والأماكن النشطة"],
              ["users", "حد الحسابات البشرية النشطة (شامل المالك)"],
            ].map(([key, label]) => (
              <Field
                key={key}
                label={label}
                name={key}
                type="number"
                min={1}
                step={1}
                defaultValue={draft?.limits?.[key]}
              />
            ))}
          </div>
          <label className="mk-check">
            <input
              name="vatExempt"
              type="checkbox"
              defaultChecked={draft?.vat_exempt}
            />
            السعر معفى من الضريبة لدى البوابة
          </label>
          <label className="mk-check">
            <input name="enabled" type="checkbox" />
            تفعيل الباقة بعد إنشاء المنتج المتكرر والتحقق منه في StreamPay
          </label>
          <p className="mka-note">
            مدة التجربة تُحدد في ملف الشركة، وافتراضي الشركات الجديدة في إعدادات
            المنصة. تُفرض الحصص داخل قاعدة البيانات على الإضافة الجماعية وإعادة
            التفعيل أيضًا، وتستثني حسابات النظام.
          </p>
          <button className="mk-button" disabled={busy}>
            حفظ إصدار الباقة
          </button>
        </form>
      </section>
    </>
  );
}

export function Reports({ revision }: { revision: number }) {
  const { settings } = usePlatform();
  const [selection, setPeriod] = useState<{ from: string; to: string } | null>(
    null,
  );
  const period =
    selection ||
    reportDefaults(settings.reportRangeDays, settings.reportTimeZone);
  const path = "/api/platform/reports?" + new URLSearchParams(period);
  const { data, error } = useResource(path, revision);
  return (
    <section className="mk-panel">
      <div className="mk-panel-title">
        <h2>تقارير العملاء والتحصيل</h2>
        <a
          className="mk-button secondary"
          href={path + "&format=csv"}
          download
          onClick={(e) => {
            if (location.pathname === "/admin-preview") {
              e.preventDefault();
              if (!data) return;
              const escape = (v: unknown) =>
                '"' +
                String(v ?? "")
                  .replace(/^[=+@\-]/, "'$&")
                  .replaceAll('"', '""') +
                '"';
              const csv =
                "\ufeff" +
                [
                  ["الشركة", "عدد الفواتير", "المسدد بالريال"],
                  ...data.companies.map((c: Row) => [
                    c.name,
                    c.invoices,
                    Number(c.confirmed_paid_halalas) / 100,
                  ]),
                ]
                  .map((row) => row.map(escape).join(","))
                  .join("\r\n");
              const url = URL.createObjectURL(
                new Blob([csv], { type: "text/csv;charset=utf-8" }),
              );
              const link = document.createElement("a");
              link.href = url;
              link.download = "makth-demo-report.csv";
              link.click();
              URL.revokeObjectURL(url);
            }
          }}
        >
          تنزيل CSV
        </a>
      </div>
      <form
        className="mka-filter"
        key={settings.reportRangeDays + settings.reportTimeZone}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setPeriod({ from: String(f.get("from")), to: String(f.get("to")) });
        }}
      >
        <Field
          label="من"
          name="from"
          type="date"
          required
          defaultValue={period.from}
        />
        <Field
          label="إلى"
          name="to"
          type="date"
          required
          defaultValue={period.to}
        />
        <button className="mk-button secondary">عرض التقرير</button>
      </form>
      <p className="mka-note">
        الفترة حسب تاريخ إصدار الفاتورة بتوقيت{" "}
        {data?.period.timezone || settings.reportTimeZone}. المسدد المؤكد يُحسب
        من الفواتير المكتملة التي لا تحتاج مراجعة، ولا يُحسب من أعداد الشركات أو
        أسعار الباقات.
      </p>
      {!data ? (
        <ResourceState error={error} />
      ) : (
        <>
          <div className="mka-stats">
            <Stat label="عدد الفواتير" value={data.totals.invoices} />
            <Stat
              label="المسدد المؤكد"
              value={money(data.totals.confirmed_paid_halalas)}
            />
            <Stat
              label="المتبقي في الفواتير"
              value={money(data.totals.outstanding_halalas)}
            />
            <Stat
              label="فواتير تحتاج مراجعة"
              value={data.totals.needs_review}
            />
          </div>
          <h3>التحصيل حسب الشركة</h3>
          <Table
            head={[
              "الشركة",
              "الحالة",
              "عدد الفواتير",
              "المسدد المؤكد",
              "المتبقي",
            ]}
            rows={data.companies.map((c: Row) => [
              c.name,
              <Tag value={c.status} />,
              c.invoices,
              money(c.confirmed_paid_halalas),
              money(c.outstanding_halalas),
            ])}
          />
          {data.truncated && (
            <p>يُعرض أول 500 شركة. الإجماليات تشمل الفترة كاملة.</p>
          )}
          <h3 className="mka-section-gap">التوزيع اليومي للفواتير</h3>
          <Table
            head={[
              "التاريخ — " + data.period.timezone,
              "عدد الفواتير",
              "المسدد المؤكد",
            ]}
            rows={data.daily.map((d: Row) => [
              d.day,
              d.invoices,
              money(d.confirmed_paid_halalas),
            ])}
          />
        </>
      )}
    </section>
  );
}

export function Audit({ revision }: { revision: number }) {
  const [before, setBefore] = useState("");
  const [beforeId, setBeforeId] = useState("");
  const { data, error } = useResource(
    "/api/platform/audit?" + new URLSearchParams({ before, beforeId }),
    revision,
  );
  return (
    <section className="mk-panel">
      <h2>سجل إجراءات الإدارة</h2>
      {!data ? (
        <ResourceState error={error} />
      ) : (
        <>
          <Table
            head={["الإجراء", "الشركة", "المنفذ", "التاريخ"]}
            rows={data.events.map((e: Row) => [
              e.action,
              e.company_name || "المنصة",
              e.actor_id,
              date(e.created_at),
            ])}
          />
          <div className="mka-pager">
            <button
              className="mk-textlink"
              disabled={!before}
              onClick={() => {
                setBefore("");
                setBeforeId("");
              }}
            >
              الأحدث
            </button>
            <button
              className="mk-textlink"
              disabled={!data.nextBefore}
              onClick={() => {
                setBefore(data.nextBefore);
                setBeforeId(data.nextBeforeId || "");
              }}
            >
              أقدم
            </button>
          </div>
        </>
      )}
    </section>
  );
}
