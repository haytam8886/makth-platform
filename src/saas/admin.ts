import { query } from "./db";
import {companyUsage} from '@/src/operations/company';
import { ApiError } from "./http";
import { getSettings, publicConfiguration } from "./settings";

export function pageFilters(request: Request) {
  const params = new URL(request.url).searchParams;
  const number = (key: string, fallback: number, max: number) => {
    const value = params.get(key);
    if (value === null) return fallback;
    if (
      !/^\d+$/.test(value) ||
      !Number.isSafeInteger(Number(value)) ||
      Number(value) > max
    )
      throw new ApiError(400, "invalid_page", "مرشح الصفحة غير صحيح");
    return Number(value);
  };
  const q = (params.get("q") || "").trim();
  if (q.length > 120)
    throw new ApiError(400, "invalid_search", "نص البحث طويل");
  return {
    q,
    limit: Math.max(1, number("limit", 25, 100)),
    offset: number("offset", 0, 100_000),
    params,
  };
}

export async function listCustomers(request: Request) {
  const { q, limit, offset } = pageFilters(request);
  const where = `NOT EXISTS(SELECT 1 FROM mk_platform_admins a WHERE a.user_id=u.id)
    AND ($1='' OR strpos(lower(u.name || ' ' || u.email || ' ' || coalesce(c.name,'')),lower($1))>0)`;
  const [customers, [total]] = await Promise.all([
    query(
      `SELECT u.id,u.name,u.email,u."emailVerified" AS email_verified,u."createdAt" AS created_at,
      c.id AS company_id,c.name AS company_name,c.status AS company_status,c.contact_phone,
      (SELECT max(s."createdAt") FROM mk_auth_session s WHERE s."userId"=u.id) AS last_session_at
      FROM mk_auth_user u LEFT JOIN mk_companies c ON c.owner_user_id=u.id WHERE ${where}
      ORDER BY u."createdAt" DESC,u.id LIMIT $2 OFFSET $3`,
      [q, limit, offset],
    ),
    query<{ count: number }>(
      `SELECT count(*)::int AS count FROM mk_auth_user u LEFT JOIN mk_companies c ON c.owner_user_id=u.id WHERE ${where}`,
      [q],
    ),
  ]);
  return { customers, total: total.count, limit, offset };
}

export async function companyDetails(companyId: string) {
  const [company] = await query(
    `SELECT c.*,u.name AS owner_name,u.email AS owner_email,
    u."emailVerified" AS email_verified,u."createdAt" AS customer_created_at,
    EXISTS(SELECT 1 FROM mk_subscriptions WHERE company_id=c.id) OR EXISTS(SELECT 1 FROM mk_billing_orders WHERE company_id=c.id) AS trial_locked
    FROM mk_companies c JOIN mk_auth_user u ON u.id=c.owner_user_id WHERE c.id=$1`,
    [companyId],
  );
  if (!company)
    throw new ApiError(404, "company_not_found", "الشركة غير موجودة");
  const [subscriptions, invoices, payments, events, inquiries] =
    await Promise.all([
      query(
        `SELECT s.*,p.name AS plan_name,p.months,p.version,p.price_halalas,
      (SELECT min(i.period_start) FROM mk_invoices i WHERE i.subscription_id=s.id AND i.granted_at IS NOT NULL) AS paid_from
      FROM mk_subscriptions s JOIN mk_plans p ON p.id=s.plan_id WHERE s.company_id=$1 ORDER BY s.created_at DESC LIMIT 100`,
        [companyId],
      ),
      query(
        `SELECT id,provider_invoice_id,amount_halalas,paid_halalas,currency,status,period_start,period_end,created_at,needs_review
      FROM mk_invoices WHERE company_id=$1 ORDER BY created_at DESC LIMIT 100`,
        [companyId],
      ),
      query(
        `SELECT id,provider_payment_id,provider_invoice_id,status,amount_halalas,refund_halalas,needs_review,first_seen_at,verified_at
      FROM mk_payments WHERE company_id=$1 ORDER BY first_seen_at DESC LIMIT 100`,
        [companyId],
      ),
      query(
        `SELECT a.id,a.action,a.created_at,u.name AS actor_name FROM mk_audit a LEFT JOIN mk_auth_user u ON u.id=a.actor_id
      WHERE a.company_id=$1 ORDER BY a.created_at DESC,a.id LIMIT 100`,
        [companyId],
      ),
      query(
        `SELECT id,subject,status,kind,created_at FROM mk_inquiries WHERE company_id=$1 ORDER BY created_at DESC LIMIT 100`,
        [companyId],
      ),
    ]);
  return { company, subscriptions, invoices, payments, events, inquiries,operations:await companyUsage(companyId) };
}

