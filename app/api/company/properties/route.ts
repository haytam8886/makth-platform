import { randomBytes, randomUUID } from "node:crypto";
import { requireOwner, requireOperational } from "@/src/saas/context";
import { scopeTenant, transaction } from "@/src/saas/db";
import { assertOperationalTransaction } from "@/src/saas/entitlement";
import { writeAudit } from "@/src/saas/audit";
import { getPlanLimits, validateResourceCapacity } from "@/src/billing/access";
import {
  ApiError,
  apiError,
  assertSameOrigin,
  json,
  readJson,
} from "@/src/saas/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  try {
    const actor = await requireOwner(req);
    await requireOperational(actor);
    return json(
      await transaction(async (c) => {
        await c.query("SELECT pg_advisory_xact_lock_shared(hashtext($1))", [actor.companyId]);
        await assertOperationalTransaction(c, actor.companyId!);
        await scopeTenant(c, actor.companyId!);
        const result: Record<string, unknown> = {};
        for (const table of ["hotels", "locations", "maint_categories"])
          result[table] = (
            await c.query(
              `SELECT data FROM ${table} WHERE tenant_id=$1 ORDER BY data->>'name'`,
              [actor.companyId],
            )
          ).rows.map((r) => r.data);
        return result;
      }),
    );
  } catch (e) {
    return apiError(e);
  }
}
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const actor = await requireOwner(req);
    await requireOperational(actor);
    const b = await readJson(req);
    const kind = String(b.kind),
      name = String(b.name || "").trim();
    if (
      !["hotel", "room", "category"].includes(kind) ||
      name.length < 1 ||
      name.length > 120
    )
      throw new ApiError(400, "invalid_property", "أدخل نوعًا واسمًا صحيحين");
    return json(
      await transaction(async (c) => {
        await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
          `makth:properties:${actor.companyId}`,
        ]);
        await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [actor.companyId]);
        await assertOperationalTransaction(c, actor.companyId!);
        const limits = await getPlanLimits(actor.companyId!, c);
        await scopeTenant(c, actor.companyId!);
        const table =
          kind === "hotel"
            ? "hotels"
            : kind === "room"
              ? "locations"
              : "maint_categories";
        const prefix = kind === "hotel" ? "h" : kind === "room" ? "p" : "c";
        const id = b.id
          ? String(b.id)
          : `${prefix}_${randomUUID().replaceAll("-", "")}`;
        let current: any;
        if (b.id) {
          current = (
            await c.query(
              `SELECT data FROM ${table} WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
              [actor.companyId, id],
            )
          ).rows[0]?.data;
          if (!current)
            throw new ApiError(404, "property_missing", "العنصر غير موجود");
        }
        if (
          !current ||
          (kind === "room" && current.active === false && b.active !== false)
        ) {
          if (kind !== "category") {
            const used = Number(
              (
                await c.query(
                  `SELECT count(*)::int AS n FROM ${table} WHERE tenant_id=$1 ${kind === "room" ? "AND (data->>'active')::boolean=true" : ""}`,
                  [actor.companyId],
                )
              ).rows[0].n,
            );
            validateResourceCapacity(
              limits,
              kind === "hotel" ? "hotels" : "rooms",
              used,
            );
          }
        }
        const data: any = { ...current, id, tenant_id: actor.companyId, name };
        if (kind === "room") {
          const hotelId = String(b.hotelId || current?.hotel_id || "");
          if (
            !(
              await c.query(
                "SELECT 1 FROM hotels WHERE tenant_id=$1 AND id=$2",
                [actor.companyId, hotelId],
              )
            ).rowCount
          )
            throw new ApiError(400, "hotel_missing", "اختر فندقًا من شركتك");
          data.hotel_id = hotelId;
          data.active = b.active !== false;
          data.public_token =
            b.rotateToken || !current?.public_token
              ? randomBytes(24).toString("base64url")
              : current.public_token;
        }
        if (kind === "category") {
          data.active = b.active !== false;
          data.icon = "";
          data.tech_id = null;
          data.issues = ["أخرى"];
          data.prio = { أخرى: "normal" };
        }
        await c.query(
          `INSERT INTO ${table}(tenant_id,id,data) VALUES($1,$2,$3) ON CONFLICT(tenant_id,id) DO UPDATE SET data=EXCLUDED.data,updated_at=now()`,
          [actor.companyId, id, JSON.stringify(data)],
        );
        if (kind === "room")
          await c.query("SELECT app_set_lookup($1,$2)", [
            "room",
            data.public_token,
          ]);
        await writeAudit(
          c,
          actor.companyId,
          actor.userId,
          `property.${current ? "updated" : "created"}`,
          { kind, id },
        );
        return { property: data };
      }),
      201,
    );
  } catch (e) {
    return apiError(e);
  }
}
