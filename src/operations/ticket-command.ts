import { createHash } from "node:crypto";
import { act, view, ApiError, hotelScope } from "@/src/modules/maintenance/api";
import type { DB } from "@/src/modules/maintenance/types";
import type { User } from "@/src/platform/types";

/** A lost HTTP response must not apply an invoice or action twice on retry. */
export function operationalTicketAction(
  db: DB,
  user: User,
  ticketId: string,
  body: any,
) {
  if (body.action === "assign") {
    const ticket = db.maint_tickets.find(
      (t) => t.id === ticketId && t.tenant_id === user.tenant_id,
    );
    const technician = db.users.find(
      (u) =>
        u.id === body.tech_id &&
        u.tenant_id === user.tenant_id &&
        u.role === "tech" &&
        u.active,
    );
    if (ticket && technician) {
      const scope = hotelScope(db, technician);
      if (scope !== null && !scope.has(ticket.hotel_id))
        throw new ApiError(
          "الفني غير مخول للعمل في فندق البلاغ. اختر فنيًا ضمن نطاقه.",
          400,
        );
    }
  }
  if (body.request_id === undefined) return act(db, user, ticketId, body);
  if (
    typeof body.request_id !== "string" ||
    !/^[a-zA-Z0-9_-]{8,100}$/.test(body.request_id)
  )
    throw new ApiError("معرف الطلب غير صحيح", 400);
  const ticket = db.maint_tickets.find(
    (t) => t.id === ticketId && t.tenant_id === user.tenant_id,
  );
  if (!ticket || !view(db, user).tickets.some((t) => t.id === ticketId))
    throw new ApiError("غير موجود", 404);
  // Version is deliberately excluded: a retry follows the latest state refresh.
  const keys = [
    "action",
    "tech_id",
    "priority",
    "before_id",
    "after_id",
    "attachment_id",
    "amount",
    "note",
    "reason",
  ];
  const hash = createHash("sha256")
    .update(JSON.stringify(keys.map((k) => [k, body[k] ?? null])))
    .digest("hex");
  const receipt = ticket.events.find(
    (e: any) => e.by === user.id && e.request_id === body.request_id,
  ) as any;
  if (receipt) {
    if (receipt.request_hash !== hash)
      throw new ApiError("معرف الطلب مستخدم لإجراء مختلف", 409);
    return { t: ticket, changed: false };
  }
  const result = act(db, user, ticketId, body);
  if (result.changed)
    Object.assign(result.t.events[result.t.events.length - 1], {
      request_id: body.request_id,
      request_hash: hash,
    });
  return result;
}
