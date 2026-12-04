import { put, get, BlobPreconditionFailedError } from '@vercel/blob';
import { pgUrl, pgTx, pgRead, pgLookup, pgTenants, pgFilePut, pgFileGet, type Col } from './pg';
import { isTestUser } from './guard';
import {availableOperationalTenants} from '@/src/operations/company';
// الدفعة 13 (B): أي حساب اختبار أو تجريبي «(مثال)» (isTestUser) يُعامل test=true بكل مكان، حتى الأماكن اللي تقارن علامة test بس.
// القاعدة انعدّلت بالترحيل v9، وهذا يضمن نفس الشي لأي حساب ينضاف بعدين (ينحفظ مع أول كتابة)
const normTest = (doc: any) => { for (const u of doc?.users || []) if (!u.test && isTestUser(u)) u.test = true; return doc; };
export type { Col };

// التخزين: مستند JSON واحد في Blob **خاص** (private) مع كتابة مشروطة بالـ ETag.
// كل كتابة = اقرأ آخر نسخة ← عدّل ← اكتب بشرط ifMatch، ولو تغيّرت النسخة نعيد المحاولة. فما فيه كتابة تمسح كتابة.
// الـ GET يقرأ بس وما يكتب أبدًا. (Postgres/Neon جاهز مخططه في db/schema.sql لما ينربط.)
const g = globalThis as any;
const DOC = 'sora/db.json';
const token = () => process.env.BLOB_READ_WRITE_TOKEN || '';
export const storageMode = () => (pgUrl() ? 'postgres' : token() ? 'blob-private' : 'memory');
// Postgres هو الأساس لما يكون DATABASE_URL موجود، وBlob احتياط بس
const DEFAULT_TENANT = () => process.env.DEFAULT_TENANT || 'sora';

export class Conflict extends Error {}
export const NOOP = Symbol('noop');

async function readDoc<T>(init: () => Promise<T>): Promise<{ doc: T; etag: string | null }> {
  if (!token()) { if (!g.__soraMem) g.__soraMem = await init(); return { doc: structuredClone(g.__soraMem), etag: null }; }
  const r = await get(DOC, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200) return { doc: await init(), etag: null };
  const txt = await new Response(r.stream).text();
  return { doc: JSON.parse(txt), etag: r.blob.etag };
}
async function writeDoc(doc: any, etag: string | null) {
  if (!token()) { g.__soraMem = structuredClone(doc); return; }
  try {
    await put(DOC, JSON.stringify(doc), { access: 'private', contentType: 'application/json', addRandomSuffix: false, ...(etag ? { ifMatch: etag } : { allowOverwrite: false }), cacheControlMaxAge: 60 });
  } catch (e: any) {
    if (e instanceof BlobPreconditionFailedError || /precondition|already exists|412|409/i.test(String(e?.message))) throw new Conflict('conflict');
    throw e;
  }
}
// cols: المجموعات المطلوبة بس (Postgres). الاحتياط يقرا المستند كامل
export async function read<T>(init: () => Promise<T>, tenant?: string | null, cols?: readonly Col[]): Promise<T> {
  if(!pgUrl()||!tenant)throw new StoreDown('قاعدة تشغيل الشركة غير مهيأة');
  if (pgUrl()) return normTest(await pgRead(tenant || DEFAULT_TENANT(), init, cols));
  return normTest((await readDoc(init)).doc);
}
// قبل الجلسة: نعرف الـ tenant من مفتاح (رابط دعوة، رابط تلقرام، رقم محادثة)
export async function lookupTenant(kind: 'invites' | 'tg_links' | 'chat' | 'room' | 'pin', key: string, init?: () => Promise<any>): Promise<string | null> {
  if (pgUrl()) {
    const t = await pgLookup(kind, key); if (t || !init) return t;
    if ((await pgTenants()).length) return null;
    await pgRead(DEFAULT_TENANT(), init); return pgLookup(kind, key); // أول تشغيل: البذرة قبل أول دخول
  }
  return DEFAULT_TENANT();
}
export async function listTenants(): Promise<string[]> { return pgUrl() ? availableOperationalTenants() : []; }
// معاملة: الدالة ممكن تنعاد لو صار تعارض، فلازم ما يكون لها أثر خارجي (الإرسال يصير بعد الحفظ عبر الـ outbox)
export async function tx<T, R>(init: () => Promise<T>, fn: (doc: T) => Promise<R> | R, tenant?: string | null, cols?: readonly Col[]): Promise<{ doc: T; result: R }> {
  if(!pgUrl()||!tenant)throw new StoreDown('قاعدة تشغيل الشركة غير مهيأة');
  if (pgUrl()) return pgTx(tenant || DEFAULT_TENANT(), init, (doc) => fn(normTest(doc)), NOOP, cols);
  for (let i = 0; i < 6; i++) {
    const { doc, etag } = await readDoc(init); normTest(doc);
    const result = await fn(doc);
    if ((result as any) === NOOP) return { doc, result };
    (doc as any).v = ((doc as any).v || 0) + 1;
    try { await writeDoc(doc, etag); return { doc, result }; } catch (e) { if (!(e instanceof Conflict)) throw e; await new Promise((r) => setTimeout(r, 60 + Math.random() * 140 * (i + 1))); }
  }
  throw new Error('busy, try again');
}

