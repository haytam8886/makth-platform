import {
  createTicket,
  hotelScope,
  ApiError,
} from "@/src/modules/maintenance/api";
import type { DB } from "@/src/modules/maintenance/types";
import type { User } from "@/src/platform/types";

export function createOperationalTicket(db: DB, user: User, body: any) {
  const previous =
    body.client_id &&
    db.maint_tickets.find(
      (t) =>
        t.tenant_id === user.tenant_id &&
        t.client_id === String(body.client_id),
    );
  if (previous && previous.reporter_id !== user.id)
    throw new ApiError("معرف البلاغ مستخدم. أعد المحاولة بمعرف جديد.", 409);
  const hotel = db.locations.find(
    (p) => p.id === body.place_id && p.tenant_id === user.tenant_id,
  )?.hotel_id;
  if (!hotel) return createTicket(db, user, body);
  const users = db.users;
  // The original workflow selects its normal category technician or test fallback.
  // Present only technicians who can actually open this hotel's work, restoring
  // the full catalogue before persistence. Notifications still use the same DB.
  db.users = users.filter((u) => {
    if (u.role !== "tech") return true;
    const scope = hotelScope(db, u);
    return scope === null || scope.has(hotel);
  });
  try {
    return createTicket(db, user, body);
  } finally {
    db.users = users;
  }
}
