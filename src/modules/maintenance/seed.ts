import { list } from '@vercel/blob';
import type { DB, MaintTicket, Priority, Timing } from './types';
import { sha, rid } from '@/src/platform/auth';
import { pinHmac } from '@/src/platform/pinauth';
import { fetchLegacy, putFile } from '@/src/platform/store';
import { backfillRoomTokens } from '@/src/platform';

const T = 'sora';
const HOTELS = [{ id: 'h1', name: 'سُرى العليا (مثال)' }, { id: 'h2', name: 'سُرى الكورنيش (مثال)' }];
const LOCS: [string, string, string][] = [['p1', 'h1', 'اللوبي'], ['p2', 'h1', 'غرفة 101'], ['p3', 'h1', 'غرفة 102'], ['p4', 'h1', 'غرفة 201'], ['p5', 'h1', 'المطعم'], ['p6', 'h1', 'المسبح'], ['p7', 'h2', 'اللوبي'], ['p8', 'h2', 'جناح 301'], ['p9', 'h2', 'المواقف']];
const CATS = [
  { id: 'c1', name: 'سباكة', icon: '💧', tech_id: 'u_tech1', issues: { 'تسريب مويه': 'high', 'انسداد مغسلة': 'normal', 'سيفون خربان': 'normal', 'ما فيه مويه حارة': 'high' } },
  { id: 'c2', name: 'كهرباء', icon: '⚡', tech_id: 'u_tech2', issues: { 'لمبة طافية': 'normal', 'فيش ما يشتغل': 'normal', 'انقطاع كهرباء': 'urgent', 'مفتاح خربان': 'normal' } },
  { id: 'c3', name: 'تكييف', icon: '❄️', tech_id: 'u_tech2', issues: { 'المكيف ما يبرد': 'high', 'صوت عالي': 'normal', 'تسريب من المكيف': 'high', 'الريموت ما يشتغل': 'low' } },
  { id: 'c4', name: 'أثاث وأبواب', icon: '🚪', tech_id: 'u_tech3', issues: { 'قفل الباب': 'urgent', 'كرسي مكسور': 'normal', 'دولاب': 'low', 'ستارة': 'low' } },
  { id: 'c5', name: 'أجهزة', icon: '📺', tech_id: null, issues: { 'التلفزيون': 'normal', 'الثلاجة الصغيرة': 'normal', 'الغلاية': 'low', 'السيف': 'high' } },
];
export const DEMO_USERS: [string, string, any, string][] = [
  ['u_rep1', 'سارة (مثال)', 'reporter', 'مشرفة الاستقبال'], ['u_rep2', 'خالد (مثال)', 'reporter', 'مشرف الإشراف الداخلي'],
  ['u_tech1', 'أبو فهد (مثال)', 'tech', 'فني سباكة'], ['u_tech2', 'ماجد (مثال)', 'tech', 'فني كهرباء وتكييف'], ['u_tech3', 'سلمان (مثال)', 'tech', 'فني عام'],
  ['u_admin', 'مدير الصيانة (مثال)', 'admin', 'المسؤول'],
];
// مستخدمين الاختبار: بلاغاتهم معزولة، وتلقرامهم وهمي (dry:) فرسايلهم تنحفظ في السجل وما تطلع
export const QA_USERS: [string, string, any, string, string | null][] = [
  ['u_qa_rep', 'ريم (اختبار)', 'reporter', 'مبلّغة اختبار', null], ['u_qa_tech', 'فهد (اختبار)', 'tech', 'فني اختبار · تلقرام وهمي', 'dry:qa-tech'], ['u_qa_admin', 'مسؤول الاختبار', 'admin', 'مسؤول اختبار', null],
];

