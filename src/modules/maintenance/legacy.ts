import { list, put, get, del } from '@vercel/blob';
import { createHash } from 'crypto';
import type { DB } from './types';

// ملفات v1 العامة (Blob عام قديم): نسخة احتياطية خاصة أولًا ثم حذف النسخة العامة فقط.
// القاعدة: ما فيه نسخة احتياطية متحقق منها (الحجم + sha256) = ما فيه حذف. وما نرجّع أي رابط عام ولا توكن في الرد.
const PREFIX = 'sora/legacy_v1/';
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const bufOf = async (s: ReadableStream) => { const r = s.getReader(); const parts: Uint8Array[] = []; for (;;) { const { done, value } = await r.read(); if (done) break; parts.push(value); } return Buffer.concat(parts); };
const pub = async (lt: string) => { const r: any[] = []; let cursor: string | undefined; do { const p: any = await list({ token: lt, cursor, limit: 1000 }); r.push(...p.blobs); cursor = p.hasMore ? p.cursor : undefined; } while (cursor); return r; };
const fetchPub = async (url: string) => { const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'nc=' + Date.now(), { cache: 'no-store' }); return { status: r.status, buf: r.ok ? Buffer.from(await r.arrayBuffer()) : null }; };
// دفعات صغيرة عشان حد وقت الدالة (30 ث): offset/limit، و5 بالتوازي
const slice = <T,>(all: T[], o: { offset?: number; limit?: number }) => { const off = Math.max(0, +(o.offset || 0)); const lim = Math.min(Math.max(1, +(o.limit || 15)), 25); return { list: all.slice(off, off + lim), next: off + lim < all.length ? off + lim : null }; };
async function pool<T>(items: T[], fn: (x: T) => Promise<void>, n = 5) { let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); })); }
const readPriv = async (path: string) => { const r = await get(path, { access: 'private' }); return r && r.statusCode === 200 ? bufOf(r.stream as any) : null; };

export async function legacyBackup(opt: { offset?: number; limit?: number } = {}) {
  const lt = process.env.LEGACY_PUBLIC_BLOB_TOKEN; if (!lt || !process.env.BLOB_READ_WRITE_TOKEN) return { error: 'التخزين غير مربوط', files: [] };
  const all = (await pub(lt)).sort((x, y) => (x.pathname < y.pathname ? -1 : 1)); const { list: part, next } = slice(all, opt);
  const out: any[] = [];
  await pool(part, async (b) => {
    const row: any = { path: b.pathname, size: b.size, backup: PREFIX + b.pathname, ok: false };
    try {
      const f = await fetchPub(b.url); if (!f.buf) { row.why = 'قراءة العام ' + f.status; out.push(row); return; }
      row.sha256 = sha(f.buf); if (f.buf.length !== b.size) { row.why = 'الحجم ما طابق'; out.push(row); return; }
      await put(row.backup, f.buf, { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: b.contentType || 'application/octet-stream' } as any);
      const back = await readPriv(row.backup);
      row.backup_size = back?.length ?? null; row.backup_sha256 = back ? sha(back) : null;
      row.ok = !!back && back.length === b.size && row.backup_sha256 === row.sha256; if (!row.ok) row.why = 'النسخة الخاصة ما طابقت';
    } catch (e: any) { row.why = String(e?.message || e).slice(0, 100); }
    out.push(row);
  });
  return { files: out, count: out.length, verified: out.filter((r) => r.ok).length, total: all.length, next };
}

// الحذف: لكل ملف نعيد التحقق لحظتها (العام والخاص بنفس sha256 والحجم) وبعدها نحذف العام بس، ونتأكد إنه صار 404
export async function legacyDeletePublic(db: DB, T: string, opt: { offset?: number; limit?: number } = {}) {
  const lt = process.env.LEGACY_PUBLIC_BLOB_TOKEN; if (!lt || !process.env.BLOB_READ_WRITE_TOKEN) return { error: 'التخزين غير مربوط', files: [] };
  if (db.attachments.some((a) => a.tenant_id === T && /public\.blob\.vercel-storage\.com/.test(a.path))) return { error: 'فيه مرفقات لسا تشير للتخزين العام، ما حذفنا شي', files: [] };
  const all = (await pub(lt)).sort((x, y) => (x.pathname < y.pathname ? -1 : 1)); const { list: part } = slice(all, { limit: opt.limit }); // بعد الحذف القائمة تقصر، فنبدأ من أولها دايم
  const out: any[] = [];
  await pool(part, async (b) => {
    const row: any = { path: b.pathname, size: b.size, deleted: false };
    try {
      const f = await fetchPub(b.url); const back = await readPriv(PREFIX + b.pathname);
      const same = !!f.buf && !!back && f.buf.length === b.size && back.length === b.size && sha(f.buf) === sha(back);
      if (!same) { row.why = 'ما فيه نسخة احتياطية مطابقة، ما انحذف'; out.push(row); return; }
      row.sha256 = sha(back!); await del(b.url, { token: lt }); row.deleted = true;
      row.after_status = (await fetchPub(b.url)).status;
    } catch (e: any) { row.why = String(e?.message || e).slice(0, 100); }
    out.push(row);
  });
  const left = (await pub(lt)).length;
  return { files: out, count: out.length, deleted: out.filter((r) => r.deleted).length, public_left: left };
}

// تحقق لاحق (قراءة فقط): لكل نسخة خاصة تحت sora/legacy_v1/ نطلب رابطها العام القديم ونرجّع الحالة بس (بدون روابط)
export async function legacyCheckPublic(opt: { offset?: number; limit?: number } = {}) {
  const lt = process.env.LEGACY_PUBLIC_BLOB_TOKEN; if (!lt || !process.env.BLOB_READ_WRITE_TOKEN) return { error: 'التخزين غير مربوط', files: [] };
  const sid = (lt.split('_')[3] || '').toLowerCase(); if (!/^[a-z0-9]+$/.test(sid)) return { error: 'ما قدرنا نحدد المخزن العام', files: [] };
  const priv: any[] = []; let cursor: string | undefined; do { const p: any = await list({ prefix: PREFIX, cursor, limit: 1000 }); priv.push(...p.blobs); cursor = p.hasMore ? p.cursor : undefined; } while (cursor);
  const all = priv.sort((x, y) => (x.pathname < y.pathname ? -1 : 1)); const { list: part, next } = slice(all, opt);
  const out: any[] = [];
  await pool(part, async (b) => { const path = b.pathname.slice(PREFIX.length); let status = 0; try { status = (await fetchPub(`https://${sid}.public.blob.vercel-storage.com/${path}`)).status; } catch {} out.push({ path, backup_size: b.size, public_status: status }); });
  return { files: out, count: out.length, gone: out.filter((r) => r.public_status === 404).length, total: all.length, public_left: (await pub(lt)).length, next };
}
