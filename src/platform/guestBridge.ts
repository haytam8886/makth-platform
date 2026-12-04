// أ1: طرف استقبال طلبات النزلاء `/api/integrations/guest/v1/*`
// العقد من التصميم 2.3 كما هو، مع أجوبة حكم 14 نوفمبر. الوضع مطفي افتراضيًا.
// ما يُطبع أي سر أو توقيع أو ملاحظة أو توكن في السجل.
import { createHmac, timingSafeEqual, createHash } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { tx, read, StoreDown } from '@/src/platform/store';
import { pgUrl, pgIntegSeen, pgIntegHitsTake } from '@/src/platform/pg';
import {operationalError} from '@/src/operations/errors';
import { rid } from '@/src/platform/auth';
import { isTestUser } from '@/src/platform/guard';
import { tgSendMode } from '@/src/platform/tg';
import { createTicket, ApiError, moduleOn } from '@/src/modules/maintenance/api';
import { capNotices } from '@/src/modules/maintenance/logic';
import { ensureDefaults, initDoc } from '@/src/modules/maintenance/seed';
import type { DB, MaintTicket } from '@/src/modules/maintenance/types';
import type { User } from '@/src/platform/types';

export const BRIDGE_MAX_BODY = 8 * 1024;
export const BRIDGE_SKEW_S = 300;
export const BRIDGE_REPLAY_S = 600;
export const IDEM_RE = /^gr_[A-Za-z0-9_-]{1,37}$/;
const init = initDoc as () => Promise<DB>;

export type BridgeMode = 'off' | 'test' | 'on';
export type BridgeKey = { kid: string; secret: Buffer; hotels: Record<string, string[]>; until?: number };

const g = globalThis as any;
g.__integSeen ||= new Map<string, { kid: string; at: number }>();
g.__integHits ||= [] as { kid: string; tenant: string; scope: string; at: number }[];

export function bridgeMode(env = process.env.GUEST_BRIDGE_MODE): BridgeMode {
  const m = String(env || 'off').trim().toLowerCase();
  return m === 'on' || m === 'test' ? m : 'off';
}

const kidLog = (kid: string) => (kid || '-').slice(0, 64);

// الشكل المعتمد: {kid:{secret (≥32 بايت utf8), hotels:{tenant:[hotel_id…]}, until?: unix_s}}
// أي قيمة غير صالحة ترفض كل المفاتيح (fail-closed). ما نرمي قيمة السر في أي خطأ أو سجل.
export function parseBridgeKeys(raw = process.env.GUEST_BRIDGE_KEYS): { keys: BridgeKey[]; error?: string } {
  if (!raw || !raw.trim()) return { keys: [] };
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { keys: [], error: 'keys_shape' };
    const keys: BridgeKey[] = [];
    for (const kid of Object.keys(obj)) {
      if (!kid || kid.length > 64) return { keys: [], error: 'keys_invalid' };
      const it = obj[kid];
      if (!it || typeof it !== 'object' || Array.isArray(it)) return { keys: [], error: 'keys_invalid' };
      if (typeof it.secret !== 'string') return { keys: [], error: 'keys_invalid' };
      const buf = Buffer.from(it.secret, 'utf8');
      if (buf.length < 32) return { keys: [], error: 'keys_invalid' };
      if (!it.hotels || typeof it.hotels !== 'object' || Array.isArray(it.hotels)) return { keys: [], error: 'keys_invalid' };
      const hotels: Record<string, string[]> = {};
      for (const t of Object.keys(it.hotels)) {
        if (!Array.isArray(it.hotels[t]) || it.hotels[t].some((x: any) => typeof x !== 'string')) return { keys: [], error: 'keys_invalid' };
        hotels[t] = it.hotels[t].map((x: any) => String(x));
      }
      let until: number | undefined;
      if (it.until != null) {
        if (typeof it.until !== 'number' || !Number.isFinite(it.until)) return { keys: [], error: 'keys_invalid' };
        until = it.until;
      }
      keys.push({ kid, secret: buf, hotels, until });
    }
    return { keys };
  } catch {
    return { keys: [], error: 'keys_parse' };
  }
}