// القيم الافتراضية للأوقات (بالدقائق). تنحط في قاعدة البيانات أول مرة، وبعدها كل شي يقرأ من الإعدادات
export const DEFAULT_TIMING: Timing = {
  prio: { urgent: { respond_m: 15, fix_m: 120 }, high: { respond_m: 30, fix_m: 360 }, normal: { respond_m: 120, fix_m: 1440 }, low: { respond_m: 480, fix_m: 4320 } },
  escalation: [{ when: 'respond', after_m: 0, to: 'admin' }, { when: 'fix', after_m: 0, to: 'tech' }, { when: 'fix', after_m: 120, to: 'admin' }],
  remind_m: 1440, autoclose_m: 2880,
};
// ترحيل: لو الحساب ما عنده أوقات محفوظة نحط الافتراضي (مع مدة التذكير والإغلاق القديمة لو موجودة)
// بذرة خريطة الأعطال (التصميم 2.4). لو التصنيف مو موجود أو معطّل، الصف ينحفظ inactive ويروح الاحتياطي وقت الطلب.
export const GUEST_FAULT_SEED: { source_code: string; category_id: string; issue: string }[] = [
  { source_code: 'sv_fault_plumb', category_id: 'c1', issue: 'تسريب مويه' },
  { source_code: 'sv_fault_ac', category_id: 'c3', issue: 'المكيف ما يبرد' },
  { source_code: 'sv_fault_elec', category_id: 'c2', issue: 'أخرى' },
  { source_code: 'sv_fault_furn', category_id: 'c4', issue: 'أخرى' },
  { source_code: 'sv_fault_other', category_id: 'c_general', issue: 'أخرى' },
];

export function ensureGuestBridge(db: DB): boolean {
  let ch = false;
  if (!db.integ_fault_map) db.integ_fault_map = [];
  for (const ten of db.tenants) {
    const T = ten.id;
    const general = db.maint_categories.find((c) => c.id === 'c_general' && c.tenant_id === T);
    if (!general) {
      db.maint_categories.push({ id: 'c_general', tenant_id: T, name: 'عام', icon: '📋', issues: ['أخرى'], prio: { 'أخرى': 'normal' }, tech_id: null, active: true });
      ch = true;
    } else if (!general.active) {
      // ع2: تصنيف نظام — نعيد تفعيله لو انطفى، عشان الاحتياطي ما يتكسر
      general.active = true; ch = true;
    }
    const addUser = (id: string, name: string, test: boolean) => {
      if (db.users.some((u) => u.id === id && u.tenant_id === T)) return;
      db.users.push({ id, tenant_id: T, name, title: 'جسر طلبات النزلاء', role: 'reporter', session_v: 1, tg_chat_id: null, active: true, ...(test ? { test: true } : {}) });
      db.memberships.push({ id: 'm_' + id, tenant_id: T, user_id: id, hotel_id: null, role: 'reporter' });
      ch = true;
    };
    addUser('u_gb_' + T, 'النزلاء (نظام)', false);
    addUser('u_gbt_' + T, 'النزلاء (اختبار)', true);
    for (const s of GUEST_FAULT_SEED) {
      const id = 'fm_guest_' + s.source_code;
      const cat = db.maint_categories.find((c) => c.id === s.category_id && c.tenant_id === T);
      const ok = !!(cat && cat.active && (s.issue === 'أخرى' || cat.issues.includes(s.issue)));
      const cur = db.integ_fault_map.find((r) => r.tenant_id === T && r.id === id);
      if (!cur) {
        db.integ_fault_map.push({ id, tenant_id: T, source: 'guest', source_code: s.source_code, category_id: s.category_id, issue: s.issue, active: ok, updated_at: Date.now() });
        ch = true;
      } else if (cur.active && !ok) {
        cur.active = false; cur.updated_at = Date.now(); ch = true;
      }
    }
  }
  return ch;
}

export function ensureDefaults(db: DB): boolean {
  let ch = backfillRoomTokens(db); // رمز عام لكل غرفة (للـ QR وطلبات النزلاء)
  ch = ensureGuestBridge(db) || ch;
  for (const ten of db.tenants) {
    ten.settings ||= {};
    if (!ten.settings.maint_timing) {
      const tm: Timing = JSON.parse(JSON.stringify(DEFAULT_TIMING));
      if (ten.settings.remind_h) tm.remind_m = Math.round(ten.settings.remind_h * 60); if (ten.settings.autoclose_h) tm.autoclose_m = Math.round(ten.settings.autoclose_h * 60);
      ten.settings.maint_timing = tm; delete ten.settings.remind_h; delete ten.settings.autoclose_h; ch = true;
      const fixIdx = tm.escalation.map((e, i) => (e.when === 'fix' ? i : -1)).filter((i) => i >= 0);
      for (const t of db.maint_tickets) if (t.tenant_id === ten.id && t.escalated && !t.esc_done) t.esc_done = fixIdx;
    }
  }
  return ch;
}