export function reportPeriod(
  request: Request,
  rangeDays = 30,
  timeZone = "UTC",
) {
  const params = new URL(request.url).searchParams;
  const today = new Date();
  const local = (value: Date) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(value);
    return ["year", "month", "day"]
      .map((k) => parts.find((p) => p.type === k)!.value)
      .join("-");
  };
  const to = params.get("to") || local(today);
  const from =
    params.get("from") ||
    local(new Date(today.getTime() - (rangeDays - 1) * 86400000));
  for (const value of [from, to])
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value
    )
      throw new ApiError(400, "invalid_period", "التاريخ غير صحيح");
  const days = (Date.parse(to) - Date.parse(from)) / 86400000;
  if (days < 0 || days > 365)
    throw new ApiError(400, "invalid_period", "اختر فترة من يوم واحد إلى سنة");
  return {
    from,
    to,
    end: new Date(Date.parse(to) + 86400000).toISOString(),
    companyId: params.get("companyId") || null,
  };
}

export async function platformReports(request: Request, exportAll = false) {
  const settings = await getSettings();
  const period = reportPeriod(
    request,
    settings.reportRangeDays,
    settings.reportTimeZone,
  );
  if (period.companyId && period.companyId.length > 100)
    throw new ApiError(400, "invalid_company", "مرشح الشركة غير صحيح");
  const values = [
    period.from,
    period.end.slice(0, 10),
    period.companyId,
    settings.reportTimeZone,
  ];
  const [totals, daily, companies] = await Promise.all([
    query(
      `SELECT count(*)::int AS invoices,
      coalesce(sum(paid_halalas) FILTER(WHERE status='COMPLETED' AND NOT needs_review),0)::text AS confirmed_paid_halalas,
      coalesce(sum(greatest(amount_halalas-paid_halalas,0)) FILTER(WHERE status NOT IN ('CANCELLED','VOID','REFUNDED')),0)::text AS outstanding_halalas,
      count(*) FILTER(WHERE needs_review)::int AS needs_review
      FROM mk_invoices WHERE created_at>=($1::date::timestamp AT TIME ZONE $4) AND created_at<($2::date::timestamp AT TIME ZONE $4) AND ($3::text IS NULL OR company_id=$3)`,
      values,
    ),
    query(
      `SELECT (created_at AT TIME ZONE $4)::date::text AS day,count(*)::int AS invoices,
      coalesce(sum(paid_halalas) FILTER(WHERE status='COMPLETED' AND NOT needs_review),0)::text AS confirmed_paid_halalas
      FROM mk_invoices WHERE created_at>=($1::date::timestamp AT TIME ZONE $4) AND created_at<($2::date::timestamp AT TIME ZONE $4) AND ($3::text IS NULL OR company_id=$3)
      GROUP BY 1 ORDER BY 1`,
      values,
    ),
    query(
      `SELECT c.id,c.name,c.status,count(i.id)::int AS invoices,
      coalesce(sum(i.paid_halalas) FILTER(WHERE i.status='COMPLETED' AND NOT i.needs_review),0) AS confirmed_paid_halalas,
      coalesce(sum(greatest(i.amount_halalas-i.paid_halalas,0)) FILTER(WHERE i.status NOT IN ('CANCELLED','VOID','REFUNDED')),0)::text AS outstanding_halalas
      FROM mk_companies c LEFT JOIN mk_invoices i ON i.company_id=c.id AND i.created_at>=($1::date::timestamp AT TIME ZONE $4) AND i.created_at<($2::date::timestamp AT TIME ZONE $4)
      WHERE ($3::text IS NULL OR c.id=$3) GROUP BY c.id ORDER BY confirmed_paid_halalas DESC,c.id ${exportAll ? "" : "LIMIT 501"}`,
      values,
    ),
  ]);
  return {
    period: {
      from: period.from,
      to: period.to,
      timezone: settings.reportTimeZone,
    },
    totals: totals[0],
    daily,
    companies: exportAll ? companies : companies.slice(0, 500),
    truncated: !exportAll && companies.length > 500,
  };
}

