"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import QRCode from "qrcode";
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
    const initial = new URLSearchParams(location.search).get("tab");
    if (initial === "billing") setTab("billing");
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
    await Promise.allSettled([
      api("/api/auth/sign-out", {}),
      api("/api/logout", {}),
    ]);
    location.assign("/account");
  }
  if (!data)
    return (
      <div className="mk mk-loading">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <a href="/account" className="mk-textlink">
              تسجيل الدخول
            </a>
          </>
        ) : (
          "جارٍ فتح مساحة عملك…"
        )}
      </div>
    );
  const { actor, company, access } = data,
    isOwner = actor.role === "owner",
    isAdmin = actor.role === "platform_admin",
    operational = access.allowed;
  const titles: Any = {
    overview: "مساحة عملك",
    billing: "الاشتراك والفواتير",
    properties: "الفنادق والغرف",
    staff: "فريق العمل",
    services: "طلبات النزلاء",
    platform: "إدارة مكث",
  };
  return (
    <div className="mk mk-shell">
      <aside className="mk-sidebar">
        <Link href="/" className="mk-logo">
          <img src="/brand/makth-symbol.svg" alt="" />
          مكث
        </Link>
        <nav className="mk-side-nav" aria-label="مساحة العمل">
          <button
            className={tab === "overview" ? "active" : ""}
            onClick={() => setTab("overview")}
          >
            نظرة عامة
          </button>
          {isAdmin ? (
            <button
              className={tab === "platform" ? "active" : ""}
              onClick={() => setTab("platform")}
            >
              الشركات والباقات
            </button>
          ) : (
            <>
              {operational && actor.role !== "service" && (
                <Link href="/maintenance">بلاغات الصيانة ↗</Link>
              )}
              {operational &&
                ["owner", "manager", "service"].includes(actor.role) && (
                  <button
                    className={tab === "services" ? "active" : ""}
                    onClick={() => setTab("services")}
                  >
                    طلبات النزلاء
                  </button>
                )}
              {isOwner && operational && (
                <>
                  <button
                    className={tab === "properties" ? "active" : ""}
                    onClick={() => setTab("properties")}
                  >
                    الفنادق والغرف
                  </button>
                  <button
                    className={tab === "staff" ? "active" : ""}
                    onClick={() => setTab("staff")}
                  >
                    فريق العمل
                  </button>
                </>
              )}
              {isOwner && company && (
                <button
                  className={tab === "billing" ? "active" : ""}
                  onClick={() => setTab("billing")}
                >
                  الاشتراك والفواتير
                </button>
              )}
            </>
          )}
        </nav>
        <div className="mk-side-bottom">
          <span>{actor.name}</span>
          <span>{statuses[actor.role] || "إدارة مكث"}</span>
          <button onClick={logout} style={{ textAlign: "start" }}>
            تسجيل الخروج ←
          </button>
        </div>
      </aside>
      <main className="mk-main">
        <header className="mk-topline">
          <div>
            <p>{company?.name || "منصة مكث"}</p>
            <h1>{titles[tab]}</h1>
          </div>
          <button onClick={logout} className="mk-textlink">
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
        {tab === "overview" && (
          <>
            {!company && !isAdmin ? (
              <section className="mk-panel">
                <h2>خطوتك الأولى: إنشاء الشركة</h2>
                <p>
                  يراجع فريق مكث طلبك. بعد الموافقة، تختار الباقة وتُعد وسيلة
                  الدفع لبدء التجربة.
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
                      setMessage("وصل طلب إنشاء الشركة إلى إدارة مكث.");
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
                    label="رابط الشركة بالإنجليزية"
                    name="slug"
                    required
                    pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                    minLength={3}
                    maxLength={48}
                    dir="ltr"
                    placeholder="my-company"
                  />
                  <p>يستخدم فريقك رابطًا خاصًا بالشركة للدخول برموزهم الشخصية.</p>
                  <button className="mk-button" disabled={busy}>
                    إرسال طلب الشركة
                  </button>
                </form>
              </section>
            ) : isAdmin ? (
              <section className="mk-panel">
                <h2>إدارة الشركات والاشتراكات</h2>
                <p>
                  وافق على الشركات، حدّد التجارب، واضبط الباقات والأسعار قبل
                  إتاحتها.
                </p>
                <button
                  className="mk-button"
                  style={{ marginTop: 20 }}
                  onClick={() => setTab("platform")}
                >
                  فتح إدارة مكث
                </button>
              </section>
            ) : (
              <>
                <section className="mk-panel">
                  <div className="mk-panel-title">
                    <h2>{company.name}</h2>
                    <Tag value={company.status} />
                  </div>
                  {company.status === "pending" ? (
                    <p>
                      طلب شركتك قيد المراجعة. لم تبدأ التجربة ولم يُنشأ اشتراك
                      مدفوع.
                    </p>
                  ) : company.status === "rejected" ? (
                    <p>لم يُعتمد طلب الشركة. راجع إدارة مكث.</p>
                  ) : company.status === "suspended" ? (
                    <p>
                      أوقفت الإدارة تشغيل الشركة. يظهر وضع الاشتراك من صفحة
                      الفوترة.
                    </p>
                  ) : !operational ? (
                    <>
                      <p>
                        أكمل إعداد الاشتراك لبدء التشغيل. عند انتهاء الصلاحية
                        تبقى الفواتير وإدارة الدفع متاحة للمالك.
                      </p>
                      {isOwner && (
                        <button
                          className="mk-button"
                          style={{ marginTop: 20 }}
                          onClick={() => setTab("billing")}
                        >
                          إدارة الاشتراك
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <p>
                        {isOwner
                          ? "مساحة شركتك جاهزة للعمل. ابدأ بإعداد الفنادق والغرف، ثم أضف أعضاء الفريق."
                          : "مساحتك جاهزة. تابع المهام والطلبات المتاحة بحسب دورك والفنادق المسموحة لك."}
                      </p>
                      {isOwner && (
                        <div className="mk-grid">
                          <div>
                            <span className="mk-note">نهاية التجربة</span>
                            <b className="mk-stat" style={{ fontSize: 18 }}>
                              {date(access.trialEnd)}
                            </b>
                          </div>
                          <div>
                            <span className="mk-note">الفترة المسدّدة حتى</span>
                            <b className="mk-stat" style={{ fontSize: 18 }}>
                              {date(access.paidThrough)}
                            </b>
                          </div>
                          <div>
                            <span className="mk-note">صلاحية التشغيل</span>
                            <b className="mk-stat" style={{ fontSize: 18 }}>
                              متاح
                            </b>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </section>
                {isOwner && (
                  <section className="mk-panel">
                    <h2>رابط دخول فريقك</h2>
                    <p>يستخدم الموظف رمزه داخل رابط شركته فقط.</p>
                    <a
                      className="mk-code"
                      style={{ display: "block", marginTop: 16 }}
                      href={"/company/" + company.slug}
                    >
                      {typeof location === "undefined" ? "" : location.origin}
                      /company/{company.slug}
                    </a>
                  </section>
                )}
                {operational && (
                  <div className="mk-grid">
                    {actor.role !== "service" && (
                      <Link className="mk-plan" href="/maintenance">
                        <h3>بلاغات الصيانة</h3>
                        <p>رفع، إسناد، تنفيذ ومراجعة.</p>
                      </Link>
                    )}
                    {["owner", "manager", "service"].includes(actor.role) && (
                      <button
                        className="mk-plan"
                        style={{ textAlign: "start" }}
                        onClick={() => setTab("services")}
                      >
                        <h3>طلبات النزلاء</h3>
                        <p>كل طلب يصل إلى قسمه.</p>
                      </button>
                    )}
                    {isOwner && (
                      <button
                        className="mk-plan"
                        style={{ textAlign: "start" }}
                        onClick={() => setTab("properties")}
                      >
                        <h3>الفنادق والغرف</h3>
                        <p>أضف الغرف وجهّز رموز الطلب.</p>
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}
        {tab === "billing" && isOwner && company && (
          <Billing company={company} run={run} busy={busy} />
        )}
        {tab === "properties" && isOwner && operational && (
          <Properties run={run} busy={busy} />
        )}
        {tab === "staff" && isOwner && operational && (
          <Staff run={run} busy={busy} setMessage={setMessage} />
        )}
        {tab === "services" && operational && (
          <Services run={run} actor={actor} />
        )}{" "}
        {tab === "platform" && isAdmin && <Platform run={run} busy={busy} />}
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
                ? "التجديد متوقف. يستمر الوصول حتى نهاية الفترة المستحقة."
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
            {company.trial_days} يومًا. لا يبدأ التشغيل بمجرد العودة من صفحة
            الدفع؛ ننتظر تأكيد StreamPay.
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

function Properties({ run, busy }: any) {
  const [d, setD] = useState<Any | null>(null),
    [error, setError] = useState(""),
    [qr, setQr] = useState<Any | null>(null);
  async function load() {
    try {
      setD(await api("/api/company/properties"));
    } catch (e: any) {
      setError(e.message);
    }
  }
  useEffect(() => {
    load();
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>, kind: string) {
    e.preventDefault();
    const el = e.currentTarget,
      f = new FormData(el);
    await run(async () => {
      await api("/api/company/properties", {
        kind,
        name: f.get("name"),
        hotelId: f.get("hotelId"),
      });
      el.reset();
      await load();
    });
  }
  async function showQR(room: any) {
    const url = location.origin + "/r/" + room.public_token;
    setQr({
      name: room.name,
      url,
      image: await QRCode.toDataURL(url, { width: 260, margin: 3 }),
    });
  }
  if (!d)
    return <div className="mk-loading">{error || "جارٍ تحميل الفنادق…"}</div>;
  return (
    <>
      <section className="mk-panel">
        <h2>الفنادق</h2>
        <form className="mk-inline-form" onSubmit={(e) => submit(e, "hotel")}>
          <Input label="اسم الفندق" name="name" required maxLength={120} />
          <button className="mk-button" disabled={busy}>
            إضافة فندق
          </button>
        </form>
        <div style={{ marginTop: 20 }}>
          {d.hotels.map((h: any) => (
            <span key={h.id} className="mk-tag" style={{ margin: 4 }}>
              {h.name}
            </span>
          ))}
        </div>
      </section>
      <section className="mk-panel">
        <h2>الغرف وروابط النزلاء</h2>
        <form className="mk-inline-form" onSubmit={(e) => submit(e, "room")}>
          <label className="mk-label">
            الفندق
            <select name="hotelId" className="mk-input" required>
              <option value="">اختر الفندق</option>
              {d.hotels.map((h: any) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </label>
          <Input
            label="اسم الغرفة أو رقمها"
            name="name"
            required
            maxLength={120}
          />
          <button className="mk-button" disabled={busy || !d.hotels.length}>
            إضافة غرفة
          </button>
        </form>
        <div className="mk-table-wrap">
          <table className="mk-table">
            <thead>
              <tr>
                <th>الغرفة</th>
                <th>الفندق</th>
                <th>الحالة</th>
                <th>رابط النزيل</th>
                <th>الإجراء</th>
              </tr>
            </thead>
            <tbody>
              {d.locations.map((r: any) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>
                    {d.hotels.find((h: any) => h.id === r.hotel_id)?.name}
                  </td>
                  <td>{r.active ? "نشطة" : "متوقفة"}</td>
                  <td>
                    <button className="mk-textlink" onClick={() => showQR(r)}>
                      عرض رمز QR
                    </button>
                  </td>
                  <td>
                    <button
                      className="mk-textlink"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          await api("/api/company/properties", {
                            kind: "room",
                            id: r.id,
                            name: r.name,
                            active: !r.active,
                          });
                          await load();
                        })
                      }
                    >
                      {r.active ? "إيقاف الغرفة" : "تفعيل الغرفة"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {qr && (
          <div className="mk-message">
            <h3>{qr.name}</h3>
            <img
              src={qr.image}
              alt={"رمز طلبات " + qr.name}
              width={200}
              height={200}
            />
            <a
              className="mk-code"
              style={{ display: "block" }}
              href={qr.url}
              target="_blank"
              rel="noreferrer"
            >
              {qr.url}
            </a>
            <a
              className="mk-button secondary"
              style={{ marginTop: 12 }}
              href={qr.image}
              download={"makth-room-qr.png"}
            >
              تنزيل الرمز
            </a>
            <button
              className="mk-textlink"
              style={{ margin: 12 }}
              onClick={() => setQr(null)}
            >
              إغلاق
            </button>
          </div>
        )}
      </section>
      <section className="mk-panel">
        <h2>تصنيفات الصيانة</h2>
        <p>تظهر هذه التصنيفات للمبلّغ عند إنشاء بلاغ.</p>
        <form
          className="mk-inline-form"
          onSubmit={(e) => submit(e, "category")}
        >
          <Input label="اسم التصنيف" name="name" required maxLength={120} />
          <button className="mk-button" disabled={busy}>
            إضافة تصنيف
          </button>
        </form>
        <div style={{ marginTop: 20 }}>
          {d.maint_categories.map((c: any) => (
            <span className="mk-tag" key={c.id} style={{ margin: 4 }}>
              {c.name}
            </span>
          ))}
        </div>
      </section>
    </>
  );
}

function Staff({ run, busy, setMessage }: any) {
  const [staff, setStaff] = useState<any[]>([]),
    [hotels, setHotels] = useState<any[]>([]),
    [role, setRole] = useState("reporter"),
    [error, setError] = useState(""),
    [pin, setPin] = useState<Any | null>(null);
  async function load() {
    try {
      const [s, p] = await Promise.all([
        api("/api/company/staff"),
        api("/api/company/properties"),
      ]);
      setStaff(s.staff);
      setHotels(p.hotels);
    } catch (e: any) {
      setError(e.message);
    }
  }
  useEffect(() => {
    load();
  }, []);
  return (
    <>
      <section className="mk-panel">
        <h2>إضافة عضو للفريق</h2>
        <p>يظهر رمز الموظف مرة واحدة. سلّمه لصاحبه مع رابط دخول الشركة.</p>
        {error && (
          <div role="alert" className="mk-message error">
            {error}
          </div>
        )}
        <form
          className="mk-form"
          onSubmit={(e) => {
            e.preventDefault();
            const el = e.currentTarget,
              f = new FormData(el);
            run(async () => {
              const s = await api("/api/company/staff", {
                name: f.get("name"),
                title: f.get("title"),
                role,
                department: role === "service" ? f.get("department") : null,
                hotelIds: f.getAll("hotelIds"),
                allHotels: false,
              });
              setPin({ name: s.staff.name, pin: s.pin });
              setMessage("أضيف الموظف. يظهر الرمز مرة واحدة في هذه الصفحة.");
              el.reset();
              await load();
            });
          }}
        >
          <div className="mk-inline-form">
            <Input label="اسم الموظف" name="name" required minLength={2} />
            <Input label="المسمى الوظيفي" name="title" />
            <label className="mk-label">
              الدور
              <select
                className="mk-input"
                value={role}
                onChange={(e) => setRole(e.target.value)}
              >
                {["manager", "reporter", "tech", "service"].map((x) => (
                  <option key={x} value={x}>
                    {statuses[x]}
                  </option>
                ))}
              </select>
            </label>
            {role === "service" && (
              <label className="mk-label">
                القسم
                <select className="mk-input" name="department">
                  {["cleaning", "hospitality", "reception"].map((x) => (
                    <option key={x} value={x}>
                      {statuses[x]}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <fieldset className="mk-fieldset">
            <legend>الفنادق المسموحة</legend>
            {hotels.map((h) => (
              <label className="mk-check" key={h.id}>
                <input type="checkbox" name="hotelIds" value={h.id} />
                {h.name}
              </label>
            ))}
            {!hotels.length && <p>أضف فندقًا أولًا من صفحة الفنادق والغرف.</p>}
          </fieldset>
          <button className="mk-button" disabled={busy || !hotels.length}>
            إنشاء موظف ورمز دخول
          </button>
        </form>
      </section>
      {pin && (
        <div className="mk-message" role="status">
          <h3>رمز {pin.name}</h3>
          <div className="mk-pin" dir="ltr">
            {pin.pin}
          </div>
          <p>احفظ الرمز الآن؛ لا يمكن عرضه لاحقًا.</p>
          <button className="mk-textlink" onClick={() => setPin(null)}>
            تم تسليم الرمز
          </button>
        </div>
      )}
      <section className="mk-panel">
        <h2>الفريق</h2>
        <div className="mk-table-wrap">
          <table className="mk-table">
            <thead>
              <tr>
                <th>الاسم</th>
                <th>الدور</th>
                <th>الحالة</th>
                <th>الرمز</th>
                <th>إدارة الوصول</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td>
                    {statuses[s.role]}{" "}
                    {s.department && "· " + statuses[s.department]}
                  </td>
                  <td>{s.active ? "نشط" : "متوقف"}</td>
                  <td>
                    <button
                      className="mk-textlink"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const r = await api(
                            "/api/company/staff/" + s.id + "/pin",
                            {},
                          );
                          setPin({ name: s.name, pin: r.pin });
                        })
                      }
                    >
                      إصدار رمز جديد
                    </button>
                  </td>
                  <td>
                    <button
                      className="mk-textlink"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          await api(
                            "/api/company/staff/" + s.id,
                            { active: !s.active },
                            "PATCH",
                          );
                          await load();
                        })
                      }
                    >
                      {s.active ? "إيقاف" : "تفعيل"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function Services({ run, actor }: any) {
  const [requests, setRequests] = useState<any[]>([]),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  async function load() {
    try {
      const d = await api("/api/services/requests");
      setRequests(d.requests || []);
      setError("");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, []);
  return (
    <section className="mk-panel">
      <div className="mk-panel-title">
        <h2>طلبات الأقسام</h2>
        <button className="mk-textlink" onClick={load}>
          تحديث القائمة
        </button>
      </div>
      <p>
        تظهر طلبات الفنادق والأقسام المسموحة لحسابك. إنجاز الطلب يسبق مراجعته
        وإغلاقه.
      </p>
      {error && (
        <div className="mk-message error" role="alert">
          {error}
        </div>
      )}
      {loading ? (
        <div className="mk-loading">جارٍ تحميل طلبات القسم…</div>
      ) : requests.length ? (
        <div className="mk-table-wrap">
          <table className="mk-table">
            <thead>
              <tr>
                <th>الطلب</th>
                <th>الغرفة</th>
                <th>القسم</th>
                <th>التفاصيل</th>
                <th>الحالة</th>
                <th>متابعة</th>
              </tr>
            </thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td>#{r.number}</td>
                  <td>
                    {r.hotelName} · {r.roomName}
                  </td>
                  <td>{statuses[r.department]}</td>
                  <td style={{ whiteSpace: "normal", minWidth: 200 }}>
                    {r.description}
                  </td>
                  <td>
                    <Tag value={r.status} />
                  </td>
                  <td>
                    {r.department === "maintenance" ? (
                      <Link className="mk-textlink" href="/maintenance">
                        فتح الصيانة
                      </Link>
                    ) : (
                      <div className="mk-actions">
                        {(r.status === "new"
                          ? ["accepted"]
                          : r.status === "accepted"
                            ? ["in_progress"]
                            : r.status === "in_progress"
                              ? ["done"]
                              : r.status === "done" &&
                                  ["owner", "manager"].includes(actor.role)
                                ? ["closed", "in_progress"]
                                : []
                        ).map((next) => (
                          <button
                            className="mk-textlink"
                            key={next}
                            onClick={() =>
                              run(async () => {
                                await api(
                                  "/api/services/requests",
                                  {
                                    id: r.id,
                                    status: next,
                                    version: r.version,
                                    reason:
                                      next === "in_progress" &&
                                      r.status === "done"
                                        ? "إعادة للمراجعة"
                                        : undefined,
                                  },
                                  "PATCH",
                                );
                                await load();
                              })
                            }
                          >
                            {statuses[next]}
                          </button>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="mk-empty">
          <h3>لا توجد طلبات في نطاقك</h3>
          <p>تصل طلبات النزلاء هنا بعد إرسالها من رابط الغرفة.</p>
        </div>
      )}
    </section>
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
                        <option value="approve">موافقة / تفعيل</option>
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
          ينشئ منتجًا متكررًا في StreamPay ويتحقق من إعداده.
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
