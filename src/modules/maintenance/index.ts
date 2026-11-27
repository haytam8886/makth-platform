// خدمة داخلية للتطبيقات الثانية (مثل طلبات النزلاء): ترفع بلاغ صيانة بنفس قواعد التطبيق
import type { DB, MaintTicket } from './types';
import { createTicket as createInternal, ApiError } from './api';
export type { MaintTicket } from './types';

export function createTicket(db: DB, p: { tenantId: string; hotelId: string; roomId: string; faultType: string; note?: string; source: 'guest' | 'staff'; reporterId?: string; categoryId?: string; priority?: string }): MaintTicket {
  const room = db.locations.find((l) => l.id === p.roomId && l.tenant_id === p.tenantId && l.hotel_id === p.hotelId);
  if (!room) throw new ApiError('الغرفة غير موجودة', 404);
  const cat = db.maint_categories.find((c) => c.tenant_id === p.tenantId && c.active && (c.id === p.categoryId || c.issues.includes(p.faultType)));
  if (!cat) throw new ApiError('نوع العطل غير معروف', 400);
  // المصدر «نزيل» يُسجَّل باسم مستخدم النظام لهالفندق (أو المبلّغ اللي ينمرر)
  const reporter = db.users.find((u) => u.id === p.reporterId && u.tenant_id === p.tenantId) || db.users.find((u) => u.tenant_id === p.tenantId && u.role === 'admin' && u.active && !u.test);
  if (!reporter) throw new ApiError('ما فيه مستخدم للمبلّغ', 500);
  const t = createInternal(db, reporter, { place_id: room.id, category_id: cat.id, issue: cat.issues.includes(p.faultType) ? p.faultType : 'أخرى', desc: cat.issues.includes(p.faultType) ? p.note : p.note || p.faultType, priority: p.priority });
  t.events.push({ at: Date.now(), by: 'system', type: 'source', note: p.source });
  return t;
}
