import type { DB, MaintTicket, Priority, Status, Timing, TimingPatch } from './types';
import { t as tr, td, dur, hasLang, SOURCE } from '@/src/platform/i18n';
import type { User } from '@/src/platform/types';
import { rid } from '@/src/platform/auth';
import { enqueue } from '@/src/platform/outbox';
import { adminChat, isDry } from '@/src/platform/tg';
import { isTestUser, isTestTenant, isTestTicket } from '@/src/platform/guard';

export const PRIOS: Priority[] = ['urgent', 'high', 'normal', 'low'];
export const OPEN: Status[] = ['new', 'assigned', 'in_progress', 'on_hold'];

/* ---------- الأوقات من الإعدادات ---------- */
export const tenantTiming = (db: DB, tenant: string): Timing | null => (db.tenants.find((x) => x.id === tenant)?.settings?.maint_timing as Timing) || null;
const hotelPatch = (db: DB, hotel?: string | null): TimingPatch | null => (db.hotels.find((h) => h.id === hotel)?.settings?.maint_timing as TimingPatch) || null;
const catPatch = (db: DB, cat?: string | null): TimingPatch | null => db.maint_categories.find((c) => c.id === cat)?.timing || null;
// الأوقات الفعلية لبلاغ: التصنيف ← الفندق ← الافتراضي
export function timingFor(db: DB, tenant: string, hotel?: string | null, cat?: string | null): Timing {
  const base = tenantTiming(db, tenant); if (!base) throw new Error('timing not seeded');
  const layers = [hotelPatch(db, hotel), catPatch(db, cat)].filter(Boolean) as TimingPatch[];
  const out: Timing = JSON.parse(JSON.stringify(base));
  for (const L of layers) {
    for (const p of PRIOS) { const x = L.prio?.[p]; if (x?.respond_m) out.prio[p].respond_m = x.respond_m; if (x?.fix_m) out.prio[p].fix_m = x.fix_m; }
    if (L.escalation) out.escalation = L.escalation; if (L.remind_m) out.remind_m = L.remind_m; if (L.autoclose_m) out.autoclose_m = L.autoclose_m;
  }
  return out;
}
export function setDues(db: DB, t: MaintTicket) {
  const tm = timingFor(db, t.tenant_id, t.hotel_id, t.category_id).prio[t.priority];
  t.respond_due = t.created_at + tm.respond_m * 60000; t.due_at = t.created_at + tm.fix_m * 60000;
}

/* ---------- اللغة لكل مستلم ---------- */
const userLang = (db: DB, u?: User | null) => (u?.lang && hasLang(u.lang) ? u.lang : db.tenants.find((x) => x.id === u?.tenant_id)?.settings?.lang || SOURCE);
export const stKey = (t: MaintTicket) => (t.status === 'assigned' && t.accepted_at ? 'st.accepted' : t.status === 'done' ? 'st.done_staff' : 'st.' + t.status);

// تنبيه داخل التطبيق: نخزّن المفتاح والمتغيرات، والواجهة تعرضه بلغة صاحبه
// مين يوصله تنبيه الجرس: نفس سياق حارس تلقرام (testCtx). نشاط اختبار (بلاغ اختبار، أو مبلّغ/منفّذ اختبار أو تجريبي) ما يوصل إلا لحسابات اختبار/تجريبية، أبدًا لحساب حقيقي
// والمستلم لازم يكون من نفس قسم البلاغ (حسابات الاختبار test=true ما تشوف بلاغات القسم الحقيقي والعكس)، وإلا يوصله تنبيه لبلاغ ما يقدر يفتحه
// د21: سياق اختبار ← المستلم لازم حساب اختبار/(مثال) بالتعريف المركزي (isTestUser: العلامة أو الاسم)، بدل مقارنة علامة test المخزّنة (حساب «(مثال)» علامته ممكن تكون فاضية)
// سياق حقيقي ← زي قبل: ما يوصل لحساب علامته اختبار. (هذا جرس داخل التطبيق بس؛ تلقرام له حارسه المستقل dry:)
// د21 ش3 (حكم القائد التقني): شرط «الجهة» واحد للجرس (bellOk) والمسؤولين المستلمين (admins)، بدل منطقين مختلفين:
//   1) يقدر يفتح البلاغ: نفس الـ tenant، ونفس علامة test (نفس فلتر view/ticketAction: !!t.test === !!u.test)، والفندق ضمن عضوياته (seesHotel = hotelScope/inScope)
//   2) سياق اختبار (testCtx) ← حساب اختبار/(مثال) بالتعريف المركزي isTestUser. سياق حقيقي ← مو حساب علامته test (زي قبل)
// النتيجة: ما يوصل جرس لبلاغ ما يقدر صاحبه يفتحه («gone»)، ولا يوصل نشاط اختبار لحساب حقيقي. تلقرام له حارسه المستقل (rcpts/isDry + outbox).
export const rcptOk = (db: DB, t: MaintTicket, r: User | null | undefined, actor?: User | null) =>
  !!r && r.active && r.tenant_id === t.tenant_id && !!r.test === !!t.test && seesHotel(db, r, t.hotel_id) && (testCtx(db, t, actor) ? isTestUser(r) : !r.test);
