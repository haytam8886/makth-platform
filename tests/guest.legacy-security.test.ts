import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST, GET } from '../app/api/[...path]/route';
import type { DB } from '../src/modules/maintenance/types';
import { act, canReadAttachment, createTicket, view } from '../src/modules/maintenance/api';
import { qNew } from '../src/modules/maintenance/logic';
import { exportCsv } from '../src/modules/maintenance/export';

test('actual legacy routes reject retired quota/identity/infrastructure bypass endpoints before any database use', async () => {
  const routes = ['admin/users', 'admin/places', 'admin/categories', 'admin/pin', 'admin/invite', 'admin/device-approve', 'admin/temp-code', 'admin/devices', 'admin/devices/revoke', 'admin/legacy-backup', 'admin/legacy-check', 'admin/legacy-delete-public', 'admin/dbinfo', 'admin/cron-selftest', 'tg/setup'];
  for (const route of routes) {
    const request = new NextRequest(`https://makth.test/api/${route}`, { method: 'POST', headers: { origin: 'https://makth.test', 'content-type': 'application/json' }, body: '{}' });
    const response = await POST(request, { params: Promise.resolve({ path: route.split('/') }) });
    assert.equal(response.status, 410, route);
  }
});

test('legacy browser mutations require matching origin, and unsigned cron/webhooks stay closed', async () => {
  for (const origin of [undefined, 'null', 'https://foreign.test']) {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (origin !== undefined) headers.origin = origin;
    const result = await POST(new NextRequest('https://makth.test/api/tickets', { method: 'POST', headers, body: '{}' }), { params: Promise.resolve({ path: ['tickets'] }) });
    assert.equal(result.status, 403);
  }
  const webhook = await POST(new NextRequest('https://makth.test/api/tg/webhook', { method: 'POST', body: '{}' }), { params: Promise.resolve({ path: ['tg', 'webhook'] }) });
  assert.equal(webhook.status, 403);
  const cron = await GET(new NextRequest('https://makth.test/api/cron'), { params: Promise.resolve({ path: ['cron'] }) });
  assert.equal(cron.status, 401);
});

function fixture(): DB {
  const timing = { prio: Object.fromEntries(['urgent', 'high', 'normal', 'low'].map(priority => [priority, { respond_m: 30, fix_m: 120 }])), escalation: [], remind_m: 1440, autoclose_m: 2880 };
  return {
    v: 1, tenants: [{ id: 'company-a', tenant_id: 'company-a', name: 'Company A', seq: 0, settings: { maint_timing: timing } }],
    hotels: [{ id: 'hotel-a', tenant_id: 'company-a', name: 'Hotel A' }, { id: 'hotel-b', tenant_id: 'company-a', name: 'Hotel B' }],
    locations: [{ id: 'room-a', tenant_id: 'company-a', hotel_id: 'hotel-a', name: '101', active: true, public_token: 'public-room-token' }, { id: 'room-b', tenant_id: 'company-a', hotel_id: 'hotel-b', name: '201', active: true, public_token: 'public-other-token' }],
    users: [
      { id: 'reporter-a', tenant_id: 'company-a', name: 'Reporter A', role: 'reporter', active: true, session_v: 1 },
      { id: 'manager-a', tenant_id: 'company-a', name: 'Manager A', role: 'admin', active: true, session_v: 1, tg_chat_id: 'manager-chat' },
      { id: 'tech-b', tenant_id: 'company-a', name: 'Technician B', role: 'tech', active: true, session_v: 1, tg_chat_id: 'other-hotel-chat' },
    ],
    memberships: [
      { id: 'reporter-scope', tenant_id: 'company-a', user_id: 'reporter-a', hotel_id: 'hotel-a', role: 'reporter' },
      { id: 'manager-scope', tenant_id: 'company-a', user_id: 'manager-a', hotel_id: 'hotel-a', role: 'admin' },
      { id: 'tech-scope', tenant_id: 'company-a', user_id: 'tech-b', hotel_id: 'hotel-b', role: 'tech' },
    ],
    tenant_modules: [{ id: 'maintenance', tenant_id: 'company-a', module: 'maintenance', hotel_id: null, enabled: true }],
    maint_categories: [{ id: 'category', tenant_id: 'company-a', name: 'General', icon: '', issues: ['أخرى'], prio: {}, active: true, tech_id: null }],
    notifications: [], outbox: [], attachments: [], invites: [], tg_links: [], maint_tickets: [], integ_fault_map: [],
  };
}

