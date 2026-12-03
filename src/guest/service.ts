import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { query, transaction } from '@/src/saas/db';
import { assertCompanyOperational, requireActor, requireOperational, type Actor } from '@/src/saas/context';
import { ApiError } from '@/src/saas/http';
import { writeAudit } from '@/src/saas/audit';
import { assertOperationalTransaction } from '@/src/saas/entitlement';
import { insertMaintenanceTicket, reviewMaintenanceTicket } from './maintenance';
import { DEPARTMENTS, SERVICE_STATUSES, assertTransition, canAccessService, deriveTrackingToken, hashToken, parseCreateRequest, requestFingerprint, requireServiceStaff, safeRequest, validateRoomToken, type Department, type GuestRequestRow, type ServiceStatus } from './domain';

type Room = { companyId: string; companyName: string; hotelId: string; hotelName: string; locationId: string; roomName: string };
type JoinedRequest = GuestRequestRow & { hotel_name?: string; room_name?: string; ticket_status?: string; ticket_accepted?: string; ticket_updated?: string };
const UNAVAILABLE = () => new ApiError(503, 'service_unavailable', 'الخدمة غير متاحة حاليًا. يرجى التواصل مع الاستقبال.');

async function publicAccess(companyId: string) {
  try { await assertCompanyOperational(companyId); } catch { throw UNAVAILABLE(); }
}

async function scope(client: PoolClient, companyId: string, lock = false) {
  // Identity/control tables belong to makth_app. Read and, for mutations, lock
  // approval before dropping to the restricted operational role.
  if (lock) await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [companyId]);
  try { await assertOperationalTransaction(client, companyId); } catch { throw UNAVAILABLE(); }
  const company = await client.query<{ name: string }>('SELECT name FROM mk_companies WHERE id=$1', [companyId]);
  await client.query('SET LOCAL ROLE sora_app');
  await client.query("SELECT set_config('app.tenant_id',$1,true)", [companyId]);
  return company.rows[0];
}

async function lookup(kind: 'room' | 'guest-request', key: string) {
  const rows = await query<{ company_id: string | null }>('SELECT app_lookup_tenant($1,$2) AS company_id', [kind, key]);
  return rows[0]?.company_id || null;
}

async function resolveRoom(client: PoolClient, companyId: string, token: string, companyName = ''): Promise<Room> {
  const rows = await client.query(`SELECT l.id AS location_id,l.hotel_id,l.data->>'name' AS room_name,h.data->>'name' AS hotel_name
    FROM locations l JOIN hotels h ON h.tenant_id=l.tenant_id AND h.id=l.hotel_id
    WHERE l.tenant_id=$1 AND l.public_token=$2 AND l.data->>'active'='true' AND COALESCE(h.data->>'active','true')='true' LIMIT 1`, [companyId, token]);
  const row = rows.rows[0];
  if (!row) throw new ApiError(404, 'room_not_found', 'رابط الغرفة غير متاح. يرجى التواصل مع الاستقبال.');
  return { companyId, companyName, hotelId: row.hotel_id, hotelName: row.hotel_name, locationId: row.location_id, roomName: row.room_name };
}

export async function getGuestRoom(rawToken: unknown) {
  const token = validateRoomToken(rawToken);
  const companyId = await lookup('room', token);
  if (!companyId) throw new ApiError(404, 'room_not_found', 'رابط الغرفة غير متاح. يرجى التواصل مع الاستقبال.');
  await publicAccess(companyId);
  return transaction(async (client) => {
    const company = await scope(client, companyId);
    const room = await resolveRoom(client, companyId, token, company.name);
    return { company: { name: room.companyName }, hotel: { name: room.hotelName }, room: { name: room.roomName }, departments: DEPARTMENTS };
  });
}

async function takeRateLimit(client: PoolClient, companyId: string, locationId: string) {
  const now = Date.now();
  const limits = [
    { bucket: `room:${locationId}:${Math.floor(now / 600_000)}`, count: 10, ms: 600_000 },
    { bucket: `company:${Math.floor(now / 3_600_000)}`, count: 300, ms: 3_600_000 },
  ];
  for (const limit of limits) {
    const result = await client.query(`INSERT INTO mk_guest_rate_limits(company_id,bucket,attempts,expires_at) VALUES($1,$2,1,$3)
      ON CONFLICT(company_id,bucket) DO UPDATE SET attempts=mk_guest_rate_limits.attempts+1 WHERE mk_guest_rate_limits.attempts<$4 RETURNING attempts`,
      [companyId, limit.bucket, new Date(now + limit.ms), limit.count]);
    if (!result.rows.length) throw new ApiError(429, 'too_many_requests', 'توجد طلبات كثيرة حاليًا. يرجى الانتظار أو التواصل مع الاستقبال.');
  }
  await client.query('DELETE FROM mk_guest_rate_limits WHERE company_id=$1 AND expires_at<now()', [companyId]);
}

