import { list } from '@vercel/blob';
import type { DB, Timing, TimingPatch } from './types';
import { PRIOS, OPEN, setDues } from './logic';
import { ApiError } from './api';
import { isTestTicket, isTestUser } from '@/src/platform/guard';

const MIN = 5, MAX = 60 * 24 * 30; // من ٥ دقايق لين ٣٠ يوم
const okM = (x: any) => Number.isInteger(x) && x >= MIN && x <= MAX;
const okStageM = (x: any) => Number.isInteger(x) && x >= 0 && x <= MAX;

// base=true: لازم كل القيم. غيره: جزئي (اللي ما ينكتب يورث)
export function validTiming(t: any, base: boolean): true | string {
  if (t === null && !base) return true;
  if (!t || typeof t !== 'object') return 'القيم غير صحيحة';
  for (const p of PRIOS) {
    const x = t.prio?.[p];
    if (base && !(x && okM(x.respond_m) && okM(x.fix_m))) return 'القيم غير صحيحة';
    if (x?.respond_m != null && !okM(x.respond_m)) return 'القيم غير صحيحة';
    if (x?.fix_m != null && !okM(x.fix_m)) return 'القيم غير صحيحة';
    if (x?.respond_m && x?.fix_m && x.respond_m > x.fix_m) return 'وقت الاستلام لازم يكون أقل من وقت الإصلاح';
  }
  if (base || t.escalation != null) {
    if (!Array.isArray(t.escalation) || t.escalation.length > 6) return 'القيم غير صحيحة';
    for (const e of t.escalation) if (!e || !['respond', 'fix'].includes(e.when) || !okStageM(e.after_m) || typeof e.to !== 'string' || !e.to) return 'القيم غير صحيحة';
  }
  for (const k of ['remind_m', 'autoclose_m']) if ((base || t[k] != null) && !okM(t[k])) return 'القيم غير صحيحة';
  const rm = t.remind_m, ac = t.autoclose_m; if (rm && ac && ac <= rm) return 'الإغلاق التلقائي لازم يكون بعد التذكير';
  return true;
}
const clean = (t: any): TimingPatch => {
  const o: any = {};
  const prio: any = {}; for (const p of PRIOS) { const x = t.prio?.[p]; if (x && (x.respond_m || x.fix_m)) prio[p] = { ...(x.respond_m ? { respond_m: x.respond_m } : {}), ...(x.fix_m ? { fix_m: x.fix_m } : {}) }; }
  if (Object.keys(prio).length) o.prio = prio;
  if (Array.isArray(t.escalation)) o.escalation = t.escalation.map((e: any) => ({ when: e.when, after_m: e.after_m, to: e.to }));
  if (t.remind_m) o.remind_m = t.remind_m; if (t.autoclose_m) o.autoclose_m = t.autoclose_m;
  return o;
};
// بعد أي تغيير بالأوقات: البلاغات المفتوحة (اللي ما رجعت) تنحسب مواعيدها من جديد من لحظة البلاغ، فالفحص الكسول والكرون يقرون القيم الجديدة على طول
export function setTiming(db: DB, T: string, scope: string, id: string, t: any) {
  setTimingRaw(db, T, scope, id, t);
  for (const tk of db.maint_tickets) if (tk.tenant_id === T && OPEN.includes(tk.status) && !tk.reopen_count) setDues(db, tk);
}
function setTimingRaw(db: DB, T: string, scope: string, id: string, t: any) {
  for (const e of t?.escalation || []) if (!['admin', 'tech'].includes(e.to) && !db.users.some((u) => u.id === e.to && u.tenant_id === T)) throw new ApiError('المستخدم غير موجود', 404);
  if (scope === 'base') { const ten = db.tenants.find((x) => x.id === T)!; ten.settings = { ...(ten.settings || {}), maint_timing: clean(t) as Timing }; return; }
  if (scope === 'hotel') { const h = db.hotels.find((x) => x.id === id && x.tenant_id === T); if (!h) throw new ApiError('غير موجود', 404); h.settings = { ...(h.settings || {}), maint_timing: t ? clean(t) : null }; return; }
  if (scope === 'cat') { const c = db.maint_categories.find((x) => x.id === id && x.tenant_id === T); if (!c) throw new ApiError('غير موجود', 404); c.timing = t ? clean(t) : null; return; }
  throw new ApiError('القيم غير صحيحة');
}

