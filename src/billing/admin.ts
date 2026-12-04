import { randomUUID } from "node:crypto";
import { query, transaction } from "@/src/saas/db";
import { ApiError } from "@/src/saas/http";
import { hostedUrl, providerId, StreamPay } from "./provider";
import { toHalalas } from "./policy";

export async function platformBilling(
  actorId: string,
  companyId?: string | null,
) {
  const scope = companyId || null;
  const [
    subscriptions,
    invoices,
    payments,
    cancellationActions,
    checkoutReviews,
    webhookEvents,
    summary,
  ] = await Promise.all([
    query<any>(
      `SELECT s.*,c.name AS company_name,c.slug AS company_slug,p.name AS plan_name,p.months,p.price_halalas FROM mk_subscriptions s
      JOIN mk_companies c ON c.id=s.company_id JOIN mk_plans p ON p.id=s.plan_id WHERE ($1::text IS NULL OR s.company_id=$1) ORDER BY s.created_at DESC LIMIT 200`,
      [scope],
    ),
    query<any>(
      `SELECT i.*,c.name AS company_name FROM mk_invoices i JOIN mk_companies c ON c.id=i.company_id
      WHERE ($1::text IS NULL OR i.company_id=$1) ORDER BY i.verified_at DESC LIMIT 200`,
      [scope],
    ),
    query<any>(
      `SELECT p.*,c.name AS company_name FROM mk_payments p JOIN mk_companies c ON c.id=p.company_id
      WHERE ($1::text IS NULL OR p.company_id=$1) ORDER BY p.verified_at DESC LIMIT 200`,
      [scope],
    ),
    query<any>(
      `SELECT a.*,c.name AS company_name FROM mk_billing_actions a JOIN mk_companies c ON c.id=a.company_id
      WHERE ($1::text IS NULL OR a.company_id=$1) ORDER BY a.created_at DESC LIMIT 200`,
      [scope],
    ),
    query<any>(
      `SELECT o.id,o.company_id,c.name AS company_name,o.plan_id,o.state,o.error_code,o.created_at,o.updated_at,o.valid_until,
      a.customer_state FROM mk_billing_orders o JOIN mk_companies c ON c.id=o.company_id LEFT JOIN mk_billing_accounts a ON a.company_id=o.company_id
      WHERE ($1::text IS NULL OR o.company_id=$1) AND o.state IN ('review','creating') ORDER BY o.created_at DESC LIMIT 200`,
      [scope],
    ),
    query<any>(
      `SELECT e.id,e.provider_event_key,e.event_type,e.entity_id,e.sorting_order,e.state,e.attempts,e.available_at,e.error_code,e.received_at,e.processed_at,
      e.payload->'data'->'metadata' AS metadata FROM mk_webhook_events e
      WHERE ($1::text IS NULL OR e.payload->'data'->'metadata'->>'company_id'=$1) ORDER BY e.received_at DESC LIMIT 200`,
      [scope],
    ),
    query<any>(`SELECT (SELECT count(*)::int FROM mk_webhook_events WHERE state='review') AS events_need_review,
      (SELECT count(*)::int FROM mk_billing_actions WHERE state IN ('pending','processing','review')) AS cancellations_pending,
      (SELECT count(*)::int FROM mk_invoices WHERE needs_review=true) AS invoices_need_review,
      (SELECT count(*)::int FROM mk_payments WHERE needs_review=true) AS payments_need_review`),
  ]);
  await query(
    "INSERT INTO mk_audit(id,actor_id,action,data) VALUES($1,$2,$3,$4)",
    [randomUUID(), actorId, "billing.admin.viewed", { companyId: scope }],
  );
  return {
    subscriptions,
    invoices,
    payments,
    cancellationActions,
    checkoutReviews,
    webhookEvents,
    summary: summary[0],
  };
}

export async function platformAudit(
  companyId?: string | null,
  before?: string | null,
  beforeId?: string | null,
) {
  const rows = await query<any>(
    `SELECT a.id,a.company_id,a.actor_id,a.action,a.data,a.created_at,
      to_char(a.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time,
      c.name AS company_name FROM mk_audit a
    LEFT JOIN mk_companies c ON c.id=a.company_id WHERE ($1::text IS NULL OR a.company_id=$1)
      AND ($2::timestamptz IS NULL OR a.created_at<$2 OR (a.created_at=$2 AND $3::text IS NOT NULL AND a.id<$3))
    ORDER BY a.created_at DESC,a.id DESC LIMIT 200`,
    [companyId || null, before || null, beforeId || null],
  );
  return {
    events: rows,
    nextBefore: rows.length === 200 ? rows[rows.length - 1].cursor_time : null,
    nextBeforeId: rows.length === 200 ? rows[rows.length - 1].id : null,
  };
}

