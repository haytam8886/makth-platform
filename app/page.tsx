'use client';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t as tt, td as tdd, te as tee, dur as durr, dirOf, hasLang, LANGS, gtUrl, fmtNum, scriptOf, localeOf, SOURCE } from '@/src/platform/i18n';
import {operationalStorageKey} from '@/src/operations/client-scope';
import {losesOperationalAccess,preserveQueuedWork,retryableOperationalFailure} from '@/src/operations/client-resilience';

type Any = any;
// اللغة: كل نص الواجهة من مرجع اللغات المركزي (src/platform/i18n). اللغة الحالية تتحدد من حساب المستخدم (أو الجهاز قبل الدخول)، والاحتياط العربي
let LANG = SOURCE;
const T = (k: string, v?: Record<string, Any>) => tt(LANG, k, v);
const D = (s?: string | null) => tdd(LANG, s);
const CHEV = () => (dirOf(LANG) === 'rtl' ? '‹' : '›'); // سهم «افتح» يتبع اتجاه اللغة
// الاسم الأول للترحيب: بدون «(مثال)»، و«أبو/أم فلان» كاملة، ولو أول كلمة لقب (مدير، مسؤول…) ناخذ الاسم الظاهر كامل
const TITLE_W = /^(مدير|المدير|مسؤول|المسؤول|مشرف|المشرف|رئيس|فني|الفني|مهندس|م\.|أ\.|د\.|manager|supervisor|mr\.?|mrs\.?|ms\.?|eng\.?|dr\.?)$/i;
function firstName(n?: string | null) {
  const s = String(n || '').replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim(); const w = s.split(' ');
  if (!w[0]) return s; if (TITLE_W.test(w[0])) return s; if (/^(أبو|ابو|أم|ام|بن|ابن)$/.test(w[0]) && w[1]) return w[0] + ' ' + w[1]; return w[0];
}
let PENDING_HI = ''; // الترحيب ينتظر لين يختار لغته (أول دخول)، ويطلع باللغة اللي اختارها // بيانات مكتوبة بالعربي (تصنيف، عطل، مكان، سبب جاهز) ← لغة المستخدم
const E = (m?: string, code?: string, vars?: Record<string, Any>) => { if (m && (LANG === SOURCE || tee(LANG, m) !== m)) return tee(LANG, m); if (code) { const s = T(code, vars); if (s !== code) return s; } return tee(LANG, m || T('err.generic')); }; // رسالة الخادم ← لغة المستخدم (بالرمز code أول، والنص احتياط)
const toLatin = (v: string) => v.replace(/[٠-٩۰-۹०-९০-৯]/g, (d) => String(['٠١٢٣٤٥٦٧٨٩', '۰۱۲۳۴۵۶۷۸۹', '०१२३४५६७८९', '০১২৩৪৫৬৭৮৯'].map((s) => s.indexOf(d)).find((i) => i >= 0))); // أرقام عربية هندية/فارسية/ديفناغري/بنغالية ← 0-9 (مبلغ الفاتورة والبحث)
// اسم الشخص: يبقى زي ما انكتب، بس لاحقة الحساب التجريبي «(مثال)» نص مترجم (name.demo). ونفس الاسم الكامل في كل مكان (التحية والسجل والقوائم)
const PN = (n?: string | null) => String(n || '').replace(/\(\s*مثال\s*\)/g, T('name.demo'));
// سطر الدور: الدور، والمسمّى بس لو يضيف معلومة (ما نكرر «Manager · Manager»)
const roleLine = (role: string, title?: string | null) => { const r = roleT(role); const tl = title ? D(title) : ''; const nz = (x: string) => x.trim().toLowerCase().replace(/^ال/, ''); return !tl || nz(tl) === nz(r) ? r : r + ' · ' + tl; };
const setLang = (l?: string | null) => {
  LANG = hasLang(l) ? l : SOURCE;
  if (typeof document !== 'undefined') { document.documentElement.lang = LANG; document.documentElement.dir = dirOf(LANG); }
};
// زر ترجمة النص الحر (رابط ترجمة قوقل المجاني) يطلع بس لما النص مكتوب بخط غير خط لغة المستخدم، أو المستخدم مو عربي والنص عربي
const needsTr = (s?: string) => { if (!s || !/\p{L}/u.test(s)) return false; const sc = scriptOf(s); return sc !== scriptOf(T('lang.sample')) || (LANG !== SOURCE && sc === 'arab' && LANG !== 'ar'); };
function Tr({ s }: { s?: string }) { return needsTr(s) ? <a className="trl" href={gtUrl(LANG, s!)} target="_blank" rel="noopener noreferrer">{T('translate')}</a> : null; }
// أسماء الحالات من مكان واحد: الشارات، خطوات التقدم، وتلقرام نفس الكلمات
const stLabel = (t: Any, role?: string) => (t.status === 'assigned' && (t.accepted || t.accepted_at) ? T('st.accepted') : t.status === 'done' && role !== 'reporter' ? T('st.done_staff') : T('st.' + t.status));
const FLOW = ['new', 'assigned', 'in_progress', 'done', 'closed'];
const PE: Record<string, string> = { urgent: '🔴', high: '🟠', normal: '🟢', low: '⚪' };
const prT = (k: string) => T('pr.' + k);
// الأوقات من الإعدادات (التصنيف ← الفندق ← الافتراضي)، نفس منطق الخادم timingFor
function timingOf(S: Any, hotel?: string | null, cat?: string | null): Any {
  const tm = S?.timing; if (!tm?.base) return null; const out = JSON.parse(JSON.stringify(tm.base));
  for (const L of [hotel ? tm.hotels?.[hotel] : null, cat ? tm.cats?.[cat] : null]) { if (!L) continue;
    for (const p of ['urgent', 'high', 'normal', 'low']) { const x = L.prio?.[p]; if (x?.respond_m) out.prio[p].respond_m = x.respond_m; if (x?.fix_m) out.prio[p].fix_m = x.fix_m; }
    if (L.escalation) out.escalation = L.escalation; if (L.remind_m) out.remind_m = L.remind_m; if (L.autoclose_m) out.autoclose_m = L.autoclose_m; }
  return out;
}
const within = (S: Any, k: string, hotel?: string | null, cat?: string | null) => { const m = timingOf(S, hotel, cat)?.prio?.[k]?.fix_m; return m ? T('pr.within', { t: durr(LANG, m) }) : ''; };
const CHIPS = ['normal', 'high', 'urgent'];
const roleT = (r: string) => T('role.' + r);
const evT = (type: string) => { const s = T('ev.' + type); return s === 'ev.' + type ? type : s; };
const REOPEN = ['ما تغيّر شي', 'رجع العطل', 'انحل جزئيًا'];
const CLOSE_R = ['انحل وما أكّد', 'انحل بطريقة ثانية'];
const CANCEL_R = ['مكرر', 'انرفع بالغلط'];
const HOLD_R = ['ننتظر قطعة', 'الغرفة مشغولة', 'يحتاج فني خارجي'];

let OP_ACTOR:string|null=null;
const liveReports=new Set<string>();
const ls = { get: (k: string, d: Any = null,actor=OP_ACTOR) => { try { const key=operationalStorageKey(actor,k);const v = key?localStorage.getItem(key):null; return v ? JSON.parse(v) : d; } catch { return d; } }, set: (k: string, v: Any,actor=OP_ACTOR) => { try { const key=operationalStorageKey(actor,k);if(key)localStorage.setItem(key, JSON.stringify(v)); } catch {} } };
// منذ متى (السجل، الجرس، التفاصيل): Intl.RelativeTimeFormat بلغة المستخدم («قبل 3 ساعات» / «3 hours ago»)، وبأرقام لاتينية
const RTF: Record<string, Intl.RelativeTimeFormat | null> = {};
const rtf = () => { const loc = localeOf(LANG); if (!(loc in RTF)) { try { let f = new Intl.RelativeTimeFormat(loc, { numeric: 'auto' }); const ro = f.resolvedOptions(); if (ro.numberingSystem !== 'latn' || ro.locale.split('-')[0] !== loc.split('-')[0]) f = null as Any; RTF[loc] = f; } catch { RTF[loc] = null; } } return RTF[loc]; };
const since = (ms: number) => {
  const m = Math.round(Math.max(0, ms) / 60000); if (m < 1) return T('ago.now');
  const [n, u] = m < 60 ? [m, 'minute'] : m < 1440 ? [Math.round(m / 60), 'hour'] : [Math.round(m / 1440), 'day']; const f = rtf();
  return f ? f.format(-n, u as Intl.RelativeTimeFormatUnit) : T('ago.rel', { t: ago(ms) }); // احتياط لو المتصفح ما فيه بيانات اللغة
};
const ago = (ms: number) => { const m = Math.round(ms / 60000); if (m < 1) return T('ago.now'); if (m < 60) return T('ago.m', { n: num(m) }); const h = Math.round(m / 60); if (h < 24) return T('ago.h', { n: num(h) }); return T('ago.d', { n: num(Math.round(h / 24)) }); };
const initials = (n: string) => n.replace(/\(.*?\)/g, '').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('');
const num = (n: number) => fmtNum(LANG, Math.round(n * 100) / 100); // الأرقام حسب لغة المستخدم (العربي بأرقام لاتينية موحّدة)
const sar = (n: number) => T('sar', { n: num(n) });
const OPEN = ['new', 'assigned', 'in_progress', 'on_hold'];
// «لـ» تلتصق بالاسم: لماجد، لغرفة 201، للفني
const li = (n?: string) => (!n ? '' : n.startsWith('ال') ? 'لل' + n.slice(2) : 'ل' + n);
// متغيرات الاسم للنصوص: {name} للغات كلها، و{li} للعربي («لماجد»)
const nm = (n?: string) => ({ name: n || '', li: li(n) });
const qid = () => 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// طابور الإجراءات: الشاشة تتغير على طول، والإجراء ينحفظ في الجهاز لين يوصل (لو انقفل التطبيق يكمّل أول ما يفتح)
type QItem = { qid: string; tid: string; action: string; extra: Any; imgs?: { field: string; kind: string; data: string }[]; at: number; by: string };
const AQ = 'sora_actq';
// نطبق الإجراءات اللي بالطابور على نسخة من البلاغات عشان تبان مباشرة
function overlay(S: Any, q: QItem[]): Any {
  if (!S || !q.length) return S;
  const now = Date.now(); const tickets = S.tickets.map((t: Any) => ({ ...t, events: [...t.events], invoices: [...t.invoices] }));
  for (const it of q) {
    const t = tickets.find((x: Any) => x.id === it.tid); if (!t) continue;
    const img = (f: string) => it.imgs?.find((i) => i.field === f)?.data; const ev = (type: string, note?: string) => t.events.push({ at: now, by: it.by, type, note, pending: true });
    const x = it.extra || {}; t._pending = true;
    switch (it.action) {
      case 'accept': t.accepted_at = now; t.accepted = true; ev('accepted'); break;
      case 'start': t.status = 'in_progress'; t.before_photo = img('before_id') || t.before_photo; ev('started'); break;
      case 'done': t.status = 'done'; t.after_photo = img('after_id') || t.after_photo; ev('done'); break;
      case 'resume': t.status = 'in_progress'; ev('resumed'); break;
      case 'hold': t.status = 'on_hold'; t.hold_reason = x.reason; ev('hold', x.reason); break;
      case 'confirm': t.status = 'closed'; ev('closed'); break;
      case 'reopen': t.status = 'in_progress'; t.reopen_count = (t.reopen_count || 0) + 1; t.after_photo = null; ev('reopened', x.note); break;
      case 'cancel': t.status = 'cancelled'; t.cancel_reason = x.reason; ev('cancelled', x.reason); break;
      case 'close_for': t.status = 'closed'; t.close_reason = x.reason; ev('closed_for', x.reason); break;
      case 'assign': t.tech_id = x.tech_id; if (t.status === 'new') t.status = 'assigned'; ev('assigned'); break;
      case 'priority': t.priority = x.priority; ev('priority', x.priority); break;
      case 'invoice': t.invoices.push({ id: 'tmp' + it.qid, url: img('attachment_id'), amount: x.amount ? +x.amount : null }); ev('invoice'); break;
    }
  }
  return { ...S, tickets, open: S.open };
}

async function compress(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  const s = Math.min(1, 1280 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
  return c.toDataURL('image/jpeg', 0.72);
}

// الكيبورد بالجوال: نرفع الورقة فوق الكيبورد (visualViewport) ونخلي الحقل ظاهر فوق الزر الثابت
function keepVisible(el: HTMLElement) {
  const go = () => el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  setTimeout(go, 50); setTimeout(go, 350);
}
function useKeyboardInset() {
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null; if (!vv) return;
    const set = () => {
      const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      document.documentElement.style.setProperty('--kb', kb + 'px');
      const a = document.activeElement as HTMLElement | null;
      if (kb > 0 && a && a.matches('textarea, input')) keepVisible(a);
    };
    set(); vv.addEventListener('resize', set); vv.addEventListener('scroll', set);
    return () => { vv.removeEventListener('resize', set); vv.removeEventListener('scroll', set); };
  }, []);
}

