import { createHmac, randomUUID } from "node:crypto";
import { query, transaction } from "./db";
import type { Actor } from "./context";
import { ApiError } from "./http";
import { pageFilters } from "./admin";
import { writeAudit } from "./audit";
import { getSettings } from "./settings";

function text(
  body: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
) {
  const value =
    typeof body[key] === "string" ? body[key].trim().normalize("NFC") : "";
  if (
    value.length < min ||
    value.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  )
    throw new ApiError(
      400,
      "invalid_inquiry",
      "أكمل بيانات الطلب ضمن الأطوال المسموحة",
    );
  return value;
}

export async function createInquiry(
  body: Record<string, unknown>,
  actor: Actor | null,
  request: Request,
) {
  const settings = await getSettings();
  if (actor ? !settings.companyInquiriesEnabled : !settings.contactEnabled)
    throw new ApiError(
      403,
      "INQUIRIES_CLOSED",
      "استقبال الطلبات متوقف مؤقتًا. استخدم بيانات التواصل المنشورة.",
    );
  if (actor && (!actor.companyId || actor.role !== "owner"))
    throw new ApiError(403, "company_required", "أكمل إنشاء حساب الشركة أولًا");
  const name = actor?.name || text(body, "name", 2, 120);
  const email = actor?.email || text(body, "email", 3, 254).toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new ApiError(400, "invalid_email", "البريد الإلكتروني غير صحيح");
  const subject = text(body, "subject", 3, 160),
    message = text(body, "message", 10, 4000);
  const phone = text(body, "phone", 0, 40);
  const kind = actor ? String(body.kind || "support") : "sales";
  if (!["sales", "support", "billing"].includes(kind))
    throw new ApiError(400, "invalid_kind", "نوع الطلب غير صحيح");
  const secret = process.env.AUTH_SECRET || process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("Inquiry rate-limit secret is not configured");
  // Never store a raw IP or allow public callers to choose a tenant.
  const identity =
    actor?.userId ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown-public-client";
  const bucket =
    "inquiry:" + createHmac("sha256", secret).update(identity).digest("hex");
  const [rate] = await query<{ attempts: number }>(
    `INSERT INTO mk_rate_limits(key,window_start,attempts) VALUES($1,now(),1)
    ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN mk_rate_limits.window_start<now()-interval '1 hour' THEN 1 ELSE mk_rate_limits.attempts+1 END,
    window_start=CASE WHEN mk_rate_limits.window_start<now()-interval '1 hour' THEN now() ELSE mk_rate_limits.window_start END RETURNING attempts`,
    [bucket],
  );
  if (rate.attempts > settings.inquiryHourlyLimit)
    throw new ApiError(
      429,
      "inquiry_rate_limit",
      "وصلت للحد المسموح من الطلبات. حاول لاحقًا",
    );
  return transaction(async (client) => {
    const id = randomUUID();
    await client.query(
      `INSERT INTO mk_inquiries(id,company_id,user_id,kind,name,email,phone,subject,message)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        id,
        actor?.companyId || null,
        actor?.userId || null,
        kind,
        name,
        email,
        phone || null,
        subject,
        message,
      ],
    );
    await writeAudit(
      client,
      actor?.companyId || null,
      actor?.userId || "public",
      "inquiry.created",
      { id, kind },
    );
    return { id, status: "open" };
  });
}

export async function listInquiries(request: Request, actor: Actor) {
  const { q, limit, offset, params } = pageFilters(request);
  const admin = actor.role === "platform_admin";
  if (!admin && (!actor.companyId || actor.role !== "owner"))
    throw new ApiError(403, "company_required", "هذه المساحة لمالك الشركة");
  const status = params.get("status") || null;
  if (
    status &&
    !["open", "in_progress", "waiting", "resolved"].includes(status)
  )
    throw new ApiError(400, "invalid_status", "حالة الطلب غير صحيحة");
  const companyId = admin ? params.get("companyId") || null : actor.companyId;
  const values = [companyId, status, q, admin ? null : actor.userId];
  const where = `($1::text IS NULL OR i.company_id=$1) AND ($2::text IS NULL OR i.status=$2)
    AND ($3='' OR strpos(lower(i.subject || ' ' || i.name || ' ' || i.email),lower($3))>0) AND ($4::text IS NULL OR i.user_id=$4)`;
  const [inquiries, [total]] = await Promise.all([
    query(
      `SELECT i.id,i.company_id,i.kind,i.name,i.email,i.phone,i.subject,i.message,i.status,i.response,i.responded_at,i.created_at,i.updated_at,
      ${admin ? "i.internal_note," : ""} c.name AS company_name FROM mk_inquiries i LEFT JOIN mk_companies c ON c.id=i.company_id
      WHERE ${where} ORDER BY i.created_at DESC,i.id LIMIT $5 OFFSET $6`,
      [...values, limit, offset],
    ),
    query<{ count: number }>(
      `SELECT count(*)::int AS count FROM mk_inquiries i WHERE ${where}`,
      values,
    ),
  ]);
  return { inquiries, total: total.count, limit, offset };
}

export async function updateInquiry(
  actor: Actor,
  id: string,
  body: Record<string, unknown>,
) {
  if (actor.role !== "platform_admin")
    throw new ApiError(403, "admin_required", "هذه الصلاحية لإدارة مكث");
  if (
    !["open", "in_progress", "waiting", "resolved"].includes(
      String(body.status),
    )
  )
    throw new ApiError(400, "invalid_status", "حالة الطلب غير صحيحة");
  const response = text(body, "response", 0, 4000),
    note = text(body, "internalNote", 0, 2000);
  return transaction(async (client) => {
    const result = await client.query(
      `UPDATE mk_inquiries SET status=$2,response=$3,internal_note=$4,responded_by=$5,
      responded_at=CASE WHEN response IS DISTINCT FROM $3 AND $3::text IS NOT NULL THEN now() ELSE responded_at END,updated_at=now()
      WHERE id=$1 RETURNING id,company_id,status`,
      [id, body.status, response || null, note || null, actor.userId],
    );
    if (!result.rows[0])
      throw new ApiError(404, "inquiry_not_found", "الطلب غير موجود");
    await writeAudit(
      client,
      result.rows[0].company_id,
      actor.userId,
      "inquiry.updated",
      { id, status: body.status },
    );
    return result.rows[0];
  });
}