function logKeysErrorOnce(code: string) {
  if (g.__integKeysLogged) return;
  g.__integKeysLogged = true;
  console.info('[integ]', JSON.stringify({ op: 'keys', kid: '-', tenant: '-', code, ms: 0 }));
}

export function findKey(kid: string, now = Math.floor(Date.now() / 1000), parsed?: { keys: BridgeKey[]; error?: string }): BridgeKey | null {
  const pack = parsed || parseBridgeKeys();
  if (pack.error) logKeysErrorOnce(pack.error);
  const k = pack.keys.find((x) => x.kid === kid);
  if (!k) return null;
  if (k.until && now >= k.until) return null;
  return k;
}

export function signBody(secret: Buffer, ts: string, raw: string): string {
  return createHmac('sha256', secret).update(ts + '.' + raw, 'utf8').digest('hex');
}

export function sigOk(secret: Buffer, ts: string, raw: string, sigHex: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(sigHex)) return false;
  const got = Buffer.from(sigHex.toLowerCase(), 'hex');
  const want = Buffer.from(signBody(secret, ts, raw), 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

export function tsSkew(tsRaw: string, now = Math.floor(Date.now() / 1000)): 'ok' | 'stale' | 'bad' {
  if (!/^[0-9]{1,12}$/.test(tsRaw)) return 'bad';
  const ts = Number(tsRaw);
  if (!Number.isFinite(ts)) return 'bad';
  return Math.abs(now - ts) > BRIDGE_SKEW_S ? 'stale' : 'ok';
}

function purgeMem(nowMs = Date.now()) {
  const seen: Map<string, { kid: string; at: number }> = g.__integSeen;
  for (const [k, v] of seen) if (nowMs - v.at > BRIDGE_REPLAY_S * 1000) seen.delete(k);
  g.__integHits = (g.__integHits as any[]).filter((h) => nowMs - h.at < 3600e3);
}

export async function recordSeen(sig: string, kid: string): Promise<boolean> {
  if (pgUrl()) return pgIntegSeen(sig, kid);
  purgeMem();
  const seen: Map<string, { kid: string; at: number }> = g.__integSeen;
  if (seen.has(sig)) return true;
  seen.set(sig, { kid, at: Date.now() });
  return false;
}

export type HitItem = { scope: string; limit: number; win_s: number };

export async function takeHits(kid: string, tenant: string, items: HitItem[]): Promise<{ ok: boolean; retry_after?: number }> {
  if (pgUrl()) return pgIntegHitsTake(kid, tenant, items);
  purgeMem();
  const nowMs = Date.now();
  const hits: { kid: string; tenant: string; scope: string; at: number }[] = g.__integHits;
  for (const it of items) {
    const win = it.win_s * 1000;
    const arr = hits.filter((h) => h.kid === kid && h.tenant === tenant && h.scope === it.scope && nowMs - h.at < win);
    if (arr.length >= it.limit) {
      const oldest = Math.min(...arr.map((h) => h.at));
      return { ok: false, retry_after: Math.max(1, Math.ceil((oldest + win - nowMs) / 1000)) };
    }
  }
  for (const it of items) hits.push({ kid, tenant, scope: it.scope, at: nowMs });
  return { ok: true };
}

export function resetBridgeMem() {
  g.__integSeen = new Map();
  g.__integHits = [];
  g.__integKeysLogged = false;
}

export const FALLBACK_CAT = 'c_general';

export function otherDesc(prefix: string, note?: string | null): string {
  const n = String(note || '').trim();
  const body = n ? `${prefix}\n${n}` : prefix;
  return body.slice(0, 500) || prefix;
}

export function mapFault(db: DB, tenant: string, serviceId: string, label?: string | null, note?: string | null): { category_id: string; issue: string; desc: string; mapped: boolean } {
  const maps = db.integ_fault_map || [];
  const row = maps.find((r) => r.tenant_id === tenant && r.source === 'guest' && r.source_code === serviceId && r.active);
  const fallback = () => {
    const prefix = `${String(label || serviceId || 'عطل').trim() || 'عطل'} — من النزيل`;
    return { category_id: FALLBACK_CAT, issue: 'أخرى', desc: otherDesc(prefix, note), mapped: false as const };
  };
  if (!row) return fallback();
  const cat = db.maint_categories.find((c) => c.id === row.category_id && c.tenant_id === tenant && c.active);
  if (!cat) return fallback();
  if (row.issue !== 'أخرى' && !cat.issues.includes(row.issue)) return fallback();
  if (row.issue === 'أخرى') {
    const prefix = serviceId === 'sv_fault_elec' ? 'كهرباء — من النزيل'
      : serviceId === 'sv_fault_furn' ? 'أثاث أو باب — من النزيل'
      : `${String(label || serviceId).trim() || 'عطل'} — من النزيل`;
    return { category_id: row.category_id, issue: 'أخرى', desc: otherDesc(prefix, note), mapped: true };
  }
  const n = String(note || '').trim().slice(0, 500);
  return { category_id: row.category_id, issue: row.issue, desc: n, mapped: true };
}

const STATUS_EVENTS = new Set(['created', 'assigned', 'accepted', 'started', 'hold', 'resumed', 'done', 'closed', 'closed_for', 'cancelled', 'reopened', 'autoclosed']); // ن2: الإغلاق التلقائي حدث حالة برضو (وقته = وقت الإقفال مو وقت «خلص»)

export function statusAt(t: MaintTicket): number {
  const ev = [...(t.events || [])].reverse().find((e) => STATUS_EVENTS.has(e.type));
  if (ev && typeof ev.at === 'number') return ev.at;
  const byStatus: Partial<Record<string, number | undefined>> = {
    new: t.created_at,
    assigned: t.assigned_at,
    in_progress: t.started_at ?? t.accepted_at,
    done: t.done_at,
    closed: t.closed_at,
    cancelled: t.closed_at,
  };
  const field = byStatus[t.status];
  if (typeof field === 'number') return field;
  return t.updated_at;
}

function allowedHotels(key: BridgeKey, tenant: string): string[] | null {
  const list = key.hotels[tenant];
  return Array.isArray(list) ? list : null;
}

function hotelAllowed(key: BridgeKey, tenant: string, hotel: string): boolean {
  const list = allowedHotels(key, tenant);
  return !!list && list.includes(hotel);
}

function bridgeUser(db: DB, tenant: string, test: boolean): User | undefined {
  const id = (test ? 'u_gbt_' : 'u_gb_') + tenant;
  return db.users.find((u) => u.id === id && u.tenant_id === tenant && u.active);
}

function noticeAdmins(db: DB, tenant: string, test: boolean, ref: string, text: string) {
  const to = db.users.filter((u) => u.tenant_id === tenant && u.role === 'admin' && u.active && isTestUser(u) === test);
  const at = Date.now();
  for (const a of to) {
    const exist = db.notifications.find((n) => n.tenant_id === tenant && n.user_id === a.id && n.ref_id === ref && !n.archived_at);
    if (exist) { exist.text = text; exist.at = at; exist.read = false; continue; }
    db.notifications.push({ id: rid('n'), tenant_id: tenant, user_id: a.id, ref_id: ref, text, at, read: false, ...(test ? { test: true } : {}) });
    capNotices(db, tenant, a.id);
  }
}

export function idemHash(idem: string): string {
  return createHash('sha256').update(idem, 'utf8').digest('hex').slice(0, 12);
}

function logBridge(rec: { op: string; kid: string; tenant: string; code: string; ms: number; attempt?: number; idem_hash?: string }) {
  console.info('[integ]', JSON.stringify({ op: rec.op, kid: kidLog(rec.kid), tenant: rec.tenant, code: rec.code, ms: rec.ms, attempt: rec.attempt, idem_hash: rec.idem_hash }));
}

const j = (d: any, s = 200, extra?: HeadersInit) => NextResponse.json(d, { status: s, headers: { 'cache-control': 'no-store', ...(extra || {}) } });

export function bridgeErr(code: string, status: number, retryAfter?: number) {
  const headers: Record<string, string> = { 'cache-control': 'no-store' };
  if (retryAfter != null) headers['retry-after'] = String(retryAfter);
  const retryable = retryAfter != null || code === 'bridge_off' || code === 'rate_limited' || code === 'busy' || code === 'storage_down';
  return j({ code, ...(retryable ? { retryable: true as const } : {}) }, status, headers);
}

const OP_PATH: Record<string, string> = {
  'integrations/guest/v1/tickets': 'ticket.create',
  'integrations/guest/v1/tickets/status': 'ticket.status',
  'integrations/guest/v1/outbox-alert': 'outbox.alert',
};

export function healthPayload(mode = bridgeMode()) {
  return { ok: mode !== 'off', v: 1, mode, tg_send: tgSendMode() }; // tg_send: "dry"|"live" بس، بدون أي شي عن الأسرار
}

function parseJson(raw: string): { ok: true; body: any } | { ok: false } {
  try {
    const body = raw ? JSON.parse(raw) : {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false };
    return { ok: true, body };
  } catch {
    return { ok: false };
  }
}

function isBridgeTicket(t: MaintTicket | undefined | null, hotel?: string, test?: boolean): t is MaintTicket {
  if (!t || t.ext?.app !== 'guest') return false;
  if (hotel != null && t.hotel_id !== hotel) return false;
  if (test != null && !!t.test !== !!test) return false;
  return true;
}

const TICKET_COLS = ['users', 'memberships', 'tenant_modules', 'hotels', 'locations', 'maint_categories', 'maint_tickets', 'integ_fault_map', 'notifications', 'outbox', 'attachments', 'tenants'] as const;

export async function handleGuestIntegration(req: NextRequest, route: string, method: string, now = Math.floor(Date.now() / 1000)): Promise<NextResponse> {
  const t0 = Date.now();
  const mode = bridgeMode();

  if (route === 'integrations/guest/v1/health' && method === 'GET') {
    return j(healthPayload(mode));
  }

  const knownOp = OP_PATH[route];
  if (!knownOp || method !== 'POST') return bridgeErr('invalid_body', 404);

  if (mode === 'off') return bridgeErr('bridge_off', 503, 300);

  const ctype = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (ctype && ctype !== 'application/json') return bridgeErr('invalid_body', 400);

  const raw = await req.text();
  if (Buffer.byteLength(raw, 'utf8') > BRIDGE_MAX_BODY) return bridgeErr('too_large', 413);

  const kid = (req.headers.get('x-sora-kid') || '').trim();
  const ts = (req.headers.get('x-sora-ts') || '').trim();
  const sig = (req.headers.get('x-sora-sig') || '').trim().toLowerCase();
  const parsedKeys = parseBridgeKeys();
  if (parsedKeys.error) logKeysErrorOnce(parsedKeys.error);
  const key = findKey(kid, now, parsedKeys);
  const skew = tsSkew(ts, now);

  if (!key || !sigOk(key.secret, ts, raw, sig) || skew === 'bad') {
    logBridge({ op: knownOp, kid: kid || '-', tenant: '-', code: 'unauthorized', ms: Date.now() - t0 });
    return bridgeErr('unauthorized', 401);
  }
  if (skew === 'stale') {
    logBridge({ op: knownOp, kid, tenant: '-', code: 'stale', ms: Date.now() - t0 });
    return bridgeErr('stale', 401);
  }

  const parsed = parseJson(raw);
  if (!parsed.ok) return bridgeErr('bad_json', 400);
  const body = parsed.body;
  if (body.op !== knownOp) {
    logBridge({ op: String(body.op || knownOp), kid, tenant: String(body.tenant_id || '-'), code: 'invalid_body', ms: Date.now() - t0 });
    return bridgeErr('invalid_body', 400);
  }
  const tenant = String(body.tenant_id || '').trim();
  if (!tenant) return bridgeErr('invalid_body', 400);

  try {
    const replay = await recordSeen(sig, kid);
    if (replay) {
      logBridge({ op: knownOp, kid, tenant, code: 'replay', ms: Date.now() - t0 });
      return bridgeErr('replay', 409);
    }

    if (knownOp === 'ticket.create') return await createFromGuest({ req, body, key, kid, mode, t0, now });
    if (knownOp === 'ticket.status') return await statusFromGuest({ body, key, kid, mode, t0 });
    if (knownOp === 'outbox.alert') return await outboxAlert({ body, key, kid, mode, t0 });
    return bridgeErr('invalid_body', 404);
  } catch (e: any) {
    const blocked=operationalError(e);if(blocked)return bridgeErr(blocked.code,blocked.status);
    const code = e instanceof StoreDown ? 'storage_down' : /busy/i.test(String(e?.message || '')) ? 'busy' : 'store_failed';
    if (code === 'store_failed' || code === 'storage_down') console.error('[integ] error', String(e?.code || '-'), String(e?.name || typeof e)); // ن3: الكود والاسم بس، رسالة Postgres ممكن فيها مقاطع قيم
    const st = code === 'busy' ? 503 : code === 'storage_down' ? 503 : 500;
    logBridge({ op: knownOp, kid, tenant, code, ms: Date.now() - t0 });
    return bridgeErr(code, st);
  }
}

// ع2/ن1: ترجمة أخطاء إنشاء البلاغ لرموز العقد (مفصولة عشان تنختبر وحدها). null = خطأ غير متوقع يرجع store_failed فوق
export function createErrCode(e: any): { code: string; status: number } | null {
  const blocked=operationalError(e);if(blocked)return {code:blocked.code,status:blocked.status};
  if (e?.code === 'forbidden') return { code: 'forbidden', status: 403 };
  if (e?.code === 'location_not_found') return { code: 'location_not_found', status: 404 };
  if (e?.code === 'invalid_body') return { code: 'invalid_body', status: 422 };
  if (e instanceof ApiError) {
    if (e.status === 404 || /مكان|غرفة/.test(e.message)) return { code: 'location_not_found', status: 404 };
    if (e.status === 403) return { code: 'forbidden', status: 403 };
    if (e.status === 400) return { code: 'invalid_body', status: 422 };
  }
  return null;
}

async function createFromGuest(p: { req: NextRequest; body: any; key: BridgeKey; kid: string; mode: BridgeMode; t0: number; now: number }) {
  const { body, key, kid, mode, t0 } = p;
  const tenant = String(body.tenant_id || '').trim();
  const hotel = String(body.hotel_id || '').trim();
  const location = String(body.location_id || '').trim();
  const serviceId = String(body.service_id || '').trim();
  const idem = String(p.req.headers.get('idempotency-key') || '').trim();
  const test = !!body.test;
  const log = (code: string, status: number, extra?: NextResponse) => {
    logBridge({ op: 'ticket.create', kid, tenant, code, ms: Date.now() - t0, idem_hash: idem ? idemHash(idem) : undefined });
    return extra || bridgeErr(code, status);
  };

  if (!hotel || !location || !serviceId) return log('invalid_body', 400);
  const gr = body.guest_request;
  if (!gr || typeof gr !== 'object' || !gr.id || gr.no == null) return log('invalid_body', 400);
  const reqId = String(gr.id);
  if (!IDEM_RE.test(idem) || idem !== reqId) return log('invalid_body', 422);
  if (body.note != null && typeof body.note !== 'string') return log('invalid_body', 400);
  if (typeof body.note === 'string' && body.note.length > 500) return log('invalid_body', 400);

  if (mode === 'test' && !test) return log('forbidden', 403);
  if (!hotelAllowed(key, tenant, hotel)) return log('forbidden', 403);

  // ع1 + جواب 8: نقرأ client_id قبل حد المعدل. الإعادة المطابقة ترجع 200 بدون عدّ.
  const db0 = await read(init, tenant, TICKET_COLS);
  ensureDefaults(db0 as DB);
  const exist0 = (db0 as DB).maint_tickets.find((t) => t.tenant_id === tenant && t.client_id === idem);
  if (exist0) {
    if (!isBridgeTicket(exist0, hotel, test)) return log('invalid_body', 422);
    const replayHits = await takeHits(kid, tenant, [{ scope: 'c.replay', limit: 120, win_s: 60 }]);
    if (!replayHits.ok) return log('rate_limited', 429, bridgeErr('rate_limited', 429, replayHits.retry_after));
    const mapped = exist0.ext?.mapped === true;
    logBridge({ op: 'ticket.create', kid, tenant, code: 'replay_ticket', ms: Date.now() - t0, idem_hash: idemHash(idem) });
    return j({
      ok: true,
      ticket: { id: exist0.id, no: exist0.no, status: exist0.status, mapped, created_at: exist0.created_at },
      replay: true,
    }, 200);
  }

  const hits = await takeHits(kid, tenant, [
    { scope: `c.min:${hotel}`, limit: 30, win_s: 60 },
    { scope: `c.hour:${hotel}`, limit: 300, win_s: 3600 },
    { scope: `c.room:${hotel}:${location}`, limit: 5, win_s: 600 },
  ]);
  if (!hits.ok) return log('rate_limited', 429, bridgeErr('rate_limited', 429, hits.retry_after));

  let mapped = true;
  let created: MaintTicket | null = null;
  let replayTicket = false;
  try {
    const r = await tx(init, (db: DB) => {
      ensureDefaults(db);
      if (!moduleOn(db, tenant, hotel)) throw Object.assign(new Error('forbidden'), { code: 'forbidden' });
      const loc = db.locations.find((x) => x.id === location && x.tenant_id === tenant && x.hotel_id === hotel);
      if (!loc || !loc.active) throw Object.assign(new Error('location_not_found'), { code: 'location_not_found' });
      const reporter = bridgeUser(db, tenant, test);
      if (!reporter) throw Object.assign(new Error('store_failed'), { code: 'store_failed' });
      if (test && !reporter.test) (reporter as User).test = true;
      const exist = db.maint_tickets.find((t) => t.tenant_id === tenant && t.client_id === idem);
      if (exist) {
        if (!isBridgeTicket(exist, hotel, test)) throw Object.assign(new Error('invalid_body'), { code: 'invalid_body' });
        created = exist; replayTicket = true; mapped = exist.ext?.mapped === true; return exist;
      }
      const m = mapFault(db, tenant, serviceId, body.label, body.note);
      mapped = m.mapped;
      const t = createTicket(db, reporter, {
        place_id: location,
        category_id: m.category_id,
        issue: m.issue,
        desc: m.desc,
        client_id: idem,
      });
      t.ext = { app: 'guest', request_id: reqId.slice(0, 80), request_no: Number(gr.no) || 0, mapped };
      if (!mapped) {
        const label = String(body.label || serviceId);
        noticeAdmins(db, tenant, test, 'integ:unmap:' + t.id, `نوع عطل جديد من النزلاء بدون مطابقة (${label})`);
      }
      created = t;
      return t;
    }, tenant, TICKET_COLS);
    created = r.result as MaintTicket;
  } catch (e: any) {
    const m = createErrCode(e);
    if (m) return log(m.code, m.status);
    throw e;
  }
  const t = created!;
  const payload = {
    ok: true,
    ticket: { id: t.id, no: t.no, status: t.status, mapped: replayTicket ? t.ext?.mapped === true : mapped, created_at: t.created_at },
    replay: replayTicket,
  };
  logBridge({ op: 'ticket.create', kid, tenant, code: replayTicket ? 'replay_ticket' : 'created', ms: Date.now() - t0, idem_hash: idemHash(idem) });
  return j(payload, replayTicket ? 200 : 201);
}

async function statusFromGuest(p: { body: any; key: BridgeKey; kid: string; mode: BridgeMode; t0: number }) {
  const { body, key, kid, mode, t0 } = p;
  const tenant = String(body.tenant_id || '').trim();
  const ids = Array.isArray(body.ids) ? body.ids.map((x: any) => String(x)) : null;
  if (!ids) {
    logBridge({ op: 'ticket.status', kid, tenant, code: 'invalid_body', ms: Date.now() - t0 });
    return bridgeErr('invalid_body', 400);
  }
  if (ids.length > 50) {
    logBridge({ op: 'ticket.status', kid, tenant, code: 'invalid_body', ms: Date.now() - t0 });
    return bridgeErr('invalid_body', 400);
  }
  const hotels = allowedHotels(key, tenant);
  if (!hotels) {
    logBridge({ op: 'ticket.status', kid, tenant, code: 'forbidden', ms: Date.now() - t0 });
    return bridgeErr('forbidden', 403);
  }
  const hits = await takeHits(kid, tenant, [{ scope: 's.min', limit: 60, win_s: 60 }]);
  if (!hits.ok) {
    logBridge({ op: 'ticket.status', kid, tenant, code: 'rate_limited', ms: Date.now() - t0 });
    return bridgeErr('rate_limited', 429, hits.retry_after);
  }
  const db = await read(init, tenant, ['users', 'memberships', 'tenant_modules', 'maint_tickets', 'hotels']);
  const allow = new Set(hotels);
  const tickets: any[] = [];
  const missing: string[] = [];
  const now = Date.now();
  for (const id of ids) {
    const t = db.maint_tickets.find((x) => x.id === id && x.tenant_id === tenant);
    // جواب 7: لازم ext.app==='guest' وفندقه مسموح. في test: بلاغات الاختبار بس. في on: الاثنين. غيرها missing.
    if (!t || t.ext?.app !== 'guest' || !allow.has(t.hotel_id)) { missing.push(id); continue; }
    if (mode === 'test' && !t.test) { missing.push(id); continue; }
    tickets.push({
      id: t.id,
      no: t.no,
      status: t.status,
      status_at: statusAt(t),
      version: t.version,
      assigned: !!t.tech_id,
    });
  }
  logBridge({ op: 'ticket.status', kid, tenant, code: 'ok', ms: Date.now() - t0 });
  return j({ tickets, missing, now });
}

function intField(v: any): number | null {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 100000) return null;
  return v;
}

