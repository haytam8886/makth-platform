import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPlanLimits, validateResourceCapacity } from '@/src/billing/access';
import type { Actor } from './context';
import { scopeTenant, transaction } from './db';
import { ApiError } from './http';
import { freshPin, pinDigest } from './pin';
import { writeAudit } from './audit';
import { assertOperationalTransaction } from './entitlement';

type Staff = { id: string; tenant_id: string; name: string; title?: string; role: string; saas_role?: string; department?: string | null; active: boolean; session_v: number; pin_hmac?: string | null; internal?: boolean };
type StaffFields = { name: string; title: string; role: string; department: string | null; hotelIds: string[]; allHotels: boolean; active: boolean };

function staffInput(body: Record<string, unknown>, current?: StaffFields): StaffFields {
  const name = body.name === undefined ? current?.name || '' : String(body.name).trim();
  const title = body.title === undefined ? current?.title || '' : String(body.title).trim();
  const role = body.role === undefined ? current?.role || '' : String(body.role);
  const department = body.department === undefined ? current?.department || null : body.department === null ? null : String(body.department);
  const allHotels = body.allHotels === undefined ? current?.allHotels || false : body.allHotels;
  const hotelIds = body.hotelIds === undefined ? current?.hotelIds || [] : body.hotelIds;
  const active = body.active === undefined ? current?.active ?? true : body.active;
  if (name.length < 2 || name.length > 100 || title.length > 100 || /[\u0000-\u001f]/.test(name + title)) throw new ApiError(400, 'invalid_staff', 'اسم الموظف من حرفين إلى 100 حرف والمسمى حتى 100 حرف');
  if (!['manager', 'tech', 'reporter', 'service'].includes(role)) throw new ApiError(400, 'invalid_staff_role', 'دور الموظف غير صحيح');
  if (role === 'service' && !['maintenance', 'cleaning', 'hospitality', 'reception'].includes(department || '')) throw new ApiError(400, 'invalid_department', 'حدد قسم موظف الخدمات');
  if (typeof allHotels !== 'boolean' || typeof active !== 'boolean' || !Array.isArray(hotelIds) || hotelIds.length > 1000 || hotelIds.some(x => typeof x !== 'string' || x.length > 100)) throw new ApiError(400, 'invalid_staff_scope', 'نطاق الموظف غير صحيح');
  if (!allHotels && !hotelIds.length) throw new ApiError(400, 'hotel_scope_required', 'اختر فندقًا واحدًا على الأقل');
  return { name, title, role, department: role === 'service' ? department : null, hotelIds: [...new Set(hotelIds as string[])], allHotels, active };
}

