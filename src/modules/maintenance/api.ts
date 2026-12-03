import type { DB, MaintTicket, Priority } from './types';
import { createHash } from 'node:crypto';
import { pinScheme, hasPin } from '@/src/platform/pinauth';
import { MODULE } from './types';
import type { User, Attachment } from '@/src/platform/types';
import { rid } from '@/src/platform/auth';
import { PRIOS, OPEN, admins, notifyIn, qNew, qStatus, stats, setDues, timingFor } from './logic';
import { t as tr, hasLang, SOURCE } from '@/src/platform/i18n';
import { isTestTicket, isTestUser } from '@/src/platform/guard';

export class ApiError extends Error { constructor(m: string, public status = 400) { super(m); } }
const need = (ok: any, m = 'غير مسموح', s = 403) => { if (!ok) throw new ApiError(m, s); };

export const moduleOn = (db: DB, tenant: string, hotel?: string | null) => db.tenant_modules.some((m) => m.tenant_id === tenant && m.module === MODULE && m.enabled && (!m.hotel_id || !hotel || m.hotel_id === hotel));
// الفنادق المسموحة للمستخدم من العضويات (null = كل الفنادق)
export function hotelScope(db: DB, u: User): Set<string> | null {
  const ms = db.memberships.filter((m) => m.user_id === u.id && m.tenant_id === u.tenant_id);
  if (ms.some((m) => m.hotel_id === null)) return null;
  return new Set(ms.map((m) => m.hotel_id!));
}
const inScope = (sc: Set<string> | null, hotel: string) => !sc || sc.has(hotel);
const fileUrl = (id?: string | null) => (id ? `/api/files/${id}` : null);

// An upload belongs to its linked ticket after submission. Moving an employee
// to another hotel must also revoke access to files they uploaded previously.
export function canReadAttachment(db: DB, user: User, attachment: Attachment): boolean {
  if (attachment.tenant_id !== user.tenant_id) return false;
  if (!attachment.ref_id) return attachment.uploaded_by === user.id;
  return view(db, user).tickets.some(ticket => ticket.id === attachment.ref_id);
}

