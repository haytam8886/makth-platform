import { randomUUID } from "node:crypto";
import { emailConfiguration, sendPlatformEmail } from "@/src/saas/mail";
import { getSettings } from "@/src/saas/settings";
import { query } from "@/src/saas/db";
import { applicationUrl } from "./provider";
import { safeError } from "./service";

export async function queueReminders() {
  const settings = await getSettings();
  if (!settings.billingNoticesEnabled) return;
  const rows =
    await query<any>(`SELECT id,company_id,trial_end,next_charge_at,provider_status FROM mk_subscriptions
    WHERE closed_at IS NULL AND provider_status IN ('TRIALING','ACTIVE') AND (trial_end>now() OR next_charge_at>now()) AND cancel_at_period_end=false`);
  for (const s of rows) {
    const target =
      s.provider_status === "TRIALING" ? s.trial_end : s.next_charge_at;
    if (!target || new Date(target).getTime() <= Date.now()) continue;
    const kind =
      s.provider_status === "TRIALING" ? "trial_ending" : "renewal_due";
    for (const days of settings.reminderDays) {
      const dueAt = new Date(new Date(target).getTime() - days * 86400000);
      await query(
        `INSERT INTO mk_billing_notices(id,company_id,notice_key,kind,due_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        [
          randomUUID(),
          s.company_id,
          `${kind}:${s.id}:${new Date(target).toISOString()}:${days}`,
          kind,
          dueAt.toISOString(),
        ],
      );
    }
  }
}

export async function sendNotices(limit = 10) {
  const [settings, mail] = await Promise.all([
    getSettings(),
    emailConfiguration(),
  ]);
  if (!settings.billingNoticesEnabled)
    return { sent: 0, configuration: "notices_disabled" };
  if (!mail.key || !mail.from)
    return { sent: 0, configuration: "email_not_configured" };
  const rows = await query<any>(
    `SELECT n.*,u.email,c.name,s.trial_end,s.next_charge_at,p.price_halalas,p.months
    FROM mk_billing_notices n JOIN mk_companies c ON c.id=n.company_id JOIN mk_auth_user u ON u.id=c.owner_user_id
    LEFT JOIN LATERAL (SELECT * FROM mk_subscriptions WHERE company_id=c.id ORDER BY created_at DESC LIMIT 1) s ON true
    LEFT JOIN mk_plans p ON p.id=s.plan_id
    WHERE n.sent_at IS NULL AND n.due_at<=now() AND n.due_at>now()-interval '24 hours'
    AND (n.kind='payment_failed' OR (substring(n.notice_key from ':([0-9]+)$')::int=ANY($2::int[]) AND s.cancel_at_period_end=false AND
      ((n.kind='trial_ending' AND s.provider_status='TRIALING' AND s.trial_end>now()) OR
       (n.kind='renewal_due' AND s.provider_status='ACTIVE' AND s.next_charge_at>now()))))
    ORDER BY n.due_at DESC LIMIT $1`,
    [limit, settings.reminderDays],
  );
  let sent = 0;
  const seen = new Set<string>();
  for (const n of rows) {
    if (seen.has(n.company_id)) continue;
    seen.add(n.company_id);
    const date = new Date(
      n.kind === "trial_ending" ? n.trial_end : n.next_charge_at || n.due_at,
    ).toLocaleDateString("ar-SA", { timeZone: "Asia/Riyadh" });
    const subject =
      n.kind === "payment_failed"
        ? "تعذر تحصيل اشتراك مكث"
        : n.kind === "trial_ending"
          ? "تذكير بانتهاء تجربة مكث وأول خصم"
          : "موعد التجديد التلقائي لاشتراك مكث";
    const text =
      n.kind === "payment_failed"
        ? `تعذر تحصيل اشتراك ${n.name}. حدّث وسيلة الدفع أو سدد المستحق عبر صفحة الاشتراك. يستمر التشغيل إلى نهاية الفترة المسددة فقط.\n${applicationUrl()}/billing`
        : `اشتراك ${n.name} في مكث: موعد الخصم التلقائي ${date}، بقيمة ${(n.price_halalas / 100).toFixed(2)} ريال كل ${n.months} أشهر. يمكنك إدارة وسيلة الدفع أو إلغاء التجديد من صفحة الاشتراك.\n${applicationUrl()}/billing`;
    try {
      await sendPlatformEmail(n.email, subject, text, "makth-billing/" + n.id);
      await query(
        "UPDATE mk_billing_notices SET sent_at=now(),error_code=null WHERE id=$1 AND company_id=$2",
        [n.id, n.company_id],
      );
      // Suppress stale thresholds after an outage rather than sending several reminders at once.
      await query(
        "UPDATE mk_billing_notices SET sent_at=now(),error_code='SUPERSEDED' WHERE company_id=$1 AND sent_at IS NULL AND due_at<$2 AND kind=$3",
        [n.company_id, n.due_at, n.kind],
      );
      sent++;
    } catch (error) {
      await query(
        "UPDATE mk_billing_notices SET error_code=$2 WHERE id=$1 AND company_id=$3",
        [n.id, safeError(error), n.company_id],
      );
    }
  }
  return { sent };
}