export async function platformOverview() {
  const configuration = await publicConfiguration();
  const [summary] = await query(`SELECT
    (SELECT count(*)::int FROM mk_auth_user u WHERE NOT EXISTS(SELECT 1 FROM mk_platform_admins a WHERE a.user_id=u.id)) AS customers,
    (SELECT count(*)::int FROM mk_companies) AS companies,
    (SELECT count(*)::int FROM mk_companies WHERE status='pending') AS pending_companies,
    (SELECT count(*)::int FROM mk_companies WHERE status='approved') AS approved_companies,
    (SELECT count(*)::int FROM mk_inquiries WHERE status<>'resolved') AS open_inquiries,
    (SELECT count(DISTINCT s.company_id)::int FROM mk_subscriptions s JOIN mk_companies c ON c.id=s.company_id WHERE c.status='approved' AND s.trial_end>now() AND coalesce(s.paid_through,now())<=now()) AS trialing,
    (SELECT count(DISTINCT s.company_id)::int FROM mk_subscriptions s JOIN mk_companies c ON c.id=s.company_id WHERE c.status='approved' AND s.paid_through>now()) AS paid_active,
    (SELECT coalesce(sum(paid_halalas),0)::text FROM mk_invoices WHERE status='COMPLETED' AND NOT needs_review) AS confirmed_paid_halalas`);
  const [recent, upcoming] = await Promise.all([
    query(
      `SELECT c.id,c.name,c.status,c.created_at,u.email AS owner_email FROM mk_companies c JOIN mk_auth_user u ON u.id=c.owner_user_id ORDER BY c.created_at DESC,c.id LIMIT 6`,
    ),
    query(`SELECT s.id,c.id AS company_id,c.name AS company_name,s.trial_end,s.paid_through,s.next_charge_at,p.name AS plan_name
      FROM mk_subscriptions s JOIN mk_companies c ON c.id=s.company_id JOIN mk_plans p ON p.id=s.plan_id
      WHERE s.closed_at IS NULL AND (s.next_charge_at BETWEEN now() AND now()+interval '7 days' OR s.trial_end BETWEEN now() AND now()+interval '7 days')
      ORDER BY coalesce(s.next_charge_at,s.trial_end) LIMIT 10`),
  ]);
  return {
    summary,
    recent,
    upcoming,
    readiness: {
      email: configuration.registrationAvailable,
      payments: configuration.paymentsConfigured,
      defaultTrialDays: configuration.trialDays,
    },
  };
}

export function reportCsv(report: Awaited<ReturnType<typeof platformReports>>) {
  const cell = (value: unknown) =>
    '"' +
    String(value ?? "")
      .replace(/^[=+@\-\t\r]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  return (
    "\ufeff" +
    [
      [
        "الشركة",
        "الحالة",
        "عدد الفواتير",
        "المسدد المؤكد بالريال",
        "المتبقي بالريال",
        "من",
        "إلى",
      ],
      ...report.companies.map((c) => [
        c.name,
        c.status,
        c.invoices,
        Number(c.confirmed_paid_halalas) / 100,
        Number(c.outstanding_halalas) / 100,
        report.period.from,
        report.period.to,
      ]),
    ]
      .map((row) => row.map(cell).join(","))
      .join("\r\n")
  );
}

export async function listLedger(request: Request) {
  const { q, limit, offset, params } = pageFilters(request),
    kind = params.get("kind") || "subscriptions";
  const definitions = {
    subscriptions: {
      table: "mk_subscriptions",
      alias: "s",
      fields: `s.id,s.company_id,c.name AS company_name,p.name AS plan_name,p.months,p.price_halalas,s.provider_status AS status,s.created_at,s.trial_start,s.trial_end,s.paid_through,s.next_charge_at,s.cancel_at_period_end,s.closed_at`,
      join: "JOIN mk_plans p ON p.id=s.plan_id",
      time: "s.created_at",
      status: "s.provider_status",
      search: "c.name || ' ' || p.name",
    },
    invoices: {
      table: "mk_invoices",
      alias: "s",
      fields: `s.id,s.company_id,c.name AS company_name,s.provider_invoice_id,s.status,s.amount_halalas,s.paid_halalas,s.period_start,s.period_end,s.created_at,s.needs_review`,
      join: "",
      time: "s.created_at",
      status: "s.status",
      search: "c.name || ' ' || s.provider_invoice_id",
    },
    payments: {
      table: "mk_payments",
      alias: "s",
      fields: `s.id,s.company_id,c.name AS company_name,s.provider_payment_id,s.provider_invoice_id,s.status,s.amount_halalas,s.refund_halalas,s.first_seen_at,s.verified_at,s.needs_review`,
      join: "",
      time: "s.first_seen_at",
      status: "s.status",
      search: "c.name || ' ' || s.provider_payment_id",
    },
  };
  if (!Object.hasOwn(definitions, kind))
    throw new ApiError(400, "invalid_ledger", "نوع السجل غير صحيح");
  const spec = definitions[kind as keyof typeof definitions];
  const companyId = params.get("companyId") || null,
    status = params.get("status") || null;
  if ((companyId?.length || 0) > 100 || (status?.length || 0) > 60)
    throw new ApiError(400, "invalid_filter", "مرشح السجل غير صحيح");
  const from = `FROM ${spec.table} s JOIN mk_companies c ON c.id=s.company_id ${spec.join}`;
  const where = `WHERE ($1::text IS NULL OR s.company_id=$1) AND ($2::text IS NULL OR ${spec.status}=$2) AND ($3='' OR strpos(lower(${spec.search}),lower($3))>0)`;
  const values = [companyId, status, q];
  const [rows, [total]] = await Promise.all([
    query(
      `SELECT ${spec.fields} ${from} ${where} ORDER BY ${spec.time} DESC,s.id LIMIT $4 OFFSET $5`,
      [...values, limit, offset],
    ),
    query<{ count: number }>(
      `SELECT count(*)::int AS count ${from} ${where}`,
      values,
    ),
  ]);
  return { rows, total: total.count, limit, offset };
}
