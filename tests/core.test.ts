import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import {
  ApiError,
  apiError,
  assertSameOrigin,
  readJson,
} from "../src/saas/http";
import { companyInput, reviewInput } from "../src/saas/validation";
import { databaseUrl } from "../src/saas/db";

test("mutation guard rejects missing and cross-site origins including browser-null origins", () => {
  for (const origin of [undefined, "null", "https://evil.example"]) {
    const request = new Request("https://makth.example/api/company", {
      method: "POST",
      headers: origin ? { origin } : {},
    });
    assert.throws(
      () => assertSameOrigin(request),
      (error: ApiError) => error.status === 403,
    );
  }
  assert.doesNotThrow(() =>
    assertSameOrigin(
      new Request("https://makth.example/api/company", {
        headers: { origin: "https://makth.example" },
      }),
    ),
  );
  assert.throws(() =>
    assertSameOrigin(
      new Request("https://makth.example/api/company", {
        headers: {
          origin: "https://makth.example",
          "sec-fetch-site": "cross-site",
        },
      }),
    ),
  );
});

test("origin guard supports Next internal URLs without trusting a forged public Host or forwarded Host", () => {
  assert.doesNotThrow(() =>
    assertSameOrigin(
      new Request("http://localhost:3901/api/company", {
        headers: { host: "127.0.0.1:3901", origin: "http://127.0.0.1:3901" },
      }),
    ),
  );
  assert.throws(() =>
    assertSameOrigin(
      new Request("https://makth.example/api/company", {
        headers: {
          host: "evil.example",
          origin: "https://evil.example",
          "x-forwarded-host": "evil.example",
        },
      }),
    ),
  );
  assert.throws(() =>
    assertSameOrigin(
      new Request("http://localhost:3901/api/company", {
        headers: {
          host: "127.0.0.1:3901",
          origin: "http://evil.example",
          "x-forwarded-host": "evil.example",
        },
      }),
    ),
  );
});

test("preview cannot fall back to the production database, invalid company/trial data is rejected", () => {
  assert.throws(() =>
    databaseUrl({
      VERCEL_ENV: "preview",
      DATABASE_URL: "postgres://production",
    }),
  );
  assert.throws(() =>
    databaseUrl({ VERCEL_ENV: "production", DATABASE_URL: "postgres://owner" }),
  );
  assert.equal(
    databaseUrl({
      VERCEL_ENV: "preview",
      PREVIEW_DATABASE_URL: "postgres://preview",
      DATABASE_URL: "postgres://production",
    }),
    "postgres://preview",
  );
  assert.deepEqual(
    companyInput({ name: " مكث الأولى ", slug: " COMPANY-ONE " }),
    { name: "مكث الأولى", slug: "company-one" },
  );
  for (const slug of ["admin", "a", "bad/slug", "عربي", "-start", "end-"])
    assert.throws(() => companyInput({ name: "شركة", slug }));
  for (const trialDays of [-1, 0.5, 91, "14"])
    assert.throws(() => reviewInput({ action: "approve", trialDays }));
  assert.equal(reviewInput({ action: "approve", trialDays: 14 }).trialDays, 14);
});

test("JSON reader bounds streamed input and API errors do not expose SQL/secrets", async () => {
  await assert.rejects(
    readJson(
      new Request("https://makth.test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "x".repeat(20_000) }),
      }),
    ),
    (error: ApiError) => error.status === 413,
  );
  assert.equal(
    await apiError(new ApiError(409, "conflict", "تعارض")).text(),
    JSON.stringify({ error: "تعارض", code: "conflict" }),
  );
});

