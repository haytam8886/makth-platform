"use client";
import { useEffect, useState } from "react";
import { api, date, statuses } from "./client";

export default function AdminBilling({
  run,
  busy,
}: {
  run: (fn: () => Promise<void>) => Promise<void>;
  busy: boolean;
}) {
  const [data, setData] = useState<any>(null),
    [audit, setAudit] = useState<any[]>([]),
    [error, setError] = useState("");
  async function load() {
    try {
      const [billing, log] = await Promise.all([
        api("/api/platform/billing"),
        api("/api/platform/audit"),
      ]);
      setData(billing);
      setAudit(log.events || []);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    load();
  }, []);
  async function retry(action: string, id: string) {
    await run(async () => {
      await api("/api/platform/billing", { action, id });
      await load();
    });
  }
  if (error)
    return (
      <div className="mk-message error" role="alert">
        {error}
      </div>
    );
  if (!data) return <div className="mk-loading">جارٍ تحميل متابعة التحصيل…</div>;
  return (
    <>
      <section className="mk-panel">
        <div className="mk-panel-title">
          <h2>متابعة التحصيل والاشتراكات</h2>
          <button className="mk-textlink" onClick={load}>
            تحديث
          </button>
        </div>
        <div className="mk-grid">
          {[
            ["أحداث تحتاج مراجعة", data.summary?.events_need_review],
            ["طلبات إيقاف الخصم", data.summary?.cancellations_pending],
            ["مدفوعات تحتاج مراجعة", data.summary?.payments_need_review],
          ].map(([title, count]) => (
            <div key={title}>
              <p>{title}</p>
              <b className="mk-stat">{count ?? 0}</b>
            </div>
          ))}
        </div>
        <div className="mk-table-wrap">
          <table className="mk-table">
            <thead>
              <tr>
                <th>الشركة</th>
                <th>الباقة</th>
                <th>حالة البوابة</th>
                <th>نهاية التجربة</th>
                <th>مسدد حتى</th>
                <th>الخصم القادم</th>
              </tr>
            </thead>
            <tbody>
              {data.subscriptions.map((s: any) => (
                <tr key={s.id}>
                  <td>{s.company_name}</td>
                  <td>{s.plan_name}</td>
                  <td>{statuses[s.provider_status] || s.provider_status}</td>
                  <td>{date(s.trial_end)}</td>
                  <td>{date(s.paid_through)}</td>
                  <td>{date(s.next_charge_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="mk-panel">
        <h2>إيقاف التجديد لدى البوابة</h2>
        <p>
          حفظ طلب الإلغاء يسبق تأكيد تنفيذه. تُظهر الحالات أدناه نتيجة المطابقة
          وإعادة المحاولة.
        </p>
        <div className="mk-table-wrap">
          <table className="mk-table">
            <thead>
              <tr>
                <th>الشركة</th>
                <th>الحالة</th>
                <th>المحاولات</th>
                <th>المتابعة</th>
              </tr>
            </thead>
            <tbody>
              {data.cancellationActions.map((a: any) => (
                <tr key={a.id}>
                  <td>{a.company_name}</td>
                  <td>{a.state}</td>
                  <td>{a.attempts}</td>
                  <td>
                    {a.state === "review" ? (
                      <button
                        className="mk-textlink"
                        disabled={busy}
                        onClick={() => retry("retry_cancellation", a.id)}
                      >
                        إعادة المحاولة
                      </button>
                    ) : a.state === "done" ? (
                      "تم التأكيد"
                    ) : (
                      "جارٍ انتظار التأكيد"
                    )}
                    {a.error_code && <small> · {a.error_code}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="mk-panel">
        <h2>الفواتير والمدفوعات</h2>
        <div className="mk-table-wrap">
          <table className="mk-table">
            <thead>
              <tr>
                <th>الشركة</th>
                <th>مرجع الفاتورة</th>
                <th>المستحق</th>
                <th>المسدد</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {data.invoices.map((i: any) => (
                <tr key={i.id}>
                  <td>{i.company_name}</td>
                  <td>{i.provider_invoice_id}</td>
                  <td>{(i.amount_halalas / 100).toFixed(2)} ر.س</td>
                  <td>{(i.paid_halalas / 100).toFixed(2)} ر.س</td>
                  <td>
                    {i.status}
                    {i.needs_review ? " · تحتاج مراجعة" : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mk-table-wrap" style={{ marginTop: 20 }}>
          <table className="mk-table">
            <thead>
              <tr>
                <th>الشركة</th>
                <th>مرجع التحصيل</th>
                <th>المبلغ</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {data.payments.map((p: any) => (
                <tr key={p.id}>
                  <td>{p.company_name}</td>
                  <td>{p.provider_payment_id}</td>
                  <td>{(p.amount_halalas / 100).toFixed(2)} ر.س</td>
                  <td>
                    {p.status}
                    {p.needs_review ? " · تحتاج مراجعة" : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="mk-panel">
        <h2>أحداث بوابة الدفع</h2>
        <div className="mk-table-wrap">
          <table className="mk-table">
            <thead>
              <tr>
                <th>النوع</th>
                <th>الحالة</th>
                <th>وصل في</th>
                <th>المتابعة</th>
              </tr>
            </thead>
            <tbody>
              {data.webhookEvents.map((e: any) => (
                <tr key={e.id}>
                  <td>{e.event_type}</td>
                  <td>{e.state}</td>
                  <td>{date(e.received_at)}</td>
                  <td>
                    {e.state === "review" ? (
                      <button
                        disabled={busy}
                        className="mk-textlink"
                        onClick={() => retry("retry_event", e.id)}
                      >
                        إعادة المعالجة
                      </button>
                    ) : (
                      e.error_code || "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {data.checkoutReviews.length > 0 && (
        <section className="mk-panel">
          <h2>طلبات إعداد دفع تحتاج مطابقة</h2>
          <p>
            لا تمنح هذه المطابقة وصولًا أو مدة مسددة. يتحقق الخادم من مراجع
            العميل ورابط الدفع عبر StreamPay قبل ربطها.
          </p>
          {data.checkoutReviews.map((order: any) => (
            <form
              key={order.id}
              className="mk-form"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                run(async () => {
                  await api("/api/platform/billing", {
                    action: "bind_checkout",
                    companyId: order.company_id,
                    orderId: order.id,
                    providerCustomerId: f.get("customer"),
                    providerLinkId: f.get("link") || undefined,
                  });
                  await load();
                });
              }}
            >
              <p>
                {order.company_name} · {order.error_code || order.state}
              </p>
              <label className="mk-label">
                مرجع العميل من لوحة StreamPay
                <input
                  className="mk-input"
                  dir="ltr"
                  name="customer"
                  required
                />
              </label>
              <label className="mk-label">
                مرجع رابط الدفع إن وُجد
                <input className="mk-input" dir="ltr" name="link" />
              </label>
              <button className="mk-button secondary" disabled={busy}>
                تحقق ومطابقة المراجع
              </button>
            </form>
          ))}
        </section>
      )}
      <section className="mk-panel">
        <h2>سجل إجراءات الإدارة</h2>
        <div className="mk-table-wrap">
          <table className="mk-table">
            <thead>
              <tr>
                <th>الإجراء</th>
                <th>الشركة</th>
                <th>المنفذ</th>
                <th>الوقت</th>
              </tr>
            </thead>
            <tbody>
              {audit.map((e) => (
                <tr key={e.id}>
                  <td>{e.action}</td>
                  <td>{e.company_name || "المنصة"}</td>
                  <td>{e.actor_id}</td>
                  <td>{date(e.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