export default function Home() {
  useKeyboardInset();
  const [S, setS] = useState<Any>(null);
  const [phase, setPhase] = useState<'loading' | 'in' | 'out'>('loading');
  const [toast, setToast] = useState('');
  const [online, setOnline] = useState(true);
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(''), 2600); };
  const [q, setQ] = useState<QItem[]>([]); const [qs, setQs] = useState<Any>(null); // qs: { msg } أو { err, item }
  const sRef = useRef<Any>(null); sRef.current = S; const qRef = useRef<QItem[]>([]); const busyQ = useRef(false);const busyReports=useRef(false);
  useEffect(() => { const x = ls.get(AQ, []); qRef.current = x; setQ(x);setQs(null); }, [S?.context?.companyId,S?.me?.id]);
  const saveQ = (x: QItem[]) => { qRef.current = x; ls.set(AQ, x); setQ(x); };

  // الجلسة في كوكي httpOnly، فما فيه أي توكن في الواجهة
  const api = useCallback(async (path: string, body?: Any) => {
    const requestActor=OP_ACTOR;
    const r = await fetch('/api/' + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json',...(requestActor?{'x-makth-actor':requestActor}:{}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', credentials: 'same-origin' });
    const d = await r.json().catch(() => ({}));
    if (path !== 'login' && losesOperationalAccess({status:r.status,code:d.code})) { OP_ACTOR=null;setS(null); setPhase('out');setToast(E(d.error,d.code,d.vars)); }
    if (!r.ok) throw Object.assign(new Error(E(d.error, d.code, d.vars)), { status: r.status, code: d.code, vars: d.vars });
    if(requestActor&&OP_ACTOR!==requestActor)throw Object.assign(new Error('تغير حساب الجلسة. حدّث الصفحة.'),{status:409,code:'ACTOR_CHANGED'});
    if(d.context?.companyId&&d.me?.id)OP_ACTOR=d.context.companyId+':'+d.me.id;
    return d;
  }, []);
  const refresh = useCallback(async () => { try { const d = await api('state'); setS(d); setPhase('in'); return d; } catch (e: Any) { setPhase((p) => (p === 'in' && !losesOperationalAccess(e) ? p : 'out')); } }, [api]);
  // v22 (P2 جولة V23): تحديث خفيف بالخلفية على نفس /api/tick (كل 15 ث والصفحة ظاهرة بس، ما فيه مؤقت جديد) + /api/state عند الرجوع للصفحة/التركيز/رجوع النت.
  //   طلب واحد بالمرة (busy)، وفجوة 2 ث بين أي طلبين (visibilitychange وfocus يجون مع بعض)، وتراجع عند الخطأ (30 ث ← 60 ← 120 حد أقصى) للاستطلاع الدوري بس.
  //   بلاغ ما شفناه قبل (ومو من بلاغاتي أنا) ← توست «🆕 بلاغ جديد #رقم» عبر التوست الموجود، وموضع التمرير يثبت على العنصر اللي قدام المستخدم.
  const sayRef = useRef(say); sayRef.current = say;
  const pullRef = useRef({ busy: false, at: 0, fails: 0, until: 0 }); const seenRef = useRef<Set<string> | null>(null); const anchorRef = useRef<{ el: Element; top: number } | null>(null);
  const bg = useCallback(async (kind: 'tick' | 'state') => {
    const P = pullRef.current; const now = Date.now();
    if (P.busy || now - P.at < 2000 || (kind === 'tick' && now < P.until)) return;
    P.busy = true; P.at = now;
    try {
      const d = await api(kind, kind === 'tick' ? {} : undefined); P.fails = 0; P.until = 0;
      const seen = seenRef.current; const me = d?.me?.id;
      const fresh = seen && Array.isArray(d?.tickets) ? d.tickets.filter((t: Any) => !seen.has(t.id) && t.reporter_id !== me) : [];
      if (window.scrollY > 0) { const hb = document.querySelector('.top')?.getBoundingClientRect().bottom || 0; const el = [...document.querySelectorAll('.app .row, .app .card')].find((x) => { const r = x.getBoundingClientRect(); return r.height > 0 && r.top >= hb; }); anchorRef.current = el ? { el, top: el.getBoundingClientRect().top } : null; }
      setS(d);
      if (fresh.length) sayRef.current(T('auto.new', { no: fresh.reduce((a: Any, t: Any) => (t.no > a.no ? t : a)).no }));
    } catch { P.fails++; P.until = Date.now() + Math.min(15000 * 2 ** P.fails, 120000); }
    finally { P.busy = false; }
  }, [api]);
  // كل بلاغ وصل الشاشة بأي طريق (الدخول، إجراء مني، الطابور، التحديث) ينحسب «شفته»، فبلاغاتي وإجراءاتي ما تطلّع توست
  useEffect(() => { if (!S) { seenRef.current = null; return; } const x = seenRef.current || new Set<string>(); for (const t of S.tickets || []) x.add(t.id); seenRef.current = x; }, [S]);
  useLayoutEffect(() => { const a = anchorRef.current; anchorRef.current = null; if (!a || !a.el.isConnected) return; const d = a.el.getBoundingClientRect().top - a.top; if (Math.abs(d) >= 1) window.scrollBy(0, d); }, [S]);

  // ارتفاع الشاشة الفعلي (ينقص لما يطلع الكيبورد) عشان زر «أرسل» يبقى فوق الكيبورد
  useEffect(() => { const vv = window.visualViewport; if (!vv) return; const f = () => document.documentElement.style.setProperty('--vvh', vv.height + 'px'); f(); vv.addEventListener('resize', f); return () => vv.removeEventListener('resize', f); }, []);
  useEffect(() => {
    refresh(); setOnline(navigator.onLine);
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
    // eslint-disable-next-line
  }, []);
  useEffect(() => {
    if (phase !== 'in') return;
    const i = setInterval(() => { if (document.visibilityState === 'visible' && navigator.onLine) bg('tick'); }, 15000);
    const v = () => { if (document.visibilityState === 'visible') bg('state'); };
    document.addEventListener('visibilitychange', v); window.addEventListener('focus', v); window.addEventListener('online', v);
    return () => { clearInterval(i); document.removeEventListener('visibilitychange', v); window.removeEventListener('focus', v); window.removeEventListener('online', v); };
  }, [phase, bg]);

  // صندوق الصادر: البلاغ ما يضيع لو انقطع النت
  const flush = useCallback(async () => {
    const actor=OP_ACTOR;if(!actor)return;
    const box = ls.get('sora_outbox', [],actor); if (!box.length || phase !== 'in'||busyReports.current) return;
    busyReports.current=true;
    const remove=(b:Any)=>ls.set('sora_outbox',ls.get('sora_outbox',[],actor).filter((x:Any)=>x.client_id!==b.client_id),actor);
    try{
    for (const b of box) {
      if(OP_ACTOR!==actor)return;
      if(liveReports.has(actor+':'+b.client_id))continue;
      try { const p = { ...b }; if (p._img && !p.photo_id) { p.photo_id = (await api('upload', { image: p._img, kind: 'report' })).id; delete p._img;
        ls.set('sora_outbox',ls.get('sora_outbox',[],actor).map((x:Any)=>x.client_id===b.client_id?p:x),actor);
      } const d = await api('tickets', p); remove(b);setS(d); say(T('outbox.sent', { no: d.ticket.no })); }
      catch (e: Any) { if (preserveQueuedWork(e)||OP_ACTOR!==actor)return;remove(b);say(e.message); }
    }
    }finally{busyReports.current=false;}
  }, [api, phase]);
  useEffect(() => { if (online && phase === 'in') flush(); }, [online, phase, flush]);
  const logout = async () => { try { await api('logout', {}); } catch {} OP_ACTOR=null;setS(null); setPhase('out'); };
  // يشغّل الطابور واحد واحد: يرفع الصور أول، بعدين الإجراء برقم النسخة الأحدث
  const runQ = useCallback(async () => {
    const actor=OP_ACTOR;if(!actor)return;
    if (busyQ.current) return; busyQ.current = true;
    const refreshed=new Set<string>();
    try {
      while (qRef.current.length) {
        if(OP_ACTOR!==actor)return;
        const it = qRef.current[0]; const n = it.imgs?.length || 0;
        try {
          for (const im of it.imgs || []) {
            if (it.extra?.[im.field]) continue; // انرفعت قبل، ما تنعاد
            setQs({ msg: T('q.photo') });
            const id = (await api('upload', { image: im.data, kind: im.kind })).id;
            it.extra = { ...it.extra, [im.field]: id }; saveQ([it, ...qRef.current.slice(1)]);
          }
          setQs({ msg: n ? T('q.save2') : T('q.save') });
          const t = sRef.current?.tickets.find((x: Any) => x.id === it.tid);
          const d = await api(`tickets/${it.tid}/action`, { action: it.action, version: t?.version, ...it.extra,request_id:it.qid });
          saveQ(qRef.current.slice(1)); sRef.current = d; setS(d); // النسخة الأحدث للإجراء اللي بعده
        } catch (e: Any) {
          if(OP_ACTOR!==actor||losesOperationalAccess(e))return;
          if (retryableOperationalFailure(e)) { setQs({ msg: e.status?e.message:T('q.offline') }); return; }
          if((e.status===428||e.status===409&&e.code==='err.conflict')&&!refreshed.has(it.qid)){
            refreshed.add(it.qid);try{const fresh=await api('state');sRef.current=fresh;setS(fresh);continue;}catch{return;}
          }
          saveQ(qRef.current.slice(1)); setQs({ err: e.message, item: it });
          try { setS(await api('state')); } catch {}
        }
      }
      setQs((o: Any) => (o?.err ? o : null));
    } finally { busyQ.current = false; }
  }, [api]);
  const enqueue = useCallback((it: Omit<QItem, 'qid' | 'at' | 'by'>) => { saveQ([...qRef.current, { ...it, qid: qid(), at: Date.now(), by: sRef.current?.me?.id }]); setQs(null); runQ(); if (navigator.vibrate) navigator.vibrate(15); }, [runQ]);
  useEffect(() => { if (online && phase === 'in' && q.length) runQ(); }, [online, phase, runQ]); // eslint-disable-line
  useEffect(() => { if (phase !== 'in') return; const i = setInterval(() => { if(navigator.onLine){if(qRef.current.length)runQ();flush();} }, 10000); return () => clearInterval(i); }, [phase, runQ,flush]);
  const SV = useMemo(() => overlay(S, q), [S, q]);
  // اللغة: من الحساب بعد الدخول، وقبله من الجهاز (آخر لغة اختارها) أو لغة الجوال
  const devLang = () => { const x = ls.get('sora_lang', null); if (hasLang(x)) return x; const n = (typeof navigator !== 'undefined' ? navigator.language || '' : '').slice(0, 2).toLowerCase(); return hasLang(n === 'fi' ? 'tl' : n) ? (n === 'fi' ? 'tl' : n) : SOURCE; };
  setLang(S?.me?.lang || devLang());
  useEffect(() => { if (S?.me?.lang) ls.set('sora_lang', S.me.lang); setLang(S?.me?.lang || devLang()); }); // eslint-disable-line
  if (phase !== 'in' || !S) return <Login api={api} say={say} toast={toast} loading={phase === 'loading'} done={refresh} online={online} />;
  // اختيار اللغة: مرة وحدة أول دخول (أزرار كبيرة). اللي حدد له المسؤول لغة تطلع أول ومعلّمة
  if (!S.me.lang_ok) return <LangPick S={S} api={api} setS={setS} say={say} toast={toast} online={online} first />;
  return <Main S={SV} setS={setS} api={api} say={say} toast={toast} logout={logout} refresh={refresh} online={online} enqueue={enqueue} qs={qs} setQs={setQs} />;
}

// الدفعة 11 (v7 أعلى 1): انتظار الدخول (429) يبقى ظاهر بعدّ تنازلي حي لين يخلص، واللوحة معطّلة وترجع لحالها.
// النص من القاموس (T) بكل رسم، فيتبع اللغة لو تغيّرت، واتجاهه من لغته (bidi معزول). ونحفظ وقت النهاية بالجهاز عشان التحديث ما يرجّع اللوحة
const WAIT_KEY = 'sora_login_wait';
const langDir = (l: string) => LANGS.find((x) => x.code === l)?.dir || 'ltr';
function waitText(w: Any, now: number) {
  const left = Math.max(0, Math.ceil((w.until - now) / 1000));
  const net = w.code === 'err.netS' || w.code === 'err.netM'; // د15: انتظار على الشبكة مو على الشخص
  if (w.code === 'err.pm') return { left, msg: T('err.pm'), dev: w.d || '', clock: '' }; // د19: وضع الحماية: ما فيه عدّ تنازلي، رقم الجهاز ظاهر كبير
  if (w.code === 'err.full') { const m = Math.max(1, Math.ceil(left / 60)); return { left, msg: T('err.full', { n: m }) + (w.d ? ' ' + T('login.devNum', { d: w.d }) : ''), clock: Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') }; } // د18
  const queue = w.code === 'err.queueS' || w.code === 'err.queueM'; // د17 (ع10-1): دور الأجهزة الجديدة، عدّ تنازلي
  const msg = queue ? (left < 60 ? T('err.queueS', { n: Math.max(1, left) }) : T('err.queueM', { n: Math.ceil(left / 60) })) : w.code === 'err.protect' ? T('err.protect', { n: Math.max(1, left) }) /* د16: وضع الحماية، عدّ تنازلي بالثواني */ : w.code === 'err.busy' ? T('err.busy', { n: Math.max(1, Math.ceil(left / 60)) }) : left < 60 ? T(net ? 'err.netS' : 'err.waitS', { n: Math.max(1, left) }) : T(net ? 'err.netM' : 'err.waitM', { n: Math.ceil(left / 60) });
  return { left, msg, clock: Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') };
}
// د19 (UX v12-1): صورة قديمة ما عادت موجودة (/api/files يرجّع 404) ← مكان أنيق «الصورة غير متاحة» بدل أيقونة الصورة المكسورة. بدون إعادة طلب (نتذكر الرابط الفاشل بالجلسة)
const BAD_IMG = new Set<string>();
function Pic({ src, className, onClick, h }: Any) {
  const [bad, setBad] = useState(BAD_IMG.has(src));
  if (bad) return <div className={'img-na ' + (className || '')} style={h ? { height: h } : undefined} role="img" aria-label={T('img.na')} data-testid="img-na"><span aria-hidden>🖼️</span><span>{T('img.na')}</span></div>;
  return <img className={className} src={src} alt="" onClick={onClick} onError={() => { BAD_IMG.add(src); setBad(true); }} />;
}
function Login({ api, say, toast, loading, done, online = true }: Any) {
  // الدخول بالرمز بس: خانة وحدة، يكتب رمزه الشخصي ويدخل. روابط الدعوة القديمة (?i=) توصل هنا بهدوء
  // د18: «عندي رمز مؤقت من المسؤول» ← نفس الشاشة، 9 أرقام بدل 6
  const [tsTok, setTsTok] = useState(''); const TS_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || ''; // د18: Turnstile اختياري (مطفي بدون مفتاح)
  const [codeMode, setCodeMode] = useState(false); const LEN = codeMode ? 9 : 6;
  const [pin, setPin] = useState(''); const [busy, setBusy] = useState(false); const [oldLink, setOldLink] = useState(false);
  const [, setL] = useState(LANG); const [pick, setPick] = useState(false); // لغة الجهاز قبل الدخول (يقدر يغيّرها من هنا)
  const [wait, setWait] = useState<Any>(() => { const w = ls.get(WAIT_KEY, null); return w && w.until > Date.now() ? w : null; }); const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!wait) return; const i = setInterval(() => { const t = Date.now(); setNow(t); if (t >= wait.until) { setWait(null); ls.set(WAIT_KEY, null); } }, 1000); return () => clearInterval(i); }, [wait]);
  const full = !!wait && (wait.code === 'err.full' || wait.code === 'err.pm') && wait.until > now; // د18: بعد الحد الأعلى ما نقفل الأزرار: يقدر يكتب رمزه (لو المسؤول اعتمد جهازه) أو الرمز المؤقت
  const locked = !!wait && wait.until > now && !full;
  useEffect(() => { const q = new URLSearchParams(location.search); if (q.has('i')) { setOldLink(true); history.replaceState(null, '', '/'); } }, []);
  useEffect(() => {
    if (pin.length !== LEN) return;
    (async () => { setBusy(true); try { await api('login', tsTok ? { pin, ts: tsTok } : { pin }); const d = await done(); if (d?.me) { if (d.me.lang_ok) say(tt(d.me.lang || LANG, 'login.hi', { name: firstName(d.me.name) })); else PENDING_HI = firstName(d.me.name); } } catch (e: Any) {
      setPin(''); if (navigator.vibrate) navigator.vibrate([30, 40, 30]);
      const n = Number(e.vars?.n) || 0; const sec = e.code === 'err.waitS' || e.code === 'err.netS' || e.code === 'err.protect' || e.code === 'err.queueS' ? n : e.code === 'err.waitM' || e.code === 'err.netM' || e.code === 'err.busy' || e.code === 'err.queueM' || e.code === 'err.full' ? n * 60 : e.code === 'err.pm' ? 900 : 0; // د19: رسالة وضع الحماية تبقى 15 دقيقة (مدة طلب الاعتماد)
      if (e.status === 429 && sec > 0) { const w = { until: Date.now() + sec * 1000, code: e.code, d: e.vars?.d || '', ts: !!e.vars?.ts }; ls.set(WAIT_KEY, w); setNow(Date.now()); setWait(w); } else say(e.message);
    } setBusy(false); })();
    // eslint-disable-next-line
  }, [pin]);
  const key = (k: Any) => (locked ? null : k === '⌫' ? setPin(pin.slice(0, -1)) : pin.length < LEN && setPin(pin + k));
  const wt = locked || full ? waitText(wait, now) : null;
  return (
 <div className="app login-app">
      {!online && <div className="offline" role="status">{T('offline')}</div>}
      {!loading && <button className="lang-chip" onClick={() => setPick(true)} aria-label={T('lang.change')}>🌐 {LANGS.find((x) => x.code === LANG)?.name}</button>}
      <div className={'login' + (codeMode ? ' otp' : '')}>
        <div className="logo">{T('brand.name')}</div>
        <div style={{ fontWeight: 700, color: 'var(--muted)', marginTop: 6 }}>{T('app.sub')}</div>
        {loading ? <div className="empty-st">{T('wait')}</div> : (<>
          <div className="h2" style={{ marginTop: 36, justifyContent: 'center', textAlign: 'center', flexDirection: 'column' }}>{T('login.title')}<span className="mini" style={{ marginTop: 4 }}>{T(codeMode ? 'login.subCode' : 'login.sub')}</span></div>
          {oldLink && <div className="mini" role="status" style={{ textAlign: 'center', marginTop: 8 }}>{T('login.oldLink')}</div>}
          <input className="pin-in" aria-label={T('login.pinLabel')} inputMode="numeric" autoComplete="one-time-code" maxLength={LEN} value={pin} disabled={busy || locked} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, LEN))} style={{ position: 'absolute', opacity: 0, width: 1, height: 1 }} />
          <div className="pin" aria-hidden>{Array.from({ length: LEN }, (_, i) => <i key={i} className={pin.length > i ? 'on' : ''} />)}</div>
          {busy ? <div className="pin-wait" role="status"><span className="spin" />{T('wait')}</div>
            : wt ? <div className="pin-msg pin-lock" role="status" aria-live="polite" lang={LANG} dir={langDir(LANG)}><bdi>{wt.msg}</bdi>{(wt as Any).dev ? <b className="pin-clock" dir={langDir(LANG)} data-testid="dev-num">{T('login.devNum', { d: (wt as Any).dev })}</b> : wt.clock ? <b className="pin-clock" dir="ltr" aria-hidden>⏳ {wt.clock}</b> : null}</div>
            : toast ? <div className="pin-msg toast-in" role="status" lang={LANG} dir={langDir(LANG)}><bdi>{toast}</bdi></div> : <div className="pin-gap" />}
          <div className="pad" dir="ltr">{[1, 2, 3, 4, 5, 6, 7, 8, 9, '', 0, '⌫'].map((k, i) => <button key={i} aria-label={k === '⌫' ? T('login.del') : String(k)} disabled={k === '' || busy || locked} style={k === '' ? { visibility: 'hidden' } : {}} onClick={() => key(k)}>{k}</button>)}</div>
          {full && wait.ts && TS_KEY && !tsTok && <Turnstile site={TS_KEY} onToken={setTsTok} />}
          <button className="btn sm ghost" style={{ margin: '14px auto 0', display: 'block' }} onClick={() => { setCodeMode(!codeMode); setPin(''); }}>{codeMode ? T('login.usePin') : T('login.haveCode')}</button>
          {codeMode && <div className="mini" role="status" style={{ textAlign: 'center', marginTop: 6 }}>{T('login.codeHint')}</div>}
          <div className="mini" style={{ textAlign: 'center', marginTop: 16 }}>{T('login.once')}</div>
        </>)}
        {/* د20 (أمر أبو عمر): نص ثابت بالعربي بكل لغات الواجهة، ما يترجم أبدًا. د19: سطر المطوّر تحت آخر سطر صغير بالشاشة، بنفس خط ولون السطر الصغير وأصغر شوي. الرابط واتساب بس، والرقم ما يظهر نصًا */}
        <div className="mini" style={{ textAlign: 'center', marginTop: 10 }}><span data-testid="dev-by" lang="ar" dir="rtl" style={{ fontSize: '0.9em' }}>تطوير وتشغيل: <a href="https://wa.me/966505605443" target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>شايع</a></span></div>
      </div>
      {pick && <div className="sheet-bg" onClick={() => setPick(false)}><div className="sheet" onClick={(e) => e.stopPropagation()}>
        <LangButtons cur={LANG} onPick={(l: string) => { ls.set('sora_lang', l); setLang(l); setL(l); setPick(false); }} />
      </div></div>}
    </div>);
}

