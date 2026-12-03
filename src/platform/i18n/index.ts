// مرجع اللغات المركزي للمنصة. لإضافة لغة أضف JSON وسجله في DICTS أدناه.
// شكل الملف: { _meta: { name (اسم اللغة بلغتها), dir: 'rtl'|'ltr', flag?, order?, locale? (للأرقام والتواريخ) }, ui: {مفتاح: نص}, data: {نص عربي: ترجمته}, err: {رسالة عربية: ترجمتها} }
// المتغيرات داخل النص تنكتب {name}. الاحتياط: اللغة ← العربي (المصدر). اسم العميل مفتاح واحد brand.name: «سُرى» بالعربي و«Sura» بالحروف اللاتينية.
// scripts/check-i18n.mjs يفشّل البناء لو لغة ناقصها مفتاح أو متغير.
import ar from './ar.json';
import bn from './bn.json';
import en from './en.json';
import hi from './hi.json';
import ne from './ne.json';
import tl from './tl.json';
import ur from './ur.json';
export type Dict = { _meta: { name: string; dir: 'rtl' | 'ltr'; flag?: string; order?: number; locale?: string }; ui: Record<string, string>; plural?: Record<string, Partial<Record<PluralCat, string>>>; data?: Record<string, string>; err?: Record<string, string> };
// Static imports work in the browser, Next.js server handlers and Node tests.
export const DICTS: Record<string, Dict> = { ar, bn, en, hi, ne, tl, ur } as Record<string, Dict>;
export const SOURCE = 'ar';
export const LANGS = Object.entries(DICTS).map(([code, d]) => ({ code, name: d._meta.name, dir: d._meta.dir, flag: d._meta.flag || '', order: d._meta.order ?? 99 })).sort((a, b) => a.order - b.order);
export const hasLang = (l?: string | null): l is string => !!l && !!DICTS[l];
export const dirOf = (l?: string | null) => (hasLang(l) ? DICTS[l]._meta.dir : 'rtl');
const chain = (l?: string | null) => [hasLang(l) ? l : SOURCE, SOURCE].filter((x, i, a) => DICTS[x] && a.indexOf(x) === i);
const fill = (s: string, v?: Record<string, any>) => (v ? s.replace(/\{(\w+)\}/g, (_, k) => (v[k] ?? '').toString()) : s);
// نص الواجهة بالمفتاح
// الدفعة 13: صيغ الجمع. لو المتغير n رقم وللمفتاح صيغة جمع بنفس اللغة (plural.<مفتاح>.<الصيغة>) نستخدمها، وإلا النص العادي.
// العربي: 1 مفرد (دقيقة)، 2 مثنى (دقيقتين)، 3–10 جمع (دقائق)، 11–99 مفرد منصوب (دقيقة)، 100+ وما بعدها حسب آخر رقمين. الباقي: 1 مفرد وغيره جمع
export type PluralCat = 'one' | 'two' | 'few' | 'many' | 'other';
export function pluralCat(lang: string, n: number): PluralCat {
  if (lang === 'ar') { const m = n % 100; return n === 1 ? 'one' : n === 2 ? 'two' : m >= 3 && m <= 10 ? 'few' : m >= 11 && m <= 99 ? 'many' : 'other'; }
  return n === 1 ? 'one' : 'other';
}
// n يجي رقم، أو نص رقم منسّق (num() بالواجهة: أرقام لاتينية مع فواصل)
const numOf = (v: any): number | null => { const x = typeof v === 'number' ? v : typeof v === 'string' && /^\d[\d,\s]*$/.test(v.trim()) ? Number(v.replace(/[,\s]/g, '')) : NaN; return Number.isInteger(x) && x >= 0 ? x : null; };
export function t(lang: string | null | undefined, key: string, vars?: Record<string, any>): string {
  for (const l of chain(lang)) {
    const n = numOf(vars?.n); const pf = n !== null ? DICTS[l].plural?.[key]?.[pluralCat(l, n)] : undefined;
    if (pf != null) return fill(pf, vars);
    const s = DICTS[l].ui[key]; if (s != null) return fill(s, vars);
  }
  return key;
}
// ترجمة بيانات مكتوبة بالعربي (أسماء التصنيفات، الأعطال الشائعة، الأماكن، الأسباب الجاهزة). اللي ما له ترجمة يرجع زي ما هو
export function td(lang: string | null | undefined, text?: string | null): string {
  if (!text) return text || ''; if (!hasLang(lang) || lang === SOURCE) return text;
  const d = DICTS[lang].data || {}; if (d[text]) return d[text];
  // أنماط بسيطة: «غرفة 101»، «جناح 301»، «(مثال)»
  let out = text; let hit = false;
  for (const [ar, tr] of Object.entries(d)) if (/^[\p{L} ]+ #$/u.test(ar)) { const w = ar.slice(0, -2); const m = new RegExp('^' + w + '\\s+(\\S+)$').exec(out); if (m) { out = tr.replace('#', m[1]); hit = true; } }
  for (const [ar, tr] of Object.entries(d)) if (ar.startsWith('(') && out.includes(ar)) { out = out.replace(ar, tr); hit = true; }
  // كلمة كلمة (أسماء الفنادق مثل «سُرى العليا»): اسم العميل من brand.name، والباقي من القاموس. لو بقت كلمة عربية بدون ترجمة نخلي الأصل
  if (/[\u0600-\u06FF]/.test(out)) {
    const brand = t(lang, 'brand.name'); let all = true;
    const w = out.split(/(\s+)/).map((x) => { if (!/[\u0600-\u06FF]/.test(x)) return x; if (/^سُ?رى$/.test(x)) return brand; if (d[x]) return d[x]; all = false; return x; });
    if (all) return w.join('');
  }
  return hit ? out : text;
}
// رسالة خطأ من الخادم (بالعربي) ← لغة المستخدم
export function te(lang: string | null | undefined, msg: string): string {
  if (!hasLang(lang) || lang === SOURCE) return msg;
  return DICTS[lang].err?.[msg] || msg;
}
// مدة بكلام بشري: 60 ← «ساعة»، 240 ← «4 ساعات»، 1440 ← «يوم»
export function dur(lang: string | null | undefined, m: number): string {
  if (!m) return t(lang, 'dur.0');
  if (m % 10080 === 0) return m === 10080 ? t(lang, 'dur.w1') : t(lang, 'dur.w', { n: m / 10080 });
  if (m % 1440 === 0) { const n = m / 1440; return n === 1 ? t(lang, 'dur.d1') : n === 2 ? t(lang, 'dur.d2') : t(lang, 'dur.d', { n }); }
  if (m % 60 === 0) { const n = m / 60; return n === 1 ? t(lang, 'dur.h1') : n === 2 ? t(lang, 'dur.h2') : t(lang, 'dur.h', { n }); }
  return t(lang, 'dur.m', { n: m });
}
// زر الترجمة للنص الحر: رابط ترجمة قوقل المجاني
export const gtUrl = (lang: string, text: string) => `https://translate.google.com/?sl=auto&tl=${encodeURIComponent(lang === 'tl' ? 'tl' : lang)}&text=${encodeURIComponent(text)}&op=translate`;
// الأرقام حسب اللغة (locale من ملف اللغة). العربي بأرقام لاتينية موحّدة (قرار سابق)، وأرقام البلاغات (#1029) تبقى لاتينية في كل اللغات
const NF: Record<string, Intl.NumberFormat> = {};
export const localeOf = (l?: string | null) => (hasLang(l) ? DICTS[l]._meta.locale : '') || 'ar-SA-u-nu-latn';
// بعض المتصفحات ما فيها بيانات لغة (مثل النيبالي في Chrome) فترجع للغة الجهاز (لو عربي تطلع أرقام ٢ بدل 2). نتأكد إن الأرقام لاتينية، وإلا en
const mkNF = (loc: string) => { let f = new Intl.NumberFormat(loc, { maximumFractionDigits: 2 }); if (f.resolvedOptions().numberingSystem !== 'latn') f = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }); return f; };
export function fmtNum(lang: string | null | undefined, n: number): string { const loc = localeOf(lang); try { return (NF[loc] ||= mkNF(loc)).format(n); } catch { return String(n); } }
// خط الكتابة (لزر الترجمة): عربي، لاتيني، ديفاناغاري، بنغالي
export function scriptOf(s: string): string {
  const c = { arab: 0, latn: 0, deva: 0, beng: 0 } as Record<string, number>;
  for (const ch of s) { if (/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(ch)) c.arab++; else if (/[\u0900-\u097F]/.test(ch)) c.deva++; else if (/[\u0980-\u09FF]/.test(ch)) c.beng++; else if (/[A-Za-z\u00C0-\u024F]/.test(ch)) c.latn++; }
  return Object.entries(c).sort((a, b) => b[1] - a[1])[0][1] ? Object.entries(c).sort((a, b) => b[1] - a[1])[0][0] : '';
}
