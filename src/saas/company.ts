import { randomUUID } from "node:crypto";
import { getCompanyAccess } from "@/src/billing/access";
import { scheduleCompanyCancellation } from "@/src/billing/service";
import type { Actor } from "./context";
import { query, transaction } from "./db";
import { writeAudit } from "./audit";
import { ApiError } from "./http";
import { companyInput, companyProfileInput, reviewInput } from "./validation";
import { pageFilters } from "./admin";
import { assertRegistrationOpen, getSettings } from "./settings";
import {companyUsage} from '@/src/operations/company';

export async function companyOverview(actor: Actor) {
  const [company] = actor.companyId
    ? await query<any>("SELECT * FROM mk_companies WHERE id=$1", [actor.companyId])
    : [];
  const access = actor.companyId
    ? await getCompanyAccess(actor.companyId)
    : { allowed: false, reason: "company_required" };
  if (actor.role !== "owner" && actor.role !== "platform_admin")
    return {
      actor,
      company: company
        ? {
            id: company.id,
            name: company.name,
            slug: company.slug,
            status: company.status,
          }
        : null,
      access: { allowed: access.allowed, reason: access.reason },
    };
  return { actor, company: company || null, access,operations:actor.companyId?await companyUsage(actor.companyId):null };
}

export async function createCompany(
  actor: Actor,
  body: Record<string, unknown>,
) {
  if (actor.companyId)
    throw new ApiError(409, "company_exists", "الحساب مرتبط بشركة بالفعل");
  await assertRegistrationOpen();
  const { defaultTrialDays } = await getSettings();
  const { name, slug } = companyInput(body);
  const profile = companyProfileInput(body);
  const companyId = `mk_${randomUUID().replaceAll("-", "")}`;
  try {
    return await transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `makth:account:${actor.userId}`,
      ]);
      const existing = await client.query(
        "SELECT user_id FROM mk_memberships WHERE user_id=$1",
        [actor.userId],
      );
      if (existing.rows.length)
        throw new ApiError(409, "company_exists", "الحساب مرتبط بشركة بالفعل");
      const result = await client.query(
        `INSERT INTO mk_companies(id,name,slug,owner_user_id,contact_name,contact_phone,city,activity,trial_days)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [
          companyId,
          name,
          slug,
          actor.userId,
          profile.contactName,
          profile.contactPhone,
          profile.city,
          profile.activity,
          defaultTrialDays,
        ],
      );
      await client.query(
        "INSERT INTO mk_memberships(user_id,company_id,legacy_user_id,role) VALUES($1,$2,NULL,$3)",
        [actor.userId, companyId, "owner"],
      );
      await writeAudit(client, companyId, actor.userId, "company.created", {
        slug,
      });
      return result.rows[0];
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505")
      throw new ApiError(
        409,
        "company_conflict",
        "رابط الشركة مستخدم أو الحساب مرتبط بشركة أخرى",
      );
    throw error;
  }
}

export async function listCompanies(request: Request) {
  const { q, limit, offset, params } = pageFilters(request);
  const status = params.get("status") || null;
  if (
    status &&
    !["pending", "approved", "suspended", "rejected"].includes(status)
  )
    throw new ApiError(400, "invalid_status", "حالة الشركة غير صحيحة");
  const where = `($1::text IS NULL OR c.status=$1) AND ($2='' OR strpos(lower(c.name || ' ' || c.slug || ' ' || u.email),lower($2))>0)`;
  const [companies, [total]] = await Promise.all([
    query(
      `SELECT c.*,u.email AS owner_email,u.name AS owner_name,s.provider_status,s.trial_start,s.trial_end,s.paid_through,s.next_charge_at,p.name AS plan_name
      FROM mk_companies c JOIN mk_auth_user u ON u.id=c.owner_user_id
      LEFT JOIN LATERAL(SELECT * FROM mk_subscriptions WHERE company_id=c.id ORDER BY created_at DESC,id LIMIT 1) s ON true
      LEFT JOIN mk_plans p ON p.id=s.plan_id WHERE ${where} ORDER BY c.created_at DESC,c.id LIMIT $3 OFFSET $4`,
      [status, q, limit, offset],
    ),
    query<{ count: number }>(
      `SELECT count(*)::int AS count FROM mk_companies c JOIN mk_auth_user u ON u.id=c.owner_user_id WHERE ${where}`,
      [status, q],
    ),
  ]);
  return { companies, total: total.count, limit, offset };
}

export async function updateCompanyProfile(
  actor: Actor,
  body: Record<string, unknown>,
) {
  if (actor.role !== "owner" || !actor.companyId)
    throw new ApiError(403, "owner_required", "هذه الصلاحية لمالك الشركة");
  const profile = companyProfileInput(body);
  return transaction(async (client) => {
    const result = await client.query(
      `UPDATE mk_companies SET contact_name=$2,contact_phone=$3,city=$4,activity=$5,updated_at=now()
      WHERE id=$1 AND owner_user_id=$6 RETURNING *`,
      [
        actor.companyId,
        profile.contactName,
        profile.contactPhone,
        profile.city,
        profile.activity,
        actor.userId,
      ],
    );
    if (!result.rows[0])
      throw new ApiError(404, "company_not_found", "الشركة غير موجودة");
    await writeAudit(
      client,
      actor.companyId,
      actor.userId,
      "company.profile.updated",
    );
    return { company: result.rows[0] };
  });
}

export async function reviewCompany(
  actor: Actor,
  companyId: string,
  body: Record<string, unknown>,
) {
  if (actor.role !== "platform_admin")
    throw new ApiError(403, "admin_required", "هذه الصلاحية لإدارة مكث");
  const { action, trialDays } = reviewInput(body);
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > 2000)
    throw new ApiError(400, "invalid_note", "ملاحظة المراجعة طويلة");
  const company = await transaction(async (client) => {
    const [current] = (
      await client.query("SELECT * FROM mk_companies WHERE id=$1 FOR UPDATE", [
        companyId,
      ])
    ).rows;
    if (!current)
      throw new ApiError(404, "company_not_found", "الشركة غير موجودة");
    if (
      action === "reject" &&
      !["pending", "rejected"].includes(current.status)
    )
      throw new ApiError(
        409,
        "invalid_transition",
        "استخدم التعليق لإيقاف شركة سبق تفعيلها",
      );
    if (trialDays !== undefined && trialDays !== current.trial_days) {
      const [used] = (
        await client.query(
          `SELECT EXISTS(SELECT 1 FROM mk_subscriptions WHERE company_id=$1)
        OR EXISTS(SELECT 1 FROM mk_billing_orders WHERE company_id=$1) AS started`,
          [companyId],
        )
      ).rows;
      if (used.started)
        throw new ApiError(
          409,
          "trial_already_configured",
          "لا يمكن تعديل التجربة بعد بدء إعداد اشتراك البوابة",
        );
    }
    const status = {
      approve: "approved",
      reject: "rejected",
      suspend: "suspended",
    }[action];
    const result = await client.query(
      `UPDATE mk_companies SET status=$2,trial_days=COALESCE($3,trial_days),reviewed_at=now(),reviewed_by=$4,review_note=$5,updated_at=now()
      WHERE id=$1 RETURNING *`,
      [companyId, status, trialDays ?? null, actor.userId, note || null],
    );
    await writeAudit(client, companyId, actor.userId, `company.${action}`, {
      previousStatus: current.status,
      trialDays: trialDays ?? current.trial_days,
    });
    return result.rows[0];
  });
  if (action !== "suspend") return { company };
  // Administrative suspension is already durable even if the provider is unavailable.
  try {
    const cancellation = await scheduleCompanyCancellation(
      companyId,
      actor.userId,
    );
    await query("UPDATE mk_companies SET cancel_follow_up=$2 WHERE id=$1", [
      companyId,
      cancellation.followUpRequired,
    ]);
    return {
      company: { ...company, cancel_follow_up: cancellation.followUpRequired },
      cancellation,
    };
  } catch {
    await transaction(async (client) => {
      await client.query(
        "UPDATE mk_companies SET cancel_follow_up=true WHERE id=$1",
        [companyId],
      );
      await writeAudit(
        client,
        companyId,
        actor.userId,
        "company.cancellation_follow_up",
        { reason: "scheduling_failed" },
      );
    });
    return {
      company: { ...company, cancel_follow_up: true },
      cancellation: { queued: false, followUpRequired: true },
    };
  }
}