// د18: ودجت Turnstile (يتحمّل بس لو فيه مفتاح عام بالبيئة)
function Turnstile({ site, onToken }: Any) {
  const ref = useRef<Any>(null);
  useEffect(() => { const w: Any = window; const go = () => w.turnstile && ref.current && w.turnstile.render(ref.current, { sitekey: site, callback: onToken });
    if (w.turnstile) go(); else { const sc = document.createElement('script'); sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js'; sc.async = true; sc.onload = go; document.head.appendChild(sc); } }, [site]); // eslint-disable-line
  return <div ref={ref} style={{ display: 'flex', justifyContent: 'center', marginTop: 10 }} />;
}

// أزرار اللغات الكبيرة: كل لغة باسمها بلغتها، والعنوان بكل اللغات عشان أي أحد يفهمه
function LangButtons({ cur, onPick, busy }: Any) {
  return (<>
    <div className="lang-ttl"><span lang="ar" dir="rtl">{tt('ar', 'lang.pick')}</span><i aria-hidden style={{ fontStyle: 'normal', opacity: 0.6 }}>/</i><span lang="en" dir="ltr">{tt('en', 'lang.pick')}</span></div>{/* د20 (أمر أبو عمر): العنوان بالعربي والإنجليزي بس «اختر لغتك / Choose your language»، بدون تكراره بكل اللغات */}
    <div className="lang-grid">{LANGS.map((x) => <button key={x.code} lang={x.code} dir={x.dir} className={'lang-btn' + (cur === x.code ? ' on' : '')} disabled={busy} onClick={() => onPick(x.code)}><span className="flag">{x.flag}</span><b>{x.name}</b>{cur === x.code && <span className="ok">✓</span>}</button>)}</div>
  </>);
}
function LangPick({ S, api, setS, say, first, close, toast, online = true }: Any) {
  const [busy, setBusy] = useState(false);
  const pick = async (l: string) => { setBusy(true); setLang(l); try { setS(await api('me/lang', { lang: l })); ls.set('sora_lang', l); if (first && PENDING_HI) { say(tt(l, 'login.hi', { name: PENDING_HI })); PENDING_HI = ''; } close?.(); } catch (e: Any) { say(e.message); } setBusy(false); };
  const body = <LangButtons cur={S.me.lang || (first ? null : LANG)} onPick={pick} busy={busy} />;
  if (!first) return <div className="sheet-bg" onClick={close}><div className="sheet" onClick={(e) => e.stopPropagation()}>{body}</div></div>;
  return <div className="app">{!online && <div className="offline" role="status">{T('offline')}</div>}{toast && <div className="toast low" role="status">{toast}</div>}<div className="login lang-first"><div className="logo">{T('brand.name')}</div>{body}<div className="mini lang-later">{LANGS.map((x) => tt(x.code, 'lang.later', { tab: tt(x.code, S.me.role === 'admin' ? 'tab.settings' : 'tab.me') })).filter((v, i, a) => a.indexOf(v) === i).map((v, i) => <span key={i} dir="auto">{v}</span>)}</div></div></div>;
}

// الدفعة 10 (v6): التوست تحت، بس لو فيه بطاقة ظاهرة تحته (قائمة قصيرة أو أول شاشة) ينتقل فوق، فما يغطي أي بطاقة
function LowToast({ msg }: Any) {
  // الدفعة 11 (v7 أعلى 2): نعيد الفحص بعد ما القائمة ترسم أو تتغير (ResizeObserver + MutationObserver) وبعد حركة الدخول، مو بس عند الظهور والتمرير
  const ref = useRef<HTMLDivElement>(null); const [up, setUp] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return; let raf = 0;
    const check = () => { el.classList.remove('up'); const r = el.getBoundingClientRect(); const hit = [...document.querySelectorAll('.card')].some((c) => { const b = c.getBoundingClientRect(); return b.height > 0 && b.top < r.bottom && b.bottom > r.top && b.left < r.right && b.right > r.left; }); el.classList.toggle('up', hit); setUp(hit); };
    const soon = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(check); };
    check(); const ts = [120, 350, 700, 1200].map((ms) => setTimeout(check, ms));
    window.addEventListener('scroll', soon, { passive: true }); window.addEventListener('resize', soon); el.addEventListener('animationend', soon); el.addEventListener('transitionend', soon);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(soon) : null; const main = document.querySelector('.app') || document.body; ro?.observe(main); ro?.observe(document.body);
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(soon) : null; mo?.observe(main, { childList: true, subtree: true });
    return () => { cancelAnimationFrame(raf); ts.forEach(clearTimeout); window.removeEventListener('scroll', soon); window.removeEventListener('resize', soon); el.removeEventListener('animationend', soon); el.removeEventListener('transitionend', soon); ro?.disconnect(); mo?.disconnect(); };
  }, [msg]);
  return <div ref={ref} className={'toast low in' + (up ? ' up' : '')} role="status">{msg}</div>;
}
function Main({ S, setS, api, say, toast, logout, refresh, online, enqueue, qs, setQs }: Any) {
  const role = S.me.role;
  const [tab, setTab] = useState('home');
  // «بدون بلاغات الاختبار» إعداد واحد للمسؤول في كل مكان: القائمة والعدادات والجرس والتقارير. التعريف من الخادم (test_ticket = isTestTicket). المبلّغ والفني ما يوصلهم test_ticket أصلًا فما يتأثرون
  const [noTest0, setNoTestS] = useState<boolean>(() => ls.get('sora_rep_notest', true));
  // د15 (v9-1): جلسة الاختبار تشوف بلاغات اختبار بس، فالفلتر ما له معنى: مطفي ومخفي (ولا «مخفي N»)
  const testSess = !!S.me?.test; const noTest = noTest0 && !testSess;
  const setNoTest = (v: boolean) => { ls.set('sora_rep_notest', v); setNoTestS(v); };
  const [wiz, setWiz] = useState<Any>(null); // null أو { place_id? }
  const [openId, setOpenId] = useState<string | null>(null);
  const [bell, setBell] = useState(false);
  const hideTest = role === 'admin' && noTest;
  const testIds = new Set(S.tickets.filter((t: Any) => t.test_ticket).map((t: Any) => t.id));
  // الجرس يتبع فلتر الاختبار: مع الفلتر نخفي تنبيهات بلاغات الاختبار (العلامة على التنبيه نفسه) والتنبيهات لبلاغات ما عادت موجودة. ما ينحذف شي
  const notices = S.notices.filter((n: Any) => (hideTest ? !(n.test || n.gone || testIds.has(n.ticket_id)) : role === 'admin' || !n.gone));
  const unread = notices.filter((n: Any) => !n.read).length;
  const tOpen = S.tickets.find((t: Any) => t.id === openId);
  const tabs = role === 'admin' ? [['home', '📋', T('tab.tickets')], ['reports', '📊', T('tab.reports')], ['settings', '⚙️', T('tab.settings')]] : [['home', '🏠', T('tab.home')], ['settings', '👤', T('tab.me')]];
  const greet = (() => { const h = new Date().getHours(); return h >= 4 && h < 12 ? T('greet.am') : T('greet.pm'); /* بعد منتصف الليل «مساء الخير» مو «صباح الخير» */ })();
  const fab = (role === 'reporter' || role === 'admin') && tab === 'home';
  // v18-2 (أمر غوجي 02:30): توست الترحيب «أهلًا …» في منطقة الترويسة، ما يزيد طول الصفحة (بدون has-toast)، ويختفي بحركة ناعمة بعد ~3 ثواني.
  // v19 (مواصفة المصمم 03:45): التوست تحت الهيدر، --hdr-bottom من أسفل .brand الفعلي + 8px + المنطقة الآمنة. ما يقصر النص ولا يصغر الخط.
  // v20 (مواصفة 04:15): يُعاد الحساب عند تغيّر الهيدر (شريط عدم الاتصال أو qbar)، وtransition:top .2s.
  // نعرفه من نصه (نفس login.hi اللي ترسله شاشة الدخول/اختيار اللغة) فشاشة الدخول ما تنلمس. باقي التوستات زي ما هي
  const hiMsg = tt(S.me.lang || LANG, 'login.hi', { name: firstName(S.me.name) });
  const [hiT, setHiT] = useState(''); const hiTimer = useRef<Any>(null);
  // v22: توست «🆕 بلاغ جديد #…» من التحديث التلقائي ياخذ نفس مكان وشكل توست الترحيب (تحت .brand، pointer-events:none) عشان ما يغطي زر ولا يقاطع اللمس
  const newPre = tt(S.me.lang || LANG, 'auto.new', { no: '' }); const isHi = (m: string) => !!m && (m === hiMsg || m.startsWith(newPre));
  useEffect(() => { if (isHi(toast)) { setHiT(toast); clearTimeout(hiTimer.current); hiTimer.current = setTimeout(() => setHiT(''), 3200); } }, [toast]); // eslint-disable-line
  useEffect(() => () => clearTimeout(hiTimer.current), []);
  const lowT = toast && !isHi(toast) ? toast : '';
  // ارتفاع شريط التبويب الفعلي ← --tabs-h (المساحة السفلى للصفحات والزر العائم تعتمد عليه)
  const tabsRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = tabsRef.current; if (!el || typeof ResizeObserver === 'undefined') return;
    const set = () => { const pb = parseFloat(getComputedStyle(el).paddingBottom) - 8; document.documentElement.style.setProperty('--tabs-h', Math.round(el.offsetHeight - Math.max(0, pb)) + 'px'); };
    const ro = new ResizeObserver(set); ro.observe(el); set(); return () => ro.disconnect();
  }, []);
  // v18-1: ارتفاع الزر العائم الفعلي ← --fab-h (الحشوة السفلية للقائمة = الشريط + 14 + الزر + 24 + المنطقة الآمنة، فآخر بطاقة ما يغطيها الزر)
  const fabRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = fabRef.current; if (!el || typeof ResizeObserver === 'undefined') return;
    const set = () => document.documentElement.style.setProperty('--fab-h', Math.round(el.offsetHeight) + 'px');
    const ro = new ResizeObserver(set); ro.observe(el); set(); return () => ro.disconnect();
  }, [fab]);
  // v20 (مواصفة المصمم 04:15): --hdr-bottom من أسفل .brand الحالي، ويُعاد حسابه لما يتغيّر الهيدر (ResizeObserver على الحاوية، أو offline/online، أو ظهور qbar). التقاطع صفر في الحالات الثلاث.
  const brandRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = brandRef.current; if (!el) return;
    const set = () => document.documentElement.style.setProperty('--hdr-bottom', Math.ceil(el.getBoundingClientRect().bottom) + 'px');
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(set) : null;
    if (ro) ro.observe(el);
    // .app بـ min-height:100dvh فما يتغيّر حجمه لما يظهر شريط؛ RO على .brand ما يلتقط تغيّر الموضع. نراقب أطفال الحاوية (offline / qbar) ونعيد الحساب من أسفل .brand الحالي.
    const app = appRef.current;
    let mo: MutationObserver | undefined;
    if (app && typeof MutationObserver !== 'undefined') {
      const watch = () => { if (ro) app.querySelectorAll('.offline,.qbar,.top').forEach((n) => ro.observe(n)); set(); };
      mo = new MutationObserver(watch);
      mo.observe(app, { childList: true });
      watch();
    } else set();
    return () => { ro?.disconnect(); mo?.disconnect(); document.documentElement.style.removeProperty('--hdr-bottom'); };
  }, [online, qs, hiT]);
  return (
    <div ref={appRef} className={'app' + (fab ? ' has-fab' : '') + (lowT ? ' has-toast' : '')}>
      {lowT && <LowToast msg={lowT} />}
      {hiT && <div className="toast low in hi" role="status">{hiT}</div>}
 {!online && <div className="offline">{T('offline')}</div>}
      {qs && <div className={'qbar ' + (qs.err ? 'bad' : '')} role="status">{qs.err ? <><span>{T('q.failed', { e: qs.err })}</span><span className="row-acts"><button className="btn sm" onClick={() => enqueue({ tid: qs.item.tid, action: qs.item.action, extra: qs.item.extra, imgs: qs.item.imgs })}>{T('retry')}</button><button className="btn sm ghost" aria-label={T('hide')} onClick={() => setQs(null)}>✕</button></span></> : <span>{qs.msg}</span>}</div>}
      <div className="top">
        <div className="brand" ref={brandRef}><b>{T('brand.name')}</b><span>{/^مكث/.test(S.tenant.name || '') ? T('app.sub') : D(S.tenant.name)}{S.me.test ? ' · ' + T('test') : ''}</span></div>
        <button className="icon-btn" aria-label={T('bell')} onClick={() => { setBell(!bell); if (unread) api('notices/read', {}).then(setS).catch(() => {}); }}>🔔{unread > 0 && <i className="dot">{unread}</i>}</button>
        <div className="avatar" title={S.me.name}>{initials(S.me.name)}</div>
      </div>
      {bell && <div className="sheet-bg" onClick={() => setBell(false)}><div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="h2">{T('bell')}</div>
        {notices.length === 0 ? <div className="empty-st">{T('bell.empty')}</div> : notices.map((n: Any) => <button key={n.id} className="row" onClick={() => { setBell(false); if (S.tickets.some((t: Any) => t.id === n.ticket_id)) setOpenId(n.ticket_id); }}><span>{noticeText(n)}</span><span className="mini">{since(S.now - n.at)}</span></button>)}
      </div></div>}
      <div className="body">
        {tab === 'home' && role === 'reporter' && <Reporter S={S} open={setOpenId} greet={greet} />}
        {tab === 'home' && role === 'tech' && <Tech S={S} open={setOpenId} greet={greet} />}
        {tab === 'home' && role === 'admin' && <AdminList S={S} open={setOpenId} noTest={noTest} setNoTest={setNoTest} />}
        {tab === 'reports' && <Reports S={S} noTest={noTest} setNoTest={setNoTest} />}
        {tab === 'settings' && <Settings S={S} setS={setS} api={api} say={say} logout={logout} refresh={refresh} />}
      </div>
      {fab && <button ref={fabRef} className="fab" onClick={() => setWiz({})}>{T('fab')}</button>}
      <nav className="tabs" ref={tabsRef}>{tabs.map(([k, e, t]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}><span>{e}</span>{t}</button>)}</nav>
      {wiz && <Wizard key={JSON.stringify(wiz)} S={S} setS={setS} api={api} say={say} start={wiz} close={() => { setWiz(null); refresh(); }} again={(p: Any) => setWiz({ ...p, n: Math.random() })} openT={(id: string) => { setWiz(null); setOpenId(id); }} />}
      {tOpen && <Detail S={S} t={tOpen} setS={setS} api={api} say={say} enqueue={enqueue} close={() => setOpenId(null)} />}
    </div>);
}

