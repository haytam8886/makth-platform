import { randomUUID } from "node:crypto";
import { CATS, DEFAULT_TIMING } from "./catalog";
import { operationalError } from "./errors";
import { transaction } from "@/src/saas/db";
import { ApiError } from "@/src/saas/http";
import type { Actor } from "@/src/saas/context";
import type { User } from "@/src/platform/types";
import { sessionTenant, userFromSession } from "@/src/platform/auth";
import { validateLimits, accessDecision } from "@/src/billing/policy";
import { writeAudit } from "@/src/saas/audit";

export async function launchCompany(actor: Actor): Promise<User> {
  if (actor.role !== "owner" || !actor.companyId)
    throw new ApiError(403, "OWNER_REQUIRED", "افتح حساب مالك الشركة أولًا.");
  try {
    return await transaction(async (client) => {
      const [company] = (
        await client.query(
          "SELECT * FROM mk_companies WHERE id=$1 AND owner_user_id=$2 FOR UPDATE",
          [actor.companyId, actor.userId],
        )
      ).rows;
      if (!company)
        throw new ApiError(404, "COMPANY_NOT_FOUND", "الشركة غير موجودة.");
      if (company.status !== "approved")
        throw new ApiError(
          403,
          "COMPANY_BLOCKED",
          "تحتاج الشركة موافقة الإدارة وتفعيلها قبل التشغيل.",
        );
      const [entitlement] = (
        await client.query(
          `SELECT p.limits FROM mk_subscriptions s JOIN mk_plans p ON p.id=s.plan_id WHERE s.company_id=$1
    AND (s.paid_through>clock_timestamp() OR s.trial_end>clock_timestamp()) ORDER BY s.created_at DESC,s.id DESC LIMIT 1`,
          [company.id],
        )
      ).rows;
      if (!entitlement)
        throw new ApiError(
          402,
          "SUBSCRIPTION_REQUIRED",
          "أكمل إعداد الاشتراك أو سدد المستحق من صفحة الفوترة.",
        );
      try {
        validateLimits(entitlement.limits);
      } catch {
        throw new ApiError(
          403,
          "PLAN_INCOMPLETE",
          "حدود الباقة غير مكتملة. تواصل مع الإدارة.",
        );
      }
      let [mapping] = (
        await client.query(
          "SELECT * FROM mk_company_operations WHERE company_id=$1",
          [company.id],
        )
      ).rows;
      if (!mapping) {
        await client.query("SELECT set_config('app.tenant_id',$1,true)", [
          company.id,
        ]);
        const existing = await client.query(
          "SELECT id FROM tenants WHERE tenant_id=$1 LIMIT 1",
          [company.id],
        );
        if (existing.rows.length)
          throw new ApiError(
            409,
            "LEGACY_LINK_REVIEW",
            "توجد بيانات تشغيل غير مرتبطة. تحتاج مراجعة الإدارة قبل الربط.",
          );
        const ownerId = "u_" + randomUUID().replaceAll("-", "").slice(0, 16);
        [mapping] = (
          await client.query(
            "INSERT INTO mk_company_operations(company_id,tenant_id,owner_legacy_user_id) VALUES($1,$1,$2) RETURNING *",
            [company.id, ownerId],
          )
        ).rows;
        await client.query("SET LOCAL ROLE sora_app");
        await client.query(
          "SELECT set_config('app.tenant_id',$1,true),pg_advisory_xact_lock(hashtext($1))",
          [company.id],
        );
        const insert = async (table: string, id: string, data: object) =>
          client.query(
            `INSERT INTO ${table}(tenant_id,id,data) VALUES($1,$2,$3)`,
            [company.id, id, { ...data, id, tenant_id: company.id }],
          );
        await insert("tenants", company.id, {
          name: company.name,
          seq: 0,
          settings: { maint_timing: structuredClone(DEFAULT_TIMING) },
        });
        await client.query("SELECT app_set_lookup('tenant',$1)", [company.id]);
        await insert("tenant_modules", "maintenance", {
          module: "maintenance",
          enabled: true,
          hotel_id: null,
        });
        await insert("users", ownerId, {
          name: actor.name,
          role: "admin",
          title: "مالك الشركة",
          active: true,
          session_v: 1,
          tg_chat_id: null,
        });
        await insert("memberships", "owner", {
          user_id: ownerId,
          hotel_id: null,
          role: "admin",
        });
        for (const category of CATS)
          await insert("maint_categories", category.id, {
            name: category.name,
            icon: category.icon,
            issues: Object.keys(category.issues),
            prio: category.issues,
            tech_id: null,
            active: true,
          });
        await client.query("RESET ROLE");
        await client.query(
          "UPDATE mk_memberships SET legacy_user_id=$2 WHERE user_id=$1 AND company_id=$3 AND role='owner'",
          [actor.userId, ownerId, company.id],
        );
        await writeAudit(
          client,
          company.id,
          actor.userId,
          "company.operations.provisioned",
        );
      }
      await client.query("SET LOCAL ROLE sora_app");
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [
        company.id,
      ]);
      await client.query("SELECT mk_operational_policy($1)", [company.id]);
      const [row] = (
        await client.query(
          "SELECT data FROM users WHERE tenant_id=$1 AND id=$2",
          [company.id, mapping.owner_legacy_user_id],
        )
      ).rows;
      if (!row?.data.active || row.data.role !== "admin")
        throw new ApiError(
          403,
          "OPERATOR_DISABLED",
          "حساب التشغيل متوقف. تواصل مع إدارة الشركة.",
        );
      return row.data as User;
    });
  } catch (error) {
    throw operationalError(error) || error;
  }
}

