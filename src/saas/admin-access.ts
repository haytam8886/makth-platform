import { randomBytes, randomUUID, createHash } from "node:crypto";
import { query, transaction } from "./db";
import { ApiError } from "./http";
import type { Actor } from "./context";
import { writeAudit } from "./audit";
import { sendPlatformEmail, emailConfiguration } from "./mail";
import { StreamPay, applicationUrl } from "@/src/billing/provider";

export async function adminAccess(actor: Actor) {
  if (actor.role !== "platform_admin")
    throw new ApiError(403, "admin_required", "هذه الصلاحية لإدارة مكث");
  const [admins, invites] = await Promise.all([
    query(`SELECT u.id,u.name,u.email,u."emailVerified" AS email_verified,u."twoFactorEnabled" AS mfa_enabled,a.created_at
    FROM mk_platform_admins a JOIN mk_auth_user u ON u.id=a.user_id ORDER BY a.created_at`),
    query(
      `SELECT id,email,created_at,expires_at,used_at,revoked_at FROM mk_admin_invites ORDER BY created_at DESC LIMIT 100`,
    ),
  ]);
  return { admins, invites };
}
export async function inviteAdmin(
  actor: Actor,
  input: Record<string, unknown>,
) {
  if (actor.role !== "platform_admin")
    throw new ApiError(403, "admin_required", "هذه الصلاحية لإدارة مكث");
  if (input.action === "revoke") {
    if (typeof input.id !== "string")
      throw new ApiError(400, "invalid_invite", "الدعوة غير صحيحة");
    return transaction(async (client) => {
      const result = await client.query(
        "UPDATE mk_admin_invites SET revoked_at=now() WHERE id=$1 AND used_at IS NULL AND revoked_at IS NULL RETURNING id",
        [input.id],
      );
      if (!result.rows.length)
        throw new ApiError(
          409,
          "invite_unavailable",
          "هذه الدعوة مستهلكة أو ملغاة",
        );
      await writeAudit(
        client,
        null,
        actor.userId,
        "platform.admin_invite_revoked",
        { inviteId: input.id },
      );
      return { ok: true };
    });
  }
  const email =
    typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new ApiError(400, "invalid_email", "بريد المدعو غير صحيح");
  const mail = await emailConfiguration();
  if (!mail.key || !mail.from)
    throw new ApiError(
      503,
      "EMAIL_NOT_CONFIGURED",
      "أكمل إعداد البريد واختبره قبل إرسال دعوة",
    );
  const id = randomUUID(),
    token = randomBytes(32).toString("base64url"),
    hash = createHash("sha256").update(token).digest("hex");
  const invite = await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(7349018)");
    const existing = await client.query(
      "SELECT a.user_id FROM mk_platform_admins a JOIN mk_auth_user u ON u.id=a.user_id WHERE lower(u.email)=$1",
      [email],
    );
    if (existing.rows.length)
      throw new ApiError(
        409,
        "already_admin",
        "هذا البريد لديه صلاحية إدارة بالفعل",
      );
    const recent = await client.query(
      "SELECT id FROM mk_admin_invites WHERE lower(email)=$1 AND created_at>now()-interval '1 minute'",
      [email],
    );
    if (recent.rows.length)
      throw new ApiError(
        429,
        "invite_rate_limit",
        "انتظر دقيقة قبل تكرار الدعوة لهذا البريد",
      );
    const [daily] = (
      await client.query(
        "SELECT count(*)::int AS count FROM mk_audit WHERE actor_id=$1 AND action='platform.admin_invite_created' AND created_at>now()-interval '1 day'",
        [actor.userId],
      )
    ).rows;
    if (daily.count >= 10)
      throw new ApiError(429, "invite_rate_limit", "وصلت لحد الدعوات اليومي");
    await client.query(
      "UPDATE mk_admin_invites SET revoked_at=now() WHERE lower(email)=$1 AND used_at IS NULL AND revoked_at IS NULL",
      [email],
    );
    const [row] = (
      await client.query(
        "INSERT INTO mk_admin_invites(id,email,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '24 hours') RETURNING expires_at",
        [id, email, hash],
      )
    ).rows;
    await writeAudit(
      client,
      null,
      actor.userId,
      "platform.admin_invite_created",
      { inviteId: id },
    );
    return row;
  });
  const link = new URL("/admin-invite", applicationUrl());
  link.hash = token;
  try {
    await sendPlatformEmail(
      email,
      "دعوة إدارة منصة مكث",
      `وصلتك دعوة لإدارة مكث. أنشئ حسابًا بهذا البريد أو سجل الدخول، ثم افتح الرابط لقبول الدعوة:\n${link}\n\nتنتهي الدعوة خلال 24 ساعة. يتطلب حساب الإدارة تحقق البريد وتفعيل تطبيق المصادقة.`,
      "makth-admin-invite/" + id,
    );
  } catch {
    await query("UPDATE mk_admin_invites SET revoked_at=now() WHERE id=$1", [
      id,
    ]);
    throw new ApiError(
      502,
      "INVITE_DELIVERY_FAILED",
      "تعذر إرسال الدعوة. أُلغيت تلقائيًا؛ راجع إعداد البريد.",
    );
  }
  return { ok: true, expiresAt: invite.expires_at };
}
export async function testIntegration(actor: Actor, service: unknown) {
  if (actor.role !== "platform_admin" || !actor.email)
    throw new ApiError(403, "admin_required", "هذه الصلاحية لإدارة مكث");
  if (!["email", "payments"].includes(String(service)))
    throw new ApiError(400, "INVALID_TEST", "نوع الاختبار غير صحيح");
  const [rate] = await query<{ attempts: number }>(
    `INSERT INTO mk_rate_limits(key,window_start,attempts) VALUES($1,now(),1)
  ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN mk_rate_limits.window_start<now()-interval '1 minute' THEN 1 ELSE mk_rate_limits.attempts+1 END,
  window_start=CASE WHEN mk_rate_limits.window_start<now()-interval '1 minute' THEN now() ELSE mk_rate_limits.window_start END RETURNING attempts`,
    ["integration-test:" + actor.userId + ":" + service],
  );
  if (rate.attempts > 3)
    throw new ApiError(
      429,
      "TEST_RATE_LIMIT",
      "انتظر دقيقة قبل تكرار اختبار التكامل",
    );
  try {
    if (service === "email")
      await sendPlatformEmail(
        actor.email,
        "اختبار بريد مكث",
        "هذه رسالة اختبار لإعدادات البريد المحفوظة في لوحة إدارة مكث.",
      );
    else await new StreamPay().request("/products?limit=1");
  } catch {
    throw new ApiError(
      502,
      "INTEGRATION_TEST_FAILED",
      "فشل الاختبار. راجع المفاتيح وصلاحياتها ومرسل البريد أو فرع الدفع.",
    );
  }
  await transaction((client) =>
    writeAudit(client, null, actor.userId, "platform.integration.tested", {
      service,
    }),
  );
  return {
    ok: true,
    message:
      service === "email"
        ? "قبل مزود البريد رسالة الاختبار إلى بريد حسابك. تحقق من وصولها."
        : "نجحت قراءة المنتجات من بوابة الدفع. لم يُنشأ خصم أو اشتراك.",
  };
}
