"use client";
import { Table, type Row } from "./admin-shared";
export default function OperationsUsage({
  operations,
  embedded = false,
}: {
  operations?: Row | null;
  embedded?: boolean;
}) {
  return (
    <section className={embedded ? "mka-section-gap" : "mk-panel"}>
      <h2>استخدام التشغيل وحدود الباقة</h2>
      <p className="mka-note">
        {operations?.linked
          ? "الأعداد من موارد الشركة الفعلية."
          : "لم يُجهز نطاق تشغيل الشركة بعد. يُجهز عند فتح المالك للتطبيق بعد تأكيد الاشتراك."}
      </p>
      <Table
        head={["المورد", "المستخدم", "الحد", "المتبقي"]}
        rows={[
          ["hotels", "الفنادق / الفروع"],
          ["rooms", "الغرف والأماكن النشطة"],
          ["users", "الحسابات البشرية النشطة"],
        ].map(([key, label]) => {
          const used = operations?.usage?.[key] ?? 0,
            limit = operations?.limits?.[key];
          return [
            label,
            used,
            limit ?? "غير محدد",
            typeof limit === "number" ? Math.max(0, limit - used) : "—",
          ];
        })}
      />
      <p className="mka-note">
        كل فندق يمثل فرعًا. حصة المواقع تشمل الغرف والأماكن العامة النشطة، وحصة
        الفريق تشمل المالك وتستثني حسابات النظام الداخلية. الأرشفة أو التعطيل
        يحرران الحصة النشطة؛ إعادة التفعيل تخضع للحد.
      </p>
    </section>
  );
}
