"use client";
import { use, useState, type FormEvent } from "react";
import Link from "next/link";
import { api } from "@/src/ui/client";
export default function StaffLogin({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = await api("/api/company/pin", {
        slug,
        pin: new FormData(e.currentTarget).get("pin"),
      });
      location.assign(
        result.redirect === "/maintenance" ? "/maintenance" : "/workspace",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mk">
      <main className="mk-account">
        <Link href="/" className="mk-logo">
          <img src="/brand/makth-symbol.svg" alt="" />
          مكث
        </Link>
        <h1 style={{ marginTop: 30 }}>دخول فريق العمل</h1>
        <p>
          رابط الشركة: <b dir="ltr">{slug}</b>
        </p>
        <p>استخدم الرمز الشخصي الذي سلّمه لك مسؤول شركتك.</p>
        {error && (
          <div className="mk-message error" role="alert">
            {error}
          </div>
        )}
        <form className="mk-form" onSubmit={login}>
          <label className="mk-label">
            رمز الموظف
            <input
              autoComplete="off"
              className="mk-input mk-pin"
              name="pin"
              type="password"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              dir="ltr"
            />
          </label>
          <button className="mk-button" disabled={busy}>
            {busy ? "جارٍ التحقق…" : "دخول الشركة"}
          </button>
        </form>
        <p style={{ marginTop: 24 }}>
          <Link href="/account" className="mk-textlink">
            دخول مالك الشركة بالبريد
          </Link>
        </p>
      </main>
    </div>
  );
}
