import { createHash, createHmac } from 'node:crypto';
import { ApiError } from '@/src/saas/http';
import type { Actor } from '@/src/saas/context';

export const DEPARTMENTS = ['maintenance', 'cleaning', 'hospitality', 'reception'] as const;
export type Department = (typeof DEPARTMENTS)[number];
export const SERVICE_STATUSES = ['new', 'accepted', 'in_progress', 'done', 'closed', 'cancelled'] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];

export type GuestRequestRow = {
  id: string; company_id: string; hotel_id: string; location_id: string; request_no: number;
  department: Department; description: string; status: ServiceStatus; version: number;
  tracking_hash: string; client_key_hash: string; fingerprint: string;
  linked_ticket_id: string | null; assigned_to: string | null;
  created_at: Date | string; updated_at: Date | string;
};

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// A stable, independent server secret lets a retried submission recover the same
// tracking link. Only its hash is written to the database or lookup table.
export function deriveTrackingToken(secret: string, companyId: string, locationId: string, clientKey: string): string {
  if (secret.length < 32) throw new Error('GUEST_TRACKING_SECRET must contain at least 32 characters');
  return createHmac('sha256', secret).update(JSON.stringify(['makth-guest-v1', companyId, locationId, clientKey])).digest('base64url');
}

export function validateRoomToken(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(value))
    throw new ApiError(404, 'room_not_found', 'رابط الغرفة غير متاح. يرجى التواصل مع الاستقبال.');
  return value;
}

export function parseCreateRequest(input: unknown, headerKey?: string | null) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ApiError(400, 'invalid_request', 'الطلب غير صالح.');
  const body = input as Record<string, unknown>;
  const roomToken = validateRoomToken(body.roomToken);
  if (!DEPARTMENTS.includes(body.department as Department)) throw new ApiError(400, 'invalid_department', 'اختر نوع الخدمة.');
  if (typeof body.description !== 'string') throw new ApiError(400, 'invalid_description', 'اكتب تفاصيل الطلب.');
  const description = body.description.trim();
  if (description.length < 3 || description.length > 600 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(description))
    throw new ApiError(400, 'invalid_description', 'تفاصيل الطلب يجب أن تكون من 3 إلى 600 حرف.');
  const clientKey = body.clientKey ?? headerKey;
  if (headerKey && body.clientKey && headerKey !== body.clientKey) throw new ApiError(400, 'idempotency_mismatch', 'مفتاح الطلب غير متطابق.');
  if (typeof clientKey !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(clientKey))
    throw new ApiError(400, 'client_key_required', 'مفتاح الطلب مفقود. حدّث الصفحة وحاول مرة أخرى.');
  return { roomToken, description, department: body.department as Department, clientKey };
}

export function requestFingerprint(locationId: string, department: Department, description: string): string {
  return hashToken(JSON.stringify([locationId, department, description]));
}

export function canAccessService(actor: Actor, row: Pick<GuestRequestRow, 'company_id' | 'hotel_id' | 'department'>): boolean {
  if (!actor.companyId || actor.companyId !== row.company_id) return false;
  if (actor.role === 'owner') return true;
  if (!actor.hotelIds?.includes(row.hotel_id)) return false;
  if (actor.role === 'manager') return true;
  return actor.role === 'service' && actor.department === row.department;
}

export function requireServiceStaff(actor: Actor): void {
  const permitted = actor.role === 'owner' || actor.role === 'manager' || (actor.role === 'service' && DEPARTMENTS.includes(actor.department as Department));
  if (!actor.companyId || !permitted || (actor.role !== 'owner' && !actor.hotelIds?.length))
    throw new ApiError(403, 'service_forbidden', 'ليست لديك صلاحية للوصول إلى طلبات الخدمات.');
}

export function assertTransition(actor: Actor, row: Pick<GuestRequestRow, 'company_id' | 'hotel_id' | 'department' | 'status' | 'assigned_to' | 'linked_ticket_id'>, next: ServiceStatus, reason: string): void {
  if (!canAccessService(actor, row)) throw new ApiError(404, 'request_not_found', 'الطلب غير موجود.');
  if (row.linked_ticket_id) throw new ApiError(409, 'maintenance_workflow_required', 'تُتابع حالة طلب الصيانة من بلاغ الصيانة المرتبط.');
  const reviewer = actor.role === 'owner' || actor.role === 'manager';
  if (!reviewer && row.assigned_to && row.assigned_to !== actor.userId)
    throw new ApiError(403, 'assigned_to_other', 'الطلب مسند إلى موظف آخر.');
  const allowed: Record<ServiceStatus, readonly ServiceStatus[]> = {
    new: ['accepted', 'cancelled'], accepted: ['in_progress', 'cancelled'],
    in_progress: ['done', 'cancelled'], done: ['closed', 'in_progress'], closed: [], cancelled: [],
  };
  if (!allowed[row.status]?.includes(next)) throw new ApiError(409, 'invalid_transition', 'لا يمكن تغيير الطلب إلى هذه الحالة.');
  if (row.status === 'done' && !reviewer) throw new ApiError(403, 'review_required', 'مراجعة الطلب من صلاحية مدير التشغيل أو المالك.');
  if ((next === 'cancelled' || (row.status === 'done' && next === 'in_progress')) && reason.trim().length < 3)
    throw new ApiError(400, 'reason_required', 'اكتب سبب الإلغاء أو إعادة الطلب.');
}

export function maintenanceStatus(status?: string | null, accepted?: unknown): ServiceStatus | undefined {
  if (!status) return undefined;
  if (status === 'assigned') return accepted ? 'accepted' : 'new';
  if (status === 'on_hold') return 'in_progress';
  return SERVICE_STATUSES.includes(status as ServiceStatus) ? status as ServiceStatus : undefined;
}

export function safeRequest(row: GuestRequestRow, ticketStatus?: string | null, ticketAccepted?: unknown) {
  return {
    id: row.id, number: Number(row.request_no), department: row.department, description: row.description,
    status: maintenanceStatus(ticketStatus, ticketAccepted) || row.status, version: row.version,
    createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString(),
  };
}
