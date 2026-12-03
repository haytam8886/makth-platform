import type { PoolClient } from 'pg';
import { createTicket, act } from '@/src/modules/maintenance/api';
import type { DB } from '@/src/modules/maintenance/types';
import type { User } from '@/src/platform/types';
import { ApiError } from '@/src/saas/http';

const COLLECTIONS = ['tenants', 'hotels', 'locations', 'users', 'memberships', 'tenant_modules', 'maint_categories', 'notifications'] as const;
const WRITABLE = ['tenants', 'users', 'memberships', 'maint_categories', 'maint_tickets', 'notifications', 'outbox'] as const;
export const GUEST_REPORTER_ID = 'mk_guest_reporter';
export const GUEST_CATEGORY_ID = 'mk_guest_general';

// This is operational configuration, not a login account or a copied demo user.
// No PIN, password, invite, or external authentication identity is ever issued.
export function createGuestTicket(doc: DB, companyId: string, locationId: string, requestId: string, requestNo: number, description: string) {
  const tenant = doc.tenants.find((row) => row.id === companyId && row.tenant_id === companyId);
  if (!tenant?.settings?.maint_timing) throw new ApiError(503, 'maintenance_not_configured', 'خدمة الصيانة غير متاحة حاليًا، يرجى التواصل مع الاستقبال.');
  const location = doc.locations.find(row => row.id === locationId && row.tenant_id === companyId && row.active);
  if (!location) throw new ApiError(404, 'room_not_found', 'رابط الغرفة غير متاح.');
  const existing = doc.users.find((row) => row.id === GUEST_REPORTER_ID && row.tenant_id === companyId);
  if (existing && (existing.pin_hmac || existing.tg_chat_id || existing.role !== 'reporter' || !(existing as User & { internal?: boolean }).internal))
    throw new ApiError(503, 'internal_reporter_invalid', 'خدمة الصيانة غير متاحة حاليًا.');
  const reporter: User = existing || {
    id: GUEST_REPORTER_ID, tenant_id: companyId, name: 'طلبات النزلاء', title: 'حساب نظام داخلي',
    role: 'reporter', active: true, session_v: 1, internal: true,
  } as User & { internal: true };
  if (!existing) doc.users.push(reporter);
  if (!doc.memberships.some(row => row.tenant_id === companyId && row.user_id === reporter.id && row.hotel_id === location.hotel_id))
    doc.memberships.push({ id: `mk_guest_hotel_${location.hotel_id}`, tenant_id: companyId, user_id: reporter.id, hotel_id: location.hotel_id, role: 'reporter' });
  if (!doc.maint_categories.some((row) => row.id === GUEST_CATEGORY_ID && row.tenant_id === companyId))
    doc.maint_categories.push({ id: GUEST_CATEGORY_ID, tenant_id: companyId, name: 'صيانة النزلاء', icon: '🔧', issues: ['أخرى'], prio: {}, tech_id: null, active: true });
  const ticket = createTicket(doc, reporter, {
    place_id: locationId, category_id: GUEST_CATEGORY_ID, issue: 'أخرى', desc: description,
    priority: 'normal', client_id: requestId,
  });
  ticket.ext = { app: 'guest', request_id: requestId, request_no: requestNo, mapped: false };
  // Legacy Telegram code supports a process-wide admin chat. A guest request
  // may only queue messages to identities belonging to its own company.
  const chats = new Set(doc.users.filter((user) => user.tenant_id === companyId && user.active).map((user) => user.tg_chat_id).filter(Boolean));
  doc.outbox = doc.outbox.filter((item) => item.tenant_id === companyId && chats.has(item.chat_id));
  return ticket;
}

export async function insertMaintenanceTicket(client: PoolClient, companyId: string, locationId: string, requestId: string, requestNo: number, description: string) {
  const { doc, originals } = await loadDocument(client, companyId);
  const ticket = createGuestTicket(doc, companyId, locationId, requestId, requestNo, description);
  await saveDocument(client, companyId, doc, originals);
  return ticket;
}

async function loadDocument(client: PoolClient, companyId: string, ticketId?: string) {
  const doc = {
    v: 1, tenants: [], hotels: [], locations: [], users: [], memberships: [], tenant_modules: [],
    maint_categories: [], maint_tickets: [], notifications: [], outbox: [], invites: [], tg_links: [], attachments: [], integ_fault_map: [],
  } as DB;
  const originals = new Map<string, string>();
  // Table names are a closed constant list. Every query also supplies the company
  // predicate in addition to the transaction's forced PostgreSQL RLS policy.
  for (const table of COLLECTIONS) {
    const rows = table === 'notifications'
      ? await client.query(`SELECT data FROM (SELECT data,row_number() OVER (PARTITION BY data->>'user_id' ORDER BY (data->>'at')::numeric DESC NULLS LAST) AS rn FROM notifications WHERE tenant_id=$1 AND data->>'archived_at' IS NULL) n WHERE rn<=300`, [companyId])
      : await client.query(`SELECT data FROM ${table} WHERE tenant_id=$1`, [companyId]);
    for (const { data } of rows.rows) {
      (doc[table] as unknown[]).push(data);
      originals.set(`${table}:${data.id}`, JSON.stringify(data));
    }
  }
  if (ticketId) {
    const rows = await client.query('SELECT data FROM maint_tickets WHERE tenant_id=$1 AND id=$2', [companyId, ticketId]);
    for (const { data } of rows.rows) {
      doc.maint_tickets.push(data);
      originals.set(`maint_tickets:${data.id}`, JSON.stringify(data));
    }
  }
  return { doc, originals };
}

async function saveDocument(client: PoolClient, companyId: string, doc: DB, originals: Map<string, string>) {
  for (const table of WRITABLE) for (const row of doc[table]) {
    const encoded = JSON.stringify(row);
    if (row.tenant_id !== companyId) throw new Error('Guest ticket escaped company scope');
    if (originals.get(`${table}:${row.id}`) === encoded) continue;
    await client.query(`INSERT INTO ${table}(tenant_id,id,data,updated_at) VALUES($1,$2,$3::jsonb,now()) ON CONFLICT(tenant_id,id) DO UPDATE SET data=EXCLUDED.data,updated_at=now()`, [companyId, row.id, encoded]);
  }
}

export async function reviewMaintenanceTicket(client: PoolClient, companyId: string, ticketId: string, locationId: string, requestId: string, action: 'confirm' | 'reopen', note: string) {
  const { doc, originals } = await loadDocument(client, companyId, ticketId);
  const ticket = doc.maint_tickets.find(row => row.id === ticketId && row.tenant_id === companyId && row.location_id === locationId && row.ext?.request_id === requestId);
  const reporter = doc.users.find(row => row.id === GUEST_REPORTER_ID && row.tenant_id === companyId && (row as User & { internal?: boolean }).internal && !row.pin_hmac && row.active);
  if (!ticket || !reporter || ticket.reporter_id !== reporter.id) throw new ApiError(404, 'request_not_found', 'الطلب غير موجود.');
  if (ticket.status !== 'done') throw new ApiError(409, 'review_unavailable', 'يمكن مراجعة الطلب بعد إنجازه فقط.');
  const result = act(doc, reporter, ticketId, { action, version: ticket.version, note });
  const chats = new Set(doc.users.filter(user => user.tenant_id === companyId && user.active).map(user => user.tg_chat_id).filter(Boolean));
  doc.outbox = doc.outbox.filter(item => item.tenant_id === companyId && chats.has(item.chat_id));
  await saveDocument(client, companyId, doc, originals);
  return result.t;
}
