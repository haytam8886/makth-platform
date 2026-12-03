import type { Metadata } from "next";
import LandingExperience from "./LandingExperience";
import "./landing.css";
import "./story.css";

export const metadata: Metadata = {
  title: { absolute: "مكث — إدارة صيانة الفنادق" },
  description:
    "بلاغات الصيانة، إسناد الفنيين، توثيق العمل بالصور ومراجعة الإنجاز. جرّب رحلة الصيانة التفاعلية في مكث.",
  openGraph: {
    title: "مكث — إدارة صيانة الفنادق",
    description: "من البلاغ إلى الإنجاز. فريقك يتابع الصيانة في مكان واحد.",
    locale: "ar_SA",
    type: "website",
  },
  other: { "page-type": "software", "site-kind": "software" },
};
export default function LandingPage() {
  return <LandingExperience />;
}
