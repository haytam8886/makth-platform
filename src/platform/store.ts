import { put, get } from '@vercel/blob';
import { pgUrl, pgTx, pgRead, pgLookup, pgTenants, pgFilePut, pgFileGet, type Col } from './pg';
import { isTestUser } from './guard';
// الدفعة 13 (B): أي حساب اختبار أو تجريبي «(مثال)» (isTestUser) يُعامل test=true بكل مكان، حتى الأماكن اللي تقارن علامة test بس.
// القاعدة انعدّلت بالترحيل v9، وهذا يضمن نفس الشي لأي حساب ينضاف بعدين (ينحفظ مع أول كتابة)
const normTest = (doc: any) => { for (const u of doc?.users || []) if (!u.test && isTestUser(u)) u.test = true; return doc; };
export type { Col };

const token = () => process.env.BLOB_READ_WRITE_TOKEN || '';
export const storageMode = () => pgUrl() ? 'postgres' : 'unconfigured';
export class Conflict extends Error {}
export const NOOP = Symbol('noop');

// cols: المجموعات المطلوبة بس (Postgres). الاحتياط يقرا المستند كامل
export async function read<T>(init: () => Promise<T>, tenant?: string | null, cols?: readonly Col[]): Promise<T> {
  if (!pgUrl() || !tenant) throw new Error('Explicit company and Makth database required');
  return normTest(await pgRead(tenant, init, cols));
}
// قبل الجلسة: نعرف الـ tenant من مفتاح (رابط دعوة، رابط تلقرام، رقم محادثة)
export async function lookupTenant(kind: 'invites' | 'tg_links' | 'chat' | 'room' | 'pin', key: string, init?: () => Promise<any>): Promise<string | null> {
  if (pgUrl()) {
    return pgLookup(kind, key);
  }
  throw new Error('Makth database is not configured');
}
export async function listTenants(): Promise<string[]> { if (!pgUrl()) throw new Error('Makth database is not configured'); return pgTenants(); }
// معاملة: الدالة ممكن تنعاد لو صار تعارض، فلازم ما يكون لها أثر خارجي (الإرسال يصير بعد الحفظ عبر الـ outbox)
export async function tx<T, R>(init: () => Promise<T>, fn: (doc: T) => Promise<R> | R, tenant?: string | null, cols?: readonly Col[]): Promise<{ doc: T; result: R }> {
  if (!pgUrl() || !tenant) throw new Error('Explicit company and Makth database required');
  return pgTx(tenant, init, (doc) => fn(normTest(doc)), NOOP, cols);
}

/** Explicit operating access; generic read/tx remain available for auth revocation/bookkeeping. */
export async function operationalRead<T>(init: () => Promise<T>, tenant?: string | null, cols?: readonly Col[]): Promise<T> {
  if (!pgUrl() || !tenant) throw new Error('Explicit company and Makth database required');
  return normTest(await pgRead(tenant, init, cols, true));
}
export async function operationalTx<T, R>(init: () => Promise<T>, fn: (doc: T) => Promise<R> | R, tenant?: string | null, cols?: readonly Col[]): Promise<{ doc: T; result: R }> {
  if (!pgUrl() || !tenant) throw new Error('Explicit company and Makth database required');
  return pgTx(tenant, init, (doc) => fn(normTest(doc)), NOOP, cols, true);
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
  if (!tenant || !pgUrl()) throw new StoreDown('Makth database required');
  try {
    if (down || !token()) throw new Error('Private object storage is unavailable');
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
  if (!tenant || !path.startsWith(`sora/files/${tenant}/`)) return null;
  if (!token()) return pgUrl() ? pgFileGet(tenant, path, test) : null;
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
