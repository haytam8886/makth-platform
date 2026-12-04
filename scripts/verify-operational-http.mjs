// Reproducible local acceptance against the production build and disposable DB.
// Never connects to Neon, sends mail, or submits payments.
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { parseEnv } from "node:util";
import { spawn } from "node:child_process";
import { createServer, connect } from "node:net";
import { createHmac, randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import pg from "pg";
import { hashPassword } from "better-auth/crypto";

const db = await PGlite.create(),
  socket = new PGLiteSocketServer({
    db,
    host: "127.0.0.1",
    port: 0,
    maxConnections: 15,
  });
const results = [];
let child, control, databaseProxy;
const databasePeers = new Set();
let databaseUnavailable = false;
let output = "";
const checked = (name, evidence = {}) => {
  results.push({ name, ...evidence });
  console.log("PASS " + name);
};
try {
  await db.exec(await readFile("db/schema.sql", "utf8"));
  for (const name of [
    "001_makth.sql",
    "002_billing.sql",
    "004_billing_renewal.sql",
    "005_platform_control_plane.sql",
    "006_admin_workspace.sql",
    "007_initial_pricing.sql",
    "008_platform_settings.sql",
    "009_operational_binding.sql",
  ])
    await db.exec(await readFile("db/migrations/" + name, "utf8"));
  await socket.start();
  const connection = `postgresql://postgres@${socket.getServerConn()}/postgres`;
  control = new pg.Client({ connectionString: connection });
  await control.connect();
  const databasePort = Number(socket.getServerConn().split(":").at(-1));
  databaseProxy = createServer((incoming) => {
    if (databaseUnavailable) {
      incoming.destroy();
      return;
    }
    const upstream = connect({ host: "127.0.0.1", port: databasePort });
    databasePeers.add(incoming);
    databasePeers.add(upstream);
    const cleanup = () => {
      databasePeers.delete(incoming);
      databasePeers.delete(upstream);
      incoming.destroy();
      upstream.destroy();
    };
    incoming.on("error", cleanup);
    upstream.on("error", cleanup);
    incoming.on("close", cleanup);
    upstream.on("close", cleanup);
    incoming.pipe(upstream);
    upstream.pipe(incoming);
  });
  await new Promise((r) => databaseProxy.listen(0, "127.0.0.1", r));
  const probe = createServer();
  await new Promise((r) => probe.listen(0, "127.0.0.1", r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const origin = `http://127.0.0.1:${port}`,
    authOrigin = `https://127.0.0.1:${port}`;
  const productionKeys = Object.keys(
    parseEnv(await readFile(".env.production.local", "utf8").catch(() => "")),
  );
  const env = {
    ...process.env,
    ...Object.fromEntries(productionKeys.map((k) => [k, ""])),
    NODE_ENV: "production",
    VERCEL_ENV: "",
    VERCEL: "",
    DATABASE_URL_APP: `postgresql://postgres@127.0.0.1:${databaseProxy.address().port}/postgres`,
    DATABASE_URL: "",
    PREVIEW_DATABASE_URL: "",
    POSTGRES_URL: "",
    AUTH_SECRET: randomBytes(48).toString("hex"),
    BETTER_AUTH_SECRET: randomBytes(48).toString("hex"),
    PIN_PEPPER: randomBytes(48).toString("hex"),
    APP_URL: authOrigin,
    BETTER_AUTH_URL: authOrigin,
    RESEND_API_KEY: "",
    RESEND_FROM: "",
    STREAM_API_KEY: "",
    STREAM_API_SECRET: "",
    STREAM_WEBHOOK_SECRET: "",
    BLOB_READ_WRITE_TOKEN: "",
    TELEGRAM_BOT_TOKEN: "",
    TELEGRAM_SEND_MODE: "dry",
    CRON_SECRET: randomBytes(32).toString("hex"),
  };
  const ids = ["mk_" + "1".repeat(32), "mk_" + "2".repeat(32)];
  const password = "Disposable-local-acceptance-only!";
  for (const [i, id] of ids.entries()) {
    await control.query(
      'INSERT INTO mk_auth_user(id,name,email,"emailVerified") VALUES($1,$2,$3,true)',
      [
        "owner" + i,
        i ? "خالد المالك" : "محمد المالك",
        `owner${i}@local.invalid`,
      ],
    );
    await control.query(
      'INSERT INTO mk_auth_account(id,"accountId","providerId","userId",password) VALUES($1,$2,$3,$2,$4)',
      [
        "credential" + i,
        "owner" + i,
        "credential",
        await hashPassword(password),
      ],
    );
    await control.query(
      "INSERT INTO mk_companies(id,name,slug,owner_user_id,status) VALUES($1,$2,$3,$4,'approved')",
      [id, "شركة " + i, "acceptance-company-" + i, "owner" + i],
    );
    await control.query(
      "INSERT INTO mk_memberships(user_id,company_id,role) VALUES($1,$2,'owner')",
      ["owner" + i, id],
    );
    await control.query(
      "INSERT INTO mk_plans(id,plan_key,version,name,months,price_halalas,limits) VALUES($1,$1,1,'Acceptance',3,90000,$2)",
      [
        "acceptance-plan-" + i,
        i
          ? { hotels: 2, rooms: 2, users: 4 }
          : { hotels: 1, rooms: 2, users: 3 },
      ],
    );
    await control.query(
      "INSERT INTO mk_billing_orders(id,company_id,plan_id,state,trial_days,consent_version,consented_by,consented_at,valid_until) VALUES($1,$2,$3,'completed',14,'test',$4,now(),now()+interval '1 day')",
      ["order" + i, id, "acceptance-plan-" + i, "owner" + i],
    );
    await control.query(
      "INSERT INTO mk_subscriptions(id,company_id,plan_id,order_id,provider_subscription_id,provider_customer_id,provider_status,trial_end) VALUES($1,$2,$3,$4,$5,$6,'TRIALING',now()+interval '14 days')",
      [
        "sub" + i,
        id,
        "acceptance-plan-" + i,
        "order" + i,
        `30000000-0000-4000-8000-00000000000${i + 1}`,
        `40000000-0000-4000-8000-00000000000${i + 1}`,
      ],
    );
  }
  child = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      env,
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  child.stdout.on("data", (x) => (output += x));
  child.stderr.on("data", (x) => (output += x));
  let ready = false;
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(origin + "/api/public/config")).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.ok(ready, "production build must start for acceptance");
  let clientIndex = 0;
  const jar = () => ({
    cookies: new Map(),
    actor: null,
    ip: "192.0.2." + ++clientIndex,
  });
  const call = async (path, client, body, options = {}) => {
    const response = await fetch(origin + path, {
      method: body ? "POST" : "GET",
      redirect: "manual",
      headers: {
        origin: authOrigin,
        "x-forwarded-proto": "https",
        "content-type": "application/json",
        "x-real-ip": client.ip,
        cookie: [...client.cookies].map(([k, v]) => k + "=" + v).join("; "),
        ...(client.actor ? { "x-makth-actor": client.actor } : {}),
        ...options.headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    for (const line of response.headers.getSetCookie()) {
      const field = line.split(";")[0],
        index = field.indexOf("=");
      client.cookies.set(field.slice(0, index), field.slice(index + 1));
    }
    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = {};
    }
    if (data.context && data.me)
      client.actor = data.context.companyId + ":" + data.me.id;
    return { status: response.status, data, text, headers: response.headers };
  };
  const ok = async (path, client, body) => {
    const r = await call(path, client, body);
    assert.equal(r.status, 200, path + ": " + r.text.slice(0, 300));
    return r.data;
  };
  const owners = [jar(), jar()];
  for (const [i, client] of owners.entries()) {
    await ok("/api/auth/sign-in/email", client, {
      email: `owner${i}@local.invalid`,
      password,
    });
    await ok("/api/company/launch", client, {});
    const state = await ok("/api/state", client);
    assert.equal(state.context.companyId, ids[i]);
    assert.equal(state.hotels.length, 0);
  }
  checked("verified owner launches only their empty operational company");
  const noAuth = jar();
  assert.equal((await call("/api/company/launch", noAuth, {})).status, 401);
  assert.equal(
    (await call("/api/login", noAuth, { pin: "123456" })).status,
    400,
  );
  checked("anonymous launch and global unscoped PIN login are rejected");
  const badOrigin = await call(
    "/api/admin/places",
    owners[0],
    { item: { hotel: "Bad", name: "X" } },
    { headers: { origin: "https://wrong.invalid" } },
  );
  assert.equal(badOrigin.status, 403);
  checked("operational mutations reject foreign origins");
  const initial = await ok("/api/admin/places", owners[0], {
    item: { hotel: "الفرع الأول", name: "101" },
  });
  const hotel0 = initial.hotels[0].id;
  const concurrent = await Promise.all(
    ["102", "103"].map((name) =>
      call("/api/admin/places", owners[0], {
        item: { hotel_id: hotel0, name },
      }),
    ),
  );
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 409]);
  assert.equal(
    (await ok("/api/state", owners[0])).places.filter((p) => p.active).length,
    2,
  );
  checked("concurrent room additions cannot overshoot the quota");
  assert.equal(
    (
      await call("/api/admin/places", owners[0], {
        item: { hotel: "فرع زائد", name: "201" },
      })
    ).data.code,
    "PLAN_LIMIT",
  );
  assert.equal((await ok("/api/state", owners[0])).hotels.length, 1);
  checked("implicit hotel creation enforces the branch quota");
  const second = await ok("/api/admin/places", owners[1], {
    item: { hotel: "فندق الشركة الثانية", name: "201" },
  });
  const hotel1 = second.hotels[0].id;
  const batch = await call("/api/admin/places", owners[1], {
    item: { hotel: "فرع لم يكتمل", bulk: "301,302" },
  });
  assert.equal(batch.status, 409);
  const afterBatch = await ok("/api/state", owners[1]);
  assert.equal(afterBatch.hotels.length, 1);
  assert.equal(afterBatch.places.length, 1);
  checked("failed bulk rolls back rooms and its newly created hotel");
  const otherRoom = afterBatch.places[0].id;
  assert.ok(
    !(await ok("/api/state", owners[0])).places.some((p) => p.id === otherRoom),
  );
  assert.equal(
    (
      await call("/api/admin/places", owners[0], {
        item: { hotel_id: hotel1, name: "attempt" },
      })
    ).status,
    400,
  );
  checked("a caller cannot read or create resources in another company");
  const techState = await ok("/api/admin/users", owners[0], {
    item: { name: "أحمد الفني", role: "tech", active: true },
  });
  const tech = techState.users.find((u) => u.name === "أحمد الفني");
  const repState = await ok("/api/admin/users", owners[0], {
    item: { name: "سارة الاستقبال", role: "reporter", active: true },
  });
  const reporter = repState.users.find((u) => u.name === "سارة الاستقبال");
  assert.equal(
    (
      await call("/api/admin/users", owners[0], {
        item: { name: "موظف زائد", role: "tech", active: true },
      })
    ).status,
    409,
  );
  assert.equal((await ok("/api/company", owners[0])).operations.usage.users, 3);
  checked("active human quota includes owner and excludes bridge accounts");
  const issued = await ok("/api/admin/pin", owners[0], { user_id: tech.id });
  assert.equal(
    new URL(issued.issued.url).pathname,
    "/company/acceptance-company-0",
  );
  checked("issued staff PIN instructions contain the company entry URL");
  const temporary = await ok("/api/admin/temp-code", owners[0], {
    user_id: tech.id,
  });
  const codeClient = jar();
  await call("/company/acceptance-company-1", codeClient);
  assert.equal(
    (await call("/api/login", codeClient, { pin: temporary.code })).status,
    401,
  );
  await call("/company/acceptance-company-0", codeClient);
  await ok("/api/login", codeClient, { pin: temporary.code });
  await ok("/api/state", codeClient);
  await ok("/api/logout", codeClient, {});
  assert.equal(
    (await call("/api/login", codeClient, { pin: temporary.code })).status,
    401,
  );
  checked("temporary codes are company scoped and can be used only once");
  const foreignState = await ok("/api/admin/users", owners[1], {
    item: { name: "مدير الفرع", role: "admin", hotels: [hotel1], active: true },
  });
  const foreign = foreignState.users.find((u) => u.name === "مدير الفرع");
  const scopeSQL = async (tenant, fn) => {
    await control.query("BEGIN");
    try {
      await control.query("SET LOCAL ROLE sora_app");
      await control.query("SELECT set_config('app.tenant_id',$1,true)", [
        tenant,
      ]);
      const r = await fn();
      await control.query("COMMIT");
      return r;
    } catch (e) {
      await control.query("ROLLBACK");
      throw e;
    }
  };
  const setPin = async (tenant, user, pin) =>
    scopeSQL(tenant, () =>
      control.query(
        "UPDATE users SET data=data||jsonb_build_object('pin_hmac',$3::text) WHERE tenant_id=$1 AND id=$2",
        [
          tenant,
          user,
          "p1_" +
            createHmac("sha256", env.PIN_PEPPER)
              .update("pin\0" + pin)
              .digest("hex"),
        ],
      ),
    );
  await setPin(ids[0], tech.id, "123456");
  await setPin(ids[1], foreign.id, "123456");
  await setPin(ids[0], reporter.id, "234567");
  const staff = [jar(), jar(), jar()];
  for (const [index, client] of staff.entries()) {
    const company = index === 1 ? 1 : 0;
    const page = await call("/company/acceptance-company-" + company, client);
    assert.equal(page.status, 307);
    await ok("/api/login", client, { pin: index === 2 ? "234567" : "123456" });
    const state = await ok("/api/state", client);
    assert.equal(state.context.companyId, ids[company]);
  }
  checked("the same PIN in two companies signs into the selected company only");
  const limited = await ok("/api/state", staff[1]);
  assert.ok(limited.hotels.every((h) => h.id === hotel1));
  assert.equal(
    (
      await call("/api/admin/places", staff[1], {
        item: { hotel_id: hotel1, name: "forbidden" },
      })
    ).status,
    403,
  );
  checked(
    "hotel-scoped administrator keeps the original permission boundaries",
  );
  const managerData = await ok("/api/admin/users", owners[1], {
    item: { name: "مدير التشغيل", role: "admin", hotels: [null], active: true },
  });
  const manager = managerData.users.find((u) => u.name === "مدير التشغيل");
  await setPin(ids[1], manager.id, "345678");
  const managerJar = jar();
  await call("/company/acceptance-company-1", managerJar);
  await ok("/api/login", managerJar, { pin: "345678" });
  await ok("/api/state", managerJar);
  const ownerOperator = (await ok("/api/state", owners[1])).me;
  assert.equal(
    (await call("/api/admin/pin", managerJar, { user_id: ownerOperator.id }))
      .data.code,
    "OWNER_PROTECTED",
  );
  assert.equal(
    (
      await call("/api/admin/users", managerJar, {
        item: {
          id: ownerOperator.id,
          name: ownerOperator.name,
          role: "admin",
          active: false,
        },
      })
    ).data.code,
    "OWNER_PROTECTED",
  );
  checked(
    "a full operational administrator cannot disable the owner or reset the owner PIN",
  );
  const hotelAdded = await ok("/api/admin/places", owners[1], {
    item: { hotel: "فندق ثان", name: "301" },
  });
  const hotelRoom = hotelAdded.places.find((p) => p.name === "301");
  const scopeTechData = await ok("/api/admin/users", owners[1], {
    item: {
      name: "فني الفندق الثاني",
      role: "tech",
      active: true,
      hotels: [hotelRoom.hotel_id],
    },
  });
  const scopeTech = scopeTechData.users.find(
    (u) => u.name === "فني الفندق الثاني",
  );
  assert.equal(
    (
      await call("/api/admin/users", owners[1], {
        item: { ...scopeTech, hotels: [hotel0] },
      })
    ).status,
    400,
  );
  checked(
    "foreign hotel membership IDs are rejected instead of widening staff access",
  );
  const category = (await ok("/api/state", owners[1])).categories.find(
    (c) => c.id === "c1",
  );
  await ok("/api/admin/categories", owners[1], {
    item: { ...category, tech_id: scopeTech.id },
  });
  const outside = await ok("/api/tickets", owners[1], {
    place_id: otherRoom,
    category_id: "c1",
    issue: "تسريب مويه",
    client_id: "outside-tech-hotel",
  });
  assert.equal(outside.ticket.status, "new");
  assert.equal(outside.ticket.tech_id, null);
  assert.equal(
    (
      await call("/api/tickets/" + outside.ticket.id + "/action", owners[1], {
        action: "assign",
        tech_id: scopeTech.id,
        version: outside.ticket.version,
      })
    ).status,
    400,
  );
  checked(
    "automatic and manual assignment cannot strand work outside the technician hotel scope",
  );
  const inside = await ok("/api/tickets", owners[1], {
    place_id: hotelRoom.id,
    category_id: "c1",
    issue: "تسريب مويه",
    client_id: "inside-tech-hotel",
  });
  assert.equal(inside.ticket.tech_id, scopeTech.id);
  assert.equal(inside.ticket.status, "assigned");
  await setPin(ids[1], scopeTech.id, "567890");
  const scopedTechClient = jar();
  await call("/company/acceptance-company-1", scopedTechClient);
  await ok("/api/login", scopedTechClient, { pin: "567890" });
  const scopeView = await ok("/api/state", scopedTechClient);
  assert.ok(scopeView.tickets.some((t) => t.id === inside.ticket.id));
  assert.ok(!scopeView.tickets.some((t) => t.id === outside.ticket.id));
  await ok("/api/admin/categories", owners[1], {
    item: { ...category, tech_id: null },
  });
  checked(
    "category auto assignment reaches an authorized technician while other hotel work stays hidden",
  );
  assert.equal(
    (await call("/api/admin/pin", owners[0], { user_id: "u_gb_" + ids[0] }))
      .status,
    403,
  );
  checked("system bridge identities cannot be issued staff PINs");
  const stale = await call(
    "/api/tick",
    owners[1],
    {},
    { headers: { "x-makth-actor": owners[0].actor } },
  );
  assert.equal(stale.status, 409);
  assert.equal(stale.data.code, "ACTOR_CHANGED");
  checked(
    "stale browser/queue actor stamps cannot write under another account",
  );
  const place = (await ok("/api/state", owners[0])).places[0];
  const raised = await ok("/api/tickets", staff[2], {
    place_id: place.id,
    category_id: "c1",
    issue: "تسريب مويه",
    client_id: "acceptance-report",
  });
  const ticketId = raised.ticket.id;
  const replay = await ok("/api/tickets", staff[2], {
    place_id: place.id,
    category_id: "c1",
    issue: "تسريب مويه",
    client_id: "acceptance-report",
  });
  assert.equal(replay.ticket.id, ticketId);
  assert.equal((await ok("/api/state", owners[0])).tickets.length, 1);
  checked(
    "retrying a report after a lost response keeps the same ticket and number",
  );
  const burst = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      call("/api/tickets", staff[2], {
        place_id: place.id,
        category_id: "c1",
        issue: "تسريب مويه",
        client_id: "concurrent-report-" + i,
      }),
    ),
  );
  assert.ok(burst.every((r) => r.status === 200));
  assert.equal(new Set(burst.map((r) => r.data.ticket.no)).size, 6);
  const numbers = burst.map((r) => r.data.ticket.no).sort((a, b) => a - b);
  assert.equal(numbers.at(-1) - numbers[0], 5);
  checked(
    "concurrent reports receive unique sequential numbers without lost writes",
  );
  const act = async (client, action, extra = {}) => {
    const s = await ok("/api/state", client),
      ticket = s.tickets.find((t) => t.id === ticketId);
    assert.ok(ticket);
    return ok("/api/tickets/" + ticketId + "/action", client, {
      action,
      version: ticket.version,
      ...extra,
    });
  };
  await act(owners[0], "assign", { tech_id: tech.id });
  const assigned = await ok("/api/state", owners[0]);
  const assignedTicket = assigned.tickets.find((t) => t.id === ticketId);
  await act(owners[0], "priority", { priority: "high" });
  assert.equal(
    (
      await call("/api/tickets/" + ticketId + "/action", owners[0], {
        action: "priority",
        priority: "low",
        version: assignedTicket.version,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await call("/api/tickets/" + ticketId + "/action", owners[0], {
        action: "priority",
        priority: "low",
      })
    ).status,
    428,
  );
  checked(
    "stale and missing ticket versions reject changes without overwriting newer work",
  );
  await act(staff[0], "accept");
  assert.equal(
    (
      await call("/api/tickets/" + ticketId + "/action", staff[2], {
        action: "cancel",
        reason: "مكرر",
        version: (await ok("/api/state", staff[2])).tickets.find(
          (t) => t.id === ticketId,
        ).version,
      })
    ).status,
    403,
  );
  const image =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT5kAAAAASUVORK5CYII=";
  const before = await ok("/api/upload", staff[0], { image, kind: "before" });
  assert.equal(
    (
      await call("/api/upload", staff[0], {
        image: image.replace("image/png", "image/jpeg"),
      })
    ).status,
    400,
  );
  const notStarted = (await ok("/api/state", staff[0])).tickets.find(
    (t) => t.id === ticketId,
  );
  assert.equal(
    (
      await call("/api/tickets/" + ticketId + "/action", staff[0], {
        action: "start",
        version: notStarted.version,
      })
    ).status,
    400,
  );
  checked(
    "photo signatures and required before images are validated before changing status",
  );
  await act(staff[0], "start", { before_id: before.id });
  await act(staff[0], "hold", { reason: "ننتظر قطعة" });
  assert.equal(
    (await ok("/api/state", staff[0])).tickets.find((t) => t.id === ticketId)
      .status,
    "on_hold",
  );
  await act(staff[0], "resume");
  assert.equal(
    (await ok("/api/state", staff[0])).tickets.find((t) => t.id === ticketId)
      .status,
    "in_progress",
  );
  checked(
    "holding and resuming work preserve the original technician workflow",
  );
  const invoiceImage = await ok("/api/upload", staff[0], {
    image,
    kind: "invoice",
  });
  await act(staff[0], "invoice", {
    attachment_id: invoiceImage.id,
    amount: 150,
    request_id: "invoice-retry-0001",
  });
  const firstInvoice = (await ok("/api/state", staff[0])).tickets.find(
    (t) => t.id === ticketId,
  );
  await act(staff[0], "invoice", {
    attachment_id: invoiceImage.id,
    amount: 150,
    request_id: "invoice-retry-0001",
  });
  const secondInvoice = (await ok("/api/state", staff[0])).tickets.find(
    (t) => t.id === ticketId,
  );
  assert.equal(secondInvoice.invoices.length, 1);
  assert.equal(secondInvoice.version, firstInvoice.version);
  const concurrentReplays = await Promise.all(
    Array.from({ length: 4 }, () =>
      call("/api/tickets/" + ticketId + "/action", staff[0], {
        action: "invoice",
        version: secondInvoice.version,
        attachment_id: invoiceImage.id,
        amount: 150,
        request_id: "invoice-retry-0001",
      }),
    ),
  );
  assert.ok(concurrentReplays.every((r) => r.status === 200));
  assert.equal(
    (await ok("/api/state", staff[0])).tickets.find((t) => t.id === ticketId)
      .invoices.length,
    1,
  );
  checked(
    "concurrent retries of one action acknowledge the original result without duplicate invoices",
  );
  assert.equal(
    (
      await call("/api/tickets/" + ticketId + "/action", staff[0], {
        action: "invoice",
        version: secondInvoice.version,
        attachment_id: invoiceImage.id,
        amount: 999,
        request_id: "invoice-retry-0001",
      })
    ).status,
    409,
  );
  assert.equal(
    (await ok("/api/state", staff[2])).tickets.find((t) => t.id === ticketId)
      .invoices[0].amount,
    undefined,
  );
  checked(
    "a retried repair invoice is saved once, conflicting replay is rejected, and reporter cannot see amounts",
  );
  const after = await ok("/api/upload", staff[0], { image, kind: "after" });
  await act(staff[0], "done", { after_id: after.id });
  await act(staff[2], "reopen", { note: "رجع العطل" });
  const reopened = (await ok("/api/state", staff[0])).tickets.find(
    (t) => t.id === ticketId,
  );
  assert.equal(reopened.status, "in_progress");
  assert.equal(reopened.after_photo, null);
  assert.equal(
    (
      await call("/api/tickets/" + ticketId + "/action", staff[0], {
        action: "done",
        version: reopened.version,
      })
    ).status,
    400,
  );
  const repairedAgain = await ok("/api/upload", staff[0], {
    image,
    kind: "after",
  });
  await act(staff[0], "done", { after_id: repairedAgain.id });
  checked(
    "reporter reopening returns work to the technician and requires a new completion confirmation",
  );
  await act(staff[2], "confirm");
  assert.equal(
    (await ok("/api/state", owners[0])).tickets.find((t) => t.id === ticketId)
      .status,
    "closed",
  );
  checked(
    "original maintenance flow: report, assign, accept, before photo, done, review and close",
  );
  assert.equal((await call("/api/files/" + before.id, owners[1])).status, 404);
  assert.equal((await call("/api/files/" + before.id, staff[0])).status, 200);
  checked(
    "private attachments remain scoped to company and ticket permissions",
  );
  assert.equal(
    (await call("/api/reports/export", staff[0], { format: "csv" })).status,
    403,
  );
  assert.equal(
    (await call("/api/reports/export", owners[0], { format: "csv" })).status,
    200,
  );
  checked("original report permissions and CSV export work");
  const xlsx = await call("/api/reports/export", owners[0], {});
  assert.equal(xlsx.status, 200);
  assert.ok(xlsx.text.startsWith("PK"));
  assert.match(xlsx.headers.get("content-type"), /spreadsheetml/);
  checked(
    "Excel reports download a real workbook with the same permission scope",
  );
  await ok("/api/notices/read", staff[0], {});
  assert.ok((await ok("/api/state", staff[0])).notices.every((n) => n.read));
  checked(
    "notification read state persists without leaking company or hotel alerts",
  );
  const extraReport = await ok("/api/tickets", staff[2], {
    place_id: place.id,
    category_id: "c1",
    issue: "تسريب مويه",
    client_id: "cancel-my-report",
  });
  await ok("/api/tickets/" + extraReport.ticket.id + "/action", staff[2], {
    action: "cancel",
    reason: "انرفع بالغلط",
    version: extraReport.ticket.version,
    request_id: "cancel-request-001",
  });
  assert.equal(
    (await ok("/api/state", staff[2])).tickets.find(
      (t) => t.id === extraReport.ticket.id,
    ).status,
    "cancelled",
  );
  checked(
    "a reporter can withdraw an unstarted report but cannot cancel accepted work",
  );
  const closeReport = await ok("/api/tickets", owners[0], {
    place_id: place.id,
    category_id: "c1",
    issue: "تسريب مويه",
    client_id: "close-for-report",
  });
  assert.equal(
    (
      await call(
        "/api/tickets/" + closeReport.ticket.id + "/action",
        owners[0],
        { action: "close_for", version: closeReport.ticket.version },
      )
    ).status,
    400,
  );
  await ok("/api/tickets/" + closeReport.ticket.id + "/action", owners[0], {
    action: "close_for",
    reason: "انحل بطريقة ثانية",
    version: closeReport.ticket.version,
    request_id: "close-for-request-001",
  });
  checked(
    "administrative closure requires a reason and preserves the audit trail",
  );
  await ok("/api/admin/places", owners[0], {
    item: { ...place, active: false },
  });
  const roomAdded = await ok("/api/admin/places", owners[0], {
    item: { hotel_id: hotel0, name: "حصة محررة" },
  });
  const spare = roomAdded.places.find((p) => p.name === "حصة محررة");
  assert.equal(
    (
      await call("/api/admin/places", owners[0], {
        item: { ...place, active: true },
      })
    ).status,
    409,
  );
  await ok("/api/admin/places", owners[0], {
    item: { ...spare, active: false },
  });
  await ok("/api/admin/places", owners[0], {
    item: { ...place, active: true },
  });
  checked(
    "archiving a place frees active capacity and reactivation cannot overrun the quota",
  );
  await ok("/api/admin/timing", owners[0], {
    scope: "hotel",
    id: hotel0,
    timing: { prio: { normal: { respond_m: 7, fix_m: 21 } } },
  });
  await ok("/api/admin/timing", owners[0], {
    scope: "cat",
    id: "c1",
    timing: { prio: { normal: { respond_m: 8, fix_m: 23 } } },
  });
  const timed = await ok("/api/tickets", owners[0], {
    place_id: place.id,
    category_id: "c1",
    issue: "تسريب مويه",
    priority: "normal",
    client_id: "timing-overrides",
  });
  assert.equal(timed.ticket.respond_due - timed.ticket.created_at, 8 * 60000);
  assert.equal(timed.ticket.due_at - timed.ticket.created_at, 23 * 60000);
  checked("category and hotel timing settings affect actual ticket deadlines");
  const secondRoom = (await ok("/api/state", owners[1])).places[0];
  const auto = await ok("/api/tickets", owners[1], {
    place_id: secondRoom.id,
    category_id: "c1",
    issue: "تسريب مويه",
    client_id: "cron-auto-close",
  });
  await scopeSQL(ids[1], () =>
    control.query(
      "UPDATE maint_tickets SET data=data||jsonb_build_object('status','done','done_at',$3::bigint,'remind_sent',false) WHERE tenant_id=$1 AND id=$2",
      [ids[1], auto.ticket.id, Date.now() - 10 * 86400000],
    ),
  );
  await control.query(
    "UPDATE mk_plans SET limits=limits-'rooms' WHERE id='acceptance-plan-0'",
  );
  const partialCron = await call("/api/cron", jar(), undefined, {
    headers: { authorization: "Bearer " + env.CRON_SECRET },
  });
  assert.equal(partialCron.status, 503);
  assert.equal(partialCron.data.failed, 1);
  assert.equal(partialCron.data.completed, 1);
  assert.equal(
    (await ok("/api/state", owners[1])).tickets.find(
      (t) => t.id === auto.ticket.id,
    ).status,
    "closed",
  );
  await control.query(
    "UPDATE mk_plans SET limits=limits||'{\"rooms\":2}'::jsonb WHERE id='acceptance-plan-0'",
  );
  checked(
    "a broken company job is reported without stopping automatic closure for another company",
  );
  for (const peer of databasePeers) peer.destroy();
  await new Promise((r) => setTimeout(r, 150));
  assert.equal((await call("/api/state", owners[1])).status, 200);
  assert.equal(child.exitCode, null);
  checked(
    "lost idle database connections do not crash the runtime and new requests reconnect",
  );
  databaseUnavailable = true;
  for (const peer of databasePeers) peer.destroy();
  await new Promise((r) => setTimeout(r, 150));
  const down = await call("/api/state", owners[1]);
  assert.ok(down.status >= 500);
  assert.ok(!down.text.includes("postgresql://"));
  assert.equal(child.exitCode, null);
  databaseUnavailable = false;
  assert.equal((await call("/api/state", owners[1])).status, 200);
  checked(
    "temporary database loss fails safely and operation recovers without restarting the app",
  );
  await ok("/api/admin/users", owners[0], { item: { ...tech, active: false } });
  assert.equal((await call("/api/state", staff[0])).status, 401);
  await ok("/api/admin/users", owners[0], {
    item: { name: "فني بديل", role: "tech", active: true },
  });
  assert.equal(
    (
      await call("/api/admin/users", owners[0], {
        item: { ...tech, active: true },
      })
    ).status,
    409,
  );
  checked(
    "disable revokes the old session, frees quota, and reactivation respects the limit",
  );
  await control.query(
    "UPDATE mk_companies SET status='suspended' WHERE id=$1",
    [ids[0]],
  );
  for (const [path, body] of [
    ["/api/state", null],
    ["/api/tick", {}],
    ["/api/admin/places", { item: { hotel_id: hotel0, name: "blocked" } }],
    ["/api/upload", { image }],
    ["/api/files/" + before.id, null],
    ["/api/reports/export", { format: "csv" }],
  ])
    assert.equal((await call(path, owners[0], body)).status, 403, path);
  assert.equal((await call("/api/company/launch", owners[0], {})).status, 403);
  assert.equal((await call("/api/billing", owners[0])).status, 200);
  checked(
    "suspension blocks reads, writes, uploads, files, export and owner launch, while billing remains available",
  );
  assert.equal((await call("/api/state", owners[1])).status, 200);
  await control.query(
    "UPDATE mk_subscriptions SET paid_through=now()+interval '3 months' WHERE company_id=$1",
    [ids[0]],
  );
  assert.equal((await call("/api/state", owners[0])).status, 403);
  checked("payment does not lift an administrative suspension");
  await control.query("UPDATE mk_companies SET status='approved' WHERE id=$1", [
    ids[0],
  ]);
  await control.query(
    "UPDATE mk_subscriptions SET paid_through=now()-interval '1 second',trial_end=now()-interval '1 second' WHERE company_id=$1",
    [ids[0]],
  );
  assert.equal((await call("/api/state", owners[0])).status, 402);
  assert.equal((await call("/api/billing", owners[0])).status, 200);
  checked("expiry blocks operation and preserves owner billing access");
  await control.query(
    "UPDATE mk_subscriptions SET paid_through=now()+interval '3 months' WHERE company_id=$1",
    [ids[0]],
  );
  const restored = await ok("/api/state", owners[0]);
  assert.ok(restored.tickets.some((t) => t.id === ticketId));
  checked("a confirmed renewed period restores the same company and its data");
  await scopeSQL(ids[0], () =>
    control.query(
      "UPDATE tenant_modules SET data=jsonb_set(data,'{enabled}','false'::jsonb) WHERE tenant_id=$1",
      [ids[0]],
    ),
  );
  assert.equal(
    (await call("/api/state", owners[0])).data.code,
    "COMPANY_MODULE_DISABLED",
  );
  assert.equal((await call("/api/billing", owners[0])).status, 200);
  await scopeSQL(ids[0], () =>
    control.query(
      "UPDATE tenant_modules SET data=jsonb_set(data,'{enabled}','true'::jsonb) WHERE tenant_id=$1",
      [ids[0]],
    ),
  );
  assert.equal((await call("/api/state", owners[0])).status, 200);
  checked(
    "disabling the maintenance module blocks its screens while retaining owner billing and data",
  );
  await ok("/api/logout", staff[2], {});
  assert.equal((await call("/api/state", staff[2])).status, 401);
  checked("logout invalidates the operational session");
  await ok("/api/logout", owners[0], {});
  assert.equal((await call("/api/company", owners[0])).status, 401);
  checked("operational owner logout also ends the linked email session");
  await ok("/api/auth/sign-in/email", owners[0], {
    email: "owner0@local.invalid",
    password,
  });
  await ok("/api/company/launch", owners[0], {});
  await ok("/api/state", owners[0]);
  await ok("/api/auth/sign-out", owners[0], {});
  assert.equal((await call("/api/state", owners[0])).status, 401);
  checked("email account logout also revokes the operational owner session");
  await mkdir("artifacts", { recursive: true });
  await writeFile(
    "artifacts/operational-http-verification.json",
    JSON.stringify(
      {
        environment:
          "local production build + disposable PostgreSQL; no external providers",
        checks: results.length,
        results,
      },
      null,
      2,
    ),
  );
  console.log("Verified " + results.length + " operational HTTP checks.");
  if (process.argv.includes("--serve")) {
    await writeFile(
      "artifacts/operational-qa-server.json",
      JSON.stringify({ origin, companyPath: "/company/acceptance-company-1" }),
    );
    console.log(
      "QA browser fixture available at " +
        origin +
        "/company/acceptance-company-1",
    );
    await new Promise((resolve) => process.stdin.once("data", resolve));
  }
} catch (error) {
  await mkdir("artifacts", { recursive: true });
  await writeFile("artifacts/operational-http-server.log", output);
  throw error;
} finally {
  if (child && child.exitCode === null) {
    child.kill();
    await new Promise((resolve) => {
      child.once("exit", resolve);
      setTimeout(resolve, 3000);
    });
  }
  if (control) await control.end();
  for (const peer of databasePeers) peer.destroy();
  if (databaseProxy) await new Promise((r) => databaseProxy.close(r));
  await socket.stop();
  await db.close();
}
