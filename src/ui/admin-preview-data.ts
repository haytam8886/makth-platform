// Public, fictional presentation data. Never imported by server APIs or migrations.
import {
  DEFAULT_SETTINGS,
  PUBLIC_SETTING_KEYS,
  SECRET_KEYS,
  SETTING_BINDINGS,
} from "../settings/schema";
const at = (days: number) =>
  new Date(Date.now() + days * 86400000).toISOString();
const companies = [
  {
    id: "demo-company-1",
    name: "شركة الضيافة — توضيحية",
    slug: "demo-hospitality",
    owner_user_id: "demo-owner-1",
    owner_name: "عميل توضيحي أول",
    owner_email: "owner1@example.com",
    status: "approved",
    trial_days: 14,
    created_at: at(-10),
    reviewed_at: at(-9),
    contact_name: "مسؤول التواصل",
    contact_phone: null,
    city: "الرياض",
    activity: "فنادق",
    email_verified: true,
    customer_created_at: at(-11),
    trial_locked: true,
    trial_start: at(-8),
    trial_end: at(6),
    paid_through: null,
    plan_name: "ربع سنوية",
    review_note: "طلب توضيحي تمت الموافقة عليه.",
  },
  {
    id: "demo-company-2",
    name: "شركة الإقامة — توضيحية",
    slug: "demo-residence",
    owner_user_id: "demo-owner-2",
    owner_name: "عميل توضيحي ثانٍ",
    owner_email: "owner2@example.com",
    status: "approved",
    trial_days: 14,
    created_at: at(-45),
    reviewed_at: at(-44),
    contact_name: "مسؤول الشركة",
    contact_phone: null,
    city: "جدة",
    activity: "شقق مخدومة",
    email_verified: true,
    customer_created_at: at(-46),
    trial_locked: true,
    trial_start: at(-44),
    trial_end: at(-30),
    paid_through: at(335),
    next_charge_at: at(335),
    plan_name: "سنوية — إصدار توضيحي سابق",
  },
  {
    id: "demo-company-3",
    name: "شركة جديدة — توضيحية",
    slug: "demo-new-company",
    owner_user_id: "demo-owner-3",
    owner_name: "عميل توضيحي ثالث",
    owner_email: "owner3@example.com",
    status: "pending",
    trial_days: 14,
    created_at: at(-1),
    contact_name: "مالك الحساب",
    contact_phone: null,
    city: "الخبر",
    activity: "إدارة مرافق",
    email_verified: true,
    customer_created_at: at(-1),
    trial_locked: false,
  },
];
const plans = [3, 6, 12].map((months, index) => ({
  id: ["quarterly-v1", "half-yearly-v1", "yearly-v1"][index],
  plan_key: ["quarterly", "half-yearly", "yearly"][index],
  version: 1,
  name: ["ربع سنوية", "نصف سنوية", "سنوية"][index],
  months,
  price_halalas: [90000, 150000, 300000][index],
  limits: {},
  enabled: false,
  vat_exempt: false,
  provisioning_state: "draft",
}));
const subscriptions = [
  {
    id: "demo-sub-1",
    company_id: companies[0].id,
    company_name: companies[0].name,
    plan_name: plans[0].name,
    months: 3,
    provider_status: "TRIALING",
    status: "TRIALING",
    created_at: at(-8),
    trial_start: at(-8),
    trial_end: at(6),
    paid_through: null,
    next_charge_at: at(6),
    cancel_at_period_end: false,
  },
  {
    id: "demo-sub-2",
    company_id: companies[1].id,
    company_name: companies[1].name,
    plan_name: "سنوية — إصدار توضيحي سابق",
    months: 12,
    provider_status: "ACTIVE",
    status: "ACTIVE",
    created_at: at(-44),
    trial_start: at(-44),
    trial_end: at(-30),
    paid_from: at(-30),
    paid_through: at(335),
    next_charge_at: at(335),
    cancel_at_period_end: false,
  },
];
const invoices = [
  {
    id: "demo-invoice",
    company_id: companies[1].id,
    company_name: companies[1].name,
    provider_invoice_id: "DEMO-INV-001",
    status: "COMPLETED",
    amount_halalas: 300000,
    paid_halalas: 300000,
    period_start: at(-30),
    period_end: at(335),
    created_at: at(-20),
    needs_review: false,
  },
];
const payments = [
  {
    id: "demo-payment",
    company_id: companies[1].id,
    company_name: companies[1].name,
    provider_payment_id: "DEMO-PAY-001",
    provider_invoice_id: "DEMO-INV-001",
    status: "COMPLETED",
    amount_halalas: 300000,
    refund_halalas: 0,
    first_seen_at: at(-20),
    verified_at: at(-20),
  },
];
const inquiries = [
  {
    id: "demo-inquiry-1",
    company_id: companies[0].id,
    company_name: companies[0].name,
    name: companies[0].owner_name,
    email: companies[0].owner_email,
    kind: "support",
    subject: "استفسار توضيحي عن إعداد الحساب",
    message: "كيف أتابع حالة موافقة الشركة وموعد بداية التجربة المجانية؟",
    status: "open",
    created_at: at(-1),
    phone: null,
    response: null,
    internal_note: null,
  },
  {
    id: "demo-inquiry-2",
    company_id: null,
    company_name: null,
    name: "زائر توضيحي",
    email: "visitor@example.com",
    kind: "sales",
    subject: "استفسار توضيحي عن الباقات",
    message: "أرغب في معرفة حدود الفنادق والغرف في الباقة السنوية.",
    status: "in_progress",
    created_at: at(-2),
    response: null,
    internal_note: "مثال لملاحظة داخلية لا تظهر لصاحب الطلب.",
  },
];
const events = [
  {
    id: "demo-event-1",
    action: "company.approve",
    company_id: companies[0].id,
    company_name: companies[0].name,
    actor_name: "إدارة مكث — توضيحية",
    actor_id: "demo-admin",
    created_at: at(-9),
  },
  {
    id: "demo-event-2",
    action: "company.created",
    company_id: companies[2].id,
    company_name: companies[2].name,
    actor_name: companies[2].owner_name,
    actor_id: "demo-owner-3",
    created_at: at(-1),
  },
];
export async function adminPreviewApi(
  path: string,
  body?: unknown,
  method?: string,
): Promise<Record<string, any>> {
  if (body !== undefined || (method && method !== "GET"))
    throw new Error(
      "هذه معاينة ببيانات توضيحية. الحفظ متاح من حساب الإدارة الفعلي فقط.",
    );
  if (path === "/api/public/config")
    return {
      settings: Object.fromEntries(
        PUBLIC_SETTING_KEYS.map((key) => [key, DEFAULT_SETTINGS[key]]),
      ),
      registrationAvailable: false,
      paymentsConfigured: false,
      trialDays: 14,
    };
  if (path === "/api/platform/settings")
    return {
      version: 1,
      config: structuredClone(DEFAULT_SETTINGS),
      updated_at: null,
      canonicalOrigin:
        typeof location === "undefined"
          ? "https://example.com"
          : location.origin,
      actor: { name: "إدارة توضيحية", email: "admin@example.com" },
      bindings: SETTING_BINDINGS,
      secrets: Object.fromEntries(
        SECRET_KEYS.map((key) => [
          key,
          {
            configured: false,
            lastFour: null,
            source: "missing",
            updatedAt: null,
          },
        ]),
      ),
    };
  if (path === "/api/platform/access")
    return {
      admins: [
        {
          id: "demo-admin",
          name: "إدارة توضيحية",
          email: "admin@example.com",
          email_verified: true,
          mfa_enabled: true,
          created_at: at(-30),
        },
      ],
      invites: [],
    };
  const url = new URL(path, "https://preview.invalid"),
    q = (url.searchParams.get("q") || "").toLowerCase(),
    status = url.searchParams.get("status"),
    offset = Number(url.searchParams.get("offset") || 0);
  const page = (rows: any[], key: string) => {
    const filtered = rows.filter(
      (r) =>
        (!q || Object.values(r).join(" ").toLowerCase().includes(q)) &&
        (!status || r.status === status),
    );
    return {
      [key]: structuredClone(filtered.slice(offset, offset + 25)),
      total: filtered.length,
      offset,
      limit: 25,
    };
  };
  if (url.pathname === "/api/platform/overview")
    return {
      summary: {
        customers: 3,
        companies: 3,
        pending_companies: 1,
        approved_companies: 2,
        open_inquiries: 2,
        trialing: 1,
        paid_active: 1,
        confirmed_paid_halalas: 300000,
      },
      recent: companies,
      upcoming: [subscriptions[0]],
      readiness: { email: false, payments: false, defaultTrialDays: 14 },
    };
  if (url.pathname === "/api/platform/companies")
    return page(companies, "companies");
  if (url.pathname.startsWith("/api/platform/companies/")) {
    const company = companies.find(
      (c) => c.id === url.pathname.split("/").at(-1),
    );
    if (!company) throw new Error("الشركة التوضيحية غير موجودة");
    const filter = (rows: any[]) =>
      rows.filter((r) => r.company_id === company.id);
    return {
      company,
      subscriptions: filter(subscriptions),
      invoices: filter(invoices),
      payments: filter(payments),
      events: filter(events),
      inquiries: filter(inquiries),
      operations: {
        linked: company.status === "approved",
        usage: {
          hotels: company.status === "approved" ? 2 : 0,
          rooms: company.status === "approved" ? 40 : 0,
          users: company.status === "approved" ? 4 : 0,
        },
        limits: null,
        access: {
          allowed: company.status === "approved",
          reason: company.status,
        },
      },
    };
  }
  if (url.pathname === "/api/platform/customers")
    return page(
      companies.map((c) => ({
        id: c.owner_user_id,
        name: c.owner_name,
        email: c.owner_email,
        email_verified: c.email_verified,
        created_at: c.customer_created_at,
        company_id: c.id,
        company_name: c.name,
        company_status: c.status,
        last_session_at: at(-1),
      })),
      "customers",
    );
  if (url.pathname === "/api/platform/plans") return { plans };
  if (url.pathname === "/api/platform/ledger")
    return page(
      url.searchParams.get("kind") === "subscriptions"
        ? subscriptions
        : url.searchParams.get("kind") === "invoices"
          ? invoices
          : payments,
      "rows",
    );
  if (url.pathname === "/api/platform/inquiries")
    return page(inquiries, "inquiries");
  if (url.pathname === "/api/platform/audit")
    return { events, nextBefore: null };
  if (url.pathname === "/api/platform/billing")
    return {
      subscriptions,
      invoices,
      payments,
      cancellationActions: [],
      checkoutReviews: [],
      webhookEvents: [],
      summary: {
        events_need_review: 0,
        cancellations_pending: 0,
        payments_need_review: 0,
      },
    };
  if (url.pathname === "/api/platform/reports") {
    const from = url.searchParams.get("from") || at(-29).slice(0, 10),
      to = url.searchParams.get("to") || at(0).slice(0, 10);
    const included = invoices.filter(
        (i) =>
          i.created_at.slice(0, 10) >= from && i.created_at.slice(0, 10) <= to,
      ),
      total = included.reduce((sum, i) => sum + i.paid_halalas, 0);
    return {
      period: { from, to, timezone: "UTC" },
      totals: {
        invoices: included.length,
        confirmed_paid_halalas: total,
        outstanding_halalas: 0,
        needs_review: 0,
      },
      daily: included.map((i) => ({
        day: i.created_at.slice(0, 10),
        invoices: 1,
        confirmed_paid_halalas: i.paid_halalas,
      })),
      companies: companies.map((c) => ({
        id: c.id,
        name: c.name,
        status: c.status,
        invoices: included.filter((i) => i.company_id === c.id).length,
        confirmed_paid_halalas: included
          .filter((i) => i.company_id === c.id)
          .reduce((s, i) => s + i.paid_halalas, 0),
        outstanding_halalas: 0,
      })),
      truncated: false,
    };
  }
  throw new Error("هذا القسم غير متاح في العرض التجريبي.");
}
