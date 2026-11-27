import type { PlatformDB, User } from './types';
// حارس مركزي: أي شي من حساب اختبار، أو حساب تجريبي (مثال)، أو tenant اختبار، ما يوصل لأي تلقرام حقيقي أبدًا (ولا المسؤول)
// اللي يمر بس: chat_id يبدأ بـ dry:
export const DEMO_IDS = new Set(['u_rep1', 'u_rep2', 'u_tech1', 'u_tech2', 'u_tech3', 'u_admin']);
const TEST_NAME = /اختبار|\(مثال\)|\btest\b|\bqa\b/i;
export const isTestUser = (u?: Pick<User, 'id' | 'name' | 'test'> | null) => !!u && (!!u.test || DEMO_IDS.has(u.id) || TEST_NAME.test(u.name || ''));
export const isTestTenant = (db: PlatformDB, tenant: string) => !!(db.tenants.find((t) => t.id === tenant)?.settings as any)?.test;
// بلاغ اختبار (فلتر «بدون بلاغات الاختبار» في التقارير): نفس تعريف الحارس فوق. البلاغ معلّم اختبار، أو الـ tenant اختبار، أو رفعه حساب اختبار/تجريبي (isTestUser).
// ما عدا بيانات المثال الأصلية اللي انتقلت من v1 (فيها حدث migrated): هذي عرض للنظام، مو بلاغات اختبار.
type TicketLike = { test?: boolean; tenant_id: string; reporter_id?: string | null; events?: { type: string }[] };
export const isSampleTicket = (t: TicketLike) => !!t.events?.some((e) => e.type === 'migrated');
export const isTestTicket = (db: PlatformDB, t: TicketLike) =>
  !!t.test || isTestTenant(db, t.tenant_id) || (!isSampleTicket(t) && isTestUser(db.users.find((u) => u.id === t.reporter_id)));
