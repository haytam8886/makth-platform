"use client";
import { use, useEffect, useState, type FormEvent } from "react";
import { api, statuses } from "@/src/ui/client";
export default function GuestRoom({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const [room, setRoom] = useState<any>(null),
    [error, setError] = useState(""),
    [department, setDepartment] = useState(""),
    [description, setDescription] = useState(""),
    [busy, setBusy] = useState(false),
    [clientKey, setClientKey] = useState("");
  useEffect(() => {
    api("/api/guest/room/" + encodeURIComponent(token))
      .then(setRoom)
      .catch((e) => setError(e.message));
    const key = "makth_guest_draft:" + token;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (saved) {
        setDepartment(saved.department || "");
        setDescription(saved.description || "");
        setClientKey(saved.clientKey || "");
      }
    } catch {}
  }, [token]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const key = clientKey || crypto.randomUUID();
    setClientKey(key);
    try {
      localStorage.setItem(
        "makth_guest_draft:" + token,
        JSON.stringify({ clientKey: key, department, description }),
      );
      const result = await api("/api/guest/requests", {
        roomToken: token,
        department,
        description,
        clientKey: key,
      });
      localStorage.removeItem("makth_guest_draft:" + token);
      location.assign("/request/" + result.trackingToken);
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
        {room ? (
          <>
            <span className="mk-eyebrow">{room.hotel.name}</span>
            <h1>كيف نقدر نخدمك؟</h1>
            <p>{room.room.name} · طلبك يصل إلى الفريق المختص.</p>
            <form onSubmit={submit}>
              <fieldset className="mk-fieldset">
                <legend className="mk-note">اختر الخدمة</legend>
                <div className="mk-departments">
                  {room.departments.map((d: string) => (
                    <button
                      type="button"
                      aria-pressed={department === d}
                      key={d}
                      onClick={() => {
                        setDepartment(d);
                        setClientKey("");
                      }}
                    >
                      {statuses[d]}
                    </button>
                  ))}
                </div>
              </fieldset>
              <label className="mk-label">
                تفاصيل الطلب
                <textarea
                  className="mk-input"
                  rows={5}
                  required
                  minLength={3}
                  maxLength={600}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    setClientKey("");
                  }}
                  placeholder="اكتب ما تحتاجه، وسيتابع معك الفريق."
                />
              </label>
              <p className="mk-note">
                لا تضع بيانات دفع أو معلومات حساسة في الطلب.
              </p>
              {error && (
                <div role="alert" className="mk-message error">
                  {error}
                </div>
              )}
              <button
                className="mk-button"
                disabled={busy || !department}
                style={{ width: "100%", marginTop: 24 }}
              >
                {busy ? "جارٍ إرسال طلبك…" : "إرسال الطلب"}
              </button>
            </form>
          </>
        ) : error ? (
          <div className="mk-message" role="status">
            <h1 style={{ fontSize: 26 }}>الخدمة غير متاحة الآن</h1>
            <p>يرجى التواصل مع الاستقبال لطلب المساعدة.</p>
          </div>
        ) : (
          <div className="mk-loading">جارٍ فتح خدمات الغرفة…</div>
        )}
        <p className="mk-note" style={{ marginTop: 40 }}>
          خدمات النزلاء عبر مكث
        </p>
      </main>
    </div>
  );
}
