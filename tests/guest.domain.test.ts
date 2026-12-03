import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Actor } from '../src/saas/context';
import type { DB } from '../src/modules/maintenance/types';
import { assertTransition, canAccessService, deriveTrackingToken, hashToken, maintenanceStatus, parseCreateRequest, requestFingerprint, requireServiceStaff, safeRequest, type GuestRequestRow } from '../src/guest/domain';
import { createGuestTicket, GUEST_REPORTER_ID } from '../src/guest/maintenance';
import { readGuestBody } from '../src/guest/http';

const owner: Actor = { userId: 'owner-a', companyId: 'company-a', legacyUserId: 'u-owner', role: 'owner', name: 'Owner' };
const cleaner: Actor = { userId: 'cleaner-a', companyId: 'company-a', legacyUserId: 'u-cleaner', role: 'service', name: 'Cleaner', department: 'cleaning', hotelIds: ['hotel-a'] };
const row: GuestRequestRow = {
  id: `gr_${randomUUID()}`, company_id: 'company-a', hotel_id: 'hotel-a', location_id: 'room-a', request_no: 1,
  department: 'cleaning', description: 'تنظيف الغرفة', status: 'new', version: 1,
  tracking_hash: 'a'.repeat(64), client_key_hash: 'b'.repeat(64), fingerprint: 'c'.repeat(64),
  linked_ticket_id: null, assigned_to: null, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z',
};

test('tracking is retryable, secret protected, and isolated by company, room and request', () => {
  const secret = 'secret-only-on-server'.repeat(3);
  const key = randomUUID();
  const token = deriveTrackingToken(secret, 'company-a', 'room-a', key);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(token, deriveTrackingToken(secret, 'company-a', 'room-a', key));
  for (const other of [
    deriveTrackingToken(secret, 'company-b', 'room-a', key), deriveTrackingToken(secret, 'company-a', 'room-b', key),
    deriveTrackingToken(secret, 'company-a', 'room-a', randomUUID()), deriveTrackingToken('other-secret'.repeat(5), 'company-a', 'room-a', key),
  ]) assert.notEqual(token, other);
  assert.equal(hashToken(token).length, 64);
  assert.notEqual(hashToken(token), token);
  assert.throws(() => deriveTrackingToken('', 'company-a', 'room-a', key));
});

test('request validation requires idempotency and does not trust tenant or room IDs from clients', () => {
  const key = randomUUID();
  const valid = { roomToken: 'public-room-token', department: 'maintenance', description: 'تسريب ماء في الغرفة', clientKey: key, companyId: 'attacker', hotelId: 'attacker', locationId: 'attacker' };
  assert.deepEqual(Object.keys(parseCreateRequest(valid)).sort(), ['clientKey', 'department', 'description', 'roomToken']);
  assert.throws(() => parseCreateRequest({ ...valid, clientKey: undefined }));
  assert.throws(() => parseCreateRequest({ ...valid, department: 'admin' }));
  assert.throws(() => parseCreateRequest({ ...valid, description: 'x'.repeat(601) }));
  assert.throws(() => parseCreateRequest(valid, randomUUID()));
  assert.equal(parseCreateRequest({ ...valid, clientKey: undefined }, key).clientKey, key);
  assert.notEqual(requestFingerprint('room-a', 'maintenance', 'details'), requestFingerprint('room-b', 'maintenance', 'details'));
});

test('staff scopes deny cross company, hotel, department and missing scopes by default', () => {
  assert.equal(canAccessService(owner, row), true);
  assert.equal(canAccessService(cleaner, row), true);
  assert.equal(canAccessService({ ...cleaner, companyId: 'company-b' }, row), false);
  assert.equal(canAccessService(cleaner, { ...row, hotel_id: 'hotel-b' }), false);
  assert.equal(canAccessService(cleaner, { ...row, department: 'hospitality' }), false);
  assert.equal(canAccessService({ ...cleaner, hotelIds: [] }, row), false);
  assert.equal(canAccessService({ ...cleaner, role: 'manager', hotelIds: undefined }, row), false);
  assert.throws(() => requireServiceStaff({ ...cleaner, role: 'reporter' }));
  assert.throws(() => requireServiceStaff({ ...cleaner, hotelIds: [] }));
  assert.doesNotThrow(() => requireServiceStaff(owner));
});

test('service transitions require order, assignee and review; maintenance cannot bypass its evidence workflow', () => {
  assert.doesNotThrow(() => assertTransition(cleaner, row, 'accepted', ''));
  assert.throws(() => assertTransition(cleaner, row, 'done', ''));
  assert.throws(() => assertTransition(cleaner, { ...row, status: 'accepted', assigned_to: 'other' }, 'in_progress', ''));
  assert.throws(() => assertTransition(cleaner, { ...row, status: 'done' }, 'closed', ''));
  assert.doesNotThrow(() => assertTransition(owner, { ...row, status: 'done' }, 'closed', ''));
  assert.throws(() => assertTransition(owner, { ...row, status: 'done' }, 'in_progress', ''));
  assert.doesNotThrow(() => assertTransition(owner, { ...row, status: 'done' }, 'in_progress', 'لم يكتمل العمل'));
  assert.throws(() => assertTransition(owner, { ...row, status: 'closed' }, 'accepted', ''));
  assert.throws(() => assertTransition(owner, { ...row, department: 'maintenance', linked_ticket_id: 'ticket-a' }, 'accepted', ''));
  assert.throws(() => assertTransition(cleaner, row, 'cancelled', ''));
});

