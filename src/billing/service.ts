import { randomUUID } from "node:crypto";
import { query, transaction } from "@/src/saas/db";
import { ApiError } from "@/src/saas/http";
import { getSettings } from "@/src/saas/settings";
import { getCompanyAccess } from "./access";
import {
  CONSENT_VERSION,
  recurringProduct,
  toHalalas,
  validateLimits,
} from "./policy";
import { applicationUrl, hostedUrl, providerId, StreamPay } from "./provider";

const stream = new StreamPay();
export const safeError = (error: any): string =>
  /^[A-Z0-9_]{1,100}$/.test(error?.code || error?.message || "")
    ? error.code || error.message
    : "BILLING_PROCESSING_FAILED";

export async function listPlans(includeDisabled = false) {
  return query<any>(`SELECT id,plan_key,version,name,months,currency,price_halalas,limits,enabled,vat_exempt,provisioning_state
    ${includeDisabled ? ",provider_product_id" : ""} FROM mk_plans ${includeDisabled ? "" : "WHERE enabled=true"} ORDER BY months,version DESC`);
}

export async function savePlan(input: any, actorId: string) {
  if (input.action === "disable" && typeof input.planId === "string") {
    return transaction(async (client) => {
      const result = await client.query(
        "UPDATE mk_plans SET enabled=false WHERE id=$1 RETURNING *",
        [input.planId],
      );
      if (!result.rows[0])
        throw new ApiError(404, "PLAN_MISSING", "الباقة غير موجودة.");
      await client.query(
        "INSERT INTO mk_audit(id,actor_id,action,data) VALUES($1,$2,$3,$4)",
        [
          randomUUID(),
          actorId,
          "billing.plan.disabled",
          { planId: input.planId },
        ],
      );
      return result.rows[0];
    });
  }
  if (
    !/^[a-z][a-z0-9-]{1,50}$/.test(input.planKey || "") ||
    typeof input.name !== "string" ||
    !input.name.trim() ||
    input.name.length > 160 ||
    ![3, 6, 12].includes(input.months) ||
    !Number.isSafeInteger(input.priceHalalas) ||
    input.priceHalalas < 100 ||
    input.priceHalalas > 2147483647 ||
    typeof input.vatExempt !== "boolean" ||
    typeof input.enabled !== "boolean"
  )
    throw new ApiError(
      400,
      "INVALID_PLAN",
      "أكمل اسم الباقة ومدتها وسعرها وإعداد الضريبة.",
    );
  let limits;
  try {
    const empty = ["hotels", "rooms", "users"].every(
      (key) =>
        input.limits?.[key] === undefined ||
        input.limits?.[key] === null ||
        input.limits?.[key] === 0,
    );
    limits = !input.enabled && empty ? {} : validateLimits(input.limits);
  } catch {
    throw new ApiError(
      400,
      "INVALID_PLAN_LIMITS",
      "حدد حدود الفنادق والغرف والمستخدمين بأعداد صحيحة قبل التفعيل.",
    );
  }
  const plan = await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      "makth-plan:" + input.planKey,
    ]);
    const versions = await client.query(
      "SELECT coalesce(max(version),0)+1 AS version FROM mk_plans WHERE plan_key=$1",
      [input.planKey],
    );
    const result = await client.query(
      `INSERT INTO mk_plans(id,plan_key,version,name,months,price_halalas,limits,vat_exempt,provisioning_state)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        randomUUID(),
        input.planKey,
        Number(versions.rows[0].version),
        input.name.trim(),
        input.months,
        input.priceHalalas,
        limits,
        input.vatExempt,
        input.enabled ? "creating" : "draft",
      ],
    );
    await client.query(
      "INSERT INTO mk_audit(id,actor_id,action,data) VALUES($1,$2,$3,$4)",
      [
        randomUUID(),
        actorId,
        "billing.plan.version.created",
        { planId: result.rows[0].id },
      ],
    );
    return result.rows[0];
  });
  if (!input.enabled) return plan;
  try {
    // A new immutable provider product for every price version; existing subscriptions retain their original product.
    const product = input.providerProductId
      ? await stream.product(input.providerProductId)
      : await stream.request("/products", "POST", recurringProduct(plan));
    const price = product.prices?.find(
      (p: any) => p.currency === "SAR" && p.is_active !== false,
    );
    if (
      product.type !== "RECURRING" ||
      product.recurring_interval !== "MONTH" ||
      Number(product.recurring_interval_count) !== plan.months ||
      toHalalas(price?.amount ?? product.price) !== plan.price_halalas ||
      Boolean(
        price?.is_price_exempt_from_vat ?? product.is_price_exempt_from_vat,
      ) !== plan.vat_exempt
    )
      throw new Error("PROVIDER_PRODUCT_MISMATCH");
    providerId(product.id);
    return transaction(async (client) => {
      await client.query(
        "UPDATE mk_plans SET enabled=false WHERE plan_key=$1",
        [plan.plan_key],
      );
      const result = await client.query(
        "UPDATE mk_plans SET provider_product_id=$2,provisioning_state='ready',enabled=true WHERE id=$1 RETURNING *",
        [plan.id, product.id],
      );
      return result.rows[0];
    });
  } catch (error) {
    await query(
      "UPDATE mk_plans SET provisioning_state='review',enabled=false WHERE id=$1",
      [plan.id],
    );
    throw error;
  }
}

export async function billingOverview(companyId: string) {
  const [plans, subscriptions, invoices, access, actions, notices] =
    await Promise.all([
      listPlans(),
      query<any>(
        `SELECT s.*,p.name AS plan_name,p.months,p.price_halalas,p.limits FROM mk_subscriptions s JOIN mk_plans p ON p.id=s.plan_id
      WHERE s.company_id=$1 ORDER BY s.created_at DESC LIMIT 1`,
        [companyId],
      ),
      query<any>(
        "SELECT * FROM mk_invoices WHERE company_id=$1 ORDER BY created_at DESC LIMIT 100",
        [companyId],
      ),
      getCompanyAccess(companyId),
      query<any>(
        "SELECT id,state,error_code,created_at FROM mk_billing_actions WHERE company_id=$1 AND state<>'done' ORDER BY created_at DESC",
        [companyId],
      ),
      query<any>(
        "SELECT kind,due_at,sent_at FROM mk_billing_notices WHERE company_id=$1 ORDER BY created_at DESC LIMIT 20",
        [companyId],
      ),
    ]);
  const orders = await query<any>(
    "SELECT id,state,error_code,valid_until FROM mk_billing_orders WHERE company_id=$1 AND state IN ('creating','ready','review') ORDER BY created_at DESC LIMIT 1",
    [companyId],
  );
  return {
    plans,
    subscription: subscriptions[0] || null,
    invoices,
    access,
    cancellationActions: actions,
    notices,
    pendingCheckout: orders[0] || null,
  };
}

export async function createCheckout(
  companyId: string,
  userId: string,
  email: string,
  input: any,
) {
  if (!(await getSettings()).checkoutEnabled)
    throw new ApiError(
      403,
      "CHECKOUT_DISABLED",
      "إعداد اشتراكات جديدة متوقف مؤقتًا. الاشتراكات القائمة مستمرة وفق موافقتها.",
    );
  if (input.consent !== true || typeof input.planId !== "string")
    throw new ApiError(
      400,
      "RECURRING_CONSENT_REQUIRED",
      "وافق على حفظ وسيلة الدفع والتجديد والخصم التلقائي قبل المتابعة.",
    );
  if (!email)
    throw new ApiError(
      409,
      "EMAIL_REQUIRED",
      "البريد الموثق مطلوب لإعداد الاشتراك.",
    );
  const setup = await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      "makth-billing:" + companyId,
    ]);
    const companies = await client.query(
      "SELECT * FROM mk_companies WHERE id=$1 FOR UPDATE",
      [companyId],
    );
    const company = companies.rows[0];
    if (!company || company.status !== "approved")
      throw new ApiError(
        403,
        "COMPANY_APPROVAL_REQUIRED",
        "تحتاج الشركة موافقة إدارة مكث قبل إعداد الدفع.",
      );
    const plans = await client.query(
      "SELECT * FROM mk_plans WHERE id=$1 AND enabled=true",
      [input.planId],
    );
    const plan = plans.rows[0];
    if (!plan)
      throw new ApiError(
        409,
        "PLAN_UNAVAILABLE",
        "الباقة غير متاحة أو غير مكتملة الإعداد.",
      );
    const current = await client.query(
      "SELECT * FROM mk_subscriptions WHERE company_id=$1 AND closed_at IS NULL FOR UPDATE",
      [companyId],
    );
    if (current.rows[0])
      throw new ApiError(
        409,
        "SUBSCRIPTION_EXISTS",
        "يوجد اشتراك جارٍ؛ استخدم صفحة إدارته.",
      );
    const existing = await client.query(
      "SELECT * FROM mk_billing_orders WHERE company_id=$1 AND state IN ('creating','ready','review') FOR UPDATE",
      [companyId],
    );
    if (existing.rows[0]) {
      const order = existing.rows[0];
      if (
        order.plan_id === plan.id &&
        order.state === "ready" &&
        new Date(order.valid_until).getTime() > Date.now()
      )
        return { order, reuse: true, company, plan };
      // Expired links are reconciled before their slot is released, avoiding a concurrent checkout that already succeeded.
      throw new ApiError(
        409,
        "CHECKOUT_PENDING",
        "يوجد إعداد دفع قيد المطابقة. انتظر اكتماله أو راجع الإدارة.",
      );
    }
    await client.query(
      "INSERT INTO mk_billing_accounts(company_id) VALUES($1) ON CONFLICT DO NOTHING",
      [companyId],
    );
    const accounts = await client.query(
      "SELECT * FROM mk_billing_accounts WHERE company_id=$1 FOR UPDATE",
      [companyId],
    );
    const account = accounts.rows[0];
    if (["creating", "review"].includes(account.customer_state))
      throw new ApiError(
        409,
        "CUSTOMER_REVIEW_REQUIRED",
        "حساب الدفع ينتظر المطابقة لدى الإدارة.",
      );
    const trialDays = account.trial_used ? 0 : Number(company.trial_days);
    if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 365)
      throw new Error("INVALID_TRIAL_DAYS");
    const orders = await client.query(
      `INSERT INTO mk_billing_orders(id,company_id,plan_id,provider_customer_id,state,trial_days,consent_version,consented_by,consented_at,valid_until)
      VALUES($1,$2,$3,$4,'creating',$5,$6,$7,now(),now()+interval '24 hours') RETURNING *`,
      [
        randomUUID(),
        companyId,
        plan.id,
        account.provider_customer_id,
        trialDays,
        CONSENT_VERSION,
        userId,
      ],
    );
    if (!account.provider_customer_id)
      await client.query(
        "UPDATE mk_billing_accounts SET customer_state='creating' WHERE company_id=$1",
        [companyId],
      );
    await client.query(
      "INSERT INTO mk_audit(id,company_id,actor_id,action,data) VALUES($1,$2,$3,$4,$5)",
      [
        randomUUID(),
        companyId,
        userId,
        "billing.recurring.consent",
        {
          planId: plan.id,
          orderId: orders.rows[0].id,
          version: CONSENT_VERSION,
          trialDays,
          amountHalalas: plan.price_halalas,
          months: plan.months,
          currency: "SAR",
        },
      ],
    );
    return { order: orders.rows[0], reuse: false, company, plan };
  });
  if (setup.reuse)
    return {
      url: hostedUrl(setup.order.checkout_url),
      orderId: setup.order.id,
    };
  let customer = setup.order.provider_customer_id;
  try {
    if (!customer) {
      // Business tax profiles require a real address in StreamPay. Do not invent an address or legal registration.
      const payer = await stream.request("/consumers", "POST", {
        name: setup.company.name,
        email,
        external_id: "makth:" + companyId,
        preferred_language: "AR",
      });
      customer = providerId(payer.id);
      await query(
        "UPDATE mk_billing_accounts SET provider_customer_id=$2,customer_state='ready' WHERE company_id=$1",
        [companyId, customer],
      );
      await query(
        "UPDATE mk_billing_orders SET provider_customer_id=$2 WHERE id=$1 AND company_id=$3",
        [setup.order.id, customer, companyId],
      );
    }
    const base = applicationUrl();
    const body: any = {
      name: `مكث — ${setup.plan.name}`,
      currency: "SAR",
      items: [{ product_id: setup.plan.provider_product_id, quantity: 1 }],
      organization_consumer_id: customer,
      max_number_of_payments: 1,
      contact_information_type: "EMAIL",
      payment_methods: {
        visa: true,
        mastercard: true,
        amex: true,
        bank_transfer: false,
        installment: false,
        bnpl: false,
      },
      valid_until: new Date(setup.order.valid_until).toISOString(),
      success_redirect_url: base + "/billing?checkout=returned",
      failure_redirect_url: base + "/billing?checkout=failed",
      custom_metadata: {
        company_id: companyId,
        order_id: setup.order.id,
        plan_id: setup.plan.id,
        consent_version: CONSENT_VERSION,
      },
    };
    if (setup.order.trial_days > 0)
      body.trial_period_days = setup.order.trial_days;
    const link = await stream.request("/payment_links", "POST", body);
    const linkId = providerId(link.id);
    const url = hostedUrl(link.url);
    const saved = await query<any>(
      `UPDATE mk_billing_orders SET provider_link_id=$2,checkout_url=$3,
      state=CASE WHEN (SELECT status FROM mk_companies WHERE id=$4)='approved' THEN 'ready' ELSE 'review' END,
      error_code=CASE WHEN (SELECT status FROM mk_companies WHERE id=$4)='approved' THEN NULL ELSE 'SUSPENDED_CHECKOUT_PENDING' END,
      updated_at=now() WHERE id=$1 AND company_id=$4 RETURNING state`,
      [setup.order.id, linkId, url, companyId],
    );
    if (saved[0]?.state !== "ready") {
      await query("UPDATE mk_companies SET cancel_follow_up=true WHERE id=$1", [
        companyId,
      ]);
      throw new ApiError(
        403,
        "COMPANY_APPROVAL_REQUIRED",
        "تم تعليق الشركة أثناء إعداد الدفع؛ يتابع الطلب مع الإدارة.",
      );
    }
    return { url, orderId: setup.order.id };
  } catch (error) {
    // POSTs have no documented idempotency contract. Ambiguous outcomes must be reconciled, never blindly repeated.
    await query(
      "UPDATE mk_billing_orders SET state='review',error_code=CASE WHEN error_code='SUSPENDED_CHECKOUT_PENDING' THEN error_code ELSE $2 END,updated_at=now() WHERE id=$1 AND company_id=$3",
      [
        setup.order.id,
        (customer ? "CHECKOUT_" : "CUSTOMER_") + safeError(error),
        companyId,
      ],
    );
    if (!customer)
      await query(
        "UPDATE mk_billing_accounts SET customer_state='review' WHERE company_id=$1",
        [companyId],
      );
    throw error;
  }
}

export async function createPortal(companyId: string) {
  const rows = await query<any>(
    "SELECT provider_customer_id FROM mk_billing_accounts WHERE company_id=$1",
    [companyId],
  );
  if (!rows[0]?.provider_customer_id)
    throw new ApiError(
      409,
      "PAYMENT_SETUP_REQUIRED",
      "لم يتم إعداد حساب الدفع بعد.",
    );
  const portal = await stream.request("/consumer_portal/sessions", "POST", {
    organization_consumer_id: rows[0].provider_customer_id,
    return_url: applicationUrl() + "/billing",
  });
  return { url: hostedUrl(portal.url) };
}

export async function scheduleCompanyCancellation(
  companyId: string,
  actorId: string,
) {
  return transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      "makth-billing:" + companyId,
    ]);
    const companies = await client.query(
      "SELECT status FROM mk_companies WHERE id=$1 FOR UPDATE",
      [companyId],
    );
    let pendingCheckoutCount = 0;
    if (companies.rows[0]?.status === "suspended") {
      const pending = await client.query(
        `UPDATE mk_billing_orders SET state='review',error_code='SUSPENDED_CHECKOUT_PENDING',updated_at=now()
        WHERE company_id=$1 AND state IN ('creating','ready','review') RETURNING id`,
        [companyId],
      );
      pendingCheckoutCount = pending.rowCount || 0;
      if (pendingCheckoutCount)
        await client.query(
          "UPDATE mk_companies SET cancel_follow_up=true WHERE id=$1",
          [companyId],
        );
    }
    const rows = await client.query(
      "SELECT id FROM mk_subscriptions WHERE company_id=$1 AND closed_at IS NULL FOR UPDATE",
      [companyId],
    );
    for (const subscription of rows.rows) {
      await client.query(
        `INSERT INTO mk_billing_actions(id,company_id,subscription_id,kind,dedupe_key,actor_id)
        VALUES($1,$2,$3,'cancel',$4,$5) ON CONFLICT(dedupe_key) DO UPDATE SET state=CASE WHEN mk_billing_actions.state='review' THEN 'pending' ELSE mk_billing_actions.state END,available_at=now()`,
        [
          randomUUID(),
          companyId,
          subscription.id,
          "cancel:" + subscription.id,
          actorId,
        ],
      );
      await client.query(
        "UPDATE mk_subscriptions SET cancel_requested_at=coalesce(cancel_requested_at,now()) WHERE id=$1 AND company_id=$2",
        [subscription.id, companyId],
      );
    }
    await client.query(
      "INSERT INTO mk_audit(id,company_id,actor_id,action,data) VALUES($1,$2,$3,$4,$5)",
      [
        randomUUID(),
        companyId,
        actorId,
        "billing.cancellation.requested",
        { count: rows.rowCount, pendingCheckoutCount },
      ],
    );
    return {
      queued: rows.rowCount || 0,
      confirmed: false,
      pendingCheckoutCount,
      followUpRequired: pendingCheckoutCount > 0,
    };
  });
}