test('manual assignment and Telegram cannot reach technicians outside the ticket hotel', () => {
  const doc = fixture();
  const ticket = createTicket(doc, doc.users[0], { place_id: 'room-a', category_id: 'category', issue: 'أخرى', desc: 'طلب صيانة في الغرفة' });
  assert.throws(() => act(doc, doc.users[1], ticket.id, { action: 'assign', version: ticket.version, tech_id: 'tech-b' }), { status: 400 });
  const previous = process.env.TELEGRAM_ADMIN_CHAT_ID;
  process.env.TELEGRAM_ADMIN_CHAT_ID = 'foreign-global-admin-chat';
  try {
    ticket.tech_id = 'tech-b';
    doc.outbox = [];
    qNew(doc, ticket);
    assert.deepEqual(doc.outbox.map(item => item.chat_id), ['manager-chat']);
    doc.users[1].active = false;
    doc.outbox = [];
    qNew(doc, ticket);
    assert.equal(doc.outbox.length, 0);
  } finally { if (previous === undefined) delete process.env.TELEGRAM_ADMIN_CHAT_ID; else process.env.TELEGRAM_ADMIN_CHAT_ID = previous; }
});

test('transferring an uploader revokes linked ticket attachments and exports retain hotel boundaries', () => {
  const doc = fixture();
  const user = doc.users[0];
  const ticket = createTicket(doc, user, { place_id: 'room-a', category_id: 'category', issue: 'أخرى', desc: 'طلب صيانة في الغرفة' });
  const attachment = { id: 'att_file', tenant_id: 'company-a', ref_id: ticket.id, uploaded_by: user.id, kind: 'report', path: 'private-path', content_type: 'image/png', at: Date.now() };
  assert.equal(canReadAttachment(doc, user, attachment), true);
  doc.memberships[0].hotel_id = 'hotel-b';
  assert.equal(canReadAttachment(doc, user, attachment), false);
  assert.equal(canReadAttachment(doc, user, { ...attachment, ref_id: null }), true);
  assert.equal(canReadAttachment(doc, user, { ...attachment, tenant_id: 'company-b', ref_id: null }), false);
  doc.maint_tickets.push({ ...ticket, id: 't_private', hotel_id: 'hotel-b', location_id: 'room-b', no: 2, issue: 'SECRET-OTHER-HOTEL' });
  const report = exportCsv(doc, doc.users[1], {});
  assert.equal(report.rows, 1);
  assert.equal(report.csv.includes('SECRET-OTHER-HOTEL'), false);
  const state = view(doc, doc.users[1]);
  assert.equal(state.tenant.id, 'company-a');
  assert.equal(state.me.tenant_id, 'company-a');
  assert.equal('owner' in state.me, false);
});

test('maintenance action retries are idempotent even after response loss or a changed ticket version', () => {
  const doc = fixture();
  const manager = doc.users[1];
  const ticket = createTicket(doc, doc.users[0], { place_id: 'room-a', category_id: 'category', issue: 'أخرى', desc: 'طلب صيانة في الغرفة' });
  doc.attachments.push({ id: 'invoice-file', tenant_id: 'company-a', ref_id: null, kind: 'invoice', path: 'private-invoice', content_type: 'image/png', uploaded_by: manager.id, at: Date.now() });
  const action = { action: 'invoice', attachment_id: 'invoice-file', amount: 120, note: 'قطع غيار', version: ticket.version, client_action_id: 'q_saved_operation_123' };
  assert.equal(act(doc, manager, ticket.id, action).changed, true);
  const version = ticket.version;
  const noticeCount = doc.notifications.length;
  assert.equal(act(doc, manager, ticket.id, { ...action, version: version + 10 }).changed, false);
  assert.equal(ticket.invoices.length, 1);
  assert.equal(ticket.version, version);
  assert.equal(doc.notifications.length, noticeCount);
  assert.throws(() => act(doc, manager, ticket.id, { ...action, amount: 999, version }), { status: 409 });
  assert.throws(() => act(doc, doc.users[0], ticket.id, { ...action, version }), { status: 409 });
  const failed = { action: 'assign', tech_id: 'tech-b', version, client_action_id: 'q_failed_operation_123' };
  assert.throws(() => act(doc, manager, ticket.id, failed), { status: 400 });
  assert.equal(ticket.events.some(event => event.client_action_id === failed.client_action_id), false);
});