test('public tracking never serializes internal scope, hashes, assignments or notes', () => {
  const safe = safeRequest({ ...row, assigned_to: 'private-staff', last_note: 'private review', hotel_name: 'private hotel' } as GuestRequestRow);
  assert.deepEqual(Object.keys(safe).sort(), ['id', 'number', 'department', 'description', 'status', 'version', 'createdAt', 'updatedAt'].sort());
  const json = JSON.stringify(safe);
  for (const privateValue of ['company-a', 'hotel-a', 'room-a', row.tracking_hash, row.client_key_hash, 'private-staff', 'private review']) assert.equal(json.includes(privateValue), false);
  assert.equal(maintenanceStatus('assigned', null), 'new');
  assert.equal(maintenanceStatus('assigned', '123'), 'accepted');
  assert.equal(maintenanceStatus('on_hold'), 'in_progress');
  assert.equal(safeRequest(row, 'closed').status, 'closed');
});

function fixture(): DB {
  const timing = { prio: Object.fromEntries(['urgent', 'high', 'normal', 'low'].map(priority => [priority, { respond_m: 30, fix_m: 120 }])), escalation: [], remind_m: 1440, autoclose_m: 2880 };
  return {
    v: 1, tenants: [{ id: 'company-a', tenant_id: 'company-a', name: 'Company A', seq: 7, settings: { maint_timing: timing } }],
    hotels: [{ id: 'hotel-a', tenant_id: 'company-a', name: 'Hotel A' }],
    locations: [{ id: 'room-a', tenant_id: 'company-a', hotel_id: 'hotel-a', name: '101', active: true, public_token: 'public-room-token' }],
    users: [{ id: 'admin-a', tenant_id: 'company-a', name: 'Admin', role: 'admin', active: true, session_v: 1 }], memberships: [{ id: 'admin-scope', tenant_id: 'company-a', user_id: 'admin-a', hotel_id: null, role: 'admin' }],
    tenant_modules: [{ id: 'maintenance', tenant_id: 'company-a', module: 'maintenance', hotel_id: null, enabled: true }],
    notifications: [], outbox: [], attachments: [], invites: [], tg_links: [], maint_categories: [], maint_tickets: [], integ_fault_map: [],
  };
}

test('guest maintenance uses the real ticket workflow, no login PIN, and scoped queue recipients', () => {
  const doc = fixture();
  const oldChat = process.env.TELEGRAM_ADMIN_CHAT_ID;
  process.env.TELEGRAM_ADMIN_CHAT_ID = 'unrelated-company-chat';
  try {
    const id = `gr_${randomUUID()}`;
    const ticket = createGuestTicket(doc, 'company-a', 'room-a', id, 1, 'تسريب ماء في الحمام');
    assert.equal(doc.maint_tickets[0], ticket);
    assert.equal(ticket.reporter_id, GUEST_REPORTER_ID);
    const reporter = doc.users.find(user => user.id === GUEST_REPORTER_ID)!;
    assert.equal(reporter.pin_hmac, undefined);
    assert.equal((reporter as typeof reporter & { internal: boolean }).internal, true);
    assert.equal(reporter.tg_chat_id, undefined);
    assert.equal(ticket.ext?.request_id, id);
    assert.equal(ticket.status, 'new');
    assert.equal(doc.tenants[0].seq, 8);
    assert.equal(ticket.no, 8);
    assert.equal(ticket.due_at, ticket.created_at + 120 * 60_000);
    assert.equal(ticket.events[0].type, 'created');
    assert.equal(doc.notifications.length, 1);
    assert.equal(doc.notifications[0].user_id, 'admin-a');
    assert.equal(doc.outbox.some(item => item.chat_id === 'unrelated-company-chat'), false);
  } finally { if (oldChat === undefined) delete process.env.TELEGRAM_ADMIN_CHAT_ID; else process.env.TELEGRAM_ADMIN_CHAT_ID = oldChat; }
});

test('guest maintenance refuses unconfigured or foreign rooms instead of seeding demo data', () => {
  const missing = fixture();
  missing.tenants[0].settings = {};
  assert.throws(() => createGuestTicket(missing, 'company-a', 'room-a', `gr_${randomUUID()}`, 1, 'طلب صيانة'));
  const doc = fixture();
  assert.throws(() => createGuestTicket(doc, 'company-a', 'other-company-room', `gr_${randomUUID()}`, 1, 'طلب صيانة'));
  assert.equal(doc.maint_tickets.length, 0);
});

test('body reader rejects oversized streaming input and invalid JSON', async () => {
  const request = new Request('https://makth.example/api/guest/requests', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ description: 'x'.repeat(9000) }) });
  await assert.rejects(readGuestBody(request), (error: Error & { status?: number }) => error.status === 413);
  await assert.rejects(readGuestBody(new Request('https://makth.example', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })), (error: Error & { status?: number }) => error.status === 400);
});
