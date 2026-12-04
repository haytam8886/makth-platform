"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import AdminBilling from "./AdminBilling";
import CompanyDetail from "./CompanyDetail";
import {
  Audit,
  Companies,
  Customers,
  Inquiries,
  Ledger,
  Overview,
  Plans,
  Reports,
} from "./AdminViews";
import { Info, ResourceState, useResource, type Row } from "./admin-shared";
import "./admin.css";
const sections = [
  ["overview", "نظرة عامة"],
  ["customers", "العملاء"],
  ["companies", "الشركات والتفعيل"],
  ["subscriptions", "الاشتراكات والتجارب"],
  ["payments", "المدفوعات والفواتير"],
  ["inquiries", "الاستعلامات والدعم"],
  ["plans", "الباقات والأسعار"],
  ["reports", "التقارير والتصدير"],
  ["collection", "متابعة بوابة الدفع"],
  ["audit", "سجل الإجراءات"],
  ["settings", "إعدادات المنصة"],
] as const;
type View = (typeof sections)[number][0];
export default function AdminDashboard({
  actor,
  logout,
}: {
  actor: Row;
  logout: () => Promise<void>;
}) {
  const [view, setView] = useState<View>("overview"),
    [companyId, setCompanyId] = useState<string | null>(null),
    [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [finance, setFinance] = useState<"payments" | "invoices">("payments");
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const initial = params.get("view");
    if (sections.some(([key]) => key === initial)) setView(initial as View);
    if (params.get("companyId")) {
      setView("companies");
      setCompanyId(params.get("companyId"));
    }
  }, []);
  const navigate = (key: View) => {
    window.scrollTo({ top: 0, behavior: "auto" });
    setView(key);
    setCompanyId(null);
    setError("");
    setMessage("");
    history.replaceState(null, "", location.pathname + "?view=" + key);
  };
  const openCompany = (id: string) => {
    window.scrollTo({ top: 0, behavior: "auto" });
    setView("companies");
    setCompanyId(id);
    history.replaceState(
      null,
      "",
      location.pathname + "?view=companies&companyId=" + encodeURIComponent(id),
    );
  };
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      setMessage("تم حفظ التحديث.");
      setRevision((r) => r + 1);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mk mk-shell mka">
      <aside className="mk-sidebar">
        <Link href="/landing" className="mk-logo">
          <img src="/brand/makth-symbol.svg" alt="" />
          مكث
        </Link>
        <nav className="mk-side-nav" aria-label="إدارة مكث">
          {sections.map(([key, label]) => (
            <button
              key={key}
              className={view === key ? "active" : ""}
              aria-current={view === key ? "page" : undefined}
              onClick={() => navigate(key)}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="mk-side-bottom">
          <span>{actor.name}</span>
          <span>إدارة المنصة</span>
          <button onClick={logout}>تسجيل الخروج</button>
        </div>
      </aside>
      <main className="mk-main">
        <header className="mk-topline">
          <div>
            <p>إدارة منصة مكث</p>
            <h1>
              {companyId
                ? "ملف الشركة"
                : sections.find(([key]) => key === view)?.[1]}
            </h1>
          </div>
          <button
            className="mk-button secondary"
            disabled={busy}
            onClick={() => setRevision((r) => r + 1)}
          >
            تحديث البيانات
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
        {view === "overview" && (
          <Overview revision={revision} openCompany={openCompany} />
        )}
        {view === "customers" && (
          <Customers revision={revision} openCompany={openCompany} />
        )}
        {view === "companies" &&
          (companyId ? (
            <CompanyDetail
              id={companyId}
              revision={revision}
              busy={busy}
              perform={perform}
              onBack={() => navigate("companies")}
            />
          ) : (
            <Companies revision={revision} openCompany={openCompany} />
          ))}
        {view === "subscriptions" && (
          <Ledger
            key="subscriptions"
            kind="subscriptions"
            revision={revision}
            openCompany={openCompany}
          />
        )}
        {view === "payments" && (
          <>
            <div className="mka-tabs" role="group" aria-label="سجلات التحصيل">
              <button
                aria-pressed={finance === "payments"}
                onClick={() => setFinance("payments")}
              >
                المدفوعات
              </button>
              <button
                aria-pressed={finance === "invoices"}
                onClick={() => setFinance("invoices")}
              >
                الفواتير
              </button>
            </div>
            <Ledger
              key={finance}
              kind={finance}
              revision={revision}
              openCompany={openCompany}
            />
          </>
        )}
        {view === "inquiries" && (
          <Inquiries revision={revision} busy={busy} perform={perform} />
        )}
        {view === "plans" && (
          <Plans revision={revision} busy={busy} perform={perform} />
        )}
        {view === "reports" && <Reports revision={revision} />}
        {view === "collection" && (
          <>
            <p className="mka-note mka-section-gap">
              تعرض متابعة البوابة أحدث 200 سجل لكل نوع. السجلات المالية الكاملة
              متاحة بالبحث والصفحات في قسم المدفوعات والاشتراكات.
            </p>
            <AdminBilling
              key={revision}
              busy={busy}
              run={async (action) => {
                await perform(action);
              }}
            />
          </>
        )}
        {view === "audit" && <Audit revision={revision} />}
        {view === "settings" && (
          <Settings revision={revision} perform={perform} busy={busy} />
        )}
      </main>
    </div>
  );
}
function Settings({
  revision,
  perform,
  busy,
}: {
  revision: number;
  perform: (action: () => Promise<void>) => Promise<boolean>;
  busy: boolean;
}) {
  const { data, error } = useResource("/api/platform/overview", revision);
  if (!data) return <ResourceState error={error} />;
  return (
    <>
      <section className="mk-panel">
        <h2>التسجيل والتجربة والتكاملات</h2>
        <Info
          items={[
            ["التجربة الافتراضية", "14 يومًا مجانًا لكل شركة، لمرة واحدة"],
            [
              "بداية التجربة",
              "بعد موافقة الإدارة وتأكيد إعداد الدفع لدى StreamPay",
            ],
            ["مدد الاشتراك", "3 أو 6 أو 12 شهرًا؛ تجديد تلقائي بموافقة العميل"],
            [
              "البريد",
              data.readiness.email
                ? "مهيأ؛ يلزم اختبار وصول الرسائل"
                : "غير مهيأ — التسجيل والدعوات ينتظران ربط البريد",
            ],
            [
              "الدفع",
              data.readiness.payments
                ? "مفاتيح مهيأة؛ يلزم اختبار بوابة فعلي"
                : "غير مهيأ — لا يمكن تفعيل باقة أو إنشاء خصم فعلي",
            ],
            [
              "تسجيل شركة جديدة",
              <a href="/account?mode=register" target="_blank" rel="noreferrer">
                فتح صفحة إنشاء الحساب
              </a>,
            ],
            [
              "حماية الإدارة",
              <a href="/account?mode=security">إعداد التحقق بخطوتين</a>,
            ],
          ]}
        />
        <p className="mka-note">
          حسابات الشركات والاشتراكات مستقلة عن تطبيق الصيانة الأصلي. إعدادات
          التشغيل وPIN لا تتغير من هذه اللوحة. مفاتيح الخدمات لا تُعرض أو تُحفظ من
          هذه الشاشة.
        </p>
      </section>
      <Plans revision={revision} perform={perform} busy={busy} />
    </>
  );
}