// الدفعة 13 (C): مين يشوف مين بقائمة المستخدمين
//   - الجهة: حساب الاختبار/التجريبي يشوف حسابات الاختبار بس، والحقيقي يشوف الحقيقيين بس (isTestUser على الطرفين)
//   - المسؤول العام: الكل بجهته، مع التفاصيل (تلقرام موصول؟ اللغة، الرمز، الفنادق)
//   - غيره (مسؤول فندق، مبلّغ، فني): نفسه، وموظفين فنادقه (عشان الإسناد)، واللي بالبلاغات اللي يشوفها. اسم ودور بس، بدون أي حقل حساس
function people(db: DB, u: User, sc: Set<string> | null, seen: MaintTicket[]): User[] {
  const side = isTestUser(u);
  const base = db.users.filter((x) => x.tenant_id === u.tenant_id && isTestUser(x) === side);
  if (u.role === 'admin' && !sc) return base;
  const refs = new Set<string>([u.id]); for (const t of seen) { if (t.reporter_id) refs.add(t.reporter_id); if (t.tech_id) refs.add(t.tech_id); }
  return base.filter((x) => { if (refs.has(x.id)) return true; if (!sc) return false; const xs = hotelScope(db, x); if (!xs) return u.role === 'admin' && x.role === 'tech'; /* فني لكل الفنادق: يحتاجه مسؤول الفندق للإسناد */ return [...xs].some((h) => sc.has(h)); });
}
export function view(db: DB, u: User) {
  const T = u.tenant_id; const test = !!u.test; const sc = hotelScope(db, u); const full = u.role === 'admin' && !sc;
  const all = db.maint_tickets.filter((t) => t.tenant_id === T && !!t.test === test && inScope(sc, t.hotel_id));
  let mine = all;
  if (u.role === 'reporter') mine = all.filter((t) => t.reporter_id === u.id);
  if (u.role === 'tech') mine = all.filter((t) => t.tech_id === u.id);
  const name = (id?: string | null) => db.users.find((x) => x.id === id)?.name || null;
  const shape = (t: MaintTicket) => ({
    ...t, place_id: t.location_id, ...(u.role === 'admin' && isTestTicket(db, t) ? { test_ticket: true } : {}), photo: fileUrl(t.photo_id), before_photo: fileUrl(t.before_id), after_photo: fileUrl(t.after_id),
    // المبلّغ ما يشوف مبالغ الفواتير
    invoices: t.invoices.map((i) => ({ id: i.id, url: fileUrl(i.attachment_id), at: i.at, ...(u.role === 'reporter' ? {} : { amount: i.amount, note: i.note }) })),
  });
  const closedIds = new Set(all.filter((t) => !OPEN.includes(t.status) && t.status !== 'done').map((t) => t.id));
  // حساب حقيقي ما يشوف بالجرس أي تنبيه لبلاغ اختبار (حتى لو انحفظ قبل الإصلاح)
  const testIds = new Set(db.maint_tickets.filter((t) => t.tenant_id === u.tenant_id && isTestTicket(db, t)).map((t) => t.id));
  const hotels = db.hotels.filter((h) => h.tenant_id === T && inScope(sc, h.id));
  const tkAll = new Set(db.maint_tickets.filter((t) => t.tenant_id === T).map((t) => t.id)); const seenIds = new Set(all.map((t) => t.id));
  const noticeVisible = (n: any) => { if (tkAll.has(n.ref_id)) return seenIds.has(n.ref_id); const nt = !!n.test || testIds.has(n.ref_id); return isTestUser(u) ? nt : !nt; };
  return {
    me: { id: u.id, tenant_id: T, name: u.name, role: u.role, title: u.title, tg: !!u.tg_chat_id, lang: u.lang || null, lang_ok: !!u.lang_ok || !!u.lang /* اختار لغته، أو المسؤول حددها له ← ما نسأله */, ...(test ? { test: true } : {}) },
    tenant: { id: T, name: db.tenants.find((t) => t.id === T)?.name, settings: db.tenants.find((t) => t.id === T)?.settings },
    hotels,
    places: db.locations.filter((l) => l.tenant_id === T && inScope(sc, l.hotel_id)).map((l) => ({ id: l.id, hotel_id: l.hotel_id, hotel: hotels.find((h) => h.id === l.hotel_id)?.name || '', name: l.name, active: l.active })),
    categories: db.maint_categories.filter((c) => c.tenant_id === T),
    users: people(db, u, sc, mine).map((x) => ({ id: x.id, name: x.name, role: x.role, title: x.title, active: x.active, ...(full ? { tg: !!x.tg_chat_id, lang: x.lang || null } : {}),
      ...(full ? { invited: hasPin(x), pin: pinScheme(x), joined: !!x.last_login_at || db.invites.some((i) => i.user_id === x.id && !!i.used_at), hotels: db.memberships.filter((m) => m.user_id === x.id).map((m) => m.hotel_id) } : {}) })),
    tickets: mine.sort((a, b) => b.updated_at - a.updated_at).map(shape),
    // للتنبيه عن التكرار: البلاغات المفتوحة في كل الأماكن (بدون تفاصيل حساسة)
    open: all.filter((t) => OPEN.includes(t.status)).map((t) => ({ id: t.id, no: t.no, place_id: t.location_id, category_id: t.category_id, issue: t.issue, status: t.status, accepted: !!t.accepted_at, tech: name(t.tech_id) })),
    // test: تنبيه لبلاغ اختبار (العلامة على التنبيه نفسه، أو البلاغ اختبار). gone: البلاغ ما عاد موجود عند هالمستخدم. المخفي (hidden) ما يطلع أبدًا
    // د17 (UX v10-1): الجرس بنفس عزل قائمة البلاغات. تنبيه بلاغ موجود يطلع بس لو البلاغ نفسه ضمن `all` (نفس الجهة اختبار/حقيقي + فنادق المستخدم).
    //   بلاغ انحذف: يطلع بس لو التنبيه من نفس الجهة. وتنبيه مو لبلاغ (أمني …): الاختبار يشوف تنبيهات الاختبار بس، والحقيقي ما يشوف تنبيهات الاختبار
    notices: db.notifications.filter((n) => n.user_id === u.id && n.tenant_id === T && !n.hidden && !n.archived_at && !closedIds.has(n.ref_id) && noticeVisible(n)).sort((a, b) => b.at - a.at).slice(0, 40)
      .map((n) => ({ ...n, ticket_id: n.ref_id, test: !!n.test || testIds.has(n.ref_id), gone: /^t_/.test(n.ref_id) && !all.some((t) => t.id === n.ref_id) })),
    stats: u.role === 'admin' ? stats(db, all, test, T) : null,
    // نفس الإحصاءات بدون بلاغات الاختبار (فلتر التقارير)
    statsReal: u.role === 'admin' ? stats(db, all.filter((t) => !isTestTicket(db, t)), test, T) : null,
    // الأوقات لكل الأدوار (المبلّغ يشوف «خلال …» حسب الإعدادات). ما فيها شي حساس
    timing: { base: db.tenants.find((t) => t.id === T)?.settings?.maint_timing || null, hotels: Object.fromEntries(hotels.map((h) => [h.id, h.settings?.maint_timing || null])), cats: Object.fromEntries(db.maint_categories.filter((c) => c.tenant_id === T).map((c) => [c.id, c.timing || null])) },
    now: Date.now(),
  };
}

