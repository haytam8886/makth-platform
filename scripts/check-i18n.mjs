// فحص اللغات وقت البناء: كل لغة فيها كل المفاتيح وبنفس المتغيرات، وكل مفتاح مستخدم في الكود موجود، والعربي والأردو من اليمين.
// أي نقص يفشّل البناء (ما ينشر شي ناقص).
import fs from 'node:fs'; import path from 'node:path';
const dir = 'src/platform/i18n';
const L = Object.fromEntries(fs.readdirSync(dir).filter((f) => /^[a-z]{2,3}\.json$/.test(f)).map((f) => [f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))]));
const errs = []; const src = L.ar; const V = (s) => [...new Set(String(s).match(/\{\w+\}/g) || [])].sort().join(',');
for (const need of ['ar', 'en', 'ur', 'hi', 'bn', 'tl', 'ne']) if (!L[need]) errs.push('ناقص ملف اللغة ' + need);
for (const [l, d] of Object.entries(L)) {
  if (!d._meta?.name || !['rtl', 'ltr'].includes(d._meta.dir)) errs.push(l + ': _meta ناقص');
  if (['ar', 'ur'].includes(l) && d._meta.dir !== 'rtl') errs.push(l + ': لازم rtl');
  for (const k of Object.keys(src.ui)) { if (d.ui[k] == null || d.ui[k] === '') errs.push(`${l}: ناقص ${k}`); else if (V(d.ui[k]) !== V(src.ui[k])) errs.push(`${l}: متغيرات ${k}`); }
  for (const k of Object.keys(d.ui)) if (!(k in src.ui)) errs.push(`${l}: مفتاح زايد ${k}`);
  // الدفعة 13: صيغ الجمع لازم لمفتاح موجود، وما تزيد متغير عن النص الأصلي، والصيغ من one/two/few/many/other بس
  for (const [k, fs] of Object.entries(d.plural || {})) { if (!(k in src.ui)) { errs.push(`${l}: جمع لمفتاح غير موجود ${k}`); continue; } const base = new Set((d.ui[k].match(/\{(\w+)\}/g) || [])); for (const [c, f] of Object.entries(fs)) { if (!['one', 'two', 'few', 'many', 'other'].includes(c)) errs.push(`${l}: صيغة جمع غريبة ${k}.${c}`); for (const v of f.match(/\{(\w+)\}/g) || []) if (!base.has(v)) errs.push(`${l}: متغير زايد بالجمع ${k}.${c} ${v}`); } }
  if (l !== 'ar') { const base = L.en; for (const sec of ['data', 'err']) for (const k of Object.keys(base[sec] || {})) if (!d[sec]?.[k]) errs.push(`${l}: ${sec} ناقص «${k}»`); }
}
if (src.ui['brand.name'] !== 'مكث') errs.push('brand.name بالعربي لازم سُرى');
for (const [l, d] of Object.entries(L)) if (!['ar', 'ur'].includes(l) && d.ui['brand.name'] !== 'Makth') errs.push(l + ': brand.name لازم Sura');
// الأرقام إنجليزية (1 2 3) في كل اللغات (قرار الدفعة 7): أي رقم عربي/هندي/بنغالي/فارسي في النصوص يفشّل البناء
const NATIVE = /[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\u09E6-\u09EF]/;
for (const [l, d] of Object.entries(L)) for (const sec of ['ui', 'data', 'err']) for (const [k, v] of Object.entries(d[sec] || {})) if (NATIVE.test(String(v))) errs.push(`${l}: رقم غير إنجليزي في ${sec}.${k}`);
// المفاتيح المستخدمة في الكود (الحرفية) + العائلات الديناميكية
const files = []; const walk = (p) => { for (const f of fs.readdirSync(p, { withFileTypes: true })) { const q = path.join(p, f.name); if (f.isDirectory()) { if (!/node_modules|guest/.test(q)) walk(q); } else if (/\.(ts|tsx)$/.test(f.name)) files.push(q); } };
walk('app'); walk('src');
const used = new Set();
for (const f of files) { const s = fs.readFileSync(f, 'utf8'); for (const m of s.matchAll(/\b(?:T|tt|tr|t)\((?:[A-Za-z_.?()| ]+?,\s*)?'([a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9_]+)+|[a-z][A-Za-z0-9]+)'/g)) used.add(m[1]); for (const m of s.matchAll(/'((?:tg|n|x|tm|st|pr|dur)\.[A-Za-z0-9_.]+)'/g)) used.add(m[1]); }
const fam = { st: ['new', 'assigned', 'accepted', 'in_progress', 'on_hold', 'done', 'done_staff', 'closed', 'cancelled'], pr: ['urgent', 'high', 'normal', 'low'], role: ['reporter', 'tech', 'admin'], f: ['open', 'unassigned', 'late', 'reopened', 'done', 'closed', 'all'], wiz: ['place', 'cat', 'issue', 'review'], ask: ['reopen', 'hold', 'close_for', 'cancel'], log: ['sent', 'dry_run', 'failed', 'pending'], ev: ['created', 'assigned', 'accepted', 'started', 'hold', 'resumed', 'invoice', 'done', 'closed', 'reopened', 'escalated', 'priority', 'closed_for', 'cancelled', 'autoclosed', 'migrated', 'reminded'] };
for (const [p, ks] of Object.entries(fam)) for (const k of ks) used.add(p + '.' + k);
const IGN = new Set(['no', 'ar']); // كلمات عامة تطابق النمط بالصدفة
for (const k of used) if (!(k in src.ui) && !IGN.has(k) && !/^(err|use|api)\./.test(k) && k.includes('.')) errs.push('مفتاح مستخدم وغير موجود: ' + k);
// الدفعة 8: (1) كل متغير في النص ({place}…) لازم ينمرّر من الكود، وإلا يطلع النص ناقص مثل «بلاغ ثاني لـ»
const topKeys = (src, i) => { // يقرا كائن { a: x, b } من موضع القوس ويرجّع مفاتيحه الأولى
  let d = 0, k = [], tok = '', j = i; for (; j < src.length; j++) { const c = src[j];
    if ('({['.includes(c)) { d++; if (d === 1) { tok = ''; continue; } } else if (')}]'.includes(c)) { d--; if (d === 0) break; }
    else if (d === 1 && c === ',') { k.push(tok); tok = ''; continue; } else if (c === "'" || c === '"' || c === '`') { const q = c; j++; while (j < src.length && src[j] !== q) { if (src[j] === '\\') j++; j++; } if (d === 1) tok += 'S'; continue; }
    if (d === 1) tok += c; }
  k.push(tok); return k.map((t) => (t.match(/^\s*([A-Za-z_$][\w$]*)\s*(?::|$)/) || [])[1]).filter(Boolean);
};
for (const f of files) { const s = fs.readFileSync(f, 'utf8');
  for (const m of s.matchAll(/'([a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9_]+)*)',\s*\{/g)) { const key = m[1]; if (!(key in src.ui)) continue;
    const need = (src.ui[key].match(/\{(\w+)\}/g) || []).map((x) => x.slice(1, -1)); if (!need.length) continue;
    const got = topKeys(s, m.index + m[0].length - 1); if (/notifyIn\([^;]*$/.test(s.slice(Math.max(0, m.index - 240), m.index))) got.push('no'); /* notifyIn يضيف رقم البلاغ بنفسه */ const miss = need.filter((v) => !got.includes(v));
    if (miss.length) errs.push(`${path.basename(f)}: ${key} ناقصه {${miss.join('},{')}} (المرسل: ${got.join(',') || '—'})`); } }
// (2) ما نكرر الأيقونة: لو النص يبدأ بأيقونة، الكود ما يحط نفس الأيقونة قبله («🌐 🌐»)
const EMO = /^(\p{Extended_Pictographic}\uFE0F?|＋)/u;
for (const f of files) { const s = fs.readFileSync(f, 'utf8');
  for (const m of s.matchAll(/(\p{Extended_Pictographic}\uFE0F?|＋)\s*(?:\{\s*|'\s*\+\s*|\s*'\s*\+\s*)(?:T|tt|tr)\((?:[A-Za-z_.?()| ]+?,\s*)?'([\w.]+)'/gu)) {
    for (const [l, d] of Object.entries(L)) { const v = d.ui[m[2]]; const e = v && String(v).match(EMO); if (e && e[1].replace('\uFE0F', '') === m[1].replace('\uFE0F', '')) { errs.push(`${path.basename(f)}: أيقونة مكررة ${m[1]} قبل ${m[2]} (${l})`); break; } } } }
if (errs.length) { console.error('✗ i18n:\n' + errs.slice(0, 50).join('\n')); process.exit(1); }
console.log(`✓ i18n: ${Object.keys(L).length} لغات × ${Object.keys(src.ui).length} مفتاح، ${used.size} مستخدم`);
