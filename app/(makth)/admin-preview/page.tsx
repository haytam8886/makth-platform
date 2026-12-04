import type { Metadata } from "next";
import AdminPreview from "@/src/ui/AdminPreview";
export const metadata: Metadata = {
  title: "معاينة لوحة إدارة مكث",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <AdminPreview />;
}
