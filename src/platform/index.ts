// واجهة الأساس الثابتة للتطبيقات (الصيانة، وطلبات النزلاء لاحقًا). أي تطبيق يستخدم هذي الدوال بس، وما يلمس التخزين مباشرة
import type { PlatformDB, Hotel, Location } from './types';
import crypto from 'crypto';
import { enqueue } from './outbox';
import { tx, NOOP } from './store';
export * from './types';

export function getHotel(db: PlatformDB, tenantId: string, hotelId: string): Hotel | null {
  return db.hotels.find((h) => h.tenant_id === tenantId && h.id === hotelId) || null;
}
// الغرفة من public_token (رمز QR/طلبات النزلاء). الـ tenant يتعرف قبلها بـ lookupTenant('room', token)
export function getRoomByPublicToken(db: PlatformDB, token: string): (Location & { hotel: Hotel | null }) | null {
  if (!token) return null; const l = db.locations.find((x) => x.public_token === token && x.active);
  return l ? { ...l, hotel: getHotel(db, l.tenant_id, l.hotel_id) } : null;
}
export function listRooms(db: PlatformDB, tenantId: string, hotelId?: string): Location[] {
  return db.locations.filter((l) => l.tenant_id === tenantId && l.active && (!hotelId || l.hotel_id === hotelId));
}
// تنبيه تلقرام عبر الـ outbox (يتسجل في نفس المعاملة ويتأرسل بعد الحفظ). eventKey لازم يكون فريد للحدث
export function enqueueNotification(db: PlatformDB, p: { tenantId: string; eventKey: string; chatIds: (string | null | undefined)[]; text: string; buttons?: { text: string; data: string }[] }) {
  enqueue(db, p.tenantId, p.eventKey, p.chatIds, p.text, p.buttons);
}
// رمز عام للغرفة: 22 حرف base62 عشوائي (~131 بت)، ما ينخمّن، وفريد (فهرس فريد في القاعدة)
const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export function newPublicToken(len = 22): string {
  let out = ''; while (out.length < len) { for (const b of crypto.randomBytes(len * 2)) { if (b < 248 && out.length < len) out += B62[b % 62]; } } return out; // 248 = 62×4 بدون انحياز
}
// داخل معاملة قائمة: يعطي الغرفة رمز لو ما عندها، ويرجعه
export function assignRoomPublicToken(db: PlatformDB, tenantId: string, roomId: string): string | null {
  const l = db.locations.find((x) => x.tenant_id === tenantId && x.id === roomId); if (!l) return null;
  if (!l.public_token) { let t = newPublicToken(); while (db.locations.some((x) => x.public_token === t)) t = newPublicToken(); l.public_token = t; }
  return l.public_token;
}
// الواجهة: يضمن إن للغرفة رمز عام ويرجعه (بمعاملته الخاصة). null لو الغرفة مو موجودة
export async function ensureRoomPublicToken(tenantId: string, roomId: string): Promise<string | null> {
  let tok: string | null = null; let had = false;
  await tx(() => Promise.reject(new Error('tenant not initialized')), (db: PlatformDB) => {
    const l = db.locations.find((x) => x.tenant_id === tenantId && x.id === roomId); had = !!l?.public_token;
    tok = assignRoomPublicToken(db, tenantId, roomId); return had || !tok ? NOOP : undefined;
  }, tenantId, ['locations']);
  return tok;
}
// تعبئة كل الغرف الحالية (يتشغّل مع ensureDefaults)
export function backfillRoomTokens(db: PlatformDB): boolean { let ch = false; for (const l of db.locations) if (!l.public_token) { assignRoomPublicToken(db, l.tenant_id, l.id); ch = true; } return ch; }
export { tx, read, lookupTenant } from './store';
