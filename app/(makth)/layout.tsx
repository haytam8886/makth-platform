import "@/app/makth.css";
import type { Metadata, Viewport } from "next";
import { PlatformProvider } from "@/src/ui/PlatformContext";

export const metadata: Metadata = {
  title: { default: "منصة مكث", template: "%s · مكث" },
  description:
    "حسابات الشركات والاشتراكات وإدارة منصة مكث، بصورة مستقلة عن تطبيق الصيانة.",
  icons: { icon: "/brand/makth-symbol.svg", apple: "/brand/makth-symbol.svg" },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: "#F6F3EC",
};

/** The original application never renders inside this styling boundary. */
export default function MakthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="mk">
      <PlatformProvider>{children}</PlatformProvider>
    </div>
  );
}