// الملفات: خاصة، ما تنعرض إلا عبر /api/files/:id بعد التحقق من الجلسة
const OK_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }; // SVG ممنوع
export const MAX_IMAGE = 2.5 * 1024 * 1024;
export const FILE_CAP_TENANT = 60 * 1024 * 1024, FILE_CAP_ALL = 150 * 1024 * 1024, FILE_CAP_HARD = 300 * 1024 * 1024; // د18: سقف احتياط القاعدة (Neon المجاني 0.5GB). د19 (ن11-2): 150 كلّي ما يوقف فندق تحت حصته العادلة، و300 سقف صلب ما يوصله فندق تحت حصته
export const FILE_WARN = 0.8; // د19: تنبيه بالتطبيق عند 80%
export class StoreDown extends Error {}
export async function putFile(tenant: string, dataUrl: string, test = false): Promise<{ path: string; content_type: string; usage?: { tenant: number; all: number } }> {
  const m = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m || !OK_TYPES[m[1]]) throw new Error('الصورة لازم تكون JPG أو PNG');
  const buf = Buffer.from(m[2], 'base64'); if (buf.length > MAX_IMAGE) throw new Error('الصورة كبيرة');
  // التوقيع الفعلي للملف لازم يطابق النوع المعلن
  const sig = buf.subarray(0, 12).toString('hex');
  const real = sig.startsWith('ffd8ff') ? 'image/jpeg' : sig.startsWith('89504e470d0a1a0a') ? 'image/png' : sig.startsWith('52494646') && sig.slice(16, 24) === '57454250' ? 'image/webp' : '';
  if (real !== m[1]) throw new Error('الصورة لازم تكون JPG أو PNG');
  const path = `sora/files/${tenant}/${Date.now()}-${crypto.randomUUID()}.${OK_TYPES[m[1]]}`;
  const down = !process.env.VERCEL && process.env.SORA_BLOB_DOWN === '1'; // اختبار محلي بس: يحاكي توقف Blob
  try {
    if (down||!token()) throw new Error('Private Blob is unavailable');
    await put(path, buf, { access: 'private', contentType: m[1], addRandomSuffix: false });
    return { path, content_type: m[1] };
  } catch (e: any) {
    // د18 (UX v11-1): Blob موقوف/متعطل ← نحفظ بالقاعدة بسقف، بدل 500 عام
    if (!pgUrl()) throw new StoreDown(String(e?.message || e));
    const r = await pgFilePut(tenant, path, m[1], buf, test, FILE_CAP_TENANT, FILE_CAP_ALL, FILE_CAP_HARD, Math.max(1, (await listTenants()).length));
    if (r?.startsWith('ok')) { const [, a, b] = r.split(':'); console.warn('[upload] blob down, saved in db fallback'); return { path: 'db:' + path, content_type: m[1], usage: { tenant: Number(a) || 0, all: Number(b) || 0 } }; }
    throw new StoreDown(r === 'cap' ? 'cap' : String(e?.message || e));
  }
}
// د19 (ن11-1): احتياط القاعدة يُقرأ بفندق الجلسة وعلامة اختبارها (مو بالفندق المستخرج من المسار)
export async function getFile(path: string, tenant: string, test: boolean): Promise<ReadableStream | Buffer | null> {
  if (path.startsWith('db:')) return pgUrl() ? pgFileGet(tenant, path.slice(3), test) : null;
  if (!token()) return pgUrl()?pgFileGet(tenant,path,test):null;
  const fb = async () => (pgUrl() ? pgFileGet(tenant, path, test).catch(() => null) : null); // د19 (UX v12-1): لو Blob ما عطى الملف، نجرب نسخة الاحتياط بنفس المسار (بنفس الفندق والعلامة) إن وُجدت
  try { const r = await get(path, { access: 'private' }); return r && r.statusCode === 200 ? r.stream : await fb(); } catch (e: any) { console.warn('[files] blob read failed:', String(e?.message || e).slice(0, 120)); return fb(); } // د18: Blob موقوف ← 404 مو 500
}
// قراءة ملف عام قديم (v1) للترحيل فقط
export async function fetchLegacy(url: string): Promise<string | null> {
  if (!/^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\//.test(url)) return null;
  const r = await fetch(url); if (!r.ok) return null;
  const ct = r.headers.get('content-type') || 'image/jpeg'; const b = Buffer.from(await r.arrayBuffer());
  return `data:${ct.split(';')[0]};base64,${b.toString('base64')}`;
}
