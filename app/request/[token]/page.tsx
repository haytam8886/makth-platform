"use client";
import { use, useEffect, useState } from "react";
import { api, date, statuses } from "@/src/ui/client";
export default function GuestTracking({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const [request, setRequest] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [note, setNote] = useState("");
  async function load() {
    try {
      const d = await api("/api/guest/requests/" + encodeURIComponent(token));
      setRequest(d.request);
      setError("");
    } catch (e: any) {
      setError(e.message);
    }
  }
  useEffect(() => {
    load();
    const timer = setInterval(load, 20000);
    return () => clearInterval(timer);
  }, [token]);
  async function review(action: string) {
    setBusy(true);
    try {
      const d = await api("/api/guest/requests/" + encodeURIComponent(token), {
        action,
        note,
      });
      setRequest(d.request);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mk">
      <main className="mk-guest">
        <div className="mk-logo">
          <img src="/brand/makth-symbol.svg" alt="" />
          مكث
        </div>
        {request ? (
          <>
            <span className="mk-eyebrow">متابعة الطلب #{request.number}</span>
            <h1>
              {request.status === "closed"
                ? "تم إنجاز طلبك"
                : request.status === "done"
                  ? "تم العمل على طلبك"
                  : "طلبك وصل للفريق"}
            </h1>
            <section className="mk-panel" style={{ marginTop: 24 }}>
              <div className="mk-panel-title">
                <h2>{statuses[request.department]}</h2>
                <span className="mk-tag">
                  {statuses[request.status] || request.status}
                </span>
              </div>
              <p style={{ whiteSpace: "pre-wrap" }}>{request.description}</p>
              <p className="mk-note">آخر تحديث: {date(request.updatedAt)}</p>
            </section>
            {request.department === "maintenance" &&
              request.status === "done" && (
                <section className="mk-panel">
                  <h2>هل تم حل العطل؟</h2>
                  <p>يمكنك تأكيد الإنجاز أو إعادة الطلب للفريق.</p>
                  <label className="mk-label" style={{ marginTop: 16 }}>
                    ملاحظتك
                    <textarea
                      className="mk-input"
                      rows={3}
                      value={note}
                      maxLength={300}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </label>
                  <div className="mk-actions" style={{ marginTop: 20 }}>
                    <button
                      className="mk-button"
                      disabled={busy}
                      onClick={() => review("confirm")}
                    >
                      نعم، تم الحل
                    </button>
                    <button
                      className="mk-button secondary"
                      disabled={busy || note.trim().length < 3}
                      onClick={() => review("reopen")}
                    >
                      يحتاج متابعة
                    </button>
                  </div>
                </section>
              )}
            <p className="mk-note">
              احتفظ بهذا الرابط لمتابعة طلبك. من يملك الرابط يستطيع الاطلاع على
              تفاصيله.
            </p>
            <button
              className="mk-textlink"
              onClick={load}
              style={{ marginTop: 20 }}
            >
              تحديث الحالة
            </button>
          </>
        ) : error ? (
          <div className="mk-message" role="status">
            <h1 style={{ fontSize: 26 }}>المتابعة غير متاحة</h1>
            <p>يرجى التواصل مع الاستقبال للمساعدة في طلبك.</p>
          </div>
        ) : (
          <div className="mk-loading">جارٍ تحميل طلبك…</div>
        )}
        {error && request && (
          <div className="mk-message error" role="alert">
            {error}
          </div>
        )}
      </main>
    </div>
  );
}