export async function retryBillingAction(actorId: string, input: any) {
  if (
    ["retry_event", "retry_cancellation"].includes(input.action) &&
    typeof input.id === "string"
  ) {
    const table =
      input.action === "retry_event"
        ? "mk_webhook_events"
        : "mk_billing_actions";
    return transaction(async (client) => {
      const result = await client.query(
        `UPDATE ${table} SET state='pending',attempts=0,error_code=null,locked_at=null,available_at=now() WHERE id=$1 AND state='review' RETURNING id`,
        [input.id],
      );
      if (!result.rows[0])
        throw new ApiError(
          409,
          "RETRY_UNAVAILABLE",
          "السجل غير موجود أو لا يحتاج إعادة محاولة يدوية.",
        );
      await client.query(
        "INSERT INTO mk_audit(id,actor_id,action,data) VALUES($1,$2,$3,$4)",
        [
          randomUUID(),
          actorId,
          "billing.admin.retry",
          { kind: input.action, id: input.id },
        ],
      );
      return { queued: true };
    });
  }
  if (
    input.action !== "bind_checkout" ||
    typeof input.companyId !== "string" ||
    typeof input.orderId !== "string"
  )
    throw new ApiError(
      400,
      "INVALID_BILLING_ACTION",
      "إجراء المتابعة غير صحيح.",
    );
  const provider = new StreamPay();
  const rows = await query<any>(
    `SELECT o.*,p.provider_product_id,p.price_halalas FROM mk_billing_orders o JOIN mk_plans p ON p.id=o.plan_id
    WHERE o.id=$1 AND o.company_id=$2 AND o.state='review'`,
    [input.orderId, input.companyId],
  );
  const order = rows[0];
  if (!order)
    throw new ApiError(
      409,
      "CHECKOUT_REVIEW_MISSING",
      "طلب إعداد الدفع غير موجود في المتابعة.",
    );
  const customer = await provider.request(
    `/consumers/${providerId(input.providerCustomerId)}`,
  );
  if (
    customer.external_id !== "makth:" + input.companyId ||
    (order.provider_customer_id && order.provider_customer_id !== customer.id)
  )
    throw new ApiError(
      409,
      "CUSTOMER_BINDING_MISMATCH",
      "حساب البوابة لا يطابق الشركة.",
    );
  let link: any;
  if (input.providerLinkId) {
    link = await provider.link(input.providerLinkId);
    if (
      link.organization_consumer_id !== customer.id ||
      link.custom_metadata?.company_id !== order.company_id ||
      link.custom_metadata?.order_id !== order.id ||
      link.custom_metadata?.plan_id !== order.plan_id ||
      link.currency !== "SAR" ||
      toHalalas(link.amount) !== order.price_halalas ||
      Number(link.trial_period_days || 0) !== order.trial_days ||
      Number(link.max_number_of_payments) !== 1 ||
      link.items?.length !== 1 ||
      link.items[0].product_id !== order.provider_product_id ||
      Number(link.items[0].quantity) !== 1
    )
      throw new ApiError(
        409,
        "CHECKOUT_LINK_BINDING_MISMATCH",
        "رابط البوابة لا يطابق الطلب والباقة.",
      );
    hostedUrl(link.url);
  } else if (!String(order.error_code).startsWith("CUSTOMER_")) {
    // An ambiguous link POST cannot be released merely because no result was observed locally.
    throw new ApiError(
      409,
      "CHECKOUT_LINK_REQUIRED",
      "حدد رابط البوابة للتحقق من نتيجة إنشاء الدفع؛ لن ننشئ رابطًا ثانيًا تلقائيًا.",
    );
  }
  return transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      "makth-billing:" + input.companyId,
    ]);
    const current = await client.query(
      "SELECT id FROM mk_billing_orders WHERE id=$1 AND company_id=$2 AND state='review' FOR UPDATE",
      [order.id, input.companyId],
    );
    if (!current.rows[0])
      throw new ApiError(
        409,
        "CHECKOUT_ALREADY_RECONCILED",
        "تمت مطابقة الطلب بالفعل.",
      );
    await client.query(
      "UPDATE mk_billing_accounts SET provider_customer_id=$2,customer_state='ready' WHERE company_id=$1",
      [input.companyId, customer.id],
    );
    if (link)
      await client.query(
        `UPDATE mk_billing_orders SET provider_customer_id=$3,provider_link_id=$4,checkout_url=$5,valid_until=$6,
      state=CASE WHEN (SELECT status FROM mk_companies WHERE id=$2)='suspended' THEN 'review' ELSE 'ready' END,
      error_code=CASE WHEN (SELECT status FROM mk_companies WHERE id=$2)='suspended' THEN 'SUSPENDED_CHECKOUT_PENDING' ELSE NULL END,
      updated_at=now() WHERE id=$1 AND company_id=$2`,
        [
          order.id,
          input.companyId,
          customer.id,
          link.id,
          hostedUrl(link.url),
          link.valid_until || order.valid_until,
        ],
      );
    else
      await client.query(
        "UPDATE mk_billing_orders SET provider_customer_id=$3,state='expired',error_code=null,updated_at=now() WHERE id=$1 AND company_id=$2",
        [order.id, input.companyId, customer.id],
      );
    await client.query(
      "INSERT INTO mk_audit(id,company_id,actor_id,action,data) VALUES($1,$2,$3,$4,$5)",
      [
        randomUUID(),
        input.companyId,
        actorId,
        "billing.checkout.manually.reconciled",
        { orderId: order.id, hasLink: Boolean(link) },
      ],
    );
    return { reconciled: true };
  });
}
