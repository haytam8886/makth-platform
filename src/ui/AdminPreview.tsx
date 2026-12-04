"use client";
import AdminDashboard from "./AdminDashboard";
export default function AdminPreview() {
  return (
    <div className="mk-admin-preview">
      <div className="mka-preview-notice" role="note">
        عرض تجريبي للوحة إدارة مكث · جميع الأسماء والسجلات توضيحية · الحفظ غير
        متاح
      </div>
      <AdminDashboard
        actor={{ name: "معاينة إدارة مكث", role: "platform_admin" }}
        logout={async () => {
          location.assign("/landing");
        }}
      />
    </div>
  );
}
