import { randomBytes, randomUUID, createHash } from "node:crypto";
import pg from "pg";
import { emailConfiguration, sendPlatformEmail } from "../src/saas/mail.ts";
import { getPool } from "../src/saas/db.ts";

const emailIndex = process.argv.indexOf("--email");
const email = (
  emailIndex >= 0
    ? process.argv[emailIndex + 1]
    : process.env.MAKTH_ADMIN_EMAIL || ""
)
  .trim()
  .toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
  throw new Error("Provide the platform owner email with --email");
const connectionString =
  process.env.MAKTH_DATABASE_URL_UNPOOLED || process.env.DATABASE_URL_UNPOOLED;
if (!connectionString || !process.env.BETTER_AUTH_URL)
  throw new Error(
    "Configure the independent Makth database and BETTER_AUTH_URL before inviting an admin",
  );
const mail = await emailConfiguration();
if (!mail.key || !mail.from)
  throw new Error(
    "Configure Resend and a verified sender before inviting an admin",
  );
const app = new URL(process.env.BETTER_AUTH_URL);
if (app.protocol !== "https:" && app.hostname !== "localhost")
  throw new Error("Admin invitations require HTTPS");
const client = new pg.Client({
  connectionString,
  ...(/\.neon\.tech$/.test(new URL(connectionString).hostname)
    ? { ssl: true }
    : {}),
});
await client.connect();
try {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const inviteId = randomUUID();
  await client.query("BEGIN");
  try {
    await client.query("SELECT pg_advisory_xact_lock(7349018)");
    const count = Number(
      (await client.query("SELECT count(*) AS n FROM mk_platform_admins"))
        .rows[0].n,
    );
    if (count && !process.argv.includes("--additional"))
      throw new Error(
        "A platform admin already exists. Use --additional only for an intentional additional admin invitation",
      );
    await client.query(
      "UPDATE mk_admin_invites SET revoked_at=now() WHERE lower(email)=$1 AND used_at IS NULL AND revoked_at IS NULL",
      [email],
    );
    await client.query(
      "INSERT INTO mk_admin_invites(id,email,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '24 hours')",
      [inviteId, email, tokenHash],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
  const inviteUrl = new URL("/admin-invite", app);
  inviteUrl.hash = token; // The capability never enters HTTP server/referrer logs.
  try {
    await sendPlatformEmail(
      email,
      "دعوة إدارة منصة مكث",
      `وصلتك دعوة لإدارة منصة مكث.\n\nأنشئ حسابك ببريد هذه الرسالة أو سجل دخولك، ثم افتح الرابط لقبول الدعوة:\n${inviteUrl}\n\nتنتهي الدعوة خلال 24 ساعة. يتطلب الوصول إلى الإدارة تفعيل تطبيق تحقق بخطوتين.`,
      `makth-admin-invite/${inviteId}`,
    );
  } catch {
    await client.query(
      "UPDATE mk_admin_invites SET revoked_at=now() WHERE id=$1",
      [inviteId],
    );
    throw new Error(
      "Admin invitation could not be delivered; the invitation has been revoked",
    );
  }
  console.log(
    "[makth-admin] secure invitation delivered; no password or token printed",
  );
} finally {
  await client.end();
  await getPool().end();
}