export function seedCatalog(db: DB) {
  // تصحيح الاسم: «سُرى» بدل «سورا» في البيانات المحفوظة من قبل
  const fix = (x: string) => x.replace(/سورا/g, 'سُرى');
  for (const h of db.hotels) h.name = fix(h.name); for (const t of db.tenants) t.name = fix(t.name);
  for (const h of HOTELS) if (!db.hotels.find((x) => x.id === h.id)) db.hotels.push({ ...h, tenant_id: T });
  for (const [id, hotel_id, name] of LOCS) if (!db.locations.find((x) => x.id === id)) db.locations.push({ id, tenant_id: T, hotel_id, name, active: true, public_token: null });
  for (const c of CATS) {
    const row = { id: c.id, tenant_id: T, name: c.name, icon: c.icon, issues: Object.keys(c.issues), prio: c.issues as Record<string, Priority>, tech_id: c.tech_id, active: true };
    const i = db.maint_categories.findIndex((x) => x.id === c.id); if (i >= 0) db.maint_categories[i] = row; else db.maint_categories.push(row);
  }
}
export function ensureUsers(db: DB) {
  const add = (id: string, name: string, role: any, title: string, test: boolean, chat: string | null) => {
    if (db.users.find((u) => u.id === id)) return;
    db.users.push({ id, tenant_id: T, name, title, role, session_v: 1, tg_chat_id: chat, active: true, ...(test ? { test: true } : {}) });
    db.memberships.push({ id: rid('m'), tenant_id: T, user_id: id, hotel_id: null, role });
  };
  for (const [id, n, r, t] of DEMO_USERS) add(id, n, r, t, false, null);
  for (const [id, n, r, t, c] of QA_USERS) add(id, n, r, t, true, c);
  // أول مسؤول: رابط تشغيل لمرة وحدة من متغيرات البيئة، يوقف أول ما يتولد له رابط جديد
  const boot = process.env.SEED_ADMIN_INVITE, pin = process.env.SEED_ADMIN_PIN; const admin = db.users.find((u) => u.id === 'u_admin');
  if (boot && pin && admin && !db.invites.some((i) => i.user_id === admin.id)) {
    admin.pin_hmac = pinHmac(pin); admin.pin_set_at = Date.now(); // الدفعة 10: البصمة بس، ما نكتب pin_hash (scrypt)
    db.invites.push({ id: rid('inv'), tenant_id: T, user_id: admin.id, token_hash: sha('invite', boot), created_at: Date.now(), expires_at: Date.now() + 2 * 864e5, fails: 0 });
  }
}

export function emptyDB(): DB {
  return { v: 0, tenants: [{ id: T, tenant_id: T, name: 'سُرى الفندقية', seq: 1000, settings: { maint_timing: JSON.parse(JSON.stringify(DEFAULT_TIMING)) } }], hotels: [], locations: [], users: [], memberships: [],
    tenant_modules: [{ id: 'tm_maint', tenant_id: T, module: 'maintenance', enabled: true, hotel_id: null }], notifications: [], outbox: [], invites: [], tg_links: [], attachments: [], maint_categories: [], maint_tickets: [], integ_fault_map: [] };
}

