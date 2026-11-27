import type { DB } from './types';
import type { User } from '@/src/platform/types';
import { view } from './api';
import { OPEN } from './logic';
import { t as tr, td, hasLang, dirOf } from '@/src/platform/i18n';

// تصدير التقارير (القرار 13): CSV بترميز UTF-8 مع BOM عشان Excel يفتحه بالعربي صح. مجاني وبدون مكتبة.
// النطاق نفس شاشة المسؤول بالضبط: view() = نفس الـ tenant (RLS) + فنادق المسؤول + عزل حسابات الاختبار. noTest = نفس فلتر «بدون بلاغات الاختبار».
const TZ = 'Asia/Riyadh';
const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const when = (ms?: number | null) => { if (!ms) return ''; const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`; };
const mins = (a?: number | null, b?: number | null) => (a && b && b >= a ? String(Math.round((b - a) / 60000)) : '');
// خلية آمنة: علامات اقتباس، وأي قيمة تبدأ بـ = + - @ تنحمى من تحولها لمعادلة في Excel
export const cell = (v: unknown) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };

export const HEADERS = ['رقم البلاغ', 'الحالة', 'الأولوية', 'الفندق', 'المكان', 'التصنيف', 'العطل', 'الوصف', 'المبلّغ', 'الفني', 'وقت البلاغ', 'وقت الاستلام', 'وقت الإنجاز', 'وقت الإقفال', 'مدة الاستلام (دقيقة)', 'مدة الحل (دقيقة)', 'متأخر', 'رجعت (مرات)', 'الفواتير (ر.س)', 'السبب', 'بلاغ اختبار'];

export function exportCsv(db: DB, u: User, opts: { noTest?: boolean }): { csv: string; rows: number } {
  const v: any = view(db, u); const now = Date.now();
  const name = (id?: string | null) => (id ? v.users.find((x: any) => x.id === id)?.name || '' : '');
  const place = (id: string) => v.places.find((p: any) => p.id === id);
  const cat = (id: string) => v.categories.find((c: any) => c.id === id);
  const ts = (v.tickets as any[]).filter((t) => !opts.noTest || !t.test_ticket).sort((a, b) => a.no - b.no);
  const lines = [HEADERS.map(cell).join(',')];
  for (const t of ts) {
    const p = place(t.location_id); const c = cat(t.category_id);
    const st = t.status === 'assigned' && t.accepted_at ? tr('ar', 'st.accepted') : t.status === 'done' ? tr('ar', 'st.done_staff') : tr('ar', 'st.' + t.status);
    const cost = (t.invoices || []).reduce((s: number, i: any) => s + (i.amount || 0), 0);
    lines.push([t.no, st, tr('ar', 'pr.' + t.priority), p?.hotel || '', p?.name || '', c?.name || '', t.issue, t.desc || '', name(t.reporter_id), name(t.tech_id),
      when(t.created_at), when(t.accepted_at), when(t.done_at), when(t.closed_at), mins(t.created_at, t.accepted_at), mins(t.created_at, t.done_at),
      OPEN.includes(t.status) && t.due_at && now > t.due_at ? 'نعم' : '', t.reopen_count || 0, cost || '', t.cancel_reason || t.close_reason || t.hold_reason || '', t.test_ticket ? 'نعم' : ''].map(cell).join(','));
  }
  return { csv: '\uFEFF' + lines.join('\r\n') + '\r\n', rows: ts.length };
}

// تصدير Excel حقيقي (.xlsx) بمكتبة exceljs المجانية (MIT). نفس الأعمدة الـ21 ونفس النطاق والفلتر.
// الرؤوس والقيم بلغة المسؤول، والورقة من اليمين لليسار لو لغته عربي أو أردو. الأوقات بتوقيت الرياض (تاريخ Excel حقيقي).
export const HEADER_KEYS = ['no', 'status', 'prio', 'hotel', 'place', 'cat', 'issue', 'desc', 'rep', 'tech', 'created', 'accepted', 'done', 'closed', 'accMin', 'fixMin', 'late', 'reopen', 'cost', 'reason', 'test'].map((k) => 'x.' + k);
const riyadh = (ms?: number | null) => (ms ? new Date(ms + 3 * 3600e3) : null); // الرياض UTC+3 بدون توقيت صيفي
export async function exportXlsx(db: DB, u: User, opts: { noTest?: boolean; lang?: string | null }): Promise<{ buf: Buffer; rows: number }> {
  const ExcelJS = (await import('exceljs')).default;
  const l = opts.lang && hasLang(opts.lang) ? opts.lang : 'ar';
  const v: any = view(db, u); const now = Date.now();
  const name = (id?: string | null) => (id ? td(l, v.users.find((x: any) => x.id === id)?.name || '') : '');
  const place = (id: string) => v.places.find((p: any) => p.id === id);
  const cat = (id: string) => v.categories.find((c: any) => c.id === id);
  const ts = (v.tickets as any[]).filter((t) => !opts.noTest || !t.test_ticket).sort((a, b) => a.no - b.no);
  const wb = new ExcelJS.Workbook(); wb.creator = tr(l, 'brand.name'); wb.created = new Date();
  const ws = wb.addWorksheet(tr(l, 'x.sheet').slice(0, 31), { views: [{ rightToLeft: dirOf(l) === 'rtl', state: 'frozen', ySplit: 1 }] });
  const W = [9, 20, 11, 18, 14, 16, 26, 34, 18, 18, 17, 17, 17, 17, 12, 12, 9, 10, 12, 28, 10];
  ws.columns = HEADER_KEYS.map((k, i) => ({ header: tr(l, k), key: k, width: W[i] }));
  const head = ws.getRow(1); head.font = { bold: true }; head.alignment = { vertical: 'middle', wrapText: true }; head.height = 30;
  head.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE9EEFB' } }; c.border = { bottom: { style: 'thin' } }; });
  const yes = tr(l, 'x.yes');
  for (const t of ts) {
    const p = place(t.location_id); const c = cat(t.category_id);
    const st = t.status === 'assigned' && t.accepted_at ? tr(l, 'st.accepted') : t.status === 'done' ? tr(l, 'st.done_staff') : tr(l, 'st.' + t.status);
    const cost = (t.invoices || []).reduce((s: number, i: any) => s + (i.amount || 0), 0);
    const m = (a?: number | null, b?: number | null) => (a && b && b >= a ? Math.round((b - a) / 60000) : null);
    const safe = (s: any) => (typeof s === 'string' && /^[=+\-@\t\r]/.test(s) ? "'" + s : s); // ما يتحول لمعادلة
    ws.addRow([t.no, st, tr(l, 'pr.' + t.priority), td(l, p?.hotel || ''), td(l, p?.name || ''), td(l, c?.name || ''), safe(td(l, t.issue)), safe(t.desc || ''), name(t.reporter_id), name(t.tech_id),
      riyadh(t.created_at), riyadh(t.accepted_at), riyadh(t.done_at), riyadh(t.closed_at), m(t.created_at, t.accepted_at), m(t.created_at, t.done_at),
      OPEN.includes(t.status) && t.due_at && now > t.due_at ? yes : '', t.reopen_count || 0, cost || null, safe(td(l, t.cancel_reason || t.close_reason || t.hold_reason || '')), t.test_ticket ? yes : '']);
  }
  for (const k of [11, 12, 13, 14]) ws.getColumn(k).numFmt = 'yyyy-mm-dd hh:mm';
  ws.getColumn(19).numFmt = '#,##0.00';
  return { buf: Buffer.from(await wb.xlsx.writeBuffer()), rows: ts.length };
}