// د21 (v14-1): المبلّغ يقدر يلغي بلاغه بس وهو «جديد» أو انسند وما استلمه الفني ولا صوّر «قبل» (ما بدأ أحد عليه)
export const repCanWithdraw = (t: Pick<MaintTicket, 'status' | 'accepted_at' | 'before_id'>) => (t.status === 'new' || (t.status === 'assigned' && !t.accepted_at)) && !t.before_id;
export function createTicket(db: DB, u: User, b: any): MaintTicket {
  const T = u.tenant_id; const sc = hotelScope(db, u);
  const loc = db.locations.find((p) => p.id === b.place_id && p.tenant_id === T && p.active); need(loc, 'اختر المكان', 400);
  need(inScope(sc, loc!.hotel_id) && moduleOn(db, T, loc!.hotel_id), 'غير مسموح');
  const cat = db.maint_categories.find((c) => c.id === b.category_id && c.tenant_id === T && c.active); need(cat, 'اختر التصنيف', 400);
  if (b.client_id) { const dup = db.maint_tickets.find((t) => t.tenant_id === T && t.client_id === String(b.client_id)); if (dup) return dup; }
  const pr: Priority = PRIOS.includes(b.priority) ? b.priority : cat!.prio?.[b.issue] || 'normal';
  const now = Date.now();
  // د19 (#1061): السبب: سطر قديم (الدفعة 13) كان يبدّل فني أي بلاغ من حساب اختبار بأول فني اختبار بالقائمة (فهد (اختبار)) ويتجاهل فني التصنيف.
  //  الحين: جلسة «(مثال)» ← فني التصنيف بس لو هو «(مثال)» ونشط، وإلا البلاغ يبقى بدون إسناد (ما يروح لـ«(اختبار)» ولا لحساب حقيقي أبدًا).
  //  جلسة اختبار ثانية ← فني التصنيف لو اختبار ومو «(مثال)»، وإلا أول فني اختبار مو «(مثال)». الحساب الحقيقي: فني التصنيف الحقيقي (ما تغيّر).
  const tst = isTestUser(u); const mithal = (x?: { name?: string } | null) => /\(مثال\)/.test(x?.name || '');
  const okTech = (id?: string | null) => db.users.find((x) => x.id === id && x.tenant_id === T && x.role === 'tech' && x.active && isTestUser(x) === tst && inScope(hotelScope(db, x), loc!.hotel_id));
  const ct = okTech(cat!.tech_id);
  const tech: string | null = !tst ? ct?.id || null
    : mithal(u) ? (ct && mithal(ct) ? ct.id : null)
    : (ct && !mithal(ct) ? ct.id : db.users.find((x) => isTestUser(x) && !mithal(x) && x.role === 'tech' && x.active && x.tenant_id === T && inScope(hotelScope(db, x), loc!.hotel_id))?.id || null);
  const other = String(b.issue || '') === 'أخرى';
  const desc = String(b.desc || '').trim().slice(0, 600);
  need(!other || desc || b.photo_id, 'اكتب وش المشكلة', 400);
  const ten = db.tenants.find((x) => x.id === T)!; ten.seq += 1;
  const t: MaintTicket = {
    id: rid('t'), tenant_id: T, no: ten.seq, version: 1, hotel_id: loc!.hotel_id, location_id: loc!.id, category_id: cat!.id,
    issue: other ? (desc ? desc.split('\n')[0].slice(0, 60) : 'أخرى') : String(b.issue || 'أخرى').slice(0, 80), desc: other ? undefined : desc || undefined,
    photo_id: attachmentFor(db, u, b.photo_id), priority: pr, status: tech ? 'assigned' : 'new', reporter_id: u.id, tech_id: tech,
    created_at: now, updated_at: now, assigned_at: tech ? now : undefined, due_at: 0, invoices: [], reopen_count: 0,
    events: [{ at: now, by: u.id, type: 'created' }, ...(tech ? [{ at: now, by: 'system', type: 'assigned', note: 'إسناد تلقائي حسب التصنيف' }] : [])],
    ...(u.test ? { test: true } : {}), ...(b.client_id ? { client_id: String(b.client_id).slice(0, 40) } : {}),
  };
  if (other && desc.length > 60) t.desc = desc;
  setDues(db, t); db.maint_tickets.push(t); linkAttachment(db, t.photo_id, t.id);
  // د22 (تجربة v15): الفني المسند تلقائيًا يوصله «انسند لك بلاغ #…: …» (n.assigned) بدل «بلاغ جديد». تنبيه واحد له، والمسؤولين «بلاغ جديد» زي قبل
  if (tech) notifyIn(db, [tech], t, 'n.assigned', { cat: cat!.name, issue: t.issue }, u);
  notifyIn(db, admins(db, t, u).map((x) => x.id).filter((x) => x !== tech), t, 'n.new', { cat: cat!.name, issue: t.issue }, u);
  qNew(db, t);
  return t;
}
// المرفق لازم يكون مرفوع من الخادم لنفس الـ tenant ومن نفس المستخدم، وما ينقبل رابط من العميل
function attachmentFor(db: DB, u: User, id?: string | null) {
  if (!id) return null; const a = db.attachments.find((x) => x.id === id && x.tenant_id === u.tenant_id && x.uploaded_by === u.id && !x.ref_id);
  need(a, 'الصورة غير صالحة، ارفعها من جديد', 400); return a!.id;
}
const linkAttachment = (db: DB, id: string | null | undefined, ref: string) => { const a = db.attachments.find((x) => x.id === id); if (a) a.ref_id = ref; };

