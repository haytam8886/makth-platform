import './globals.css';
import type { Metadata, Viewport } from 'next';
export const metadata: Metadata = { title: 'مكث · الصيانة', description: 'نظام صيانة مكث الفندقية', manifest: '/manifest.webmanifest', appleWebApp: { capable: true, title: 'صيانة مكث', statusBarStyle: 'default' }, icons: { icon: '/icon.svg', apple: '/icon.svg' } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, themeColor: '#E9EEFB', interactiveWidget: 'resizes-content' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (<html lang="ar" dir="rtl"><body>{children}</body></html>);
}
