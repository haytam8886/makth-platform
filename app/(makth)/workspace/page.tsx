"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import AdminDashboard from "@/src/ui/AdminDashboard";
import CompanyAccount, { OwnerSupport } from "@/src/ui/CompanyAccount";
import { api, date, statuses } from "@/src/ui/client";
import { usePlatform } from "@/src/ui/PlatformContext";
type Any = Record<string, any>;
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
  const { settings } = usePlatform();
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
  if (isAdmin) return <AdminDashboard actor={actor} logout={logout} />;
  const title =
    tab === "billing"
      ? "الاشتراك والفواتير"
      : tab === "support"
        ? "الاستعلامات والدعم"
        : "حساب الشركة";
  return (
    <div className="mk mk-shell">
      <aside className="mk-sidebar">
        <Link href="/landing" className="mk-logo">
          <img src="/brand/makth-symbol.svg" alt="" />
          {settings.platformName}
        </Link>
        <nav className="mk-side-nav" aria-label="حساب المنصة">
          <button
            className={tab === "overview" ? "active" : ""}
            onClick={() => setTab("overview")}
          >
            حساب الشركة
          </button>
          {company && (
            <>
              <button
                className={tab === "billing" ? "active" : ""}
                onClick={() => setTab("billing")}
              >
                الاشتراك والفواتير
              </button>
              <button
                className={tab === "support" ? "active" : ""}
                onClick={() => setTab("support")}
              >
                الاستعلامات والدعم
              </button>
            </>
          )}
          <Link href="/">تطبيق الصيانة المستقل ↗</Link>
        </nav>
        <div className="mk-side-bottom">
          <span>{actor.name}</span>
          <span>مالك الشركة</span>
          <button onClick={logout}>تسجيل الخروج</button>
        </div>
      </aside>
      <main className="mk-main">
        <header className="mk-topline">
          <div>
            <p>{company?.name || "منصة مكث"}</p>
            <h1>{title}</h1>
          </div>
          <button className="mk-textlink" onClick={logout}>
            خروج
          </button>
        </header>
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
        {tab === "billing" && company ? (
          <Billing company={company} run={run} busy={busy} />
        ) : tab === "support" && company ? (
          <OwnerSupport run={run} busy={busy} />
        ) : (
          <CompanyAccount
            company={company}
            actor={actor}
            operations={data.operations}
            run={run}
            busy={busy}
            openBilling={() => setTab("billing")}
          />
        )}
      </main>
    </div>
  );
}

function Billing({ company, run, busy }: any) {
  const { settings } = usePlatform();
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
            {company.trial_days} يومًا بعد تأكيد StreamPay. يتاح التشغيل خلال التجربة أو الفترة المسددة، وتتوقف خدماته عند انتهاء الصلاحية أو تعليق الشركة.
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
            {!settings.checkoutEnabled && (
              <p className="mk-message" role="status">
                إعداد اشتراكات جديدة متوقف مؤقتًا. يمكنك الاستمرار في إدارة
                اشتراكك القائم وإلغاء تجديده.
              </p>
            )}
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
                        disabled={busy || !consent || !settings.checkoutEnabled}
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