function updateCookies(cookies: Map<string, string>, response: Response) {
  for (const value of response.headers.getSetCookie()) {
    const first = value.split(";")[0];
    const index = first.indexOf("=");
    cookies.set(first.slice(0, index), first.slice(index + 1));
  }
}
function totp(secret: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const character of secret.toUpperCase().replace(/=+$/, ""))
    bits += alphabet.indexOf(character).toString(2).padStart(5, "0");
  const bytes = Buffer.from(
    (bits.match(/.{8}/g) || []).map((byte) => parseInt(byte, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const hmac = createHmac("sha1", bytes).update(counter).digest();
  const offset = hmac[19] & 15;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(
    6,
    "0",
  );
}

test(
  "Makth email accounts, companies and admin MFA remain separate from the original application",
  { timeout: 90_000 },
  async (t) => {
    const db = await PGlite.create();
    const server = new PGLiteSocketServer({
      db,
      host: "127.0.0.1",
      port: 0,
      maxConnections: 10,
    });
    const originalFetch = globalThis.fetch;
    const mail: { to: string[]; text: string }[] = [];
    const envKeys = [
      "NODE_ENV",
      "VERCEL_ENV",
      "DATABASE_URL_APP",
      "BETTER_AUTH_URL",
      "BETTER_AUTH_SECRET",
      "AUTH_SECRET",
      "RESEND_API_KEY",
      "RESEND_FROM",
    ];
    const originalEnv = Object.fromEntries(
      envKeys.map((key) => [key, process.env[key]]),
    );
    let pool: import("pg").Pool | undefined;
    try {
      await db.exec(await readFile("db/schema.sql", "utf8"));
      const originalTables = (
        await db.query<{ tablename: string }>(
          "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
        )
      ).rows.map((row) => row.tablename);
      async function snapshotOriginal() {
        const snapshot: Record<string, unknown> = {};
        for (const table of originalTables) {
          const quoted = '"' + table.replaceAll('"', '""') + '"';
          snapshot[table] = (
            await db.query<{ rows: unknown }>(
              `SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) AS rows FROM ${quoted} t`,
            )
          ).rows[0].rows;
        }
        return snapshot;
      }
      // Seed the original application's independent session in this disposable database only.
      const originalUser = {
        id: "original-user",
        tenant_id: "unlinked-original-tenant",
        name: "Original User",
        active: true,
        session_v: 1,
        role: "tech",
      };
      await db.query(
        "INSERT INTO tenants(tenant_id,id,data) VALUES($1,$1,$2)",
        [
          "unlinked-original-tenant",
          JSON.stringify({
            id: "unlinked-original-tenant",
            tenant_id: "unlinked-original-tenant",
            name: "Original App",
            settings: { untouched: true },
          }),
        ],
      );
      await db.query("INSERT INTO users(tenant_id,id,data) VALUES($1,$2,$3)", [
        "unlinked-original-tenant",
        originalUser.id,
        JSON.stringify(originalUser),
      ]);
      await db.query(
        "INSERT INTO memberships(tenant_id,id,data) VALUES($1,$2,$3)",
        [
          "unlinked-original-tenant",
          "original-membership",
          JSON.stringify({
            id: "original-membership",
            tenant_id: "unlinked-original-tenant",
            user_id: originalUser.id,
            hotel_id: null,
            role: "tech",
          }),
        ],
      );
      const originalEmpty = await snapshotOriginal();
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
        await db.exec(await readFile(`db/migrations/${name}`, "utf8"));
      await server.start();
      Object.assign(process.env, {
        NODE_ENV: "test",
        VERCEL_ENV: "",
        DATABASE_URL_APP: `postgresql://postgres@${server.getServerConn()}/postgres`,
        BETTER_AUTH_URL: "http://localhost:3999",
        BETTER_AUTH_SECRET: "auth-test-only-secret".repeat(3),
        AUTH_SECRET: "pin-session-test-only-secret".repeat(3),
        RESEND_API_KEY: "re_test_only",
        RESEND_FROM: "Makth <test@makth.example>",
      });
      globalThis.fetch = async (input, init) => {
        if (String(input).startsWith("https://api.resend.com/")) {
          mail.push(JSON.parse(String(init?.body)));
          return Response.json({ id: "local-test-email" });
        }
        throw new Error("Unexpected external request in isolated core test");
      };
      const { getAuth } = await import("../src/saas/auth");
      const context = await import("../src/saas/context");
      const company = await import("../src/saas/company");
      const { acceptAdminInvite } = await import("../src/saas/admin-invite");
      const { getPool, query } = await import("../src/saas/db");
      const route = await import("../app/api/auth/[...all]/route");
      pool = getPool();
      const clientIps = new WeakMap<Map<string, string>, string>();
      let clientNumber = 0;
      async function call(
        path: string,
        body: object | null,
        cookies = new Map<string, string>(),
      ) {
        const headers = new Headers({
          origin: "http://localhost:3999",
          "content-type": "application/json",
        });
        if (!clientIps.has(cookies))
          clientIps.set(cookies, `192.0.2.${++clientNumber}`);
        headers.set("x-forwarded-for", clientIps.get(cookies)!);
        headers.set(
          "cookie",
          [...cookies].map(([key, value]) => `${key}=${value}`).join("; "),
        );
        const request = new Request(`http://localhost:3999/api/auth${path}`, {
          method: body ? "POST" : "GET",
          headers,
          body: body ? JSON.stringify(body) : undefined,
        });
        const response = body
          ? await route.POST(request)
          : await route.GET(request);
        updateCookies(cookies, response);
        return response;
      }
      async function account(email: string) {
        const password = "A-secure-local-test-password!";
        const cookies = new Map<string, string>();
        const signup = await call(
          "/sign-up/email",
          { name: "Test User", email, password },
          cookies,
        );
        assert.equal(signup.status, 200, await signup.text());
        const unverifiedLogin = await call(
          "/sign-in/email",
          { email, password },
          cookies,
        );
        assert.equal(unverifiedLogin.status, 403, await unverifiedLogin.text());
        const verification = mail
          .at(-1)!
          .text.match(
            /http:\/\/localhost:3999\/api\/auth\/verify-email[^\s]+/,
          )![0];
        const verified = await route.GET(new Request(verification));
        assert.ok(verified.status < 400, await verified.text());
        const login = await call(
          "/sign-in/email",
          { email, password },
          cookies,
        );
        assert.equal(login.status, 200, await login.text());
        return {
          cookies,
          password,
          request: () =>
            new Request("http://localhost:3999/api/company", {
              headers: {
                cookie: [...cookies]
                  .map(([key, value]) => `${key}=${value}`)
                  .join("; "),
              },
            }),
        };
      }
      await t.test(
        "mail delivery is required before signup and recovery",
        async () => {
          const configuredMailKey = process.env.RESEND_API_KEY;
          delete process.env.RESEND_API_KEY;
          try {
            const unconfiguredSignup = await call("/sign-up/email", {
              name: "No Mail",
              email: "no-mail@makth.example",
              password: "A-secure-local-test-password!",
            });
            assert.equal(unconfiguredSignup.status, 503);
            assert.equal(
              (
                await query("SELECT id FROM mk_auth_user WHERE email=$1", [
                  "no-mail@makth.example",
                ])
              ).length,
              0,
            );
            assert.equal(
              (
                await call("/request-password-reset", {
                  email: "no-mail@makth.example",
                })
              ).status,
              503,
            );
            assert.equal(
              (
                await call("/send-verification-email", {
                  email: "no-mail@makth.example",
                })
              ).status,
              503,
            );
            assert.equal(mail.length, 0);
          } finally {
            process.env.RESEND_API_KEY = configuredMailKey;
          }
        },
      );
      const first = await account("first@makth.example");
      const actor = (await context.getActor(first.request()))!;
      assert.equal(actor.companyId, null);
      assert.equal(actor.role, "owner");
      let created: Record<string, unknown>;
      let otherOwner: import("../src/saas/context").Actor;
      await t.test(
        "verified owners create only Makth records with one company and no legacy user",
        async () => {
          await query(
            'UPDATE mk_auth_user SET "emailVerified"=false WHERE id=$1',
            [actor.userId],
          );
          await assert.rejects(
            context.getActor(first.request()),
            (error: ApiError) => error.code === "email_verification_required",
          );
          await query(
            'UPDATE mk_auth_user SET "emailVerified"=true WHERE id=$1',
            [actor.userId],
          );
          created = await company.createCompany(actor, {
            name: "First Company",
            slug: "first-company",
          });
          const owner = await context.requireOwner(first.request());
          assert.equal(owner.companyId, created.id);
          assert.equal(owner.legacyUserId, null);
          assert.deepEqual(
            await query(
              "SELECT user_id,company_id,legacy_user_id,role FROM mk_memberships WHERE user_id=$1",
              [actor.userId],
            ),
            [
              {
                user_id: actor.userId,
                company_id: created.id,
                legacy_user_id: null,
                role: "owner",
              },
            ],
          );
          await assert.rejects(
            company.createCompany(owner, {
              name: "Second Attempt",
              slug: "second-attempt",
            }),
            (error: ApiError) => error.code === "company_exists",
          );
          await assert.rejects(
            company.createCompany(actor, {
              name: "Stale Account",
              slug: "stale-account",
            }),
            (error: ApiError) => error.code === "company_exists",
          );
          const second = await account("second@makth.example");
          const other = await company.createCompany(
            (await context.getActor(second.request()))!,
            { name: "Other Company", slug: "other-company" },
          );
          otherOwner = await context.requireOwner(second.request());
          assert.notEqual(other.id, created.id);
          assert.equal(
            (await company.companyOverview(owner)).company.id,
            created.id,
          );
          assert.equal(
            (
              await company.companyOverview(
                (await context.getActor(second.request()))!,
              )
            ).company.id,
            other.id,
          );
          assert.equal(
            (
              await query(
                "SELECT id FROM mk_companies WHERE owner_user_id=$1",
                [actor.userId],
              )
            ).length,
            1,
          );
          assert.equal(
            (
              await query(
                "SELECT id FROM mk_audit WHERE company_id=$1 AND action=$2",
                [created.id, "company.created"],
              )
            ).length,
            1,
          );
          assert.deepEqual(await snapshotOriginal(), originalEmpty);
        },
      );

      await t.test(
        "company profiles and support ignore caller-supplied tenant identities",
        async () => {
          const owner = await context.requireOwner(first.request());
          const inquiry = await import("../src/saas/inquiries");
          await company.updateCompanyProfile(owner, {
            companyId: otherOwner.companyId,
            contactName: "First contact",
            contactPhone: "+966500000000",
            city: "First city",
            activity: "Hotel",
          });
          const firstOverview = await company.companyOverview(owner),
            secondOverview = await company.companyOverview(otherOwner);
          assert.equal(firstOverview.company.contact_name, "First contact");
          assert.equal(secondOverview.company.contact_name, null);
          assert.equal(firstOverview.company.trial_days, 14);
          assert.equal(firstOverview.access.allowed, false);
          const item = await inquiry.createInquiry(
            {
              companyId: otherOwner.companyId,
              email: "fake@example.com",
              subject: "My company question",
              message: "Only my company can read this inquiry.",
            },
            owner,
            first.request(),
          );
          const own = await inquiry.listInquiries(
            new Request(
              "http://localhost:3999/api/company/inquiries?companyId=" +
                otherOwner.companyId,
            ),
            owner,
          );
          assert.equal(own.inquiries.length, 1);
          assert.equal(own.inquiries[0].id, item.id);
          assert.equal(own.inquiries[0].email, owner.email);
          assert.equal(Object.hasOwn(own.inquiries[0], "internal_note"), false);
          const other = await inquiry.listInquiries(
            new Request(
              "http://localhost:3999/api/company/inquiries?companyId=" +
                owner.companyId,
            ),
            otherOwner,
          );
          assert.equal(other.total, 0);
          await assert.rejects(
            company.reviewCompany(owner, otherOwner.companyId!, {
              action: "approve",
            }),
            (e: ApiError) => e.status === 403,
          );
          for (const path of [
            "overview",
            "customers",
            "ledger",
            "reports",
            "inquiries",
            "companies/" + otherOwner.companyId,
          ]) {
            const route = path.startsWith("companies/")
              ? await import("../app/api/platform/companies/[id]/route")
              : await import(`../app/api/platform/${path}/route`);
            const req = new Request(
              "http://localhost:3999/api/platform/" + path,
              {
                headers: {
                  cookie: [...first.cookies]
                    .map(([k, v]) => k + "=" + v)
                    .join("; "),
                },
              },
            );
            const response = await route.GET(req, {
              params: Promise.resolve({ id: otherOwner.companyId }),
            });
            assert.equal(response.status, 403, path);
          }
        },
      );

      const originalBody = `${originalUser.tenant_id}.${originalUser.id}.1.${Date.now() + 86_400_000}`;
      const originalToken =
        originalBody +
        "." +
        createHmac("sha256", process.env.AUTH_SECRET!)
          .update("session\u0000" + originalBody)
          .digest("base64url");
      const originalCookies = new Map([["sora_s", originalToken]]);
      const originalRequest = () =>
        new Request("http://localhost:3999/api/company", {
          headers: { cookie: `sora_s=${originalToken}` },
        });
      const originalWithFixture = await snapshotOriginal();
      await t.test(
        "a valid original PIN cookie never authenticates a platform account",
        async () => {
          assert.equal(await context.getActor(originalRequest()), null);
          await assert.rejects(
            context.requireOwner(originalRequest()),
            (error: ApiError) => error.code === "unauthenticated",
          );
          await assert.rejects(
            context.requirePlatformAdmin(originalRequest()),
            (error: ApiError) => error.code === "unauthenticated",
          );
          first.cookies.set("sora_s", originalToken);
          assert.equal(
            (await context.requireOwner(first.request())).userId,
            actor.userId,
          );
        },
      );

      const admin = await account("admin@makth.example");
      let factor: { totpURI: string; backupCodes: string[] };
      let secret: string;
      await t.test(
        "admin invitations clear earlier MFA proof and require this session to verify again",
        async () => {
          const enabled = await call(
            "/two-factor/enable",
            { password: admin.password },
            admin.cookies,
          );
          assert.equal(enabled.status, 200, await enabled.clone().text());
          factor = await enabled.json();
          secret = new URL(factor.totpURI).searchParams.get("secret")!;
          assert.equal(
            (
              await call(
                "/two-factor/verify-totp",
                { code: totp(secret) },
                admin.cookies,
              )
            ).status,
            200,
          );
          const adminActor = (await context.getActor(admin.request()))!;
          assert.ok(
            (
              await query<{ mfa_verified_at: Date }>(
                'SELECT mfa_verified_at FROM mk_auth_session WHERE "userId"=$1',
                [adminActor.userId],
              )
            ).some((row) => row.mfa_verified_at),
          );
          const inviteToken = randomBytes(32).toString("base64url");
          await query(
            "INSERT INTO mk_admin_invites(id,email,token_hash,expires_at) VALUES('core-admin-invite',$1,$2,now()+interval '1 hour')",
            [
              "ADMIN@makth.example",
              createHash("sha256").update(inviteToken).digest("hex"),
            ],
          );
          await assert.rejects(
            acceptAdminInvite(actor, inviteToken),
            (error: ApiError) => error.code === "invalid_invite",
          );
          assert.deepEqual(await acceptAdminInvite(adminActor, inviteToken), {
            ok: true,
            mfaRequired: true,
          });
          await assert.rejects(
            acceptAdminInvite(adminActor, inviteToken),
            (error: ApiError) => error.code === "invalid_invite",
          );
          assert.equal(
            (await context.getActor(admin.request()))?.role,
            "platform_admin",
          );
          assert.ok(
            (
              await query<{ mfa_verified_at: Date | null }>(
                'SELECT mfa_verified_at FROM mk_auth_session WHERE "userId"=$1',
                [adminActor.userId],
              )
            ).every((row) => row.mfa_verified_at === null),
          );
          await assert.rejects(
            context.requirePlatformAdmin(admin.request()),
            (error: ApiError) => error.code === "mfa_required",
          );
          const badCode = String(
            (Number(totp(secret)) + 1) % 1_000_000,
          ).padStart(6, "0");
          assert.ok(
            (
              await call(
                "/two-factor/verify-totp",
                { code: badCode },
                admin.cookies,
              )
            ).status >= 400,
          );
          await assert.rejects(
            context.requirePlatformAdmin(admin.request()),
            (error: ApiError) => error.code === "mfa_required",
          );
          assert.equal(
            (
              await call(
                "/two-factor/verify-totp",
                { code: totp(secret) },
                admin.cookies,
              )
            ).status,
            200,
          );
          assert.equal(
            (await context.requirePlatformAdmin(admin.request())).role,
            "platform_admin",
          );
        },
      );

      await t.test(
        "admin files, customer search, financial dates and reports use real scoped ledgers",
        async () => {
          const actor = await context.requirePlatformAdmin(admin.request());
          const dashboard = await import("../src/saas/admin");
          const inquiry = await import("../src/saas/inquiries");
          const firstId = String(created.id),
            secondId = otherOwner.companyId!;
          await company.reviewCompany(actor, firstId, {
            action: "approve",
            trialDays: 14,
            note: "Approved for onboarding",
          });
          assert.equal(
            (
              await company.companyOverview(
                await context.requireOwner(first.request()),
              )
            ).access.allowed,
            false,
          );
          const before = await dashboard.companyDetails(firstId);
          assert.equal(before.subscriptions.length, 0);
          assert.equal(before.company.trial_locked, false);
          for (const [index, id] of [firstId, secondId].entries()) {
            await query(
              `INSERT INTO mk_billing_orders(id,company_id,plan_id,state,trial_days,consent_version,consented_by,consented_at,valid_until)
          VALUES($1,$2,'quarterly-v1','completed',14,'test',$3,now(),now()+interval '1 day')`,
              [
                "admin-order-" + index,
                id,
                index ? otherOwner.userId : created.owner_user_id,
              ],
            );
            await query(
              `INSERT INTO mk_subscriptions(id,company_id,plan_id,order_id,provider_subscription_id,provider_customer_id,provider_status,trial_start,trial_end)
          VALUES($1,$2,'quarterly-v1',$3,$4,$5,'TRIALING',now(),now()+interval '14 days')`,
              [
                "admin-sub-" + index,
                id,
                "admin-order-" + index,
                "provider-sub-" + index,
                "provider-customer-" + index,
              ],
            );
            await query(
              `INSERT INTO mk_invoices(id,company_id,subscription_id,provider_invoice_id,amount_halalas,paid_halalas,currency,status,period_start,period_end,granted_at)
          VALUES($1,$2,$3,$4,$5,$6,'SAR',$7,now(),now()+interval '3 months',$8)`,
              [
                "admin-invoice-" + index,
                id,
                "admin-sub-" + index,
                "provider-invoice-" + index,
                index ? 20000 : 10000,
                index ? 5000 : 10000,
                index ? "PENDING" : "COMPLETED",
                index ? null : new Date(),
              ],
            );
          }
          await assert.rejects(
            company.reviewCompany(actor, firstId, {
              action: "approve",
              trialDays: 7,
            }),
            (e: ApiError) => e.code === "trial_already_configured",
          );
          const detail = await dashboard.companyDetails(firstId);
          assert.equal(detail.subscriptions.length, 1);
          assert.ok(detail.subscriptions[0].trial_start);
          assert.ok(detail.subscriptions[0].trial_end);
          assert.equal(detail.company.trial_locked, true);
          assert.equal(detail.invoices.length, 1);
          const search = await company.listCompanies(
            new Request(
              "http://localhost:3999/api/platform/companies?q=First&limit=1",
            ),
          );
          assert.equal(search.total, 1);
          assert.equal(search.companies.length, 1);
          assert.equal(search.companies[0].id, firstId);
          const customers = await dashboard.listCustomers(
            new Request("http://localhost:3999/api/platform/customers"),
          );
          assert.ok(
            customers.customers.every(
              (u: any) => u.email !== "admin@makth.example",
            ),
          );
          assert.ok(
            customers.customers.every(
              (u: any) =>
                !Object.hasOwn(u, "password") && !Object.hasOwn(u, "token"),
            ),
          );
          const report = await dashboard.platformReports(
            new Request("http://localhost:3999/api/platform/reports"),
          );
          assert.equal(Number(report.totals.confirmed_paid_halalas), 10000);
          assert.equal(Number(report.totals.outstanding_halalas), 15000);
          assert.equal(report.totals.invoices, 2);
          const scoped = await dashboard.platformReports(
            new Request(
              "http://localhost:3999/api/platform/reports?companyId=" + firstId,
            ),
          );
          assert.equal(scoped.companies.length, 1);
          assert.equal(scoped.totals.invoices, 1);
          assert.equal(Number(scoped.totals.confirmed_paid_halalas), 10000);
          const ledger = await dashboard.listLedger(
            new Request(
              "http://localhost:3999/api/platform/ledger?kind=invoices&companyId=" +
                secondId,
            ),
          );
          assert.equal(ledger.total, 1);
          assert.equal(ledger.rows[0].company_id, secondId);
          const item = (
            await inquiry.listInquiries(
              new Request("http://localhost:3999/api/platform/inquiries"),
              actor,
            )
          ).inquiries[0];
          await inquiry.updateInquiry(actor, String(item.id), {
            status: "resolved",
            response: "Reply visible to this company.",
            internalNote: "Private administrative note",
          });
          const ownerView = await inquiry.listInquiries(
            new Request("http://localhost:3999/api/company/inquiries"),
            await context.requireOwner(first.request()),
          );
          assert.equal(
            ownerView.inquiries[0].response,
            "Reply visible to this company.",
          );
          assert.equal(
            Object.hasOwn(ownerView.inquiries[0], "internal_note"),
            false,
          );
          assert.throws(() =>
            dashboard.reportPeriod(
              new Request(
                "http://localhost:3999/api/platform/reports?from=2026-02-30",
              ),
            ),
          );
          assert.throws(() =>
            dashboard.pageFilters(
              new Request(
                "http://localhost:3999/api/platform/companies?offset=0.5",
              ),
            ),
          );
          const csv = dashboard.reportCsv({
            ...scoped,
            companies: [
              {
                name: "=1+1",
                status: "approved",
                invoices: 1,
                confirmed_paid_halalas: 10000,
                outstanding_halalas: 0,
              },
            ],
          });
          assert.ok(csv.includes('"\'=1+1"'));
          const service = await import("../src/billing/service");
          const approvedPrices = await query(
            "SELECT months,price_halalas FROM mk_plans WHERE id=ANY($1::text[]) ORDER BY months",
            [["quarterly-v1", "half-yearly-v1", "yearly-v1"]],
          );
          assert.deepEqual(
            approvedPrices.map((p) => p.price_halalas),
            [90000, 150000, 300000],
          );
          const draftInput = {
            planKey: "test-draft",
            name: "Draft with unset limits",
            months: 3,
            priceHalalas: 90000,
            vatExempt: false,
            enabled: false,
            limits: {},
          };
          const draft = await service.savePlan(draftInput, actor.userId);
          assert.equal(draft.enabled, false);
          assert.deepEqual(draft.limits, {});
          await assert.rejects(
            service.savePlan({ ...draftInput, enabled: true }, actor.userId),
            (e: ApiError) => e.code === "INVALID_PLAN_LIMITS",
          );
          const { platformAudit } = await import("../src/billing/admin");
          await query(
            `INSERT INTO mk_audit(id,company_id,actor_id,action,created_at) SELECT 'same-clock-'||lpad(n::text,3,'0'),$1,$2,'test.same_clock',now()+interval '1 day' FROM generate_series(1,201) n`,
            [firstId, actor.userId],
          );
          const pageOne = await platformAudit(firstId),
            pageTwo = await platformAudit(
              firstId,
              String(pageOne.nextBefore),
              pageOne.nextBeforeId,
            );
          const eventIds = [...pageOne.events, ...pageTwo.events]
            .filter((e) => e.action === "test.same_clock")
            .map((e) => e.id);
          assert.equal(eventIds.length, 201);
          assert.equal(new Set(eventIds).size, 201);
          const publicRequest = new Request(
            "http://localhost:3999/api/public/inquiries",
            { headers: { "x-forwarded-for": "198.51.100.9" } },
          );
          const publicBody = {
            companyId: firstId,
            userId: actor.userId,
            name: "Public example",
            email: "public@example.com",
            subject: "Public sales question",
            message: "An inquiry before creating any account.",
          };
          const lead = await inquiry.createInquiry(
            publicBody,
            null,
            publicRequest,
          );
          const [stored] = await query(
            "SELECT company_id,user_id,kind FROM mk_inquiries WHERE id=$1",
            [lead.id],
          );
          assert.deepEqual(stored, {
            company_id: null,
            user_id: null,
            kind: "sales",
          });
          for (let i = 0; i < 4; i++)
            await inquiry.createInquiry(publicBody, null, publicRequest);
          await assert.rejects(
            inquiry.createInquiry(publicBody, null, publicRequest),
            (e: ApiError) => e.status === 429,
          );
          const third = await account("concurrent@makth.example"),
            thirdActor = await context.requireOwner(third.request());
          const concurrent = await Promise.allSettled([
            company.createCompany(thirdActor, {
              name: "Concurrent A",
              slug: "concurrent-a",
            }),
            company.createCompany(thirdActor, {
              name: "Concurrent B",
              slug: "concurrent-b",
            }),
          ]);
          assert.equal(
            concurrent.filter((r) => r.status === "fulfilled").length,
            1,
          );
          assert.equal(
            (
              await query(
                "SELECT id FROM mk_companies WHERE owner_user_id=$1",
                [thirdActor.userId],
              )
            ).length,
            1,
          );
        },
      );
      await (
        await import("./settings-checks")
      ).settingsChecks(t, admin, first, account, call);
      await t.test(
        "new and trusted-device sessions still need their own admin MFA proof",
        async () => {
          const fresh = new Map(originalCookies);
          const login = await call(
            "/sign-in/email",
            { email: "admin@makth.example", password: admin.password },
            fresh,
          );
          assert.equal(login.status, 200, await login.clone().text());
          assert.equal((await login.json()).twoFactorRedirect, true);
          const request = () =>
            new Request("http://localhost:3999/api/company", {
              headers: {
                cookie: [...fresh]
                  .map(([key, value]) => `${key}=${value}`)
                  .join("; "),
              },
            });
          assert.equal(await context.getActor(request()), null);
          const verified = await call(
            "/two-factor/verify-totp",
            { code: totp(secret), trustDevice: true },
            fresh,
          );
          assert.equal(verified.status, 200, await verified.clone().text());
          assert.equal(
            (await context.requirePlatformAdmin(request())).role,
            "platform_admin",
          );
          assert.equal((await call("/sign-out", {}, fresh)).status, 200);
          const trusted = await call(
            "/sign-in/email",
            { email: "admin@makth.example", password: admin.password },
            fresh,
          );
          assert.equal(trusted.status, 200, await trusted.clone().text());
          assert.ok((await trusted.json()).token);
          assert.equal(
            (await context.getActor(request()))?.role,
            "platform_admin",
          );
          await assert.rejects(
            context.requirePlatformAdmin(request()),
            (error: ApiError) => error.code === "mfa_required",
          );
          const backup = await call(
            "/two-factor/verify-backup-code",
            { code: factor.backupCodes[0] },
            fresh,
          );
          assert.equal(backup.status, 200, await backup.clone().text());
          assert.equal(
            (await context.requirePlatformAdmin(request())).role,
            "platform_admin",
          );
          assert.equal(
            (await context.requirePlatformAdmin(admin.request())).role,
            "platform_admin",
          );
        },
      );
      await t.test(
        "platform logout clears the operating cookie and preserves unlinked legacy records",
        async () => {
          const logout = await call("/sign-out", {}, first.cookies);
          assert.equal(logout.status, 200, await logout.clone().text());
          assert.ok(
            logout.headers
              .getSetCookie()
              .some((cookie) => cookie.startsWith("sora_s=;")),
          );
          assert.equal(first.cookies.get("sora_s"), "");
          assert.equal(await context.getActor(first.request()), null);
          assert.equal(await context.getActor(originalRequest()), null);
          assert.deepEqual(await snapshotOriginal(), originalWithFixture);
          assert.equal(
            await getAuth().api.getSession({ headers: new Headers() }),
            null,
          );
        },
      );
    } finally {
      globalThis.fetch = originalFetch;
      if (pool) await pool.end();
      await server.stop();
      await db.close();
      for (const key of envKeys) {
        if (originalEnv[key] === undefined) delete process.env[key];
        else process.env[key] = originalEnv[key];
      }
    }
  },
);