export function act(db: DB, u: User, ticketId: string, b: any): { t: MaintTicket; changed: boolean } {
  const T = u.tenant_id; const sc = hotelScope(db, u);
  const t = db.maint_tickets.find((x) => x.id === ticketId && x.tenant_id === T && !!x.test === !!u.test && inScope(sc, x.hotel_id)); need(t, 'البلاغ غير موجود', 404);
  const clientActionId = b.client_action_id;
  let actionHash: string | undefined;
  if (clientActionId !== undefined) {
    need(typeof clientActionId === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(clientActionId), 'مفتاح الإجراء غير صالح', 400);
    const fields = ['action', 'tech_id', 'before_id', 'after_id', 'attachment_id', 'amount', 'note', 'reason', 'priority'];
    actionHash = createHash('sha256').update(JSON.stringify(fields.map(field => [field, b[field] ?? null]))).digest('hex');
    const previous = t!.events.find(event => event.client_action_id === clientActionId);
    if (previous) {
      need(previous.by === u.id && previous.client_action_hash === actionHash, 'استُخدم مفتاح الإجراء لطلب مختلف', 409);
      return { t: t!, changed: false };
    }
  }
  if (b.version === undefined || b.version === null || b.version === '') throw new ApiError('حدّث الصفحة وجرّب', 428); // النسخة إلزامية
  if (+b.version !== t!.version) throw new ApiError('البلاغ تغيّر، حدّث الصفحة', 409);
  const a = String(b.action || ''); const now = Date.now();
  const isAdmin = u.role === 'admin', isTech = u.role === 'tech' && t!.tech_id === u.id, isRep = t!.reporter_id === u.id;
  const prev = t!.status; let extra = ''; const tk = t!;
  const reason = (x: any, max = 200) => String(x || '').trim().slice(0, max);
  switch (a) {
    case 'assign': {
      need(isAdmin && OPEN.includes(tk.status));
      const tech = db.users.find((x) => x.id === b.tech_id && x.role === 'tech' && x.tenant_id === T && x.active && !!x.test === !!u.test && inScope(hotelScope(db, x), tk.hotel_id)); need(tech, 'اختر فني ضمن فنادق البلاغ', 400);
      need(inScope(hotelScope(db, tech!), tk.hotel_id), 'الفني غير مخوّل لهذا الفندق', 403);
      tk.tech_id = tech!.id; tk.assigned_at = now; tk.accepted_at = undefined; if (['new', 'assigned'].includes(tk.status)) tk.status = 'assigned';
      tk.events.push({ at: now, by: u.id, type: 'assigned', note: tech!.name }); extra = `👷 ${tech!.name}`; notifyIn(db, [tech!.id], tk, 'n.assigned', { cat: db.maint_categories.find((c) => c.id === tk.category_id)?.name || '', issue: tk.issue }, u); break;
    }
    case 'accept': need(isTech && tk.status === 'assigned' && !tk.accepted_at); tk.accepted_at = now; tk.events.push({ at: now, by: u.id, type: 'accepted' }); break;
    case 'start': need(isTech && ['assigned', 'on_hold'].includes(tk.status));
      if (b.before_id) { tk.before_id = attachmentFor(db, u, b.before_id); linkAttachment(db, tk.before_id, tk.id); }
      need(tk.before_id, 'صورة «قبل» إلزامية', 400); tk.accepted_at ||= now; tk.started_at ||= now; tk.status = 'in_progress'; tk.events.push({ at: now, by: u.id, type: 'started' }); break;
    case 'hold': need((isTech || isAdmin) && tk.status === 'in_progress'); tk.status = 'on_hold'; tk.hold_reason = reason(b.reason); tk.events.push({ at: now, by: u.id, type: 'hold', note: tk.hold_reason }); extra = tk.hold_reason ? '⏸ ' + tk.hold_reason : ''; break;
    case 'resume': need((isTech || isAdmin) && tk.status === 'on_hold'); tk.status = 'in_progress'; tk.events.push({ at: now, by: u.id, type: 'resumed' }); break;
    case 'invoice': {
      need((isTech || isAdmin) && OPEN.concat('done').includes(tk.status)); const aid = attachmentFor(db, u, b.attachment_id); need(aid, 'صوّر الفاتورة', 400);
      const amt = b.amount === '' || b.amount == null ? null : Math.round(+b.amount * 100) / 100; need(amt === null || (amt > 0 && amt < 1e7), 'المبلغ غير صحيح', 400);
      tk.invoices.push({ id: rid('i'), attachment_id: aid!, amount: amt, note: reason(b.note, 120), at: now, by: u.id }); linkAttachment(db, aid, tk.id); tk.events.push({ at: now, by: u.id, type: 'invoice', note: amt === null ? '' : String(amt) }); break;
    }
    case 'done': need((isTech || isAdmin) && ['in_progress', 'on_hold'].includes(tk.status)); need(tk.before_id, 'صورة «قبل» ناقصة', 400);
      if (b.after_id) { tk.after_id = attachmentFor(db, u, b.after_id); linkAttachment(db, tk.after_id, tk.id); }
      need(tk.after_id, 'صورة «بعد» إلزامية', 400); tk.status = 'done'; tk.done_at = now; tk.remind_sent = false; tk.events.push({ at: now, by: u.id, type: 'done' }); notifyIn(db, [tk.reporter_id], tk, 'n.done', {}, u); break;
    case 'confirm': need((isRep || isAdmin) && tk.status === 'done'); tk.status = 'closed'; tk.closed_at = now; tk.events.push({ at: now, by: u.id, type: 'closed' }); notifyIn(db, [tk.tech_id], tk, 'n.closed', {}, u); break;
    case 'reopen': need((isRep || isAdmin) && tk.status === 'done'); tk.status = 'in_progress'; tk.reopen_count++; tk.done_at = undefined; tk.after_id = null; tk.escalated = false; tk.esc_done = []; tk.due_at = Math.max(tk.due_at, now + timingFor(db, T, tk.hotel_id, tk.category_id).prio[tk.priority].fix_m * 60000);
      tk.reopen_reason = reason(b.note) || 'ما انحل'; tk.events.push({ at: now, by: u.id, type: 'reopened', note: tk.reopen_reason }); extra = '↩️ ' + tk.reopen_reason; notifyIn(db, [tk.tech_id], tk, 'n.reopen', { r: tk.reopen_reason }, u); notifyIn(db, admins(db, tk, u).map((x) => x.id).filter((x) => x !== u.id && x !== tk.tech_id), tk, 'n.reopenA', { r: tk.reopen_reason }, u); break;
    case 'close_for': need(isAdmin && (OPEN.includes(tk.status) || tk.status === 'done')); need(reason(b.reason), 'اكتب السبب', 400); tk.status = 'closed'; tk.closed_at = now; tk.close_reason = reason(b.reason); tk.events.push({ at: now, by: u.id, type: 'closed_for', note: tk.close_reason }); extra = '🔒 ' + tk.close_reason; break;
    // د21 (v14-1): المبلّغ يسحب بلاغه قبل ما يبدأ الفني (المسؤول زي قبل)
    case 'cancel': need((isAdmin && (OPEN.includes(tk.status) || tk.status === 'done')) || (isRep && repCanWithdraw(tk))); need(reason(b.reason), 'اكتب السبب', 400); tk.status = 'cancelled'; tk.closed_at = now; tk.cancel_reason = reason(b.reason); tk.events.push({ at: now, by: u.id, type: 'cancelled', note: tk.cancel_reason }); extra = '✖️ ' + tk.cancel_reason; notifyIn(db, [tk.reporter_id, tk.tech_id, ...admins(db, tk, u).map((x) => x.id)].filter((x) => x !== u.id), tk, 'n.cancel', { r: tk.cancel_reason }, u); break;
    case 'priority': need(isAdmin && PRIOS.includes(b.priority) && OPEN.includes(tk.status)); tk.priority = b.priority; setDues(db, tk); tk.escalated = false; tk.esc_done = []; tk.events.push({ at: now, by: u.id, type: 'priority', note: b.priority }); break;
    default: throw new ApiError('إجراء غير معروف', 400);
  }
  if (clientActionId) {
    const event = tk.events[tk.events.length - 1];
    event.client_action_id = clientActionId;
    event.client_action_hash = actionHash;
  }
  tk.version++; tk.updated_at = now;
  if (prev !== tk.status || a === 'assign' || a === 'accept') qStatus(db, tk, u, '', extra);
  return { t: tk, changed: true };
}