export const bellOk = (db: DB, t: MaintTicket, uid: string, actor?: User | null) => rcptOk(db, t, db.users.find((u) => u.id === uid), actor);
// م3-1: سقف لكل مستخدم (مو لكل الـ tenant). فوقه الأقدم يتأرشف (مقروء + archived_at) بدل الحذف. التنبيه الأمني sec: غير المقروء ما يتأرشف أبدًا
export const NOTICE_CAP = 200;
export function capNotices(db: Pick<DB, 'notifications'>, tenant: string, uid: string) {
  const live = db.notifications.filter((n) => n.tenant_id === tenant && n.user_id === uid && !n.archived_at && !(String(n.ref_id || '').startsWith('sec:') && !n.read));
  if (live.length <= NOTICE_CAP) return 0;
  const now = Date.now(); const old = live.sort((a, b) => a.at - b.at).slice(0, live.length - NOTICE_CAP);
  for (const n of old) { n.archived_at = now; n.read = true; }
  return old.length;
}
export function notifyIn(db: DB, userIds: (string | null | undefined)[], t: MaintTicket, k: string, v: Record<string, any> = {}, actor?: User | null) {
  const vars = { no: t.no, ...v };
  for (const uid of new Set(userIds.filter(Boolean) as string[])) if (bellOk(db, t, uid, actor)) {
    db.notifications.push({ id: rid('n'), tenant_id: t.tenant_id, user_id: uid, ref_id: t.id, text: tr(SOURCE, k, vars), k, v: vars, at: Date.now(), read: false, test: testCtx(db, t, actor) || isTestTicket(db, t) });
    capNotices(db, t.tenant_id, uid);
  }
}
// م3-2: مسؤول محصور بفنادق معيّنة ما يوصله جرس ولا تلقرام لبلاغ فندق ثاني
// (نفس منطق hotelScope/inScope في api.ts: العضوية الفارغة تمنع الوصول؛ عضوية null الصريحة لكل الفنادق).
export const seesHotel = (db: DB, u: User, hotel?: string | null) => { const ms = (db.memberships || []).filter((m) => m.user_id === u.id && m.tenant_id === u.tenant_id); return ms.some((m) => m.hotel_id === null || m.hotel_id === hotel); };
// المسؤولين المستلمين: بسياق اختبار (testCtx، نفس حارس تلقرام) حسابات الاختبار/التجريبية بس. بسياق حقيقي: غير حسابات الاختبار الصريحة (زي قبل)
export const admins = (db: DB, t: MaintTicket, actor?: User | null) => db.users.filter((u) => u.role === 'admin' && u.active && rcptOk(db, t, u, actor));
const byId = (db: DB, id?: string | null) => db.users.find((u) => u.id === id && u.active) || null;
type Rcpt = { chat: string; lang: string };
const PRIO_E: Record<Priority, string> = { urgent: '🔴', high: '🟠', normal: '🟢', low: '⚪' };
// سياق اختبار: البلاغ اختبار، أو المبلّغ/المنفّذ حساب اختبار أو تجريبي، أو الـ tenant اختبار ← dry: بس (والحارس المركزي في outbox يتأكد مرة ثانية)
export const testCtx = (db: DB, t: MaintTicket, actor?: User | null) => !!t.test || isTestTenant(db, t.tenant_id) || isTestUser(db.users.find((u) => u.id === t.reporter_id)) || isTestUser(actor);
// بلاغات الاختبار ما توصل إلا لحسابات وهمية (dry:)
function rcpts(db: DB, t: MaintTicket, users: (User | null | undefined)[], withAdminChat = false, actor?: User | null): Rcpt[] {
  const out: Rcpt[] = []; const test = testCtx(db, t, actor);
  if (withAdminChat && !test && adminChat()) {
    const owner = db.users.find((u) => u.tg_chat_id === adminChat() && u.role === 'admin' && rcptOk(db, t, u, actor));
    if (owner) out.push({ chat: adminChat(), lang: userLang(db, owner) });
  }
  for (const u of users) if (u?.tg_chat_id && rcptOk(db, t, u, actor)) out.push({ chat: u.tg_chat_id, lang: userLang(db, u) });
  const seen = new Set<string>(); return out.filter((r) => (!test || isDry(r.chat)) && !seen.has(r.chat) && !!seen.add(r.chat));
}
function send(db: DB, t: MaintTicket, key: string, to: Rcpt[], body: (l: string) => string, btn?: (l: string) => { text: string; data: string }[] | undefined, actor?: User | null) {
  const test = testCtx(db, t, actor);
  for (const r of to) enqueue(db, t.tenant_id, key, [r.chat], body(r.lang), btn?.(r.lang), { test });
}
function describe(db: DB, t: MaintTicket, l: string) {
  const loc = db.locations.find((p) => p.id === t.location_id); const h = db.hotels.find((x) => x.id === t.hotel_id); const c = db.maint_categories.find((c) => c.id === t.category_id);
  return { place: `${td(l, h?.name || '')} · ${td(l, loc?.name || '-')}`, cat: c ? `${c.icon} ${td(l, c.name)}` : '-', issue: td(l, t.issue) };
}
const esc = (s: string) => String(s).replace(/[<>&]/g, (x) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[x]!);
// «⏸ ننتظر قطعة» ← الأيقونة تبقى والنص يترجم لو معروف
const rawTr = (l: string, x: string) => { const i = x.indexOf(' '); return i > 0 && i < 4 ? x.slice(0, i + 1) + td(l, x.slice(i + 1)) : td(l, x); };
const accBtn = (t: MaintTicket) => (l: string) => [{ text: tr(l, 'tg.acc'), data: `acc:${t.id}` }];
const okBtn = (t: MaintTicket) => (l: string) => [{ text: tr(l, 'tg.okBtn'), data: `ok:${t.id}` }];