// أول تشغيل: ننقل بيانات v1 من الـ Blob العام القديم (قراءة بس، ما نحذف شي)، والصور تنسخ للتخزين الخاص
async function importLegacy(db: DB) {
  const tok = process.env.LEGACY_PUBLIC_BLOB_TOKEN; if (!tok) return 0;
  const r = await list({ prefix: 'sora-db/', limit: 1, token: tok }).catch(() => null); if (!r?.blobs.length) return 0;
  const old = await (await fetch(r.blobs[0].url, { cache: 'no-store' })).json();
  const hotelId = (raw: string) => { const name = String(raw || '').replace(/سورا/g, 'سُرى'); let h = db.hotels.find((x) => x.name === name); if (!h) { h = { id: rid('h'), tenant_id: T, name }; db.hotels.push(h); } return h.id; };
  for (const p of old.places || []) if (!db.locations.find((x) => x.id === p.id)) db.locations.push({ id: p.id, tenant_id: T, hotel_id: hotelId(p.hotel), name: p.name, active: p.active !== false, public_token: null });
  for (const c of old.categories || []) { const ex = db.maint_categories.find((x) => x.id === c.id); if (!ex) db.maint_categories.push({ id: c.id, tenant_id: T, name: c.name, icon: c.icon, issues: c.issues, prio: {}, tech_id: c.tech_id, active: c.active !== false }); }
  for (const u of old.users || []) if (!db.users.find((x) => x.id === u.id) && !/^u_(rep|tech|admin)\d?$/.test(u.id)) { db.users.push({ id: u.id, tenant_id: T, name: u.name, title: u.title, role: u.role, session_v: 1, tg_chat_id: u.tg_chat_id || null, active: u.active !== false }); db.memberships.push({ id: rid('m'), tenant_id: T, user_id: u.id, hotel_id: null, role: u.role }); }
  for (const u of old.users || []) { const x = db.users.find((y) => y.id === u.id); if (x && u.tg_chat_id) x.tg_chat_id = u.tg_chat_id; }
  const copy = async (url: string | null | undefined, kind: string, ref: string, by: string) => {
    if (!url) return null; const data = url.startsWith('data:') ? url : await fetchLegacy(url).catch(() => null); if (!data) return null;
    try { const f = await putFile(T, data); const id = rid('att'); db.attachments.push({ id, tenant_id: T, ref_id: ref, kind, path: f.path, content_type: f.content_type, uploaded_by: by, at: Date.now() }); return id; } catch { return null; }
  };
  let n = 0;
  for (const t of old.tickets || []) {
    if (db.maint_tickets.find((x) => x.id === t.id)) continue;
    const loc = db.locations.find((l) => l.id === t.place_id);
    const nt: MaintTicket = { id: t.id, tenant_id: T, no: t.no, version: 1, hotel_id: loc?.hotel_id || 'h1', location_id: t.place_id, category_id: t.category_id, issue: t.issue, desc: t.desc, photo_id: null, priority: t.priority, status: t.status, reporter_id: t.reporter_id, tech_id: t.tech_id,
      created_at: t.created_at, updated_at: t.updated_at, assigned_at: t.assigned_at, accepted_at: t.accepted_at, started_at: t.started_at, done_at: t.done_at, closed_at: t.closed_at, due_at: t.due_at, escalated: t.escalated,
      invoices: [], hold_reason: t.hold_reason, reopen_count: t.reopen_count || 0, client_id: t.client_id, events: [...(t.events || []), { at: Date.now(), by: 'system', type: 'migrated', note: 'انتقل من v1' }] };
    nt.photo_id = await copy(t.photo, 'report', t.id, t.reporter_id); nt.before_id = await copy(t.before_photo, 'before', t.id, t.tech_id); nt.after_id = await copy(t.after_photo, 'after', t.id, t.tech_id);
    for (const i of t.invoices || []) { const aid = await copy(i.url, 'invoice', t.id, t.tech_id); if (aid) nt.invoices.push({ id: i.id, attachment_id: aid, amount: i.amount ?? null, note: i.note, at: i.at, by: t.tech_id }); }
    db.maint_tickets.push(nt); n++;
  }
  db.tenants[0].seq = Math.max(db.tenants[0].seq, old.seq || 1000, ...db.maint_tickets.map((t) => t.no));
  return n;
}

export async function initDoc(): Promise<DB> {
  const db = emptyDB(); seedCatalog(db);
  const n = await importLegacy(db).catch((e) => { console.warn('[migrate] legacy import failed', e?.message); return 0; });
  ensureUsers(db); (db as any).migrated_from_v1 = n;
  return db;
}
