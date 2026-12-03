"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/src/ui/client";
export default function AdminInvite() {
  const [token, setToken] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const value = location.hash.slice(1);
    history.replaceState(null, "", "/admin-invite");
    setToken(value);
  }, []);
  async function accept() {
    setBusy(true);
    setError("");
    try {
      await api("/api/company/admin-invite", { token });
      sessionStorage.removeItem("makth_admin_invite");
      location.assign("/account?mode=security");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mk">
      <main className="mk-account">
        <Link href="/landing" className="mk-logo">
          <img src="/brand/makth-symbol.svg" alt="" />
          مكث
        </Link>
        <h1 style={{ marginTop: 24 }}>دعوة إدارة مكث</h1>
        <p>
          سجّل الدخول بالحساب المطابق لبريد الدعوة، ثم اقبلها لتفعيل إدارة المنصة
          وإعداد التحقق بخطوتين.
        </p>
        {error && (
          <div className="mk-message error" role="alert">
            {error}
          </div>
        )}
        <div className="mk-actions" style={{ marginTop: 24 }}>
          <button
            className="mk-button"
            onClick={accept}
            disabled={!token || busy}
          >
            {busy ? "جارٍ التحقق…" : "قبول دعوة الإدارة"}
          </button>
          <a
            className="mk-textlink"
            href="/account"
            onClick={() => {
              if (token) sessionStorage.setItem("makth_admin_invite", token);
            }}
          >
            تسجيل الدخول أولًا
          </a>
        </div>
      </main>
    </div>
  );
}