// نص التنبيه بلغة صاحبه: المفتاح والمتغيرات محفوظة مع التنبيه (k, v). القديم بدون مفتاح يطلع نصه زي ما هو
// د22: «انسند لك» صار فيه التصنيف والعطل. التنبيهات القديمة (بدون cat) تنعرض بالنص القديم n.assigned0 بلغة صاحبها
const noticeText = (n: Any) => { if (!n.k) return n.text; const v = { ...(n.v || {}) }; if (n.k === 'n.assigned' && !v.cat) return T('n.assigned0', v); for (const x of ['cat', 'issue', 'r']) if (v[x]) v[x] = D(String(v[x])); const s = T(n.k, v); return s === n.k ? n.text : s; };
function useLookup(S: Any) {
  return useMemo(() => ({ place: (id: string) => S.places.find((p: Any) => p.id === id), cat: (id: string) => S.categories.find((c: Any) => c.id === id), user: (id: string) => S.users.find((u: Any) => u.id === id) }), [S]);
}
function Timer({ t, now }: Any) {
  if (!OPEN.includes(t.status)) return null;
  const left = t.due_at - now; const late = left < 0;
  return <span className={'chip ' + (late ? 'late' : left < 3600e3 ? 'soon' : '')}>{late ? T('timer.late', { t: ago(-left) }) : T('timer.left', { t: ago(left) })}</span>;
}
// v18-1: يوم الرياض (UTC+3 ثابت، بدون توقيت صيفي) ← شارة «جديد» على بلاغ انفتح اليوم
const rDay = (ms: number) => Math.floor((ms + 3 * 3600e3) / 86400e3);
function TCard({ S, t, open, i = 0, hidePlace, fresh }: Any) {
  const L = useLookup(S); const c = L.cat(t.category_id); const p = L.place(t.place_id); const tech = L.user(t.tech_id);
  return (
    <button className={'card tcard s-' + t.status} style={{ animationDelay: `${i * 30}ms` }} onClick={() => open(t.id)}>
      <div className="tc-ic">{c?.icon || '🔧'}</div>
      <div className="tc-b">
        <div className="ttl">{D(t.issue)}{t.reopen_count > 0 && OPEN.includes(t.status) && <span className="chip late" style={{ marginInlineStart: 6 }}>{T('badge.back')}</span>}{fresh && t.created_at && rDay(t.created_at) === rDay(S.now) && <span className="chip new-b">{T('badge.new')}</span>}</div>
        <div className="sub">{hidePlace ? '' : `${D(p?.name) || ''} · `}<bdi>#{t.no}</bdi>{tech ? ` · ${PN(tech.name)}` : ''}</div>
        <div className="chips">{t.status === 'cancelled' ? <span className="chip st-cancelled">🚫 {T('st.cancelled')}{t.cancel_reason ? ': ' + D(t.cancel_reason) : ''}</span> : <><span className={'chip st-' + t.status}>{stLabel(t, S.me.role)}</span>{t.priority !== 'normal' && OPEN.concat('done').includes(t.status) && <span className="chip">{PE[t.priority]} {prT(t.priority)}</span>}<Timer t={t} now={S.now} />{t._pending && <span className="chip">{T('saving')}</span>}</>}</div>
      </div>
    </button>);
}
function Reporter({ S, open, greet }: Any) {
  const L = useLookup(S);
  const act = S.tickets.filter((t: Any) => OPEN.includes(t.status) || t.status === 'done');
  const confirm = act.filter((t: Any) => t.status === 'done');
  // الرئيسية تجمع البلاغات حسب المكان
  const groups = useMemo(() => { const m = new Map<string, Any[]>(); act.filter((t: Any) => t.status !== 'done').forEach((t: Any) => { m.set(t.place_id, [...(m.get(t.place_id) || []), t]); }); return [...m.entries()]; }, [act]);
  const past = S.tickets.filter((t: Any) => t.status === 'closed' || t.status === 'cancelled').slice(0, 8); // الملغي هنا بشارة رمادية، وما ينحسب في عدّاد المكان
  return (<>
    <div className="hello">{greet} {firstName(S.me.name)} 👋</div>
    {confirm.length > 0 && <><div className="h2">{T('rep.awaiting')}</div>{confirm.map((t: Any, i: number) => <TCard key={t.id} S={S} t={t} open={open} i={i} />)}</>}
    {groups.length === 0 && confirm.length === 0 && <div className="empty-st">{T('rep.empty')}<br /><span className="mini">{T('rep.empty2')}</span></div>}
    {groups.map(([pid, ts]) => <div key={pid}><div className="h2">📍 {D(L.place(pid)?.name)} <span className="mini">{num(ts.length)}</span></div>{ts.map((t: Any, i: number) => <TCard key={t.id} S={S} t={t} open={open} i={i} hidePlace />)}</div>)}
    {past.length > 0 && <><div className="h2 muted">{T('past')}</div>{past.map((t: Any) => <TCard key={t.id} S={S} t={t} open={open} />)}</>}
  </>);
}
function Tech({ S, open, greet }: Any) {
  const mine = S.tickets.filter((t: Any) => OPEN.includes(t.status));
  const order = (t: Any) => (t.reopen_count && OPEN.includes(t.status) ? -1 : 0) + ['urgent', 'high', 'normal', 'low'].indexOf(t.priority);
  const now = mine.filter((t: Any) => t.status === 'in_progress');
  const queue = mine.filter((t: Any) => t.status !== 'in_progress').sort((a: Any, b: Any) => order(a) - order(b) || a.due_at - b.due_at);
  const done = S.tickets.filter((t: Any) => t.status === 'done' || t.status === 'closed').slice(0, 6);
  return (<>
    <div className="hello">{greet} {firstName(S.me.name)} 🔧</div>
    <div className="stats3"><div><b>{num(queue.length)}</b><span className="s3l">{T('tech.waiting')}</span></div><div><b>{num(now.length)}</b><span className="s3l">{T('tech.now')}</span></div><div><b>{num(mine.filter((t: Any) => t.due_at < S.now).length)}</b><span className="s3l">{T('tech.late')}</span></div></div>
    {now.length > 0 && <><div className="h2">{T('tech.nowH')}</div>{now.map((t: Any, i: number) => <TCard key={t.id} S={S} t={t} open={open} i={i} />)}</>}
    <div className="h2">{T('tech.waiting')}</div>
    {queue.length === 0 ? <div className="empty-st">{T('tech.none')}</div> : queue.map((t: Any, i: number) => <TCard key={t.id} S={S} t={t} open={open} i={i} />)}
    {done.length > 0 && <><div className="h2 muted">{T('tech.done')}</div>{done.map((t: Any) => <TCard key={t.id} S={S} t={t} open={open} />)}</>}
  </>);
}
function TestChip({ S, noTest, setNoTest }: Any) {
  const testN = S.tickets.filter((t: Any) => t.test_ticket).length;
  return (<>
    <div className="filters" style={{ marginTop: 4 }}><button className={'fchip ' + (noTest ? 'on' : '')} aria-pressed={noTest} onClick={() => setNoTest(!noTest)}>{T('noTest')} <b>{num(testN)}</b></button></div>
    <div className="mini" style={{ margin: '-2px 4px 8px' }}>{noTest ? T('noTest.on', { n: num(testN) }) : T('noTest.off', { n: num(testN) })}</div>
  </>);
}
function AdminList({ S: S0, open, noTest, setNoTest }: Any) {
  // نفس فلتر التقارير: الأرقام والقائمة بدون بلاغات الاختبار لما يكون مفعّل
  const S = noTest ? { ...S0, tickets: S0.tickets.filter((t: Any) => !t.test_ticket) } : S0;
  const [f, setF] = useState('open'); const [q, setQ] = useState(''); const [cat, setCat] = useState(''); const [hotel, setHotel] = useState('');
  const L = useLookup(S);
  const F: Record<string, (t: Any) => boolean> = { open: (t) => OPEN.includes(t.status), unassigned: (t) => t.status === 'new', late: (t) => OPEN.includes(t.status) && t.due_at < S.now, reopened: (t) => t.reopen_count > 0 /* «رجعت» = مرة على الأقل، نفس التقارير */, done: (t) => t.status === 'done', closed: (t) => t.status === 'closed' || t.status === 'cancelled', all: () => true };
  // v23 (قرار غوجي 08:42): البحث يدوّر في كل الحالات (q.trim() ? F.all : F[f]) عشان بلاغ «تنتظر تأكيد» أو «مقفلة» أو ملغي يلقاه المسؤول من الفلتر الافتراضي. شريحة «الكل» تنوّر وقت البحث (بدون مفتاح i18n)، والضغط على شريحة يمسح البحث، والفلتر المختار يرجع لما ينمسح البحث
  const qn = toLatin(q).replace(/#/g, '').trim().toLowerCase(); // v24 (جولة V26 P1/P2): «١٠٨٦» و«#1086» و« 1086 » = 1086
  const fv = qn ? 'all' : f;
  const list = S.tickets.filter(qn ? F.all : F[f]).filter((t: Any) => !cat || t.category_id === cat).filter((t: Any) => !hotel || L.place(t.place_id)?.hotel_id === hotel)
    .filter((t: Any) => !qn || toLatin(`${t.no} ${t.issue} ${D(t.issue)} ${t.desc || ''} ${L.place(t.place_id)?.name} ${D(L.place(t.place_id)?.name)}`).toLowerCase().includes(qn)); // ن-2 (غوجي 10:31): الأرقام تتطبّع في النص المبحوث فيه كمان
  const n = (k: string) => S.tickets.filter(F[k]).length;
  const chips: [string, string][] = ['open', 'unassigned', 'late', 'reopened', 'done', 'closed', 'all'].map((k) => [k, T('f.' + k)]);
  return (<>
    <div className="stats3"><div><b>{num(n('open'))}</b><span className="s3l">{T('adm.open')}</span></div><div className={n('unassigned') ? 'warn' : ''}><b>{num(n('unassigned'))}</b><span className="s3l">{T('adm.unassigned')}</span></div><div className={n('late') ? 'bad' : ''}><b>{num(n('late'))}</b><span className="s3l">{T('adm.late')}</span></div></div>
    {!S0.me?.test && <TestChip S={S0} noTest={noTest} setNoTest={setNoTest} />}
    <input className="inp" placeholder={T('adm.search')} value={q} onChange={(e) => setQ(e.target.value)} />
    <div className="filters">{chips.map(([k, t]) => <button key={k} className={'fchip ' + (fv === k ? 'on' : '')} aria-pressed={fv === k} onClick={() => { setF(k); setQ(''); }}>{t} <b>{num(n(k))}</b></button>)}</div>
    <div className="filters">
      {S.hotels.length > 1 && <select className="fchip" value={hotel} onChange={(e) => setHotel(e.target.value)}><option value="">{T('adm.allHotels')}</option>{S.hotels.map((h: Any) => <option key={h.id} value={h.id}>{D(h.name)}</option>)}</select>}
      <select className="fchip" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">{T('adm.allCats')}</option>{S.categories.map((c: Any) => <option key={c.id} value={c.id}>{c.icon} {D(c.name)}</option>)}</select>
    </div>
    {fv === 'reopened' && <div className="mini" style={{ margin: '0 4px 8px' }}>{T('f.reopenedHint')}</div>}
    {list.length === 0 ? <div className="empty-st">{T('empty')}</div> : list.map((t: Any, i: number) => <TCard key={t.id} S={S} t={t} open={open} i={i} fresh />)}
  </>);
}
// v23 (قرار المصمم 064c3b54): خلية التكلفة 17px دايم لو القيمة تكفي المربع، وتصغر بس لما تكون أعرض منه، لأكبر حجم يكفي (بالقياس الفعلي مو بالتقدير). حد أدنى 12px، و11.7px بس للحالة اللي 12 ما يكفيها
const COST_MIN = 12; // v24 (قرار المصمم 9f7cb162): أقل حجم 12px. ولو الرقم ما كفى بسطر على 12px يلتف عند فواصل الآلاف بس (<wbr>)، والصف كله يطول معه
function CostB({ text }: { text: string }) { // text = الرقم بس بفواصله (العملة في التسمية r.costSar)
  const r = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const b = r.current; const box = b?.parentElement; if (!b || !box) return;
    const fit = () => {
      b.classList.remove('s3-wrap');
      // المساحة = عرض محتوى المربع بالكسور (b نفسه يتمدد مع النص لأن المربع flex عمودي بالوسط)
      const cs = getComputedStyle(box); const w = box.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
      const rg = document.createRange(); rg.selectNodeContents(b); const fits = (px: number | '') => { b.style.fontSize = px ? px + 'px' : ''; return rg.getBoundingClientRect().width <= w - 2; }; // ن-1 (غوجي 09:25 d580cf7a): هامش 2px (1px لكل جهة)
      if (!w || fits('')) return;
      let lo = Math.round(COST_MIN * 10), hi = 169; // بالعُشر: أكبر حجم بين الحد الأدنى و16.9 يكفي (عرض الخط مو خطي تمامًا مع الحجم، فنقيس)
      if (!fits(lo / 10)) { b.classList.add('s3-wrap'); return; } // 12px وما كفى: يلتف عند <wbr> بعد الفواصل
      while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (fits(mid / 10)) lo = mid; else hi = mid - 1; }
      fits(lo / 10);
    };
    const safe = () => { try { fit(); } catch { b.style.fontSize = '12px'; } }; safe(); const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(safe) : null; ro?.observe(box); document.fonts?.ready.then(safe).catch(() => {}); // ن-2 (غوجي 09:24): بدون RO أو مع أي خطأ بالقياس الصفحة ما تطيح، والخلية 12px
    return () => ro?.disconnect();
  }, [text]);
  return <b ref={r} className="s3-cost">{(text.match(/[^,٬]+[,٬]?/g) ?? [text]).map((g, i) => <Fragment key={i}>{i ? <wbr /> : null}{g}</Fragment>)}</b>;
}
function Reports({ S, noTest, setNoTest }: Any) {
  // «بدون بلاغات الاختبار»: نفس الإعداد المشترك مع قائمة البلاغات (مفعّل افتراضيًا لين التشغيل الفعلي، ويتذكره الجهاز)
  const tickets = noTest ? S.tickets.filter((t: Any) => !t.test_ticket) : S.tickets;
  const s = (noTest && S.statsReal) || S.stats; if (!s) return null; const L = useLookup(S);
  const h = (m: number) => (m ? (m < 60 ? T('ago.m', { n: num(m) }) : T('ago.h', { n: num(Math.round(m / 6) / 10) })) : '—');
  const byCat = S.categories.map((c: Any) => ({ ...c, n: tickets.filter((t: Any) => t.category_id === c.id).length })).filter((c: Any) => c.n).sort((a: Any, b: Any) => b.n - a.n);
  const max = Math.max(1, ...byCat.map((c: Any) => c.n));
  const reopened = tickets.filter((t: Any) => t.reopen_count > 0).length;
  // تصدير Excel (CSV) بنفس الفلتر الحالي
  const [exp, setExp] = useState('');
  const exportXls = async () => {
    setExp(T('wait'));
    try {
      const r = await fetch('/api/reports/export', { method: 'POST', headers: { 'content-type': 'application/json','x-makth-actor':OP_ACTOR||'' }, body: JSON.stringify({ noTest }), credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) { const x = await r.json().catch(() => ({})); throw new Error(E(x.error || '', x.code, x.vars) || T('r.expFail')); }
      const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a');
      a.href = url; a.download = `${T('r.expFile')}_${new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10)}.xlsx`; // تاريخ الرياض
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
      setExp(T('r.expDone', { n: num(+(r.headers.get('x-rows') || 0)) }));
    } catch (e: Any) { setExp(e.message || T('r.expFail')); }
  };
  return (<>
    {!S.me?.test && <TestChip S={S} noTest={noTest} setNoTest={setNoTest} />}
    <button className="btn ghost big" onClick={exportXls} disabled={exp === T('wait')}>{T('r.export')}{noTest ? ' ' + T('r.exportNoTest') : ''}</button>
    {exp && <div className="mini" style={{ margin: '4px 4px 8px' }} role="status">{exp}</div>}
    <div className="h2">{T('r.title')}</div>
    <div className="stats3"><div><b>{num(s.total)}</b><span className="s3l">{T('r.tickets')}</span></div><div><b>{h(s.avgAcceptMin)}</b><span className="s3l">{T('r.avgAcc')}</span></div><div><b>{h(s.avgFixMin)}</b><span className="s3l">{T('r.avgFix')}</span></div></div>
    <div className="stats3"><div className={s.overdue ? 'bad' : ''}><b>{num(s.overdue)}</b><span className="s3l">{T('r.late')}</span></div><div className={reopened ? 'warn' : ''}><b>{num(reopened)}</b><span className="s3l">{T('r.back')}</span></div><div className="s3-cost-cell"><CostB text={num(s.cost || 0)} /><span className="s3l">{T('r.costSar')}</span></div></div>
    <div className="mini" style={{ margin: '-4px 4px 10px' }}>{T('r.backHint')}</div>
    {byCat.length > 0 && <div className="card"><div className="h2" style={{ marginTop: 0 }}>{T('r.byCat')}</div>{byCat.map((c: Any) => <div key={c.id} className="bar"><span>{c.icon} {D(c.name)}</span><i style={{ width: `${(c.n / max) * 100}%` }} /><b>{num(c.n)}</b></div>)}</div>}
    {s.techs?.length > 0 && <div className="card"><div className="h2" style={{ marginTop: 0 }}>{T('r.techs')}</div>{s.techs.map((x: Any) => <div key={x.id} className="row"><span>{PN(x.name)}</span><span className="mini">{T('r.techRow', { done: num(x.done), open: num(x.open), avg: h(x.avgMin) })}</span></div>)}</div>}
    {s.topPlaces?.length > 0 && <div className="card"><div className="h2" style={{ marginTop: 0 }}>{T('r.places')}</div>{s.topPlaces.map((x: Any) => <div key={x.id} className="row"><span>{D(L.place(x.id)?.name) || '—'}</span><b>{num(x.n)}</b></div>)}</div>}
  </>);
}

function PhotoBtn({ label, onPick, preview, busy, small }: Any) {
  const ref = useRef<HTMLInputElement>(null);
  return (<>
    <input ref={ref} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) onPick(await compress(f)); e.target.value = ''; }} />
    <button type="button" className={'photo ' + (preview ? 'has ' : '') + (small ? 'small' : '')} onClick={() => ref.current?.click()} disabled={busy}>{preview ? <img src={preview} alt="" /> : <span>📷 {label}</span>}</button>
  </>);
}
const recent = { get: (k: string) => ls.get('sora_recent_' + k, []) as string[], push: (k: string, id: string) => ls.set('sora_recent_' + k, [id, ...recent.get(k).filter((x) => x !== id)].slice(0, 6)) };