export async function revokeOperationalSession(
  token: string | null | undefined,
) {
  const tenant = sessionTenant(token);
  if (!tenant) return;
  await transaction(async (client) => {
    const bound = await client.query(
      "SELECT tenant_id FROM mk_company_operations WHERE tenant_id=$1",
      [tenant],
    );
    if (!bound.rows.length) return;
    await client.query("SET LOCAL ROLE sora_app");
    await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenant]);
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [tenant]);
    const rows = (
      await client.query("SELECT data FROM users WHERE tenant_id=$1", [tenant])
    ).rows;
    const user = userFromSession(
      { users: rows.map((r) => r.data) } as any,
      token,
    );
    if (!user) return;
    await client.query(
      "UPDATE users SET data=jsonb_set(data,'{session_v}',to_jsonb(coalesce((data->>'session_v')::int,1)+1)),updated_at=now() WHERE tenant_id=$1 AND id=$2",
      [tenant, user.id],
    );
  });
}

export async function companyUsage(companyId: string) {
  return transaction(async (client) => {
    const [mapping] = (
      await client.query(
        "SELECT tenant_id FROM mk_company_operations WHERE company_id=$1",
        [companyId],
      )
    ).rows;
    const [plan] = (
      await client.query(
        `SELECT p.limits,p.name AS plan_name,s.trial_end,s.paid_through,c.status FROM mk_companies c
    LEFT JOIN LATERAL(SELECT * FROM mk_subscriptions WHERE company_id=c.id ORDER BY (paid_through>clock_timestamp() OR trial_end>clock_timestamp()) DESC NULLS LAST,created_at DESC,id DESC LIMIT 1) s ON true
    LEFT JOIN mk_plans p ON p.id=s.plan_id WHERE c.id=$1`,
        [companyId],
      )
    ).rows;
    const access = plan
      ? accessDecision(plan.status, plan.trial_end, plan.paid_through)
      : { allowed: false, reason: "company_missing" };
    if (access.allowed) {
      try {
        validateLimits(plan?.limits);
      } catch {
        access.allowed = false;
        access.reason = "plan_incomplete";
      }
    }
    if (!mapping)
      return {
        linked: false,
        usage: { hotels: 0, rooms: 0, users: 0 },
        limits: plan?.limits || null,
        access,
      };
    await client.query("SET LOCAL ROLE sora_app");
    await client.query("SELECT set_config('app.tenant_id',$1,true)", [
      mapping.tenant_id,
    ]);
    const [usage] = (
      await client.query(
        `SELECT
    (SELECT count(*)::int FROM hotels WHERE tenant_id=$1) AS hotels,
    (SELECT count(*)::int FROM locations WHERE tenant_id=$1 AND coalesce((data->>'active')::boolean,true)) AS rooms,
    (SELECT count(*)::int FROM users WHERE tenant_id=$1 AND id NOT IN ('u_gb_'||$1,'u_gbt_'||$1) AND coalesce((data->>'active')::boolean,true)) AS users`,
        [mapping.tenant_id],
      )
    ).rows;
    return { linked: true, usage, limits: plan?.limits || null, access };
  });
}
export async function availableOperationalTenants() {
  const { query } = await import("@/src/saas/db");
  return (
    await query<{
      tenant_id: string;
    }>(`SELECT o.tenant_id FROM mk_company_operations o JOIN mk_companies c ON c.id=o.company_id
   WHERE c.status='approved' AND EXISTS(SELECT 1 FROM mk_subscriptions s WHERE s.company_id=c.id AND (s.paid_through>clock_timestamp() OR s.trial_end>clock_timestamp()))`)
  ).map((r) => r.tenant_id);
}
export async function companyStaffPath(companyId: string) {
  const { query } = await import("@/src/saas/db");
  const [company] = await query<{ slug: string }>(
    "SELECT slug FROM mk_companies WHERE id=$1",
    [companyId],
  );
  if (!company)
    throw new ApiError(404, "COMPANY_NOT_FOUND", "الشركة غير موجودة.");
  return "/company/" + encodeURIComponent(company.slug);
}
export async function protectOwnerOperator(
  companyId: string,
  actorId: string,
  route: string,
  body: any,
) {
  if (
    !/^admin\/(users|pin|invite|device-approve|temp-code|devices\/revoke)$/.test(
      route,
    )
  )
    return;
  const target = String(body.user_id || body.item?.id || "");
  if (!target) return;
  const { query } = await import("@/src/saas/db");
  const [mapping] = await query<{ owner_legacy_user_id: string }>(
    "SELECT owner_legacy_user_id FROM mk_company_operations WHERE company_id=$1",
    [companyId],
  );
  if (target !== mapping?.owner_legacy_user_id) return;
  if (
    actorId !== target ||
    (route === "admin/users" &&
      (body.item?.active === false ||
        (body.item?.role && body.item.role !== "admin") ||
        (Array.isArray(body.item?.hotels) &&
          body.item.hotels.length &&
          !body.item.hotels.includes(null))))
  )
    throw new ApiError(
      403,
      "OWNER_PROTECTED",
      "حساب مالك الشركة ونطاقه محميان. لا يستطيع موظف تعطيله أو تغيير دخوله.",
    );
}
