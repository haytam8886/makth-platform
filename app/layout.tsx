import './globals.css';
import './makth.css';
import type { Metadata, Viewport } from 'next';
export const metadata: Metadata = { title: {default:'مكث · تشغيل الفنادق',template:'%s · مكث'}, description: 'الصيانة وطلبات النزلاء وإدارة تشغيل شركتك في منصة واحدة.', manifest: '/manifest.webmanifest', appleWebApp: { capable: true, title: 'مكث', statusBarStyle: 'default' }, icons: { icon: '/brand/makth-symbol.svg', apple: '/brand/makth-symbol.svg' } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#F6F3EC', interactiveWidget: 'resizes-content' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (<html lang="ar" dir="rtl"><body>{children}</body></html>);
}
