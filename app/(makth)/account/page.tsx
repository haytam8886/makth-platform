"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { api } from "@/src/ui/client";
import { usePlatform } from "@/src/ui/PlatformContext";

export default function Account() {
  const { settings, loaded, registrationAvailable, emailConfigured } =
    usePlatform();
  async function finishSignIn() {
    const companySlug = new URLSearchParams(location.search).get("company");
    if (companySlug) {
      const current = await api("/api/company");
      if (current.company?.slug !== companySlug)
        throw new Error(
          "هذا الحساب لا يتبع رابط الشركة المطلوب. استخدم بريد مالك الشركة الصحيح.",
        );
    }
    location.assign("/workspace");
  }
  const [mode, setMode] = useState("login"),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [token, setToken] = useState(""),
    [mfa, setMfa] = useState(false),
    [qr, setQr] = useState(""),
    [backups, setBackups] = useState<string[]>([]),
    [registration, setRegistration] = useState<boolean | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    setMode(q.get("mode") || "login");
    setToken(q.get("token") || "");
    if (q.has("error"))
      setError("الرابط غير صالح أو انتهت صلاحيته. اطلب رابطًا جديدًا.");
  }, []);
  useEffect(() => {
    if (loaded)
      setRegistration(
        registrationAvailable ||
          Boolean(
            emailConfigured && sessionStorage.getItem("makth_admin_invite"),
          ),
      );
  }, [loaded, registrationAvailable, emailConfigured]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    const f = new FormData(event.currentTarget),
      email = String(f.get("email") || ""),
      password = String(f.get("password") || "");
    try {
      if (mode === "register") {
        if (!registration)
          throw new Error(
            "التسجيل غير متاح حاليًا. راجع الحالة الموضحة في الصفحة.",
          );
        await api("/api/auth/sign-up/email", {
          email,
          password,
          name: f.get("name"),
          callbackURL: "/workspace",
        });
        setMessage(
          "أرسلنا رابط التحقق إلى بريدك. بعد تأكيده، سجّل الدخول لإنشاء شركتك.",
        );
      } else if (mode === "forgot") {
        await api("/api/auth/request-password-reset", {
          email,
          redirectTo: location.origin + "/account?mode=reset",
        });
        setMessage("إذا كان البريد مسجلًا، ستصلك رسالة لاستعادة الوصول.");
      } else if (mode === "resend") {
        await api("/api/auth/send-verification-email", {
          email,
          callbackURL: "/workspace",
        });
        setMessage(
          "تم طلب رسالة التحقق. افحص بريدك وصندوق الرسائل غير المرغوب فيها.",
        );
      } else if (mode === "reset") {
        await api("/api/auth/reset-password", { token, newPassword: password });
        setMessage("تم تحديث كلمة المرور. يمكنك تسجيل الدخول الآن.");
        setMode("login");
      } else if (mode === "security") {
        if (!qr) {
          const d = await api("/api/auth/two-factor/enable", { password });
          setQr(await QRCode.toDataURL(d.totpURI, { width: 220, margin: 2 }));
          setBackups(d.backupCodes || []);
          setMessage(
            "امسح الرمز بتطبيق المصادقة، واحفظ رموز الاسترداد في مكان آمن. ثم أدخل رمز التحقق لتفعيل الحماية.",
          );
        } else {
          await api("/api/auth/two-factor/verify-totp", {
            code: f.get("code"),
            trustDevice: false,
          });
          location.assign("/workspace");
        }
      } else if (mfa) {
        await api("/api/auth/two-factor/verify-totp", {
          code: f.get("code"),
          trustDevice: false,
        });
        await finishSignIn();
      } else {
        const d = await api("/api/auth/sign-in/email", { email, password });
        if (d.twoFactorRedirect) {
          setMfa(true);
          setMessage("أدخل الرمز من تطبيق المصادقة.");
        } else await finishSignIn();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const title =
    mode === "register"
      ? "أنشئ حساب " + settings.platformName
      : mode === "forgot"
        ? "استعادة الوصول"
        : mode === "resend"
          ? "تحقق من بريدك"
          : mode === "reset"
            ? "كلمة مرور جديدة"
            : mode === "security"
              ? "حماية حساب الإدارة"
              : mfa
                ? "التحقق بخطوتين"
                : "مرحبًا بعودتك";
  return (
    <div className="mk">
      <div className="mk-wrap">
        <header className="mk-head">
          <Link href="/landing" className="mk-logo">
            <img src="/brand/makth-symbol.svg" alt="" />
            {settings.platformName}
          </Link>
          <Link href="/workspace" className="mk-textlink">
            حساب المنصة
          </Link>
        </header>
      </div>
      <main className="mk-account">
        <span className="mk-eyebrow">حسابات منصة مكث</span>
        <h1>{title}</h1>
        <p>
          {mode === "register"
            ? settings.defaultTrialDays
              ? `أنشئ شركتك وابدأ تجربة ${settings.defaultTrialDays} يومًا مجانًا بعد الموافقة وإعداد وسيلة الدفع. حساب مالك واحد لشركة واحدة.`
              : "أنشئ حساب مالك شركة واحدة، ثم أرسل بيانات الشركة للمراجعة وإعداد الاشتراك."
            : mode === "security"
              ? "يتطلب حساب إدارة مكث رمزًا من تطبيق مصادقة."
              : "أدخل بيانات حسابك للمتابعة."}
        </p>
        {message && (
          <div className="mk-message" role="status">
            {message}
          </div>
        )}
        {error && (
          <div className="mk-message error" role="alert">
            {error}
          </div>
        )}
        {qr && (
          <>
            <img className="mk-qr" src={qr} alt="رمز إعداد تطبيق المصادقة" />
            {backups.length > 0 && (
              <details>
                <summary>رموز الاسترداد — احفظها الآن</summary>
                <pre className="mk-code">{backups.join("\n")}</pre>
              </details>
            )}
          </>
        )}
        {mode === "register" && registration === false && (
          <div className="mk-message" role="status">
            {settings.registrationEnabled
              ? "التسجيل قيد التجهيز. سيُتاح بعد تهيئة البريد الإلكتروني للمنصة."
              : "استقبال حسابات شركات جديدة متوقف مؤقتًا من إعدادات المنصة."}
          </div>
        )}
        <form onSubmit={submit} className="mk-form">
          {mode === "register" && (
            <label className="mk-label">
              الاسم
              <input
                className="mk-input"
                name="name"
                autoComplete="name"
                required
                minLength={2}
                maxLength={100}
              />
            </label>
          )}
          {!mfa && ["login", "register", "forgot", "resend"].includes(mode) && (
            <label className="mk-label">
              البريد الإلكتروني
              <input
                className="mk-input"
                name="email"
                type="email"
                dir="ltr"
                autoComplete="email"
                required
              />
            </label>
          )}
          {!mfa &&
            (["login", "register", "reset"].includes(mode) ||
              (mode === "security" && !qr)) && (
              <label className="mk-label">
                كلمة المرور
                <input
                  className="mk-input"
                  name="password"
                  type="password"
                  dir="ltr"
                  autoComplete={
                    mode === "register" || mode === "reset"
                      ? "new-password"
                      : "current-password"
                  }
                  required
                  minLength={mode === "login" || mode === "security" ? 1 : 12}
                  maxLength={128}
                />
                {mode === "register" && <small>12 حرفًا على الأقل.</small>}
              </label>
            )}
          {(mfa || (mode === "security" && qr)) && (
            <label className="mk-label">
              رمز المصادقة
              <input
                className="mk-input"
                name="code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                autoComplete="one-time-code"
                dir="ltr"
                required
                maxLength={6}
              />
            </label>
          )}
          <button
            className="mk-button"
            disabled={busy || (mode === "register" && registration !== true)}
          >
            {busy
              ? "جارٍ المتابعة…"
              : mode === "register"
                ? "إنشاء الحساب"
                : mode === "forgot" || mode === "resend"
                  ? "إرسال الرابط"
                  : mode === "reset"
                    ? "حفظ كلمة المرور"
                    : mode === "security" && !qr
                      ? "إعداد تطبيق المصادقة"
                      : "متابعة"}
          </button>
        </form>
        <div className="mk-actions" style={{ marginTop: 24 }}>
          <a
            className="mk-textlink"
            href={mode === "login" ? "/account?mode=register" : "/account"}
          >
            {mode === "login" ? "إنشاء حساب شركة" : "تسجيل الدخول"}
          </a>
          <a className="mk-textlink" href="/account?mode=forgot">
            نسيت كلمة المرور
          </a>
          <a className="mk-textlink" href="/account?mode=resend">
            إعادة التحقق
          </a>
        </div>
      </main>
    </div>
  );
}
