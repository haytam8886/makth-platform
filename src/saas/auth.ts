import { betterAuth } from "better-auth";
import {
  APIError as AuthApiError,
  createAuthMiddleware,
  isAPIError,
} from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { emailConfiguration, sendPlatformEmail } from "./mail";
import { assertRegistrationOpen } from "./settings";
import { getPool, query } from "./db";

function authBaseUrl() {
  const value = process.env.BETTER_AUTH_URL || process.env.APP_URL;
  if (!value) throw new Error("BETTER_AUTH_URL is required");
  const url = new URL(value);
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:")
    throw new Error("Authentication requires HTTPS");
  return url.origin;
}

async function sendMail(to: string, subject: string, text: string) {
  await sendPlatformEmail(to, subject, text);
}

async function requireEmailDelivery() {
  const mail = await emailConfiguration();
  if (!mail.key || !mail.from)
    throw new AuthApiError("SERVICE_UNAVAILABLE", {
      message:
        "البريد الإلكتروني غير مهيأ بعد. التسجيل واستعادة الوصول غير متاحين حاليًا.",
      code: "EMAIL_NOT_CONFIGURED",
    });
}
async function requireRegistration(email?: string) {
  try {
    await assertRegistrationOpen(email);
  } catch (error) {
    throw new AuthApiError("FORBIDDEN", {
      message: (error as Error).message,
      code: "REGISTRATION_CLOSED",
    });
  }
}

function createAuth() {
  const secret = process.env.BETTER_AUTH_SECRET || process.env.AUTH_SECRET;
  if (!secret || secret.length < 32)
    throw new Error("A strong BETTER_AUTH_SECRET is required");
  return betterAuth({
    appName: "مكث",
    baseURL: authBaseUrl(),
    basePath: "/api/auth",
    secret,
    database: getPool(),
    trustedOrigins: [authBaseUrl()],
    user: {
      modelName: "mk_auth_user",
      changeEmail: { enabled: false },
      deleteUser: { enabled: false },
    },
    account: { modelName: "mk_auth_account" },
    verification: { modelName: "mk_auth_verification" },
    session: {
      modelName: "mk_auth_session",
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 12,
      freshAge: 60 * 30,
      cookieCache: { enabled: false },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) =>
        sendMail(
          user.email,
          "استعادة الوصول إلى مكث",
          `مرحبًا ${user.name}\n\nلاستعادة الوصول إلى حساب مكث افتح الرابط:\n${url}\n\nإذا لم تطلب تغيير كلمة المرور، تجاهل هذه الرسالة.`,
        ),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: false,
      expiresIn: 60 * 60,
      sendVerificationEmail: async ({ user, url }) =>
        sendMail(
          user.email,
          "تحقق من بريدك في مكث",
          `مرحبًا ${user.name}\n\nلتأكيد بريدك في مكث افتح الرابط:\n${url}\n\nتنتهي صلاحية الرابط خلال ساعة.`,
        ),
    },
    advanced: {
      cookiePrefix: "makth",
      useSecureCookies: process.env.NODE_ENV === "production",
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      modelName: "mk_auth_rate_limit",
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 3600, max: 10 },
        "/request-password-reset": { window: 3600, max: 5 },
        "/send-verification-email": { window: 3600, max: 5 },
        "/two-factor/verify-totp": { window: 60, max: 5 },
        "/two-factor/verify-backup-code": { window: 60, max: 5 },
      },
    },
    plugins: [
      twoFactor({
        issuer: "Makth",
        skipVerificationOnEnable: false,
        schema: { twoFactor: { modelName: "mk_auth_two_factor" } },
        accountLockout: {
          enabled: true,
          maxFailedAttempts: 5,
          durationSeconds: 900,
        },
      }),
      nextCookies(),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Better Auth dispatches HTTP and direct auth.api calls through this hook
        // before opening its user-creation transaction.
        if (ctx.path === "/sign-up/email") {
          const email = (ctx.body as { email?: unknown })?.email;
          await requireRegistration(
            typeof email === "string" ? email : undefined,
          );
        }
        if (
          [
            "/sign-up/email",
            "/request-password-reset",
            "/send-verification-email",
          ].includes(ctx.path)
        )
          await requireEmailDelivery();
      }),
      after: createAuthMiddleware(async (ctx) => {
        // A flag on the user alone cannot prove this particular session passed MFA.
        // Mark only successful second-factor endpoints, then verify that mark on admin requests.
        if (
          ![
            "/two-factor/verify-totp",
            "/two-factor/verify-backup-code",
          ].includes(ctx.path) ||
          isAPIError(ctx.context.returned)
        )
          return;
        const response = ctx.context.returned as
          Record<string, unknown> | undefined;
        const user = response?.user as { id?: string } | undefined;
        if (typeof response?.token !== "string" || !user?.id || response.error)
          return;
        await query(
          `UPDATE mk_auth_session s SET mfa_verified_at=now() FROM mk_auth_user u
          WHERE s.token=$1 AND s."userId"=$2 AND u.id=s."userId" AND u."twoFactorEnabled"=true`,
          [response.token, user.id],
        );
      }),
    },
  });
}

let auth: ReturnType<typeof createAuth> | undefined;
/** Initialization is deferred so builds work without access to runtime secrets or a database. */
export function getAuth() {
  return (auth ||= createAuth());
}

/** Enrollment rotates the session; mark the verified replacement, not its deleted predecessor. */
export async function recordMfaResponse(
  request: Request,
  response: Response,
): Promise<void> {
  if (
    !response.ok ||
    ![
      "/api/auth/two-factor/verify-totp",
      "/api/auth/two-factor/verify-backup-code",
    ].includes(new URL(request.url).pathname)
  )
    return;
  const setCookies = response.headers.getSetCookie();
  if (!setCookies.length) return;
  const values = new Map(
    (request.headers.get("cookie") || "")
      .split(";")
      .filter(Boolean)
      .map((cookie) => {
        const index = cookie.indexOf("=");
        return [cookie.slice(0, index).trim(), cookie.slice(index + 1)];
      }),
  );
  for (const cookie of setCookies) {
    const first = cookie.split(";")[0];
    const index = first.indexOf("=");
    values.set(first.slice(0, index).trim(), first.slice(index + 1));
  }
  const headers = new Headers(request.headers);
  headers.set(
    "cookie",
    [...values].map(([key, value]) => `${key}=${value}`).join("; "),
  );
  const session = await getAuth().api.getSession({
    headers,
    query: { disableCookieCache: true },
  });
  if (session?.user.twoFactorEnabled)
    await query(
      'UPDATE mk_auth_session SET mfa_verified_at=now() WHERE id=$1 AND "userId"=$2',
      [session.session.id, session.user.id],
    );
}