export function qNew(db: DB, t: MaintTicket) {
  const tech = byId(db, t.tech_id);
  const body = (l: string) => { const d = describe(db, t, l); return `${tr(l, 'tg.new', { no: t.no })}\n📍 ${esc(d.place)}\n${esc(d.cat)} · ${esc(d.issue)}\n${PRIO_E[t.priority]} ${tr(l, 'pr.' + t.priority)}\n👷 ${tech ? esc(td(l, tech.name)) : tr(l, 'tg.waitAssign')}${t.desc && t.desc !== t.issue ? '\n📝 ' + esc(t.desc) : ''}`; };
  send(db, t, `new:${t.id}`, rcpts(db, t, admins(db, t), true), body);
  if (tech) send(db, t, `new:${t.id}:tech`, rcpts(db, t, [tech]), body, t.status === 'assigned' ? accBtn(t) : undefined);
}
export function qStatus(db: DB, t: MaintTicket, actor: User | null, extraKey = '', extraRaw = '') {
  const body = (l: string) => { const d = describe(db, t, l); const ex = extraKey ? tr(l, extraKey) : ''; return `${tr(l, 'tg.status', { no: t.no, st: tr(l, stKey(t)) })}\n📍 ${esc(d.place)} · ${esc(d.cat)}${actor ? '\n👤 ' + esc(td(l, actor.name)) : ''}${ex ? '\n' + esc(ex) : ''}${extraRaw ? '\n' + esc(rawTr(l, extraRaw)) : ''}`; };
  // المبلّغ يوصله بس اللي يهمه: «يشتغل عليه» يبان في السجل بدون تنبيه (ملاحظات UX على الخريطة، نقطة 8)
  const quiet = t.status === 'in_progress' && ['started', 'resumed', 'assigned'].includes(t.events[t.events.length - 1]?.type);
  const rep = quiet || (actor && actor.id === t.reporter_id) ? null : byId(db, t.reporter_id);
  const tech = actor && actor.id === t.tech_id ? null : byId(db, t.tech_id);
  const key = `st:${t.id}:${t.version}`;
  // «خلص»: المبلّغ يأكّد بضغطة من تلقرام [✅ إيه انحل] (سقف التأكيد ضغطة، قرار 16)
  if (t.status === 'done') {
    if (rep) send(db, t, key + ':rep', rcpts(db, t, [rep], false, actor), body, okBtn(t), actor);
    send(db, t, key, rcpts(db, t, [tech], false, actor).filter((r) => !rep?.tg_chat_id || r.chat !== rep.tg_chat_id), body, undefined, actor);
    return;
  }
  send(db, t, key, rcpts(db, t, [rep, tech], false, actor), body, t.status === 'assigned' && !t.accepted_at ? accBtn(t) : undefined, actor);
}

