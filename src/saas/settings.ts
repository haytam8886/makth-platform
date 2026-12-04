import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import {
  DEFAULT_SETTINGS,
  PUBLIC_SETTING_KEYS,
  SECRET_KEYS,
  SETTING_BINDINGS,
  type PlatformSettings,
  type PublicSettings,
  type SecretKey,
} from "@/src/settings/schema";
import { query, transaction } from "./db";
import { ApiError } from "./http";
import type { Actor } from "./context";
import { writeAudit } from "./audit";

const hasDatabase = () =>
  Boolean(
    process.env.DATABASE_URL_APP ||
    process.env.DATABASE_URL ||
    process.env.PREVIEW_DATABASE_URL,
  );
function defaults(): PlatformSettings {
  return {
    ...DEFAULT_SETTINGS,
    reminderDays: [...DEFAULT_SETTINGS.reminderDays],
    emailFrom: process.env.RESEND_FROM || "",
    streamBranchId: process.env.STREAM_BRANCH_ID || "",
  };
}
function encryptionKey() {
  const material =
    process.env.MAKTH_SETTINGS_ENCRYPTION_KEY ||
    process.env.BETTER_AUTH_SECRET ||
    process.env.AUTH_SECRET;
  if (!material || material.length < 32)
    throw new ApiError(
      503,
      "SETTINGS_ENCRYPTION_REQUIRED",
      "مفتاح حماية الإعدادات غير مهيأ",
    );
  return Buffer.from(
    hkdfSync(
      "sha256",
      material,
      "makth-platform",
      "integration-credentials:v1",
      32,
    ),
  );
}
export function sealSecret(key: SecretKey, value: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(key));
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    body.toString("base64url"),
  ].join(".");
}
export function openSecret(key: SecretKey, encoded: string) {
  try {
    const [version, iv, tag, body, ...extra] = encoded.split(".");
    if (version !== "v1" || extra.length) throw Error();
    const decipher = createDecipheriv(
      "aes-256-gcm",
      encryptionKey(),
      Buffer.from(iv, "base64url"),
    );
    decipher.setAAD(Buffer.from(key));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(body, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new ApiError(
      503,
      "SETTINGS_DECRYPTION_FAILED",
      "تعذر قراءة إعدادات التكامل. راجع مفتاح الحماية وأعد إدخال المفتاح من الإدارة.",
    );
  }
}
export async function settingsRecord() {
  if (!hasDatabase() && process.env.NODE_ENV !== "production")
    return { version: 0, config: defaults(), updated_at: null };
  const [row] = await query<any>(
    "SELECT version,config,updated_at FROM mk_platform_settings WHERE id='platform'",
  );
  if (!row) throw new Error("Platform settings migration is required");
  return {
    ...row,
    config: { ...defaults(), ...row.config } as PlatformSettings,
  };
}
export async function getSettings() {
  return (await settingsRecord()).config;
}
export async function getSecrets(
  keys: readonly SecretKey[] = SECRET_KEYS,
): Promise<Record<SecretKey, string | null>> {
  const rows = hasDatabase()
    ? await query<{ key: SecretKey; ciphertext: string | null }>(
        "SELECT key,ciphertext FROM mk_integration_secrets WHERE key=ANY($1::text[])",
        [keys],
      )
    : [];
  if (!hasDatabase() && process.env.NODE_ENV === "production")
    throw Error("Settings database is required");
  return Object.fromEntries(
    SECRET_KEYS.map((key) => {
      if (!keys.includes(key)) return [key, null];
      const row = rows.find((r) => r.key === key);
      return [
        key,
        row
          ? row.ciphertext
            ? openSecret(key, row.ciphertext)
            : null
          : process.env[key] || null,
      ];
    }),
  ) as Record<SecretKey, string | null>;
}
export async function publicConfiguration() {
  const [record, stored] = await Promise.all([
    settingsRecord(),
    hasDatabase()
      ? query<{ key: SecretKey; configured: boolean }>(
          "SELECT key,ciphertext IS NOT NULL AS configured FROM mk_integration_secrets",
        )
      : Promise.resolve([]),
  ]);
  // Public readiness never requires decrypting credentials.
  const configured = (key: SecretKey) => {
    const row = stored.find((r) => r.key === key);
    return row ? row.configured : Boolean(process.env[key]);
  };
  const config = record.config;
  const settings = Object.fromEntries(
    PUBLIC_SETTING_KEYS.map((key) => [key, config[key]]),
  ) as PublicSettings;
  return {
    settings,
    emailConfigured: Boolean(configured("RESEND_API_KEY") && config.emailFrom),
    registrationAvailable: Boolean(
      config.registrationEnabled &&
      configured("RESEND_API_KEY") &&
      config.emailFrom,
    ),
    paymentsConfigured: Boolean(
      config.checkoutEnabled &&
      configured("STREAM_API_KEY") &&
      configured("STREAM_API_SECRET"),
    ),
    trialDays: config.defaultTrialDays,
  };
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function validateSettingsPatch(
  current: PlatformSettings,
  patch: unknown,
): PlatformSettings {
  if (!patch || typeof patch !== "object" || Array.isArray(patch))
    throw new ApiError(400, "INVALID_SETTINGS", "إعدادات المنصة غير صحيحة");
  for (const key of Object.keys(patch))
    if (!Object.hasOwn(DEFAULT_SETTINGS, key))
      throw new ApiError(400, "UNKNOWN_SETTING", "هذا الإعداد غير مدعوم");
  const merged = { ...current, ...patch } as PlatformSettings;
  const fail = () => {
    throw new ApiError(
      400,
      "INVALID_SETTINGS",
      "تحقق من القيم والأطوال وحدود الأرقام في الإعدادات",
    );
  };
  for (const key of [
    "registrationEnabled",
    "contactEnabled",
    "companyInquiriesEnabled",
    "checkoutEnabled",
    "billingNoticesEnabled",
  ] as const)
    if (typeof merged[key] !== "boolean") fail();
  for (const [key, min, max] of [
    ["platformName", 2, 60],
    ["platformDescription", 5, 400],
    ["supportEmail", 0, 254],
    ["supportPhone", 0, 40],
    ["emailFrom", 0, 320],
    ["emailReplyTo", 0, 254],
    ["streamBranchId", 0, 36],
  ] as const) {
    const value = merged[key];
    if (typeof value !== "string") fail();
    merged[key] = value.trim().normalize("NFC");
    if (
      merged[key].length < min ||
      merged[key].length > max ||
      /[\u0000-\u001f\u007f]/.test(merged[key])
    )
      fail();
  }
  for (const key of ["supportEmail", "emailReplyTo"] as const)
    if (merged[key] && !EMAIL.test(merged[key])) fail();
  if (
    merged.emailFrom &&
    !EMAIL.test(merged.emailFrom.match(/<([^<>]+)>$/)?.[1] || merged.emailFrom)
  )
    fail();
  if (
    merged.streamBranchId &&
    !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(merged.streamBranchId)
  )
    fail();
  for (const [key, min, max] of [
    ["defaultTrialDays", 0, 90],
    ["inquiryHourlyLimit", 1, 50],
    ["reportRangeDays", 1, 365],
  ] as const)
    if (
      !Number.isInteger(merged[key]) ||
      merged[key] < min ||
      merged[key] > max
    )
      fail();
  if (!["UTC", "Asia/Riyadh"].includes(merged.reportTimeZone)) fail();
  if (
    !Array.isArray(merged.reminderDays) ||
    !merged.reminderDays.length ||
    merged.reminderDays.length > 10 ||
    merged.reminderDays.some((d) => !Number.isInteger(d) || d < 1 || d > 90) ||
    new Set(merged.reminderDays).size !== merged.reminderDays.length
  )
    fail();
  merged.reminderDays = [...merged.reminderDays].sort((a, b) => b - a);
  return merged;
}
export async function saveSettings(
  actor: Actor,
  input: Record<string, unknown>,
) {
  if (actor.role !== "platform_admin")
    throw new ApiError(403, "admin_required", "هذه الصلاحية لإدارة مكث");
  if (!Number.isInteger(input.version))
    throw new ApiError(
      400,
      "VERSION_REQUIRED",
      "أعد تحميل الإعدادات قبل حفظها",
    );
  const changes = input.secrets ?? {};
  if (
    !changes ||
    typeof changes !== "object" ||
    Array.isArray(changes) ||
    Object.keys(changes).some((k) => !SECRET_KEYS.includes(k as SecretKey))
  )
    throw new ApiError(400, "INVALID_SECRET", "إعداد التكامل غير صحيح");
  const updates: {
    key: SecretKey;
    ciphertext: string | null;
    lastFour: string | null;
  }[] = [];
  for (const [key, change] of Object.entries(changes)) {
    if (!change || typeof change !== "object" || Array.isArray(change))
      throw new ApiError(400, "INVALID_SECRET", "إعداد التكامل غير صحيح");
    const record = change as { value?: unknown; clear?: unknown };
    if (
      Object.keys(record).some((k) => !["value", "clear"].includes(k)) ||
      (record.clear !== undefined && typeof record.clear !== "boolean")
    )
      throw new ApiError(400, "INVALID_SECRET", "إعداد التكامل غير صحيح");
    if (record.clear === true) {
      if (record.value)
        throw new ApiError(
          400,
          "INVALID_SECRET",
          "اختر تحديث المفتاح أو إزالته",
        );
      updates.push({ key: key as SecretKey, ciphertext: null, lastFour: null });
      continue;
    }
    if (record.value === undefined || record.value === "") continue;
    if (
      typeof record.value !== "string" ||
      record.value.length < 8 ||
      record.value.length > 4096 ||
      /[\u0000-\u001f\u007f]/.test(record.value)
    )
      throw new ApiError(400, "INVALID_SECRET", "قيمة مفتاح التكامل غير صحيحة");
    const value = record.value.trim();
    updates.push({
      key: key as SecretKey,
      ciphertext: sealSecret(key as SecretKey, value),
      lastFour: value.slice(-4),
    });
  }
  return transaction(async (client) => {
    const [row] = (
      await client.query(
        "SELECT version,config FROM mk_platform_settings WHERE id='platform' FOR UPDATE",
      )
    ).rows;
    if (!row || row.version !== input.version)
      throw new ApiError(
        409,
        "SETTINGS_CONFLICT",
        "تغيّرت الإعدادات من جلسة أخرى. حدّث الصفحة ثم أعد الحفظ.",
      );
    const previous = { ...defaults(), ...row.config },
      config = validateSettingsPatch(previous, input.config ?? {});
    const updated = await client.query(
      "UPDATE mk_platform_settings SET config=$1,version=version+1,updated_by=$2,updated_at=now() WHERE id='platform' RETURNING version",
      [config, actor.userId],
    );
    for (const item of updates)
      await client.query(
        `INSERT INTO mk_integration_secrets(key,ciphertext,last_four,updated_by) VALUES($1,$2,$3,$4)
    ON CONFLICT(key) DO UPDATE SET ciphertext=EXCLUDED.ciphertext,last_four=EXCLUDED.last_four,updated_by=EXCLUDED.updated_by,updated_at=now()`,
        [item.key, item.ciphertext, item.lastFour, actor.userId],
      );
    await writeAudit(client, null, actor.userId, "platform.settings.updated", {
      version: updated.rows[0].version,
      keys: Object.keys(config).filter(
        (k) => JSON.stringify(config[k]) !== JSON.stringify(previous[k]),
      ),
      secretKeys: updates.map((i) => i.key),
    });
    return { ok: true, version: updated.rows[0].version };
  });
}
export async function adminSettings(actor: Actor) {
  if (actor.role !== "platform_admin")
    throw new ApiError(403, "admin_required", "هذه الصلاحية لإدارة مكث");
  const [record, rows] = await Promise.all([
    settingsRecord(),
    query<any>(
      "SELECT key,last_four,ciphertext IS NOT NULL AS configured,updated_at FROM mk_integration_secrets",
    ),
  ]);
  const secrets = Object.fromEntries(
    SECRET_KEYS.map((key) => {
      const row = rows.find((r) => r.key === key),
        env = process.env[key];
      return [
        key,
        row
          ? {
              configured: row.configured,
              lastFour: row.last_four,
              source: row.configured ? "stored" : "disabled",
              updatedAt: row.updated_at,
            }
          : {
              configured: Boolean(env),
              lastFour: env?.slice(-4) || null,
              source: env ? "environment" : "missing",
              updatedAt: null,
            },
      ];
    }),
  );
  const canonicalOrigin = new URL(
    process.env.BETTER_AUTH_URL ||
      process.env.APP_URL ||
      "http://localhost:3000",
  ).origin;
  return {
    ...record,
    secrets,
    bindings: SETTING_BINDINGS,
    canonicalOrigin,
    actor: { name: actor.name, email: actor.email },
    security: {
      emailVerificationRequired: true,
      mfaRequired: true,
      minPasswordLength: 12,
      currency: "SAR",
      companyApprovalRequired: true,
      applicationScope: "independent",
    },
  };
}
export async function assertRegistrationOpen(email?: string) {
  const settings = await getSettings();
  if (settings.registrationEnabled) return;
  if (email) {
    const [invite] = await query(
      "SELECT id FROM mk_admin_invites WHERE lower(email)=$1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now()",
      [email.toLowerCase()],
    );
    if (invite) return;
  }
  throw new ApiError(
    403,
    "REGISTRATION_CLOSED",
    "استقبال حسابات شركات جديدة متوقف مؤقتًا. يمكنك تسجيل الدخول إلى حسابك الحالي.",
  );
}