// قائمة ملفات الـ Blob للتنظيف (قراءة فقط، بدون روابط، ما نحذف شي)
export async function blobInventory(db: DB, T: string) {
  const out: any = { note: 'قراءة فقط. ما انحذف شي.', legacy_public: null, private: null };
  const used = new Set(db.attachments.filter((a) => a.tenant_id === T).map((a) => a.path));
  const all = async (token: string, prefix?: string) => { const r: any[] = []; let cursor: string | undefined; do { const p: any = await list({ token, prefix, cursor, limit: 1000 }); r.push(...p.blobs); cursor = p.hasMore ? p.cursor : undefined; } while (cursor && r.length < 20000); return r; };
  const row = (b: any) => ({ path: b.pathname, size: b.size, at: b.uploadedAt });
  const lt = process.env.LEGACY_PUBLIC_BLOB_TOKEN;
  if (lt) { try { const b = await all(lt); out.legacy_public = { count: b.length, bytes: b.reduce((s, x) => s + x.size, 0), files: b.map(row) }; } catch (e: any) { out.legacy_public = { error: String(e?.message || e).slice(0, 120) }; } }
  const pt = process.env.BLOB_READ_WRITE_TOKEN;
  if (pt) {
    try {
      const b = await all(pt);
      const doc = b.filter((x) => x.pathname === 'sora/db.json'), files = b.filter((x) => x.pathname.startsWith('sora/files/'));
      const orphan = files.filter((x) => !used.has(x.pathname)), other = b.filter((x) => x.pathname !== 'sora/db.json' && !x.pathname.startsWith('sora/files/'));
      out.private = { count: b.length, in_use: files.length - orphan.length, old_doc: doc.map(row), orphan_files: orphan.map(row), other: other.map(row) };
    } catch (e: any) { out.private = { error: String(e?.message || e).slice(0, 120) }; }
  }
  return out;
}

// تنظيف الجرس (الدفعة 7): ما نحذف شي. (1) علامة الاختبار تنحفظ على التنبيه نفسه للصفوف القديمة (backfill)،
// (2) تنبيهات بلاغات الاختبار عند الحسابات الحقيقية تنعلّم «مقروء + مخفي». dry (apply=false) يرجّع الصفوف قبل التغيير للنسخة الاحتياطية بس
export function noticesCleanup(db: DB, T: string, by: string, apply: boolean) {
  const tickets = new Map(db.maint_tickets.filter((t) => t.tenant_id === T).map((t) => [t.id, t]));
  const users = new Map(db.users.filter((u) => u.tenant_id === T).map((u) => [u.id, u]));
  const before: any[] = []; const changes: any[] = []; const now = Date.now();
  for (const n of db.notifications.filter((x) => x.tenant_id === T)) {
    const tk = tickets.get(n.ref_id); const u = users.get(n.user_id); if (!u) continue;
    const isTest = !!tk && isTestTicket(db, tk); const cross = !!tk && !!tk.test !== !!u.test;
    const setTest = !!tk && n.test === undefined; const real = !u.test && !isTestUser(u);
    const hide = real && !n.hidden && (isTest || cross || !!n.test);
    if (!setTest && !hide) continue;
    before.push(JSON.parse(JSON.stringify(n)));
    changes.push({ id: n.id, user_id: n.user_id, ref_id: n.ref_id, no: tk?.no ?? null, set_test: setTest ? isTest : undefined, hide: hide || undefined });
    if (apply) { if (setTest) n.test = isTest; if (hide) { n.read = true; n.hidden = true; n.hidden_at = now; n.hidden_by = by; } }
  }
  return { apply, before, changes, counts: { rows: changes.length, set_test: changes.filter((c) => c.set_test !== undefined).length, hidden: changes.filter((c) => c.hide).length } };
}
