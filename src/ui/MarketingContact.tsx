"use client";
import { useState } from "react";
import { api } from "./client";
export default function MarketingContact() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [reference, setReference] = useState("");
  return (
    <section
      className="mkl-contact"
      id="contact"
      aria-labelledby="contact-title"
    >
      <div className="mkl-wrap mkl-contact-grid">
        <div>
          <h2 id="contact-title">تواصل مع مكث.</h2>
          <p>
            لديك استفسار عن شركتك أو الباقات؟ أرسل التفاصيل لتتابع إدارة مكث
            طلبك.
          </p>
          <a href="/account?mode=register" className="mkl-text-link">
            إنشاء شركة وتجربة 14 يومًا
          </a>
        </div>
        <form
          className="mk-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            setBusy(true);
            setError("");
            setReference("");
            try {
              const result = await api(
                "/api/public/inquiries",
                Object.fromEntries(new FormData(form)),
              );
              setReference(result.id);
              form.reset();
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="mk-inline-form">
            <label className="mk-label">
              الاسم
              <input
                className="mk-input"
                name="name"
                required
                minLength={2}
                maxLength={120}
                autoComplete="name"
              />
            </label>
            <label className="mk-label">
              البريد الإلكتروني
              <input
                className="mk-input"
                name="email"
                required
                type="email"
                maxLength={254}
                dir="ltr"
                autoComplete="email"
              />
            </label>
          </div>
          <label className="mk-label">
            رقم التواصل (اختياري)
            <input
              className="mk-input"
              name="phone"
              type="tel"
              maxLength={40}
              dir="ltr"
              autoComplete="tel"
            />
          </label>
          <label className="mk-label">
            الموضوع
            <input
              className="mk-input"
              name="subject"
              required
              minLength={3}
              maxLength={160}
            />
          </label>
          <label className="mk-label">
            تفاصيل الاستفسار
            <textarea
              className="mk-input"
              name="message"
              required
              minLength={10}
              maxLength={4000}
            />
          </label>
          {error && (
            <p role="alert" className="mk-message error">
              {error}
            </p>
          )}
          {reference && (
            <p role="status" className="mk-message">
              تم تسجيل طلبك لدى إدارة مكث. رقم المرجع:{" "}
              <span dir="ltr">{reference}</span>
            </p>
          )}
          <button className="mkl-button" disabled={busy}>
            {busy ? "جارٍ إرسال الطلب…" : "إرسال الاستفسار"}
          </button>
        </form>
      </div>
    </section>
  );
}