function Wizard({ S, setS, api, say, start, close, again, openT }: Any) {
  const L = useLookup(S);
  const [step, setStep] = useState(start.place_id ? 'cat' : 'place');
  const [place, setPlace] = useState<string>(start.place_id || ''); const [cat, setCat] = useState(''); const [issue, setIssue] = useState('');
  const [other, setOther] = useState(false); const [desc, setDesc] = useState('');
  const [img, setImg] = useState(''); const [prio, setPrio] = useState('normal'); const [busy, setBusy] = useState(false);
  const [q, setQ] = useState(''); const [dup, setDup] = useState<Any>(null); const [done, setDone] = useState<Any>(null);
  const session: Any[] = start.session || [];
  const places = S.places.filter((p: Any) => p.active);
  // آخر الأماكن: حسب آخر استخدام فعلي (بلاغاتي من الخادم أحدث شي أول)، وبعدها المحفوظ في الجهاز
  const rp: string[] = [...new Set([...S.tickets.filter((t: Any) => t.reporter_id === S.me.id).sort((a: Any, b: Any) => b.created_at - a.created_at).map((t: Any) => t.place_id), ...recent.get('place')])];
  const rc: string[] = [...new Set([...S.tickets.filter((t: Any) => t.reporter_id === S.me.id && t.place_id === place).sort((a: Any, b: Any) => b.created_at - a.created_at).map((t: Any) => t.category_id), ...recent.get('cat')])];
  const sortedPlaces = [...places].sort((a: Any, b: Any) => { const ia = rp.indexOf(a.id), ib = rp.indexOf(b.id); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
  const shownPlaces = q ? places.filter((p: Any) => `${p.name} ${p.hotel} ${D(p.name)} ${D(p.hotel)}`.toLowerCase().includes(q.toLowerCase())) : sortedPlaces;
  const cats = [...S.categories.filter((c: Any) => c.active)].sort((a: Any, b: Any) => { const ia = rc.indexOf(a.id), ib = rc.indexOf(b.id); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
  const C = L.cat(cat); const P = L.place(place);
  const openHere = (cid: string) => S.open.filter((t: Any) => t.place_id === place && t.category_id === cid);
  const pickIssue = (i: string) => {
    setIssue(i); setOther(false); setPrio(C?.prio?.[i] || 'normal');
    const d = openHere(cat).find((t: Any) => t.issue === i) || openHere(cat)[0];
    if (d) setDup(d); else setStep('review');
  };
  // الإرسال: شاشة «وصل» تطلع على طول، والصورة والبلاغ يرسلون بالخلفية. البلاغ ينحفظ في الجهاز قبل الإرسال (ما يضيع لو انقفل التطبيق)
  const send = async (iss = issue) => {
    if (busy) return; setBusy(true);
    const payload: Any = { place_id: place, category_id: cat, issue: iss, desc: desc.trim(), priority: prio, client_id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) };
    const actor=OP_ACTOR;const box = () => ls.get('sora_outbox', [],actor) as Any[]; const drop = () => ls.set('sora_outbox', box().filter((b: Any) => b.client_id !== payload.client_id),actor);
    liveReports.add(actor+':'+payload.client_id);
    ls.set('sora_outbox', [...box(), { ...payload, _img: img || undefined }],actor); recent.push('place', place); recent.push('cat', cat);
    setDone({ pending: true, issue: iss === 'أخرى' ? desc.split('\n')[0] : iss, tech: '', cid: payload.client_id }); // د20: ما نخمّن الفني قبل رد الخادم
    if (navigator.vibrate) navigator.vibrate(20);
    try {
      let noPhoto = false; // د18 (UX v11-1): لو التخزين موقوف، البلاغ ما يضيع: ينرسل بدون صورة ونقوله
      if (img) { try { payload.photo_id = (await api('upload', { image: img, kind: 'report' })).id; } catch (e: Any) { if (e.code !== 'err.uploadOff') throw e; noPhoto = true; } }
      if(payload.photo_id)ls.set('sora_outbox',box().map((x:Any)=>x.client_id===payload.client_id?{...x,photo_id:payload.photo_id,_img:undefined}:x),actor);
      const d = await api('tickets', payload); drop(); setS(d); if (noPhoto) say(T('up.noPhoto'));
      setDone((o: Any) => ({ ...o, pending: false, no: d.ticket.no, id: d.ticket.id, tech: d.ticket.tech_id ? d.ticket.tech_name || (d.users || []).find((x: Any) => x.id === d.ticket.tech_id)?.name || '' : '', issue: d.ticket.issue })); // د20 (v13-1): اسم الفني من رد الخادم نفسه (L كانت قديمة فيطلع «المسؤول يحدد» مع إن الإسناد تم)
    } catch (e: Any) {
      if (preserveQueuedWork(e)) setDone((o: Any) => ({ ...o, pending: false, offline: true }));
      else { drop(); setDone(null); say(e.message); }
    }
    liveReports.delete(actor+':'+payload.client_id);setBusy(false);
  };
  const back = () => { if (dup) return setDup(null); if (step === 'review') return setStep('issue'); if (step === 'issue') return setStep('cat'); if (step === 'cat' && !start.place_id) return setStep('place'); close(); };
  const title = T('wiz.' + step);

  if (done) {
    const all = [...session, { ...done, place: P?.name }];
    const openN = S.tickets.filter((t: Any) => t.place_id === place && OPEN.includes(t.status)).length;
    return (<div className="sheet-bg"><div className="wiz done-st">
      <div className="check">{done.pending ? <span className="spin" /> : '✓'}</div>
      <div className="ttl" style={{ fontSize: 22 }}>{done.offline ? T('done.saved') : done.pending ? T('done.sentP') : T('done.sent', { no: done.no })}</div>
      <div className="sub" style={{ marginTop: 6 }}>{done.offline ? '' : done.pending ? T('sendingQ') : done.tech ? T('done.tech', { name: D(done.tech) }) : T('done.admin')}</div>
      <button className="btn pri big" style={{ marginTop: 22 }} onClick={() => again({ place_id: place, session: all })}>{T('another', { place: D(P?.name) })}</button>
      <button className="btn ghost big" onClick={close}>{T('ok')}</button>
      <div className="card" style={{ marginTop: 18, textAlign: 'start' }}><div className="mini" style={{ marginBottom: 6 }}>{T('session', { place: D(P?.name), n: num(Math.max(openN, all.length)) })}</div>{all.map((x: Any, i: number) => <button key={i} className="row" disabled={!x.id} onClick={() => x.id && openT(x.id)}><span>{D(x.issue)}</span><span className="mini">{D(x.place)} {x.no ? '· #' + x.no : x.pending ? '· ' + T('sending') : '· ' + T('savedTag')}</span></button>)}</div>
    </div></div>);
  }
  return (
    <div className="sheet-bg"><div className="wiz">
      <div className="wiz-top"><button className="icon-btn" aria-label={T('back')} onClick={back}>{dirOf(LANG) === 'rtl' ? '→' : '←'}</button><div className="wiz-t">{title}</div><button className="icon-btn" aria-label={T('close')} onClick={close}>✕</button></div>
      <div className="crumbs">{P && <button className="chip" onClick={() => { setStep('place'); setDup(null); }}>📍 {D(P.name)}</button>}{C && step !== 'cat' && <button className="chip" onClick={() => { setStep('cat'); setDup(null); }}>{C.icon} {D(C.name)}</button>}{issue && step === 'review' && <span className="chip">{D(issue)}</span>}</div>

      {step === 'place' && <>
        {places.length > 8 && <input className="inp" autoFocus placeholder={T('wiz.search')} value={q} onChange={(e) => setQ(e.target.value)} inputMode="search" />}
        {places.length === 0 && <div className="empty-st">{T('wiz.noPlaces')}</div>}
        <div className="grid2">{shownPlaces.map((p: Any) => <button key={p.id} className={'tile ' + (rp[0] === p.id && !q ? 'sug' : '')} onClick={() => { setPlace(p.id); setStep('cat'); }}><b>{D(p.name)}</b>{S.hotels.length > 1 && <span className="mini">{D(p.hotel)}</span>}{rp[0] === p.id && !q && <span className="mini">{T('wiz.lastPlace')}</span>}</button>)}</div>
      </>}

      {step === 'cat' && <div className="grid2">{cats.map((c: Any) => { const n = openHere(c.id).length; return <button key={c.id} className={'tile big ' + (rc[0] === c.id ? 'sug' : '')} onClick={() => { setCat(c.id); setStep('issue'); if (c.issues?.length) { setIssue(''); setOther(false); } else { setOther(true); setIssue('أخرى'); setPrio('normal'); } }}><span className="emo">{c.icon}</span><b>{D(c.name)}</b>{n > 0 && <span className="mini warn-t">{T('wiz.openHere', { n: num(n) })}</span>}</button>; })}</div>}

      {step === 'issue' && C && !dup && <>
        {openHere(cat).length > 0 && (() => { const o = openHere(cat)[0]; return <div className="card dup fade" role="alert">
          <div className="ttl">⚠️ {T('dup.title')}{openHere(cat).length > 1 ? ` (${num(openHere(cat).length)})` : ''}</div>
          <div className="sub">#{o.no} · {D(o.issue)} · {o.tech ? T('dup.at', { tech: D(o.tech) }) : T('dup.wait')} · {stLabel(o)}</div>
          <div className="row2" style={{ marginTop: 10 }}><button className="btn pri" onClick={() => S.tickets.some((t: Any) => t.id === o.id) ? openT(o.id) : (say(T('dup.ok')), close())}>{T('dup.follow')}</button><button className="btn ghost" onClick={(e) => (e.currentTarget.closest('.dup') as HTMLElement)?.nextElementSibling?.scrollIntoView({ behavior: 'smooth' })}>{T('dup.new')} ↓</button></div>
        </div>; })()}
        <div className="list">{C.issues.map((i: string) => { const o = openHere(cat).find((t: Any) => t.issue === i); return <button key={i} className={'opt ' + (o ? 'flag' : '')} onClick={() => pickIssue(i)}><span>{D(i)}</span>{o ? <span className="chip soon">{T('wiz.openNo', { no: o.no })}</span> : <span className="mini">{PE[C.prio?.[i] || 'normal']}</span>}</button>; })}
          <button className={'opt ' + (other ? 'on' : '')} onClick={() => { setOther(true); setIssue('أخرى'); setPrio('normal'); }}><span>{T('wiz.other')}</span></button>
        </div>
        {other && <div className="card fade">
          <textarea className="inp" autoFocus rows={3} placeholder={T('wiz.otherPh')} value={desc} onChange={(e) => setDesc(e.target.value)} onFocus={(e) => { const el = e.currentTarget; setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300); }} />
          <div className="row2"><PhotoBtn small label={T('photo')} preview={img} onPick={setImg} /><div className="prios">{CHIPS.map((k) => <button key={k} className={'pchip ' + (prio === k ? 'on' : '')} onClick={() => setPrio(k)}>{PE[k]} {prT(k)}</button>)}</div></div>
        </div>}
        {other && <button className="btn pri big sticky" disabled={(!desc.trim() && !img) || busy} onClick={() => send('أخرى')}>{busy ? T('sending') : T('send')}</button>}
      </>}

      {dup && <div className="card dup fade">
        <div className="ttl">{T('dup.title')}</div>
        <div className="sub">#{dup.no} · {D(dup.issue)} · {dup.tech ? T('dup.at', { tech: D(dup.tech) }) : T('dup.wait')} · {stLabel(dup)}</div>
        <div className="row2" style={{ marginTop: 12 }}>
          <button className="btn pri" onClick={() => S.tickets.some((t: Any) => t.id === dup.id) ? openT(dup.id) : (say(T('dup.ok')), close())}>{T('dup.follow')}</button>
          <button className="btn ghost" onClick={() => { setDup(null); setStep('review'); }}>{T('dup.new')}</button>
        </div>
      </div>}

      {step === 'review' && !dup && C && <>
        <div className="card summary">
          <div className="sum-ic">{C.icon}</div>
          <div><div className="ttl">{D(issue)}</div><div className="sub">{D(P?.name)} · {D(C.name)}{C.tech_id ? ' · ' + T('review.to', { name: PN(L.user(C.tech_id)?.name) || T('role.tech'), li: li(L.user(C.tech_id)?.name || 'الفني') }) : ''}</div></div>
        </div>
        <div className="mini" style={{ margin: '14px 4px 6px' }}>{T('review.prio')}</div>
        <div className="prios">{(prio === 'low' || C.prio?.[issue] === 'low' ? ['low', ...CHIPS] : CHIPS).map((k) => <button key={k} className={'pchip ' + (prio === k ? 'on' : '')} aria-pressed={prio === k} onClick={() => setPrio(k)}>{PE[k]} {prT(k)}<small>{within(S, k, P?.hotel_id, C.id)}</small></button>)}</div>
        {/* الملاحظة ظاهرة على طول (مو ورا زر)، ولما ينفتح الكيبورد تنزاح لمكان ظاهر فوق زر «أرسل» */}
        <label className="mini" htmlFor="wiz-note" style={{ display: 'block', margin: '14px 4px 6px' }}>✍️ {T('noteOpt')}</label>
        <textarea id="wiz-note" className="inp note-in" rows={2} placeholder={T('notePh')} value={desc} onChange={(e) => setDesc(e.target.value)} onFocus={(e) => keepVisible(e.currentTarget)} />
        <div className="row2" style={{ marginTop: 10 }}>
          <PhotoBtn small label={T('photoOpt')} preview={img} onPick={setImg} />
        </div>
        <button className="btn pri big sticky" disabled={busy} onClick={() => send()}>{busy ? T('sending') : T('send')}</button>
      </>}
    </div></div>);
}

function Detail({ S, t, setS, api, say, enqueue, close }: Any) {
  const L = useLookup(S); const me = S.me; const role = me.role;
  const c = L.cat(t.category_id); const p = L.place(t.place_id); const tech = L.user(t.tech_id); const rep = L.user(t.reporter_id);
  const [ask, setAsk] = useState<Any>(null); const [note, setNote] = useState(''); const [pick, setPick] = useState('');
  const [before, setBefore] = useState(''); const [after, setAfter] = useState('');
  const [inv, setInv] = useState<Any>(null); const [zoom, setZoom] = useState('');
  const isTech = role === 'tech' && t.tech_id === me.id, isAdmin = role === 'admin', isRep = t.reporter_id === me.id;
  // كل إجراء يبان على طول (تحديث متفائل)، ويروح للطابور: يرفع الصورة بالخلفية ويحفظ
  const wd = ask === 'cancel' && isRep && !isAdmin; // v17: ورقة السحب عند المبلّغ («سبب السحب» و«تأكيد السحب»). إلغاء المسؤول ما يتغيّر
  const busy = ''; // الأزرار ما تتعطل: الطابور يرتّب الإجراءات بالتسلسل
  const run = (action: string, extra: Any = {}, imgs?: Any[]) => { enqueue({ tid: t.id, action, extra, imgs }); setAsk(null); setNote(''); setPick(''); };
  const startWith = (img: string) => img ? run('start', {}, [{ field: 'before_id', kind: 'before', data: img }]) : say(T('need.before'));
  const doneWith = (img: string) => img ? run('done', {}, [{ field: 'after_id', kind: 'after', data: img }]) : say(T('need.after'));
  const saveInv = () => { run('invoice', { amount: inv.amount || '', note: inv.note || '' }, [{ field: 'attachment_id', kind: 'invoice', data: inv.img }]); setInv(null); say(T('inv.saved')); };
  const reopen = (chip: string, txt: string) => { run('reopen', { note: [chip, txt.trim()].filter(Boolean).join(' · ') || 'ما انحل' }); say(T('reopen.sent', { name: D(tech?.name) || T('role.tech'), li: li(tech?.name) || 'للفني' })); };
  const step = t.status === 'cancelled' ? -1 : FLOW.indexOf(t.status === 'on_hold' ? 'in_progress' : t.status);
  const lastReopen = [...t.events].reverse().find((e: Any) => e.type === 'reopened');
  const techs = S.users.filter((u: Any) => u.role === 'tech' && u.active);
  const total = t.invoices.reduce((a: number, i: Any) => a + (i.amount || 0), 0);

  return (
    <div className="sheet-bg"><div className="wiz detail">
      <div className="wiz-top"><button className="icon-btn" aria-label={T('back')} onClick={close}>{dirOf(LANG) === 'rtl' ? '→' : '←'}</button><div className="wiz-t">{T('d.title', { no: t.no })}</div><span style={{ width: 44 }} /></div>
      {t.reopen_count > 0 && OPEN.includes(t.status) && <div className="card bad-card"><b>{T('badge.back')}</b>{lastReopen?.note && <div className="sub">«{D(lastReopen.note)}»{t.reopen_count > 1 ? ' · ' + T('d.times', { n: num(t.reopen_count) }) : ''} <Tr s={lastReopen.note} /></div>}</div>}
      <div className="card"><div className="d-head"><span className="emo">{c?.icon}</span><div><div className="ttl">{D(t.issue)} <Tr s={D(t.issue) === t.issue ? t.issue : ''} /></div><div className="sub">📍 {D(p?.name)}{S.hotels.length > 1 ? ` · ${D(p?.hotel)}` : ''} · {D(c?.name)}</div></div></div>
        {t.desc && <div className="desc">{t.desc} <Tr s={t.desc} /></div>}
        <div className="chips"><span className={'chip st-' + t.status}>{stLabel(t, role)}</span><span className="chip">{PE[t.priority]} {prT(t.priority)}</span><Timer t={t} now={S.now} />{t._pending && <span className="chip">{T('saving')}</span>}</div>
        {t.photo && <Pic className="thumb" src={t.photo} onClick={() => setZoom(t.photo)} />}
        <div className="mini" style={{ marginTop: 8 }}>{PN(rep?.name)} · {since(S.now - t.created_at)}{tech ? ' · ' + T('d.tech', { name: PN(tech.name) }) : ''}</div>
      </div>
      {step >= 0 && <div className="steps">{FLOW.map((s, i) => <div key={s} className={i <= step ? 'on' : ''}><i />{s === 'done' ? T('ev.done') : T('st.' + s)}</div>)}</div>}
      {t.status === 'on_hold' && t.hold_reason && <div className="card warn-card">{T('d.hold', { r: D(t.hold_reason) })} <Tr s={D(t.hold_reason) === t.hold_reason ? t.hold_reason : ''} /></div>}
      {(t.close_reason || t.cancel_reason) && <div className="card">{t.status === 'cancelled' ? T('d.cancelled', { r: D(t.cancel_reason) }) : T('d.closedFor', { r: D(t.close_reason) })} <Tr s={((x) => (D(x) === x ? x : ''))(t.status === 'cancelled' ? t.cancel_reason : t.close_reason)} /></div>}
      {(t.before_photo || t.after_photo) && <div className="ba">{t.before_photo && <div><span>{T('before')}</span><Pic src={t.before_photo} h={150} onClick={() => setZoom(t.before_photo)} /></div>}{t.after_photo && <div><span>{T('after')}</span><Pic src={t.after_photo} h={150} onClick={() => setZoom(t.after_photo)} /></div>}</div>}
      {t.invoices.length > 0 && <div className="card"><div className="mini">{T('d.invoices')}{role !== 'reporter' && total ? ` · ${sar(total)}` : ''}</div><div className="invs">{t.invoices.map((i: Any) => <button key={i.id} onClick={() => !BAD_IMG.has(i.url) && setZoom(i.url)}><Pic src={i.url} className="inv-na" />{role !== 'reporter' && i.amount != null && <b>{sar(i.amount)}</b>}</button>)}</div></div>}

      {/* إجراءات الفني */}
      {isTech && <div className="acts">
        {/* زر رئيسي واحد لكل حالة: استلمته ← صوّر «قبل» (يبدأ الشغل مباشرة) ← صوّر «بعد» */}
        {t.status === 'assigned' && !t.accepted_at && <button className="btn pri big" disabled={!!busy} onClick={() => run('accept')}>{T('a.accept')}</button>}
        {t.status === 'assigned' && t.accepted_at && <PhotoBtn label={T('a.beforeShot')} preview={before} busy={!!busy} onPick={(img: string) => { setBefore(img); startWith(img); }} />}
        {t.status === 'on_hold' && <button className="btn pri big" disabled={!!busy} onClick={() => run('resume')}>{T('a.resume')}</button>}
        {t.status === 'in_progress' && <><PhotoBtn label={T('a.afterShot')} preview={after} busy={!!busy} onPick={(img: string) => { setAfter(img); doneWith(img); }} />
          <div className="row2"><button className="btn ghost" onClick={() => setAsk('hold')}>{T('a.hold')}</button><button className="btn ghost" onClick={() => setInv({})}>{T('a.invoice')}</button></div></>}
      </div>}
      {/* د21 (v14-1): المبلّغ يسحب بلاغه قبل ما يبدأ الفني (نفس ورقة الإلغاء والأسباب) */}
      {isRep && !isAdmin && (t.status === 'new' || (t.status === 'assigned' && !t.accepted_at)) && !t.before_id && <div className="acts"><button className="btn ghost" data-testid="rep-cancel" disabled={!!busy} onClick={() => setAsk('cancel')}>{T('rep.withdraw')}</button></div>}
      {/* المبلّغ يأكد */}
      {(isRep || isAdmin) && t.status === 'done' && <div className="acts"><div className="ttl" style={{ textAlign: 'center' }}>{T('c.q')}</div><div className="row2"><button className="btn ok big" disabled={!!busy} onClick={() => { run('confirm'); say(T('c.thanks')); }}>{T('c.yes')}</button><button className="btn bad big" onClick={() => setAsk('reopen')}>{T('c.no')}</button></div></div>}
      {/* المسؤول */}
      {isAdmin && (OPEN.includes(t.status) || t.status === 'done') && <div className="card">
        <div className="mini">{T('ad.tech')}</div>
        <div className="filters">{techs.map((u: Any) => <button key={u.id} className={'fchip ' + (t.tech_id === u.id ? 'on' : '')} disabled={!!busy || !OPEN.includes(t.status)} onClick={() => t.tech_id !== u.id && run('assign', { tech_id: u.id })}>{PN(u.name)}{u.tg ? '' : ' ·'}</button>)}</div>
        {OPEN.includes(t.status) && <><div className="mini" style={{ marginTop: 10 }}>{T('review.prio')}</div><div className="filters">{['urgent', 'high', 'normal', 'low'].map((k) => <button key={k} className={'fchip ' + (t.priority === k ? 'on' : '')} onClick={() => t.priority !== k && run('priority', { priority: k })}>{PE[k]} {prT(k)}</button>)}</div></>}
        <div className="row2" style={{ marginTop: 12 }}>{OPEN.includes(t.status) && <button className="btn ghost" onClick={() => setInv({})}>{T('a.invoice')}</button>}<button className="btn ghost" onClick={() => setAsk('close_for')}>{T('ad.closeFor')}</button><button className="btn ghost" onClick={() => setAsk('cancel')}>{T('ad.cancel')}</button></div>
      </div>}

      <div className="card"><div className="mini">{T('log')}</div>{[...t.events].reverse().filter((e: Any) => e.type !== 'source').map((e: Any, i: number) => <div key={i} className="ev"><i />{evT(e.type)}{e.note && e.type !== 'invoice' ? ` · ${e.type === 'priority' ? prT(e.note) : D(e.note)}` : ''}{e.note && e.type !== 'invoice' && e.type !== 'priority' && D(e.note) === e.note && <Tr s={e.note} />}<span className="mini">{PN(L.user(e.by)?.name) || (e.by === 'system' ? T('system') : '')} · {since(S.now - e.at)}</span></div>)}</div>

      {ask && <div className="sheet-bg" onClick={() => setAsk(null)}><div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="h2">{wd ? T('rep.withdrawTitle') : T('ask.' + ask)}</div>
        {ask === 'reopen' && <div className="mini" style={{ marginBottom: 6 }}>{T('ask.reopenHint')}</div>}
        <div className="filters">{(ask === 'reopen' ? REOPEN : ask === 'hold' ? HOLD_R : ask === 'cancel' ? CANCEL_R : CLOSE_R).map((r) => <button key={r} className={'fchip ' + (pick === r ? 'on' : '')} onClick={() => (ask === 'reopen' && !note.trim() ? reopen(r, '') : setPick(pick === r ? '' : r))}>{D(r)}</button>)}</div>
        <textarea className="inp" rows={2} placeholder={ask === 'reopen' || ask === 'hold' ? T('ask.details') : T('ask.reason')} value={note} onChange={(e) => setNote(e.target.value)} />
        <button className={'btn big ' + (ask === 'cancel' ? 'bad' : 'pri')} disabled={(ask === 'close_for' || ask === 'cancel') && !pick && !note.trim()} onClick={() => { const r = [pick, note.trim()].filter(Boolean).join(' · '); if (ask === 'reopen') reopen(pick, note); else run(ask, { reason: r }); }}>{wd ? T('rep.withdrawOk') : T('confirm')}</button>
      </div></div>}
      {inv && <div className="sheet-bg" onClick={() => setInv(null)}><div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="h2">{T('inv.title')}</div>
        <PhotoBtn label={T('inv.shot')} preview={inv.img} onPick={(v: string) => setInv((o: Any) => ({ ...o, img: v }))} />
        <div className="money"><input className="inp" inputMode="decimal" placeholder={T('inv.amount')} value={inv.amount || ''} onChange={(e) => { const v = toLatin(e.target.value).replace(/[^0-9.]/g, ''); setInv((o: Any) => ({ ...o, amount: v })); }} /><span>{T('sar.unit')}</span></div>
        <button className="btn pri big" disabled={!inv.img} onClick={saveInv}>{T('save')}</button>
      </div></div>}
      {zoom && !BAD_IMG.has(zoom) && <div className="zoom" onClick={() => setZoom('')}><img src={zoom} alt="" /></div>}
    </div></div>);
}

// الدفعة 10 (ح4-1): الأجهزة الموثوقة لمستخدم في شاشة تعديله: قائمة بسيطة وإلغاء
const uaName = (ua?: string | null) => { const u = String(ua || ''); const os = /iPhone|iPad/.test(u) ? 'iPhone' : /Android/.test(u) ? 'Android' : /Mac OS/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : /Linux/.test(u) ? 'Linux' : ''; const br = /Edg\//.test(u) ? 'Edge' : /CriOS|Chrome\//.test(u) ? 'Chrome' : /FxiOS|Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : ''; return [os, br].filter(Boolean).join(' · ') || T('u.devUnknown'); };
function TrustedDevices({ api, say, uid }: Any) {
  const [list, setList] = useState<Any[] | null>(null);
  useEffect(() => { let on = true; setList(null); api('admin/devices', { user_id: uid }).then((d: Any) => on && setList(d.devices || [])).catch(() => on && setList([])); return () => { on = false; }; }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps
  const revoke = async (id: string | null) => { try { const d = await api('admin/devices/revoke', { user_id: uid, id }); setList(d.devices || []); say(T('u.devDone')); } catch (e: Any) { say(e.message); } };
  return <div className="devs"><div className="lbl"><b>{T('u.devices')}</b></div><div className="mini">{T('u.devicesSub')}</div>
    {list === null ? <div className="mini">{T('wait')}</div> : !list.length ? <div className="mini">{T('u.devicesNone')}</div> : <>
      {list.map((d: Any) => <div key={d.id} className="row"><span>📱 <b>{uaName(d.ua)}</b> <span className="mini">{T('u.devAdded', { t: since(Date.now() - d.created_at) })}{d.last_used_at ? ' · ' + T('u.devUsed', { t: since(Date.now() - d.last_used_at) }) : ''}</span></span><button className="btn sm ghost" onClick={() => revoke(d.id)}>{T('u.devRevoke')}</button></div>)}
      {list.length > 1 && <button className="btn sm ghost" onClick={() => revoke(null)}>{T('u.devRevokeAll')}</button>}</>}
  </div>;
}

function Settings({ S, setS, api, say, logout, refresh }: Any) {
  const me = S.me; const admin = me.role === 'admin';
  const [sec, setSec] = useState(''); const [inv, setInv] = useState<Any>(null); const [edit, setEdit] = useState<Any>(null);
  const [bulk, setBulk] = useState(''); const [hotel, setHotel] = useState(S.hotels[0]?.id || ''); const [log, setLog] = useState<Any[] | null>(null); const [logErr, setLogErr] = useState('');
  const [langOpen, setLangOpen] = useState(false);
  // سجل التنبيهات: لو فشل نعرض الخطأ وزر إعادة بدل «لحظة…» للأبد
  const loadLog = () => { setLog(null); setLogErr(''); api('admin/outbox', {}).then((d: Any) => setLog(d.rows || [])).catch((e: Any) => setLogErr(e?.message || T('err.generic'))); };
  const [showPin, setShowPin] = useState(false);
  const save = async (path: string, b: Any, msg = T('saved')) => { try { const d = await api(path, b); setS(d); say(msg); return d; } catch (e: Any) { say(e.message); } };
  // ربط تلقرام: رابط حقيقي يضغطه المستخدم (أضمن من التحويل البرمجي في الجوال والتطبيق المثبّت)، وبعدها نتابع لين ينربط
  const [tgL, setTgL] = useState<Any>(null);
  const tg = async () => { setTgL({ wait: true }); try { const d = await api('tg/link', {}); setTgL({ url: d.url }); } catch (e: Any) { setTgL(null); say(e.message); } };
  useEffect(() => { if (!tgL?.url) return; const was = me.tg; const i = setInterval(async () => { try { const d = await api('state'); if (d.me.tg && (!was || d.me.tg !== was)) { setS(d); setTgL(null); say(T('s.tgDone')); } } catch {} }, 3000); return () => clearInterval(i); }, [tgL?.url]); // eslint-disable-line
  const invite = async (u: Any) => { setAskInv(null); const d = await save('admin/pin', { user_id: u.id }, T('inviteReady')); if (d?.issued) { setInv({ ...d.issued, id: u.id }); setShowPin(false); } };
  // مستخدم عنده رمز: نتأكد قبل ما نغيّره (القديم يوقف وأجهزته تطلع)
  const [askInv, setAskInv] = useState<Any>(null);
  // د18: دخول جهاز جديد بدون انتظار: اعتماد الجهاز برقمه، أو رمز مؤقت (يظهر هنا مرة وحدة)
  const [pass, setPass] = useState<Any>(null);
  const passCode = async () => { try { const d = await api('admin/temp-code', { user_id: pass.u.id }); setPass({ ...pass, step: 'code', code: d.code, show: false }); } catch (e: Any) { say(e.message); } };
  const passAppr = async () => { try { await api('admin/device-approve', { user_id: pass.u.id, num: pass.num }); say(T('pass.approved', { name: PN(pass.u.name) })); setPass(null); } catch (e: Any) { say(e.message); } };
  const inviteAsk = (u: Any) => (u.invited ? setAskInv(u) : invite(u));
  const userOf = (id: string) => S.users.find((x: Any) => x.id === id);
  // لغة المستخدم يحددها المسؤول (أو «هو يختار»). نفس حفظ المستخدم بكل بياناته عشان ما تتغير فنادقه
  const setUserLang = (u: Any, l: string | null) => save('admin/users', { item: { id: u.id, name: u.name, title: u.title || '', role: u.role, hotels: u.hotels?.length ? u.hotels : [null], lang: l || '' } });
  // رسالة الرمز تنكتب بلغة الشخص نفسه (لو محددة)، وإلا بلغة المسؤول
  const share = async () => {
    const l = userOf(inv.id)?.lang || LANG;
    const text = tt(l, 'inv.msg', { name: inv.name, brand: tt(l, 'brand.name'), url: inv.url, pin: inv.pin });
    try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); say(T('copied')); } } catch {}
  };
  const langName = (l?: string | null) => LANGS.find((x) => x.code === l)?.name || '';
  const LangChips = ({ v, onPick }: Any) => <div className="filters"><button className={'fchip ' + (!v ? 'on' : '')} onClick={() => onPick(null)}>{T('u.langAsk')}</button>{LANGS.map((x) => <button key={x.code} lang={x.code} className={'fchip ' + (v === x.code ? 'on' : '')} onClick={() => onPick(x.code)}>{x.flag} {x.name}</button>)}</div>;
  return (<>
    <div className="card"><div className="d-head"><div className="avatar big">{initials(me.name)}</div><div><div className="ttl">{PN(me.name)}</div><div className="sub">{roleLine(me.role, me.title)}</div></div></div>
      <button className="row big" onClick={() => setLangOpen(true)}><span>🌐 {T('lang.title')}</span><span className="mini">{langName(me.lang || LANG)} {CHEV()}</span></button>
      {S.telegram.enabled && <button className="btn ghost big" disabled={tgL?.wait} onClick={tg}>{tgL?.wait ? T('wait') : me.tg ? T('s.tgOn') : T('s.tgLink')}</button>}
      <button className="btn ghost big" onClick={logout}>{T('s.logout')}</button>
    </div>
    {admin && <>
      <div className="h2">{T('s.admin')}</div>
      {[['users', '👥', T('s.users'), S.users.length], ['places', '📍', T('s.places'), S.places.filter((p: Any) => p.active).length], ['cats', '🧰', T('s.cats'), S.categories.filter((c: Any) => c.active).length], ['timing', '⏱', T('s.times'), ''], ['log', '✈️', T('s.log'), '']].map(([k, e, t, n]) =>
        <div key={k as string}><button className={'row big ' + (sec === k ? 'on' : '')} onClick={() => { setSec(sec === k ? '' : k as string); if (k === 'log') loadLog(); }}><span>{e} {t}</span><span className="mini">{n !== '' ? num(n as number) : ''} {CHEV()}</span></button>
        {sec === k && <div className="card fade">
          {k === 'users' && <>
            {S.me.role === 'admin' && !S.me.owner && <div className="row" style={{ gap: 8, alignItems: 'center', marginBottom: 8 }} aria-disabled data-testid="pass-locked"><span aria-hidden>🔒</span><span><b>{T('pass.lockedTitle')}</b><div className="mini">{T('s.secTgLocked')}</div></span></div>}{/* د19 (UX v12-2): اعتماد الجهاز والرمز المؤقت للمسؤول الأساسي بس، نفس شكل إعداد تلقرام */}
            {S.users.map((u: Any) => <div key={u.id} className="row"><span><b>{PN(u.name)}</b> <span className="mini">{roleLine(u.role, u.title)}{u.tg ? ' · ✈️' : ''}{u.lang ? ' · ' + langName(u.lang) : ''}{!u.active ? ' · ' + T('s.stopped') : u.joined ? ' · ' + T('u.joined') : u.invited ? ' · ' + T('u.hasPin') : ' · ' + T('u.noPin')}</span></span><span className="row-acts"><button className="btn sm ghost" onClick={() => setEdit({ ...u, kind: 'user' })}>{T('s.edit')}</button><button className="btn sm ghost" onClick={() => inviteAsk(u)}>{u.invited ? T('u.pinChange') : T('u.pinIssue')}</button>{u.active && S.me.owner && !S.me.test && u.invited && <button className="btn sm ghost" onClick={() => setPass({ u, step: 'menu' })}>{T('pass.btn')}</button>}{/* د19 (UX v12-2): لغير المسؤول الأساسي سطر مقفول فوق القائمة */}</span></div>)}
            <button className="btn ghost big" onClick={() => setEdit({ kind: 'user', role: 'reporter', active: true, name: '', lang: null })}>{T('s.addUser')}</button></>}
          {k === 'places' && <>
            {S.hotels.length > 1 && <select className="inp" value={hotel} onChange={(e) => setHotel(e.target.value)}>{S.hotels.map((h: Any) => <option key={h.id} value={h.id}>{D(h.name)}</option>)}</select>}
            <textarea className="inp" rows={2} placeholder={T('s.bulkPh')} value={bulk} onChange={(e) => setBulk(e.target.value)} />
            <button className="btn pri" disabled={!bulk.trim()} onClick={async () => { if (await save('admin/places', { item: { bulk, hotel_id: hotel } }, T('added'))) setBulk(''); }}>{T('s.add')}</button>
            <div className="tags">{S.places.filter((p: Any) => p.hotel_id === hotel || S.hotels.length < 2).map((p: Any) => <button key={p.id} className={'fchip ' + (p.active ? '' : 'off')} title={T('s.toggleHint')} onClick={() => save('admin/places', { item: { id: p.id, name: p.name, hotel_id: p.hotel_id, active: !p.active } })}>{D(p.name)}</button>)}</div></>}
          {k === 'cats' && S.categories.map((c: Any) => <div key={c.id} className="row"><span>{c.icon} <b>{D(c.name)}</b>{!c.active ? <span className="mini"> · {T('s.stopped')}</span> : ''}</span>
            <select className="fchip" value={c.tech_id || ''} onChange={(e) => save('admin/categories', { item: { id: c.id, tech_id: e.target.value || null } })}><option value="">{T('s.noTech')}</option>{S.users.filter((u: Any) => u.role === 'tech' && u.active).map((u: Any) => <option key={u.id} value={u.id}>{PN(u.name)}</option>)}</select></div>)}
          {k === 'timing' && <Timing S={S} api={api} setS={setS} say={say} />}
          {k === 'log' && S.me.role === 'admin' && !S.me.owner && <div className="row" style={{ gap: 8, alignItems: 'center', marginBottom: 8 }} aria-disabled><span aria-hidden>🔒</span><span><b>{T('s.secTg')}</b><div className="mini">{T('s.secTgLocked')}</div></span></div>}{/* د18 (UX v11-2): ظاهر مقفول لغير المسؤول الأساسي، بدون مفتاح */}
          {k === 'log' && S.me.role === 'admin' && S.me.owner && <label className="row" style={{ gap: 8, alignItems: 'center', marginBottom: 8 }}><input type="checkbox" checked={S.tenant?.settings?.sec_tg === true} onChange={(e) => { const on = e.target.checked; api('admin/sec-tg', { on }).then((d: Any) => { setS(d); say(T(on ? 's.secTgOn' : 's.secTgOff')); }).catch((er: Any) => say(er.message)); }} /><span><b>{T('s.secTg')}</b><div className="mini">{T('s.secTgHint')}</div></span></label>}{/* د17: تنبيهات الأمان بالتطبيق، وتيليجرام لها مقفل افتراضيًا */}
          {k === 'log' && (logErr ? <div className="card" role="alert"><div className="sub">{T('log.err', { e: logErr })}</div><button className="btn sm" style={{ marginTop: 8 }} onClick={loadLog}>↻ {T('retry')}</button></div> : log == null ? <div className="mini">{T('wait')}</div> : log.length === 0 ? <div className="mini">{T('bell.empty')}</div> : log.map((o: Any) => <div key={o.id} className="logrow"><div className="mini">{o.to === 'admin' ? T('log.adminTg') : o.to_name ? T('log.tgOf', { name: D(o.to_name) }) : o.to} · {since(S.now - o.at)} · {o.blocked ? T('log.blocked') : (['sent', 'dry_run', 'failed', 'pending'].includes(o.status) ? T('log.' + o.status) : o.status === 'sending' ? '…' : o.status)}</div><pre dir="auto">{o.body}</pre>{o.buttons?.length > 0 && <div className="tags">{o.buttons.map((b: Any, i: number) => <span key={i} className="fchip">{b.text}</span>)}</div>}</div>))}
        </div>}</div>)}
      {S.canReset && <button className="btn ghost big" style={{ marginTop: 14 }} onClick={async () => { if (confirm(T('s.resetQ'))) { await save('admin/reset', {}, T('s.resetDone')); refresh(); } }}>{T('s.reset')}</button>}
    </>}
    <div className="mini" style={{ textAlign: 'center', margin: '18px 0' }}>{T('brand.name')} · {T('app.sub')}</div>

    {langOpen && <LangPick S={S} api={api} setS={setS} say={say} close={() => setLangOpen(false)} />}
    {tgL?.url && <div className="sheet-bg" onClick={() => setTgL(null)}><div className="sheet" onClick={(e) => e.stopPropagation()}>
      <div className="h2">{T('tg.sheet')}</div>
      <div className="steps-v"><div><b>1</b> {T('tg.s1')}</div><div><b>2</b> {T('tg.s2')}</div><div><b>3</b> {T('tg.s3')}</div></div>
      <a className="btn pri big" href={tgL.url} target="_blank" rel="noopener noreferrer">{T('tg.open')}</a>
      <div className="pin-wait" role="status"><span className="spin" />{T('tg.waiting')}</div>
      <div className="mini" style={{ textAlign: 'center' }}>{T('tg.valid')}</div>
    </div></div>}
    {pass && <div className="sheet-bg" onClick={() => setPass(null)}><div className="sheet" onClick={(e) => e.stopPropagation()}>
      <div className="h2">{T('pass.title', { name: PN(pass.u.name) })}</div>
      <div className="sub">{T('pass.sub')}</div>
      {pass.step === 'menu' && <><div className="mini" style={{ margin: '12px 4px 4px' }}>{T('pass.numLabel')}</div>
        <input className="inp" inputMode="numeric" maxLength={6} value={pass.num || ''} onChange={(e) => setPass({ ...pass, num: e.target.value.replace(/\D/g, '').slice(0, 6) })} placeholder="000000" dir="ltr" />
        <button className="btn pri big" disabled={(pass.num || '').length !== 6} onClick={passAppr}>{T('pass.approve')}</button>
        <div className="mini" style={{ textAlign: 'center', margin: '10px 0' }}>{T('pass.or')}</div>
        <button className="btn ghost big" onClick={passCode}>{T('pass.code')}</button></>}
      {pass.step === 'code' && <div className="card" style={{ marginTop: 12 }}><div className="mini">{T('pass.codeLabel')}</div><div className="pinbox" dir="ltr">{pass.show ? pass.code : '•••••••••'}<button className="btn sm ghost" onClick={() => setPass({ ...pass, show: !pass.show })}>{pass.show ? T('hide') : T('show')}</button></div><div className="mini" style={{ marginTop: 8 }}>{T('pass.codeNote')}</div></div>}
    </div></div>}
    {askInv && <div className="sheet-bg" onClick={() => setAskInv(null)}><div className="sheet" onClick={(e) => e.stopPropagation()}>
      <div className="h2">{T('pin.changeQ', nm(askInv.name))}</div>
      <div className="sub">{askInv.joined ? T('pin.changeOut') : T('pin.changeStop')}</div>
      <button className="btn bad big" style={{ marginTop: 14 }} onClick={() => invite(askInv)}>{T('pin.yes')}</button>
      <button className="btn ghost big" onClick={() => setAskInv(null)}>{T('no')}</button>
    </div></div>}
    {inv && <div className="sheet-bg" onClick={() => setInv(null)}><div className="sheet" onClick={(e) => e.stopPropagation()}>
      <div className="h2">{T('pin.for', { name: inv.name })}</div>
      <div className="sub">{T('pin.once', { brand: T('brand.name') })}</div>
      <div className="card" style={{ marginTop: 12 }}><div className="mini">{T('pin.label')}</div><div className="pinbox">{showPin ? inv.pin : '••••••'}<button className="btn sm ghost" onClick={() => setShowPin(!showPin)}>{showPin ? T('hide') : T('show')}</button></div></div>
      {userOf(inv.id) && <><div className="mini" style={{ margin: '12px 4px 4px' }}>{T('u.lang')}</div><LangChips v={userOf(inv.id)?.lang} onPick={(l: string | null) => setUserLang(userOf(inv.id), l)} /></>}
      <button className="btn pri big" onClick={share}>{T('pin.send')}</button>
    </div></div>}
    {edit && <div className="sheet-bg" onClick={() => setEdit(null)}><div className="sheet" onClick={(e) => e.stopPropagation()}>
      <div className="h2">{edit.id ? T('u.edit') : T('u.new')}</div>
      <input className="inp" placeholder={T('u.name')} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
      <input className="inp" placeholder={T('u.title')} value={edit.title || ''} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
      <div className="filters">{['reporter', 'tech', 'admin'].map((r) => <button key={r} className={'fchip ' + (edit.role === r ? 'on' : '')} onClick={() => setEdit({ ...edit, role: r })}>{roleT(r)}</button>)}</div>
      {S.hotels.length > 1 && <div className="filters"><button className={'fchip ' + (!edit.hotels || edit.hotels.includes(null) ? 'on' : '')} onClick={() => setEdit({ ...edit, hotels: [null] })}>{T('u.allHotels')}</button>{S.hotels.map((h: Any) => <button key={h.id} className={'fchip ' + (edit.hotels?.includes(h.id) ? 'on' : '')} onClick={() => setEdit({ ...edit, hotels: [...(edit.hotels || []).filter((x: Any) => x !== null && x !== h.id), ...(edit.hotels?.includes(h.id) ? [] : [h.id])] })}>{D(h.name)}</button>)}</div>}
      <div className="mini" style={{ margin: '10px 4px 4px' }}>{T('u.lang')}</div>
      <LangChips v={edit.lang} onPick={(l: string | null) => setEdit({ ...edit, lang: l })} />
      {edit.id && <TrustedDevices api={api} say={say} uid={edit.id} />}
      {edit.id && edit.id !== me.id && <label className="lbl"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> {T('u.active')}</label>}
      <button className="btn pri big" disabled={!edit.name?.trim()} onClick={async () => { const d = await save('admin/users', { item: { ...edit, lang: edit.lang || '' } }); if (d) { setEdit(null); if (!edit.id) { const u = d.users.find((x: Any) => x.id === d.saved); if (u) invite(u); } } }}>{T('save')}</button>
    </div></div>}
  </>);
}

// شاشة الأوقات: الاستلام والإصلاح لكل أولوية + مراحل التصعيد + التذكير والإغلاق. لكل فندق أو تصنيف تقدر تخصص، والباقي «مثل الافتراضي»
const DUR_OPTS = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440, 2880, 4320, 7200, 10080];
const AFTER_OPTS = [0, 15, 30, 60, 120, 240, 480, 1440];
function DurSel({ v, set, inherit, opts = DUR_OPTS, label }: Any) {
  const o = [...new Set([...opts, ...(v ? [v] : [])])].sort((a: number, b: number) => a - b);
  return <select className="fchip dur" aria-label={label} value={v ?? ''} onChange={(e) => set(e.target.value === '' ? undefined : +e.target.value)}>
    {inherit !== undefined && <option value="">{T('tm.inherit', { t: durr(LANG, inherit) })}</option>}
    {o.map((m: number) => <option key={m} value={m}>{durr(LANG, m)}</option>)}
  </select>;
}
function Timing({ S, api, setS, say }: Any) {
  const [scope, setScope] = useState('base'); // base | h:<id> | c:<id>
  const kind = scope === 'base' ? 'base' : scope[0] === 'h' ? 'hotel' : 'cat'; const sid = scope.slice(2);
  const base = S.timing?.base; const stored = kind === 'base' ? base : kind === 'hotel' ? S.timing?.hotels?.[sid] : S.timing?.cats?.[sid];
  const [d, setD] = useState<Any>(() => JSON.parse(JSON.stringify(stored || {})));
  const [busy, setBusy] = useState(false);
  useEffect(() => { setD(JSON.parse(JSON.stringify(stored || {}))); }, [scope, JSON.stringify(stored)]); // eslint-disable-line
  if (!base) return <div className="mini">{T('wait')}</div>;
  const inh = kind === 'base' ? undefined : base; // اللي ما يتخصص يورث من الافتراضي
  const P = ['urgent', 'high', 'normal', 'low'];
  const setP = (p: string, f: string, v?: number) => setD((o: Any) => { const x = JSON.parse(JSON.stringify(o)); x.prio = x.prio || {}; x.prio[p] = { ...(x.prio[p] || {}), [f]: v }; if (v === undefined) delete x.prio[p][f]; return x; });
  const escOwn = kind === 'base' || Array.isArray(d.escalation);
  const esc: Any[] = (escOwn ? d.escalation : base.escalation) || [];
  const setEsc = (a: Any[]) => setD((o: Any) => ({ ...o, escalation: a }));
  const people = S.users.filter((u: Any) => u.active && (u.role === 'admin' || u.role === 'tech'));
  const dirty = JSON.stringify(d) !== JSON.stringify(stored || {});
  const doSave = async (tm: Any) => { setBusy(true); try { setS(await api('admin/timing', { scope: kind, id: sid, timing: tm })); say(T('saved')); } catch (e: Any) { say(e.message); } setBusy(false); };
  const clean = () => { const x = JSON.parse(JSON.stringify(d)); if (kind !== 'base') { for (const p of P) if (x.prio?.[p] && !Object.keys(x.prio[p]).length) delete x.prio[p]; if (x.prio && !Object.keys(x.prio).length) delete x.prio; } return x; };
  const hasOwn = kind !== 'base' && !!stored;
  return (<>
    <div className="mini" style={{ marginBottom: 8 }}>{T('tm.hint')}</div>
    <label className="lbl">{T('tm.scope')}
      <select className="inp" value={scope} onChange={(e) => setScope(e.target.value)}>
        <option value="base">{T('tm.default')}</option>
        {S.hotels.length > 1 && <optgroup label={T('tm.hotel')}>{S.hotels.map((h: Any) => <option key={h.id} value={'h:' + h.id}>{D(h.name)}{S.timing?.hotels?.[h.id] ? ' ✎' : ''}</option>)}</optgroup>}
        <optgroup label={T('tm.cat')}>{S.categories.filter((c: Any) => c.active).map((c: Any) => <option key={c.id} value={'c:' + c.id}>{c.icon} {D(c.name)}{S.timing?.cats?.[c.id] ? ' ✎' : ''}</option>)}</optgroup>
      </select></label>
    <div className="tm-head"><span /><span>{T('tm.respond')}</span><span>{T('tm.fix')}</span></div>
    {P.map((p) => <div key={p} className="tm-row"><b>{PE[p]} {prT(p)}</b>
      <DurSel label={T('tm.respond')} v={d.prio?.[p]?.respond_m} inherit={inh ? inh.prio[p].respond_m : undefined} set={(v: number) => setP(p, 'respond_m', v)} />
      <DurSel label={T('tm.fix')} v={d.prio?.[p]?.fix_m} inherit={inh ? inh.prio[p].fix_m : undefined} set={(v: number) => setP(p, 'fix_m', v)} /></div>)}
    <div className="h2" style={{ marginTop: 14 }}>{T('tm.esc')}</div>
    {kind !== 'base' && <div className="filters"><button className={'fchip ' + (!escOwn ? 'on' : '')} onClick={() => setD((o: Any) => { const x = { ...o }; delete x.escalation; return x; })}>{T('tm.inheritPlain')}</button><button className={'fchip ' + (escOwn ? 'on' : '')} onClick={() => setEsc(JSON.parse(JSON.stringify(base.escalation)))}>{T('tm.own')}</button></div>}
    {esc.map((st: Any, i: number) => <div key={i} className={'tm-esc' + (escOwn ? '' : ' off')}>
      <span className="tm-l">{T('tm.if')}</span><select className="fchip" disabled={!escOwn} aria-label={T('tm.if')} value={st.when} onChange={(e) => setEsc(esc.map((x, j) => (j === i ? { ...x, when: e.target.value } : x)))}><option value="respond">{T('tm.notAcc')}</option><option value="fix">{T('tm.notFix')}</option></select>
      <span className="tm-l" aria-hidden>⏱</span><select className="fchip" disabled={!escOwn} aria-label={T('tm.after')} value={st.after_m} onChange={(e) => setEsc(esc.map((x, j) => (j === i ? { ...x, after_m: +e.target.value } : x)))}>{[...new Set([...AFTER_OPTS, st.after_m])].sort((a: number, b: number) => a - b).map((m: number) => <option key={m} value={m}>{m ? T('tm.afterDue', { t: durr(LANG, m) }) : T('tm.onTime')}</option>)}</select>
      <span className="tm-l">{T('tm.to')}</span><select className="fchip" disabled={!escOwn} aria-label={T('tm.to')} value={st.to} onChange={(e) => setEsc(esc.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))}><option value="admin">{T('tm.toAdmin')}</option><option value="tech">{T('tm.toTech')}</option>{people.map((u: Any) => <option key={u.id} value={u.id}>{PN(u.name)}</option>)}</select>
      {escOwn && <button className="btn sm ghost tm-x" aria-label={T('tm.del')} onClick={() => setEsc(esc.filter((_, j) => j !== i))}>✕ {T('tm.del')}</button>}
    </div>)}
    {escOwn && esc.length < 6 && <button className="btn sm ghost" onClick={() => setEsc([...esc, { when: 'fix', after_m: 60, to: 'admin' }])}>{T('tm.addStage')}</button>}
    <div className="h2" style={{ marginTop: 14 }}>{T('tm.afterDone')}</div>
    <div className="tm-row two"><span>{T('tm.remind')}</span><DurSel label={T('tm.remind')} v={d.remind_m} inherit={inh ? inh.remind_m : undefined} opts={[60, 120, 240, 480, 720, 1440, 2880, 4320]} set={(v: number) => setD((o: Any) => { const x = { ...o, remind_m: v }; if (v === undefined) delete x.remind_m; return x; })} /></div>
    <div className="tm-row two"><span>{T('tm.autoclose')}</span><DurSel label={T('tm.autoclose')} v={d.autoclose_m} inherit={inh ? inh.autoclose_m : undefined} opts={[240, 720, 1440, 2880, 4320, 7200, 10080]} set={(v: number) => setD((o: Any) => { const x = { ...o, autoclose_m: v }; if (v === undefined) delete x.autoclose_m; return x; })} /></div>
    <button className="btn pri big sticky" disabled={busy || !dirty} onClick={() => doSave(clean())}>{busy ? T('wait') : T('save')}</button>
    {hasOwn && <button className="btn ghost big" disabled={busy} onClick={() => doSave(null)}>{T('tm.reset')}</button>}
  </>);
}