// زر [استلمت] من تلقرام: نتحقق إن الضاغط مربوط بفني فعّال من نفس الـ tenant وهو صاحب البلاغ
export function tgCallback(db: DB, chatId: string, data: string): string {
  const u = db.users.find((x) => x.tg_chat_id === chatId && x.active);
  const l = u?.lang && hasLang(u.lang) ? u.lang : SOURCE;
  // [✅ إيه انحل]: المبلّغ نفسه بس، والبلاغ بانتظار تأكيده
  const ok = /^ok:(t_[a-z0-9]+)$/.exec(data || '');
  if (ok) {
    if (!u) return tr(l, 'tg.cb.notLinked');
    const t = db.maint_tickets.find((x) => x.id === ok[1] && x.tenant_id === u.tenant_id && !!x.test === !!u.test); // د17: نفس الجهة
    if (!t || t.reporter_id !== u.id) return tr(l, 'tg.cb.notYours');
    if (t.status !== 'done') return tr(l, 'tg.cb.notDone');
    act(db, u, t.id, { action: 'confirm', version: t.version }); return tr(l, 'tg.cb.closed', { no: t.no });
  }
  const m = /^acc:(t_[a-z0-9]+)$/.exec(data || ''); if (!m) return tr(l, 'tg.cb.unknown');
  if (!u || u.role !== 'tech') return tr(l, 'tg.cb.notLinked');
  const t = db.maint_tickets.find((x) => x.id === m[1] && x.tenant_id === u.tenant_id && !!x.test === !!u.test); // د17: نفس الجهة
  if (!t || t.tech_id !== u.id) return tr(l, 'tg.cb.notYours');
  if (t.accepted_at || t.status !== 'assigned') return tr(l, 'tg.cb.already');
  act(db, u, t.id, { action: 'accept', version: t.version }); return tr(l, 'tg.cb.ok', { no: t.no });
}