async function outboxAlert(p: { body: any; key: BridgeKey; kid: string; mode: BridgeMode; t0: number }) {
  // بند (هـ) في 2.3 بعد حكم القائد: POST …/v1/outbox-alert. الإيميل على جهة النزلاء.
  const { body, key, kid, mode, t0 } = p;
  const tenant = String(body.tenant_id || '').trim();
  const test = !!body.test;
  if (mode === 'test' && !test) {
    logBridge({ op: 'outbox.alert', kid, tenant, code: 'forbidden', ms: Date.now() - t0 });
    return bridgeErr('forbidden', 403);
  }
  if (!allowedHotels(key, tenant)) {
    logBridge({ op: 'outbox.alert', kid, tenant, code: 'forbidden', ms: Date.now() - t0 });
    return bridgeErr('forbidden', 403);
  }
  const pending = intField(body.pending_n);
  const dead = intField(body.dead_n);
  const age = intField(body.oldest_age_s);
  if (pending == null || dead == null || age == null) {
    logBridge({ op: 'outbox.alert', kid, tenant, code: 'invalid_body', ms: Date.now() - t0 });
    return bridgeErr('invalid_body', 400);
  }
  const hits = await takeHits(kid, tenant, [{ scope: 'a.hour', limit: 12, win_s: 3600 }]);
  if (!hits.ok) {
    logBridge({ op: 'outbox.alert', kid, tenant, code: 'rate_limited', ms: Date.now() - t0 });
    return bridgeErr('rate_limited', 429, hits.retry_after);
  }
  const hour = Math.floor(Date.now() / 3600e3);
  const ref = `integ:outbox:${test ? 't' : 'r'}:${hour}`;
  const text = dead
    ? `طابور النزلاء عالق: ${dead} طلب وصل للطابور الميت. كلّم جهة النزلاء.`
    : `طابور النزلاء عالق: ${pending} طلب معلّق (أقدمها منذ ${Math.max(1, Math.round(age / 60))} د).`;
  await tx(init, (db: DB) => {
    ensureDefaults(db);
    noticeAdmins(db, tenant, test, ref, text);
    return true;
  }, tenant, ['users', 'notifications', 'tenants', 'memberships', 'hotels', 'locations', 'maint_categories', 'integ_fault_map']);
  logBridge({ op: 'outbox.alert', kid, tenant, code: 'ok', ms: Date.now() - t0 });
  return j({ ok: true });
}