// التدبير الدوري (cron أو tick): مراحل التصعيد، التذكير، الإغلاق التلقائي. كله من الإعدادات
export function housekeeping(db: DB): boolean {
  const now = Date.now(); let ch = false;
  for (const t of db.maint_tickets) {
    if (!tenantTiming(db, t.tenant_id)) continue;
    const tm = timingFor(db, t.tenant_id, t.hotel_id, t.category_id);
    if (OPEN.includes(t.status)) {
      const done = new Set(t.esc_done || []);
      tm.escalation.forEach((st, i) => {
        if (done.has(i)) return;
        if (st.when === 'respond' && (t.accepted_at || !t.respond_due)) return;
        const base = st.when === 'respond' ? t.respond_due! : t.due_at; if (now < base + st.after_m * 60000) return;
        done.add(i); t.esc_done = [...done]; t.escalated = true; t.version++; ch = true;
        t.events.push({ at: now, by: 'system', type: 'escalated', note: st.when === 'respond' ? 'ما أحد استلمه' : 'تجاوز الوقت المحدد' });
        const who = st.to === 'admin' ? admins(db, t) : st.to === 'tech' ? [byId(db, t.tech_id)] : [byId(db, st.to)];
        notifyIn(db, who.map((u) => u?.id), t, 'n.late');
        send(db, t, `esc:${t.id}:${i}`, rcpts(db, t, who, st.to === 'admin'), (l) => { const d = describe(db, t, l); return `${tr(l, 'tg.esc', { no: t.no })}\n${tr(l, st.when === 'respond' ? 'tg.escNotAcc' : 'tg.escNotFix')}\n📍 ${esc(d.place)} · ${esc(d.cat)}\n${tr(l, stKey(t))} · ${PRIO_E[t.priority]} ${tr(l, 'pr.' + t.priority)}`; });
      });
    }
    if (t.status === 'done' && t.done_at) {
      if (!t.remind_sent && now - t.done_at > tm.remind_m * 60000) {
        t.remind_sent = true; ch = true; notifyIn(db, [t.reporter_id], t, 'n.remind');
        send(db, t, `remind:${t.id}:${t.done_at}`, rcpts(db, t, [byId(db, t.reporter_id)]), (l) => tr(l, 'tg.remind', { no: t.no, t: dur(l, tm.remind_m) }), okBtn(t));
      }
      if (now - t.done_at > tm.autoclose_m * 60000) {
        t.status = 'closed'; t.closed_at = now; t.close_reason = 'إغلاق تلقائي: ما انأكّد'; t.version++; ch = true; t.events.push({ at: now, by: 'system', type: 'autoclosed' }); qStatus(db, t, null, 'tg.autoclose');
      }
    }
  }
  return ch;
}

export function stats(db: DB, ts: MaintTicket[], test: boolean, tenant: string) {
  const now = Date.now(); const by: Record<string, number> = {}; for (const s of ['new', 'assigned', 'in_progress', 'on_hold', 'done', 'closed', 'cancelled']) by[s] = 0; ts.forEach((t) => by[t.status]++);
  const fixed = ts.filter((t) => t.done_at); const acc = ts.filter((t) => t.accepted_at);
  const avg = (arr: MaintTicket[], f: (t: MaintTicket) => number) => (arr.length ? Math.round(arr.reduce((a, t) => a + f(t), 0) / arr.length / 60000) : 0);
  return {
    total: ts.length, by, notAccepted: ts.filter((t) => t.status === 'assigned' && !t.accepted_at).length,
    avgFixMin: avg(fixed, (t) => t.done_at! - t.created_at), avgAcceptMin: avg(acc, (t) => t.accepted_at! - t.created_at),
    overdue: ts.filter((t) => OPEN.includes(t.status) && now > t.due_at).length,
    cost: ts.reduce((a, t) => a + t.invoices.reduce((b, i) => b + (i.amount || 0), 0), 0),
    techs: db.users.filter((u) => u.role === 'tech' && u.tenant_id === tenant && !!u.test === test).map((u) => { const m = ts.filter((t) => t.tech_id === u.id); const d = m.filter((t) => t.done_at); return { id: u.id, name: u.name, total: m.length, done: d.length, open: m.filter((t) => OPEN.includes(t.status)).length, avgMin: avg(d, (t) => t.done_at! - t.created_at) }; }),
    topPlaces: Object.entries(ts.reduce((a: Record<string, number>, t) => ((a[t.location_id] = (a[t.location_id] || 0) + 1), a), {})).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, n]) => ({ id, n })),
  };
}