export function adminCatalog(db: DB, u: User, kind: string, it: any) {
  need(u.role === 'admin'); const T = u.tenant_id;
  if (kind === 'places') {
    const name = String(it.name || '').trim(); let hotel = db.hotels.find((h) => h.tenant_id === T && (h.id === it.hotel_id || h.name === String(it.hotel || '').trim()));
    if (!hotel) { const hn = String(it.hotel || '').trim(); need(hn, 'اكتب الفندق', 400); hotel = { id: rid('h'), tenant_id: T, name: hn }; db.hotels.push(hotel); }
    const names: string[] = it.bulk ? String(it.bulk).split(/[،,\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 200) : [name];
    const range = /^(\D*)(\d+)\s*-\s*(\d+)$/.exec(String(it.bulk || '').trim()); // «غرفة 101-130»
    const list = range ? Array.from({ length: Math.min(+range[3] - +range[2] + 1, 300) }, (_, i) => `${range[1]}${+range[2] + i}`.trim()) : names;
    need(list.length && list[0], 'اكتب اسم المكان', 400);
    const row = it.id ? db.locations.find((x) => x.id === it.id && x.tenant_id === T) : null;
    if (row) { row.name = list[0]; row.hotel_id = hotel.id; if (typeof it.active === 'boolean') row.active = it.active; return row.id; }
    for (const n of list) if (!db.locations.some((l) => l.hotel_id === hotel!.id && l.name === n)) db.locations.push({ id: rid('l'), tenant_id: T, hotel_id: hotel.id, name: n, active: true, public_token: null });
    return null;
  }
  if (kind === 'categories') {
    const clean: any = { name: String(it.name || '').trim(), icon: String(it.icon || '🛠️').slice(0, 4), issues: (Array.isArray(it.issues) ? it.issues : String(it.issues || '').split(/[،,\n]/)).map((s: string) => s.trim()).filter(Boolean).slice(0, 12) };
    need(clean.name, 'اكتب اسم التصنيف', 400);
    if (it.tech_id) need(db.users.find((x) => x.id === it.tech_id && x.tenant_id === T && x.role === 'tech' && x.active), 'الفني غير صالح', 400);
    clean.tech_id = it.tech_id || null;
    const row = it.id ? db.maint_categories.find((x) => x.id === it.id && x.tenant_id === T) : null;
    clean.prio = Object.fromEntries(clean.issues.map((i: string) => [i, (it.prio && PRIOS.includes(it.prio[i]) ? it.prio[i] : row?.prio?.[i]) || 'normal']));
    if (typeof it.active === 'boolean') clean.active = it.active;
    if (row) { Object.assign(row, clean); return row.id; }
    const nr = { id: rid('c'), tenant_id: T, active: true, ...clean }; db.maint_categories.push(nr); return nr.id;
  }
  throw new ApiError('غير موجود', 404);
}