async function assertHotels(client: PoolClient, companyId: string, fields: StaffFields) {
  if (!fields.hotelIds.length) return;
  const result = await client.query('SELECT id FROM hotels WHERE tenant_id=$1 AND id=ANY($2::text[])', [companyId, fields.hotelIds]);
  if (result.rows.length !== fields.hotelIds.length) throw new ApiError(400, 'invalid_hotel_scope', 'أحد الفنادق خارج شركتك');
}
async function saveMemberships(client: PoolClient, companyId: string, userId: string, fields: StaffFields) {
  await client.query('DELETE FROM memberships WHERE tenant_id=$1 AND user_id=$2', [companyId, userId]);
  for (const hotelId of fields.allHotels ? [null] : fields.hotelIds) {
    const id = `m_${randomUUID()}`;
    const data = { id, tenant_id: companyId, user_id: userId, hotel_id: hotelId, role: fields.role === 'manager' ? 'admin' : fields.role === 'service' ? 'reporter' : fields.role };
    await client.query('INSERT INTO memberships(tenant_id,id,data) VALUES($1,$2,$3)', [companyId, id, JSON.stringify(data)]);
  }
}
function publicStaff(user: Staff, memberships: { hotel_id: string | null }[]) {
  return { id: user.id, name: user.name, title: user.title || '', role: user.saas_role || (user.role === 'admin' ? 'manager' : user.role),
    department: user.department || null, active: user.active, hasPin: !!user.pin_hmac,
    allHotels: memberships.some(x => x.hotel_id === null), hotelIds: memberships.map(x => x.hotel_id).filter(Boolean) };
}
async function target(client: PoolClient, companyId: string, id: string, ownerId: string | null) {
  const [row] = (await client.query<{ data: Staff }>('SELECT data FROM users WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [companyId, id])).rows;
  if (!row || row.data.internal || id === ownerId) throw new ApiError(404, 'staff_not_found', 'الموظف غير موجود');
  return row.data;
}
async function unusedPin(client: PoolClient, companyId: string) {
  for (let attempt = 0; attempt < 25; attempt++) {
    const pin = freshPin(); const digest = pinDigest(pin);
    if (!(await client.query('SELECT 1 FROM users WHERE tenant_id=$1 AND pin_hmac=$2', [companyId, digest])).rows.length) return { pin, digest };
  }
  throw new ApiError(503, 'pin_generation_failed', 'تعذر إنشاء رمز جديد. حاول مجددًا');
}

export async function listStaff(actor: Actor) {
  return transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock_shared(hashtext($1))', [actor.companyId]);
    await assertOperationalTransaction(client, actor.companyId!);
    await scopeTenant(client, actor.companyId!);
    const users = (await client.query<{ data: Staff }>(`SELECT u.data FROM users u WHERE u.tenant_id=$1 AND COALESCE((u.data->>'internal')::boolean,false)=false
      AND u.id<>$2 ORDER BY u.data->>'name',u.id`, [actor.companyId, actor.legacyUserId])).rows;
    const memberships = (await client.query<{ user_id: string; hotel_id: string | null }>('SELECT user_id,hotel_id FROM memberships WHERE tenant_id=$1', [actor.companyId])).rows;
    return { staff: users.map(x => publicStaff(x.data, memberships.filter(m => m.user_id === x.data.id))) };
  });
}
export async function createStaff(actor: Actor, body: Record<string, unknown>) {
  const fields = staffInput(body);
  return transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`makth:staff:${actor.companyId}`]);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [actor.companyId]);
    await assertOperationalTransaction(client, actor.companyId!);
    const limits = await getPlanLimits(actor.companyId!, client);
    await scopeTenant(client, actor.companyId!);
    const [count] = (await client.query<{ total: string }>("SELECT count(*) AS total FROM users WHERE tenant_id=$1 AND COALESCE((data->>'internal')::boolean,false)=false AND (data->>'active')::boolean=true", [actor.companyId])).rows;
    validateResourceCapacity(limits, 'users', Number(count.total));
    await assertHotels(client, actor.companyId!, fields);
    const { pin, digest } = await unusedPin(client, actor.companyId!);
    const user: Staff = { id: `u_${randomUUID().replaceAll('-', '')}`, tenant_id: actor.companyId!, name: fields.name, title: fields.title,
      role: fields.role === 'manager' ? 'admin' : fields.role === 'service' ? 'reporter' : fields.role,
      saas_role: fields.role, department: fields.department, active: fields.active, session_v: 1, pin_hmac: digest };
    await client.query('INSERT INTO users(tenant_id,id,data) VALUES($1,$2,$3)', [actor.companyId, user.id, JSON.stringify(user)]);
    await saveMemberships(client, actor.companyId!, user.id, fields);
    await writeAudit(client, actor.companyId, actor.userId, 'staff.created', { userId: user.id, role: fields.role, hotelIds: fields.hotelIds, allHotels: fields.allHotels });
    return { staff: publicStaff(user, fields.allHotels ? [{ hotel_id: null }] : fields.hotelIds.map(hotel_id => ({ hotel_id }))), pin };
  });
}
export async function updateStaff(actor: Actor, id: string, body: Record<string, unknown>) {
  return transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`makth:staff:${actor.companyId}`]);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [actor.companyId]);
    await assertOperationalTransaction(client, actor.companyId!);
    const limits = await getPlanLimits(actor.companyId!, client);
    await scopeTenant(client, actor.companyId!);
    const user = await target(client, actor.companyId!, id, actor.legacyUserId);
    const memberships = (await client.query<{ hotel_id: string | null }>('SELECT hotel_id FROM memberships WHERE tenant_id=$1 AND user_id=$2', [actor.companyId, id])).rows;
    const fields = staffInput(body, publicStaff(user, memberships) as StaffFields);
    await assertHotels(client, actor.companyId!, fields);
    if (!user.active && fields.active) {
      const [count] = (await client.query<{ total: string }>("SELECT count(*) AS total FROM users WHERE tenant_id=$1 AND COALESCE((data->>'internal')::boolean,false)=false AND (data->>'active')::boolean=true", [actor.companyId])).rows;
      validateResourceCapacity(limits, 'users', Number(count.total));
    }
    const updated = { ...user, name: fields.name, title: fields.title, saas_role: fields.role, department: fields.department,
      role: fields.role === 'manager' ? 'admin' : fields.role === 'service' ? 'reporter' : fields.role,
      active: fields.active, session_v: (user.session_v || 0) + 1 };
    await client.query('UPDATE users SET data=$3,updated_at=now() WHERE tenant_id=$1 AND id=$2', [actor.companyId, id, JSON.stringify(updated)]);
    await saveMemberships(client, actor.companyId!, id, fields);
    await writeAudit(client, actor.companyId, actor.userId, 'staff.updated', { userId: id, role: fields.role, active: fields.active, hotelIds: fields.hotelIds, allHotels: fields.allHotels });
    return { staff: publicStaff(updated, fields.allHotels ? [{ hotel_id: null }] : fields.hotelIds.map(hotel_id => ({ hotel_id }))) };
  });
}
export async function resetStaffPin(actor: Actor, id: string) {
  return transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`makth:staff:${actor.companyId}`]);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [actor.companyId]);
    await assertOperationalTransaction(client, actor.companyId!);
    await scopeTenant(client, actor.companyId!);
    const user = await target(client, actor.companyId!, id, actor.legacyUserId);
    const { pin, digest } = await unusedPin(client, actor.companyId!);
    await client.query('UPDATE users SET data=$3,updated_at=now() WHERE tenant_id=$1 AND id=$2', [actor.companyId, id,
      JSON.stringify({ ...user, pin_hmac: digest, pin_set_at: Date.now(), session_v: (user.session_v || 0) + 1 })]);
    await writeAudit(client, actor.companyId, actor.userId, 'staff.pin_reset', { userId: id });
    return { pin };
  });
}
