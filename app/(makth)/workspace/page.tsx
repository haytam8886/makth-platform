"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import AdminBilling from "@/src/ui/AdminBilling";
import { api, date, statuses } from "@/src/ui/client";
type Any = Record<string, any>;
const Input = ({ label, ...props }: any) => (
  <label className="mk-label">
    {label}
    <input className="mk-input" {...props} />
  </label>
);
const Tag = ({ value }: { value: string }) => (
  <span
    className={
      "mk-tag " +
      (["pending", "suspended", "done"].includes(value) ? "warn" : "")
    }
  >
    {statuses[value] || value}
  </span>
);

export default function Workspace() {
  const [data, setData] = useState<Any | null>(null),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [tab, setTab] = useState("overview"),
    [busy, setBusy] = useState(false);
  async function load() {
    try {
      const d = await api("/api/company");
      setData(d);
      if (d.actor.role === "platform_admin") setTab("platform");
    } catch (e: any) {
      if (e.status === 401) {
        location.assign("/account");
        return;
      }
      setError(e.message);
    }
  }
  useEffect(() => {
    const pending = sessionStorage.getItem("makth_admin_invite");
    if (pending) {
      location.assign("/admin-invite#" + pending);
      return;
    }
    if (new URLSearchParams(location.search).get("tab") === "billing")
      setTab("billing");
    load();
  }, []);
  async function run(fn: () => Promise<void>) {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    await api("/api/auth/sign-out", {}).catch(() => {});
    location.assign("/account");
  }
  if (!data)
    return (
      <div className="mk mk-loading">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <Link href="/account" className="mk-textlink">
              تسجيل الدخول
            </Link>
          </>
        ) : (
          "جارٍ فتح حساب المنصة…"
        )}
      </div>
    );
  const { actor, company } = data,
    isOwner = actor.role === "owner",
    isAdmin = actor.role === "platform_admin";
  if (!isOwner && !isAdmin)
    return (
      <div className="mk mk-loading">
        <p role="alert">هذه المساحة مخصصة لحساب الشركة وإدارة منصة مكث.</p>
        <Link href="/" className="mk-textlink">
          فتح تطبيق الصيانة
        </Link>
      </div>
    );
  const title = isAdmin
    ? "إدارة منصة مكث"
    : tab === "billing"
      ? "الاشتراك والفواتير"
      : "حساب الشركة";
  return (
    <div className="mk mk-shell">
      <aside className="mk-sidebar">
        <Link href="/landing" className="mk-logo">
          <img src="/brand/makth-symbol.svg" alt="" />
          مكث
        </Link>
        <nav className="mk-side-nav" aria-label="حساب المنصة">
          {isAdmin ? (
            <button className="active" onClick={() => setTab("platform")}>
              الشركات والباقات والتحصيل
            </button>
          ) : (
            <>
              <button
                className={tab === "overview" ? "active" : ""}
                onClick={() => setTab("overview")}
              >
                حساب الشركة
              </button>
              {company && (
                <button
                  className={tab === "billing" ? "active" : ""}
                  onClick={() => setTab("billing")}
                >
                  الاشتراك والفواتير
                </button>
              )}
            </>
          )}
          <Link href="/">تطبيق الصيانة المستقل ↗</Link>
        </nav>
        <div className="mk-side-bottom">
          <span>{actor.name}</span>
          <span>{isAdmin ? "إدارة مكث" : "مالك حساب الشركة"}</span>
          <button onClick={logout}>تسجيل الخروج ←</button>
        </div>
      </aside>
      <main className="mk-main">
        <header className="mk-topline">
          <div>
            <p>{company?.name || "منصة مكث"}</p>
            <h1>{title}</h1>
          </div>
          <button onClick={logout} className="mk-textlink">
            خروج
          </button>
        </header>
        <p className="mk-scope-note">
          هذه المساحة لحسابات الشركات والاشتراكات. تطبيق الصيانة مستقل بواجهاته
          ورموز دخوله الأصلية؛ الموافقة والدفع هنا لا يغيّران صلاحياته أو خطوات
          العمل فيه.
        </p>
        {error && (
          <div className="mk-message error" role="alert">
            {error}
          </div>
        )}
        {message && (
          <div className="mk-message" role="status">
            {message}
          </div>
        )}
        {isAdmin ? (
          <Platform run={run} busy={busy} />
        ) : tab === "billing" && company ? (
          <Billing company={company} run={run} busy={busy} />
        ) : !company ? (
          <section className="mk-panel">
            <h2>طلب حساب شركة</h2>
            <p>
              أرسل بيانات الشركة لمراجعة إدارة مكث. هذا الطلب يخص حساب المنصة
              واشتراكها.
            </p>
            <form
              className="mk-form"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                run(async () => {
                  await api("/api/company", {
                    name: f.get("name"),
                    slug: f.get("slug"),
                  });
                  setMessage("وصل طلب الشركة إلى إدارة مكث.");
                });
              }}
            >
              <Input
                label="اسم الشركة"
                name="name"
                required
                minLength={2}
                maxLength={120}
              />
              <Input
                label="معرّف الشركة بالإنجليزية"
                name="slug"
                required
                pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                minLength={3}
                maxLength={48}
                dir="ltr"
                placeholder="my-company"
              />
              <button className="mk-button" disabled={busy}>
                إرسال طلب الشركة
              </button>
            </form>
          </section>
        ) : (
          <section className="mk-panel">
            <div className="mk-panel-title">
              <h2>{company.name}</h2>
              <Tag value={company.status} />
            </div>
            <p>
              {company.status === "pending"
                ? "طلب حساب الشركة قيد مراجعة إدارة مكث."
                : company.status === "rejected"
                  ? "لم تتم الموافقة على الطلب. تواصل مع إدارة مكث للمتابعة."
                  : company.status === "suspended"
                    ? "حساب الشركة معلّق في منصة مكث. يمكنك مراجعة الاشتراك والفواتير."
                    : "تمت الموافقة على حساب الشركة. راجع مدد الاشتراك والباقات المتاحة."}
            </p>
            <div className="mk-actions" style={{ marginTop: 20 }}>
              <button className="mk-button" onClick={() => setTab("billing")}>
                الاشتراك والفواتير
              </button>
              <Link className="mk-textlink" href="/">
                فتح تطبيق الصيانة
              </Link>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function Billing({ company, run, busy }: any) {
  const [d, setD] = useState<Any | null>(null),
    [error, setError] = useState(""),
    [consent, setConsent] = useState(false);
  async function load() {
    try {
      setD(await api("/api/billing"));
    } catch (e: any) {
      setError(e.message);
    }
  }
  useEffect(() => {
    load();
  }, []);
  if (!d)
    return <div className="mk-loading">{error || "جارٍ تحميل الاشتراك…"}</div>;
  const sub = d.subscription;
  async function action(path: string, body: any = {}) {
    await run(async () => {
      const r = await api(path, body);
      const url = r.url || r.checkoutUrl || r.portalUrl;
      if (url) {
        location.assign(url);
        return;
      }
      await load();
    });
  }
  return (
    <>
      <section className="mk-panel">
        <div className="mk-panel-title">
          <h2>اشتراك {company.name}</h2>
          {sub && <Tag value={sub.provider_status || sub.status} />}
        </div>
        {sub ? (
          <>
            <div className="mk-grid">
              <div>
                <p>نهاية التجربة</p>
                <b>{date(sub.trial_end)}</b>
              </div>
              <div>
                <p>مسدد حتى</p>
                <b>{date(sub.paid_through)}</b>
              </div>
              <div>
                <p>الخصم القادم</p>
                <b>{date(sub.next_charge_at || sub.current_period_end)}</b>
              </div>
            </div>
            <p style={{ marginTop: 20 }}>
              {sub.cancel_at_period_end
                ? "التجديد متوقف. تبقى الفترة المسددة مسجلة في حساب اشتراكك."
                : "يتجدد الاشتراك تلقائيًا وفق الباقة وموافقتك."}
            </p>
            <div className="mk-actions" style={{ marginTop: 20 }}>
              <button
                className="mk-button"
                disabled={busy}
                onClick={() => action("/api/billing/portal")}
              >
                إدارة الدفع والفواتير
              </button>
              <button
                className="mk-button secondary"
                disabled={busy || sub.cancel_at_period_end}
                onClick={() => action("/api/billing/cancel")}
              >
                إيقاف التجديد التلقائي
              </button>
            </div>
          </>
        ) : (
          <p>
            بعد موافقة الإدارة وإتمام إعداد الدفع، تبدأ تجربة{" "}
            {company.trial_days} يومًا بعد تأكيد StreamPay. إعداد الاشتراك هنا لا
            يغيّر دخول تطبيق الصيانة أو طريقة عمله.
          </p>
        )}
      </section>
      {company.status === "approved" &&
        (!sub ||
          ["CANCELLED", "EXPIRED", "cancelled", "expired"].includes(
            sub.provider_status || sub.status,
          )) && (
          <>
            <h2>اختر مدة الاشتراك</h2>
            {!d.plans?.length ? (
              <div className="mk-panel mk-empty">
                <h3>الباقات قيد الإعداد</h3>
                <p>
                  تحدّد إدارة مكث الأسعار والحدود وتُفعّل الباقات قبل إتاحتها. لن
                  نُنشئ اشتراكًا غير مكتمل.
                </p>
              </div>
            ) : (
              <>
                <label className="mk-check" style={{ margin: "22px 0" }}>
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                  />
                  <span>
                    أوافق على حفظ وسيلة الدفع لدى StreamPay والتجديد والخصم
                    التلقائي بقيمة الباقة كل مدة اشتراك بعد انتهاء التجربة.
                    أستطيع إيقاف التجديد من حسابي قبل موعد الخصم.
                  </span>
                </label>
                <div className="mk-grid">
                  {d.plans.map((p: any) => (
                    <article className="mk-plan" key={p.id}>
                      <span className="mk-eyebrow">كل {p.months} أشهر</span>
                      <h3>{p.name}</h3>
                      <span className="mk-money">
                        {(p.price_halalas / 100).toLocaleString("ar-SA", {
                          numberingSystem: "latn",
                        })}{" "}
                        <small>ر.س</small>
                      </span>
                      <ul>
                        <li>{p.limits.hotels} فنادق</li>
                        <li>{p.limits.rooms} غرف</li>
                        <li>{p.limits.users} مستخدمين</li>
                      </ul>
                      <small>
                        تظهر الضريبة والإجمالي وموعد أول خصم قبل الموافقة
                        النهائية في StreamPay.
                      </small>
                      <button
                        className="mk-button"
                        disabled={busy || !consent}
                        onClick={() =>
                          action("/api/billing/checkout", {
                            planId: p.id,
                            consent: true,
                          })
                        }
                      >
                        اختيار وإعداد الدفع
                      </button>
                    </article>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      <section className="mk-panel" style={{ marginTop: 28 }}>
        <h2>فواتير اشتراك المنصة</h2>
        <p>هذه فواتير مكث؛ فواتير إصلاح الأعطال ضمن الصيانة.</p>
        <div className="mk-table-wrap">
          <table className="mk-table">
            <thead>
              <tr>
                <th>المرجع</th>
                <th>الحالة</th>
                <th>المبلغ</th>
                <th>التاريخ</th>
              </tr>
            </thead>
            <tbody>
              {d.invoices?.map((i: any) => (
                <tr key={i.id}>
                  <td>{i.provider_invoice_id || i.id}</td>
                  <td>{i.status}</td>
                  <td>
                    {((i.amount_halalas || i.total_halalas || 0) / 100).toFixed(
                      2,
                    )}{" "}
                    ر.س
                  </td>
                  <td>{date(i.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!d.invoices?.length && (
            <p className="mk-empty">لا توجد فواتير اشتراك حتى الآن.</p>
          )}
        </div>
      </section>
    </>
  );
}

function Platform({ run, busy }: any) {
  const [companies, setCompanies] = useState<any[]>([]),
    [plans, setPlans] = useState<any[]>([]),
    [error, setError] = useState(""),
    [mfa, setMfa] = useState(false);
  async function load() {
    try {
      const [c, p] = await Promise.all([
        api("/api/platform/companies"),
        api("/api/platform/plans"),
      ]);
      setCompanies(c.companies || []);
      setPlans(p.plans || []);
      setError("");
    } catch (e: any) {
      setError(e.message);
      setMfa(e.code === "mfa_required");
    }
  }
  useEffect(() => {
    load();
  }, []);
  return (
    <>
      {error && (
        <div className="mk-message error" role="alert">
          {error}
          {mfa && (
            <p>
              <Link className="mk-textlink" href="/account?mode=security">
                إعداد التحقق بخطوتين
              </Link>
            </p>
          )}
        </div>
      )}
      <section className="mk-panel">
        <div className="mk-panel-title">
          <h2>مراجعة الشركات</h2>
          <button className="mk-textlink" onClick={load}>
            تحديث
          </button>
        </div>
        <div className="mk-table-wrap">
          <table className="mk-table">
            <thead>
              <tr>
                <th>الشركة والمالك</th>
                <th>الحالة</th>
                <th>أيام التجربة</th>
                <th>الإجراء</th>
              </tr>
            </thead>
            <tbody>
              {companies.map((c) => (
                <tr key={c.id}>
                  <td>
                    {c.name}
                    <br />
                    <small>{c.owner_email}</small>
                    {c.cancel_follow_up && (
                      <p style={{ color: "#8c3630" }}>
                        يلزم متابعة إيقاف الخصم لدى البوابة
                      </p>
                    )}
                  </td>
                  <td>
                    <Tag value={c.status} />
                  </td>
                  <td>{c.trial_days}</td>
                  <td>
                    <form
                      className="mk-actions"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        run(async () => {
                          await api("/api/platform/companies/" + c.id, {
                            action: f.get("action"),
                            trialDays: Number(f.get("trialDays")),
                          });
                          await load();
                        });
                      }}
                    >
                      <input
                        aria-label={"أيام تجربة " + c.name}
                        className="mk-input"
                        style={{ width: 75 }}
                        name="trialDays"
                        type="number"
                        min={0}
                        max={90}
                        defaultValue={c.trial_days}
                      />
                      <select
                        className="mk-input"
                        style={{ width: 120 }}
                        name="action"
                      >
                        <option value="approve">موافقة على الشركة</option>
                        {c.status === "pending" && (
                          <option value="reject">رفض</option>
                        )}
                        <option value="suspend">تعليق</option>
                      </select>
                      <button className="mk-button secondary" disabled={busy}>
                        حفظ
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="mk-panel">
        <h2>إصدار سعر جديد للباقة</h2>
        <p>
          لا تتغير الاشتراكات الحالية عند إنشاء إصدار سعر جديد. تفعيل الباقة
          ينشئ منتجًا متكررًا في StreamPay ويتحقق من إعداده. حدود الباقة المسجلة
          هنا لا تغيّر إعدادات تطبيق الصيانة الأصلي.
        </p>
        <form
          className="mk-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            run(async () => {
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
              await load();
            });
          }}
        >
          <div className="mk-inline-form">
            <Input
              label="مفتاح الباقة بالإنجليزية"
              name="planKey"
              required
              dir="ltr"
              pattern="[a-z0-9_-]+"
            />
            <Input label="اسم الباقة" name="name" required />
            <label className="mk-label">
              مدة الاشتراك
              <select className="mk-input" name="months">
                {[3, 6, 12].map((n) => (
                  <option key={n} value={n}>
                    {n} أشهر
                  </option>
                ))}
              </select>
            </label>
            <Input
              label="السعر بالريال"
              name="price"
              required
              type="number"
              min="1"
              step="0.01"
            />
          </div>
          <div className="mk-inline-form">
            {[
              ["hotels", "حد الفنادق"],
              ["rooms", "حد الغرف"],
              ["users", "حد المستخدمين"],
            ].map(([name, label]) => (
              <Input
                key={name}
                label={label}
                name={name}
                type="number"
                min="1"
                required
              />
            ))}
          </div>
          <label className="mk-check">
            <input type="checkbox" name="vatExempt" />
            السعر معفى من ضريبة القيمة المضافة لدى StreamPay
          </label>
          <label className="mk-check">
            <input type="checkbox" name="enabled" />
            تفعيل الإصدار وإتاحته للعملاء بعد التحقق من بوابة الدفع
          </label>
          <button className="mk-button" disabled={busy}>
            حفظ إصدار الباقة
          </button>
        </form>
      </section>
      <section className="mk-panel">
        <h2>إصدارات الباقات</h2>
        <div className="mk-table-wrap">
          <table className="mk-table">
            <thead>
              <tr>
                <th>الباقة</th>
                <th>الإصدار</th>
                <th>المدة</th>
                <th>السعر</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {plans.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{p.version}</td>
                  <td>{p.months} أشهر</td>
                  <td>
                    {p.price_halalas == null
                      ? "غير محدد"
                      : (p.price_halalas / 100).toFixed(2) + " ر.س"}
                  </td>
                  <td>
                    {p.enabled
                      ? "متاحة"
                      : p.provisioning_state === "draft"
                        ? "مسودة"
                        : "غير متاحة"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {!error && <AdminBilling run={run} busy={busy} />}
    </>
  );
}