export async function createGuestRequest(input: unknown, headerKey?: string | null) {
  const body = parseCreateRequest(input, headerKey);
  const companyId = await lookup('room', body.roomToken);
  if (!companyId) throw new ApiError(404, 'room_not_found', 'رابط الغرفة غير متاح. يرجى التواصل مع الاستقبال.');
  await publicAccess(companyId);
  const secret = process.env.GUEST_TRACKING_SECRET || process.env.BETTER_AUTH_SECRET || '';
  return transaction(async (client) => {
    await scope(client, companyId, true);
    const room = await resolveRoom(client, companyId, body.roomToken);
    const fingerprint = requestFingerprint(room.locationId, body.department, body.description);
    const keyHash = hashToken(body.clientKey);
    const trackingToken = deriveTrackingToken(secret, companyId, room.locationId, body.clientKey);
    const trackingHash = hashToken(trackingToken);
    const previous = await client.query<GuestRequestRow>('SELECT * FROM mk_guest_requests WHERE company_id=$1 AND location_id=$2 AND client_key_hash=$3', [companyId, room.locationId, keyHash]);
    if (previous.rows.length) {
      const row = previous.rows[0];
      if (row.fingerprint !== fingerprint) throw new ApiError(409, 'idempotency_conflict', 'استُخدم مفتاح الطلب لتفاصيل مختلفة. أرسل طلبًا جديدًا.');
      if (row.tracking_hash !== trackingHash) throw new ApiError(409, 'tracking_secret_changed', 'تم استلام الطلب سابقًا. استخدم رابط المتابعة المحفوظ أو تواصل مع الاستقبال.');
      const joined = await loadRequest(client, companyId, row.id);
      return { request: guestShape(joined), trackingToken, replayed: true };
    }
    await takeRateLimit(client, companyId, room.locationId);
    const id = `gr_${randomUUID()}`;
    const numbers = await client.query('SELECT COALESCE(MAX(request_no),0)+1 AS number FROM mk_guest_requests WHERE company_id=$1', [companyId]);
    const number = Number(numbers.rows[0].number);
    let ticketId: string | null = null;
    if (body.department === 'maintenance') {
      const ticket = await insertMaintenanceTicket(client, companyId, room.locationId, id, number, body.description);
      ticketId = ticket.id;
    }
    const rows = await client.query<GuestRequestRow>(`INSERT INTO mk_guest_requests(id,company_id,hotel_id,location_id,request_no,department,description,tracking_hash,client_key_hash,fingerprint,linked_ticket_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [id, companyId, room.hotelId, room.locationId, number, body.department, body.description, trackingHash, keyHash, fingerprint, ticketId]);
    await client.query('SELECT app_set_lookup($1,$2)', ['guest-request', trackingHash]);
    await writeAudit(client, companyId, 'guest', 'guest.request.created', { requestId: id, department: body.department, hotelId: room.hotelId, linkedTicketId: ticketId });
    return { request: safeRequest(rows.rows[0]), trackingToken, replayed: false };
  });
}

async function loadRequest(client: PoolClient, companyId: string, id: string, forUpdate = false): Promise<JoinedRequest> {
  const rows = await client.query<JoinedRequest>(`SELECT g.*,h.data->>'name' AS hotel_name,l.data->>'name' AS room_name,
      t.data->>'status' AS ticket_status,t.data->>'accepted_at' AS ticket_accepted,t.data->>'updated_at' AS ticket_updated
    FROM mk_guest_requests g JOIN hotels h ON h.tenant_id=g.company_id AND h.id=g.hotel_id
    JOIN locations l ON l.tenant_id=g.company_id AND l.id=g.location_id
    LEFT JOIN maint_tickets t ON t.tenant_id=g.company_id AND t.id=g.linked_ticket_id
    WHERE g.company_id=$1 AND g.id=$2 ${forUpdate ? 'FOR UPDATE OF g' : ''}`, [companyId, id]);
  if (!rows.rows[0]) throw new ApiError(404, 'request_not_found', 'الطلب غير موجود.');
  return rows.rows[0];
}

function guestShape(row: JoinedRequest) {
  const result = safeRequest(row, row.ticket_status, row.ticket_accepted);
  if (row.linked_ticket_id && row.ticket_updated && Number.isFinite(Number(row.ticket_updated)))
    result.updatedAt = new Date(Number(row.ticket_updated)).toISOString();
  return result;
}

export async function getGuestRequest(trackingToken: string) {
  const { companyId, hash } = await resolveTracking(trackingToken);
  await publicAccess(companyId);
  return transaction(async (client) => {
    await scope(client, companyId);
    const ids = await client.query('SELECT id FROM mk_guest_requests WHERE company_id=$1 AND tracking_hash=$2', [companyId, hash]);
    if (!ids.rows[0]) throw new ApiError(404, 'request_not_found', 'رابط المتابعة غير متاح.');
    return { request: guestShape(await loadRequest(client, companyId, ids.rows[0].id)) };
  });
}

async function resolveTracking(trackingToken: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(trackingToken)) throw new ApiError(404, 'request_not_found', 'رابط المتابعة غير متاح.');
  const hash = hashToken(trackingToken);
  const companyId = await lookup('guest-request', hash);
  if (!companyId) throw new ApiError(404, 'request_not_found', 'رابط المتابعة غير متاح.');
  return { companyId, hash };
}

export async function reviewGuestRequest(trackingToken: string, input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ApiError(400, 'invalid_request', 'الطلب غير صالح.');
  const body = input as Record<string, unknown>;
  if (body.action !== 'confirm' && body.action !== 'reopen') throw new ApiError(400, 'invalid_action', 'الإجراء غير صالح.');
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (note.length > 200 || (body.action === 'reopen' && note.length < 3)) throw new ApiError(400, 'reason_required', 'اذكر سبب إعادة الطلب من 3 إلى 200 حرف.');
  const { companyId, hash } = await resolveTracking(trackingToken);
  await publicAccess(companyId);
  return transaction(async (client) => {
    await scope(client, companyId, true);
    const ids = await client.query('SELECT id FROM mk_guest_requests WHERE company_id=$1 AND tracking_hash=$2', [companyId, hash]);
    if (!ids.rows[0]) throw new ApiError(404, 'request_not_found', 'رابط المتابعة غير متاح.');
    const row = await loadRequest(client, companyId, ids.rows[0].id, true);
    if (!row.linked_ticket_id || row.department !== 'maintenance') throw new ApiError(409, 'review_unavailable', 'مراجعة هذا النوع من الطلبات تتم عن طريق مدير التشغيل.');
    const ticket = await reviewMaintenanceTicket(client, companyId, row.linked_ticket_id, row.location_id, row.id, body.action as 'confirm' | 'reopen', note);
    await client.query('UPDATE mk_guest_requests SET version=version+1,updated_at=now() WHERE company_id=$1 AND id=$2', [companyId, row.id]);
    await writeAudit(client, companyId, 'guest', `guest.request.${body.action}`, { requestId: row.id, ticketId: ticket.id });
    return { request: guestShape(await loadRequest(client, companyId, row.id)) };
  });
}

async function staffActor(request: Request) {
  const actor = await requireActor(request);
  requireServiceStaff(actor);
  await requireOperational(actor);
  return actor;
}

function staffShape(row: JoinedRequest) {
  return { ...guestShape(row), hotelId: row.hotel_id, locationId: row.location_id, hotelName: row.hotel_name, roomName: row.room_name, assignedTo: row.assigned_to, linkedTicketId: row.linked_ticket_id };
}

export async function listServiceRequests(request: Request) {
  const actor = await staffActor(request);
  const params = new URL(request.url).searchParams;
  const department = params.get('department');
  const status = params.get('status');
  const hotel = params.get('hotelId');
  const limit = Math.min(100, Math.max(1, Number(params.get('limit') || 50)));
  if (!Number.isInteger(limit) || (department && !DEPARTMENTS.includes(department as Department)) || (status && !SERVICE_STATUSES.includes(status as ServiceStatus)))
    throw new ApiError(400, 'invalid_filter', 'معايير البحث غير صالحة.');
  if (actor.role === 'service' && department && department !== actor.department) throw new ApiError(403, 'service_forbidden', 'القسم خارج نطاق صلاحياتك.');
  if (hotel && actor.role !== 'owner' && !actor.hotelIds?.includes(hotel)) throw new ApiError(403, 'hotel_forbidden', 'الفندق خارج نطاق صلاحياتك.');
  let cursor: { date: string; id: string } | undefined;
  if (params.get('cursor')) {
    try { cursor = JSON.parse(Buffer.from(params.get('cursor')!, 'base64url').toString()); } catch { throw new ApiError(400, 'invalid_cursor', 'مؤشر الصفحة غير صالح.'); }
    if (!cursor || typeof cursor.id !== 'string' || cursor.id.length > 80 || !Number.isFinite(Date.parse(cursor.date))) throw new ApiError(400, 'invalid_cursor', 'مؤشر الصفحة غير صالح.');
  }
  return transaction(async (client) => {
    await scope(client, actor.companyId!);
    const values: unknown[] = [actor.companyId];
    const clauses = ['g.company_id=$1'];
    const add = (sql: string, value: unknown) => { values.push(value); clauses.push(sql.replace('?', `$${values.length}`)); };
    if (actor.role !== 'owner') add('g.hotel_id=ANY(?::text[])', actor.hotelIds);
    if (actor.role === 'service') add('g.department=?', actor.department);
    if (department) add('g.department=?', department);
    if (hotel) add('g.hotel_id=?', hotel);
    if (status) add(`(CASE WHEN g.linked_ticket_id IS NULL THEN g.status WHEN t.data->>'status'='assigned' THEN CASE WHEN t.data->>'accepted_at' IS NULL THEN 'new' ELSE 'accepted' END WHEN t.data->>'status'='on_hold' THEN 'in_progress' ELSE COALESCE(t.data->>'status',g.status) END)=?`, status);
    if (cursor) { values.push(cursor.date, cursor.id); clauses.push(`(g.created_at,g.id)<($${values.length - 1}::timestamptz,$${values.length})`); }
    values.push(limit + 1);
    const rows = await client.query<JoinedRequest>(`SELECT g.*,h.data->>'name' AS hotel_name,l.data->>'name' AS room_name,t.data->>'status' AS ticket_status,t.data->>'accepted_at' AS ticket_accepted,t.data->>'updated_at' AS ticket_updated
      FROM mk_guest_requests g JOIN hotels h ON h.tenant_id=g.company_id AND h.id=g.hotel_id JOIN locations l ON l.tenant_id=g.company_id AND l.id=g.location_id
      LEFT JOIN maint_tickets t ON t.tenant_id=g.company_id AND t.id=g.linked_ticket_id
      WHERE ${clauses.join(' AND ')} ORDER BY g.created_at DESC,g.id DESC LIMIT $${values.length}`, values);
    const visible = rows.rows.slice(0, limit);
    const last = visible[visible.length - 1];
    return { requests: visible.map(staffShape), nextCursor: rows.rows.length > limit && last ? Buffer.from(JSON.stringify({ date: new Date(last.created_at).toISOString(), id: last.id })).toString('base64url') : null };
  });
}

export async function updateServiceRequest(request: Request, input: unknown) {
  const actor = await staffActor(request);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ApiError(400, 'invalid_request', 'الطلب غير صالح.');
  const body = input as Record<string, unknown>;
  if (typeof body.id !== 'string' || !/^gr_[0-9a-f-]{36}$/.test(body.id) || !SERVICE_STATUSES.includes(body.status as ServiceStatus))
    throw new ApiError(400, 'invalid_request', 'الطلب أو الحالة غير صالحين.');
  if (!Number.isInteger(body.version) || Number(body.version) < 1) throw new ApiError(428, 'version_required', 'حدّث الصفحة وحاول مرة أخرى.');
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
  return transaction(async (client) => {
    await scope(client, actor.companyId!, true);
    const row = await loadRequest(client, actor.companyId!, body.id as string, true);
    if (!canAccessService(actor, row)) throw new ApiError(404, 'request_not_found', 'الطلب غير موجود.');
    if (row.version !== body.version) throw new ApiError(409, 'version_conflict', 'تم تحديث الطلب. حدّث الصفحة وحاول مرة أخرى.');
    assertTransition(actor, row, body.status as ServiceStatus, reason);
    await client.query(`UPDATE mk_guest_requests SET status=$1,version=version+1,updated_at=now(),last_note=$2,
      assigned_to=CASE WHEN $1='accepted' THEN $3 ELSE assigned_to END WHERE company_id=$4 AND id=$5`,
      [body.status, reason || null, actor.userId, actor.companyId, body.id]);
    await writeAudit(client, actor.companyId!, actor.userId, 'service.request.updated', { requestId: body.id, from: row.status, to: body.status, reason: reason || null });
    return { request: staffShape(await loadRequest(client, actor.companyId!, body.id as string)) };
  });
}
