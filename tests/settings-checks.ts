import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { createHmac } from "node:crypto";
import { query } from "../src/saas/db";
import {
  requirePlatformAdmin,
  requireOwner,
  type Actor,
} from "../src/saas/context";
import { ApiError } from "../src/saas/http";
import { DEFAULT_SETTINGS } from "../src/settings/schema";
import {
  adminSettings,
  getSecrets,
  getSettings,
  openSecret,
  publicConfiguration,
  saveSettings,
  sealSecret,
  settingsRecord,
  validateSettingsPatch,
} from "../src/saas/settings";
type Account = { request: () => Request };
export async function settingsChecks(
  t: TestContext,
  admin: Account,
  owner: Account,
  signup: (email: string) => Promise<Account>,
  authCall: (path: string, body: object | null) => Promise<Response>,
) {
  const actor = await requirePlatformAdmin(admin.request()),
    ownerActor = await requireOwner(owner.request());
  const original = await settingsRecord(),
    oldFetch = globalThis.fetch;
  const oldSecretRows = await query<any>(
    "SELECT * FROM mk_integration_secrets",
  );
  const patch = async (config: object = {}, secrets: object = {}) =>
    saveSettings(actor, {
      version: (await settingsRecord()).version,
      config,
      secrets,
    });
  try {
    await t.test(
      "settings API needs an admin with MFA, same origin, and current version",
      async () => {
        const route = await import("../app/api/platform/settings/route");
        const request = (
          account: Account,
          body?: object,
          origin = "http://localhost:3999",
        ) =>
          new Request("http://localhost:3999/api/platform/settings", {
            method: body ? "PATCH" : "GET",
            headers: {
              ...Object.fromEntries(account.request().headers),
              origin,
              "content-type": "application/json",
            },
            body: body ? JSON.stringify(body) : undefined,
          });
        assert.equal((await route.GET(request(owner))).status, 403);
        assert.equal(
          (
            await route.PATCH(
              request(owner, {
                version: original.version,
                config: { defaultTrialDays: 7 },
              }),
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await route.PATCH(
              request(
                admin,
                { version: original.version, config: {} },
                "https://evil.example",
              ),
            )
          ).status,
          403,
        );
        const saved = await route.PATCH(
          request(admin, {
            version: original.version,
            config: { defaultTrialDays: 7 },
          }),
        );
        assert.equal(saved.status, 200, await saved.clone().text());
        assert.equal(
          (
            await route.PATCH(
              request(admin, {
                version: original.version,
                config: { defaultTrialDays: 30 },
              }),
            )
          ).status,
          409,
        );
        for (const config of [
          { defaultTrialDays: 91 },
          { registrationEnabled: "false" },
          { reportTimeZone: "invalid" },
          { reminderDays: [3, 3] },
          { emailFrom: "bad\nmail" },
          { unknown: 1 },
        ])
          assert.throws(() => validateSettingsPatch(DEFAULT_SETTINGS, config));
        await assert.rejects(
          saveSettings(ownerActor, { version: 1, config: {} }),
          (e: ApiError) => e.status === 403,
        );
      },
    );
    await t.test(
      "trial defaults are snapshots; closing signup is enforced by auth and company APIs",
      async () => {
        const originalDays = (
          await query<any>("SELECT trial_days FROM mk_companies WHERE id=$1", [
            ownerActor.companyId,
          ])
        )[0].trial_days;
        const newAccount = await signup("settings-company@makth.example");
        const newActor = await requireOwner(newAccount.request());
        const { createCompany } = await import("../src/saas/company");
        await patch({ registrationEnabled: false });
        assert.equal(
          (
            await authCall("/sign-up/email", {
              name: "Blocked Signup",
              email: "blocked-settings@makth.example",
              password: "A-secure-local-test-password!",
            })
          ).status,
          403,
        );
        const { getAuth } = await import("../src/saas/auth");
        await assert.rejects(
          getAuth().api.signUpEmail({
            body: {
              name: "Blocked server signup",
              email: "server-blocked@makth.example",
              password: "A-secure-local-test-password!",
            },
          }),
        );
        await assert.rejects(
          createCompany(newActor, {
            name: "New settings company",
            slug: "settings-company",
          }),
          (e: ApiError) => e.code === "REGISTRATION_CLOSED",
        );
        const { inviteAdmin } = await import("../src/saas/admin-access");
        await inviteAdmin(actor, { email: "invited-settings@makth.example" });
        await signup("invited-settings@makth.example"); // valid pending invite can register while company signup is closed.
        await patch({ registrationEnabled: true });
        const created = await createCompany(newActor, {
          name: "New settings company",
          slug: "settings-company",
        });
        assert.equal(created.trial_days, 7);
        assert.equal(
          (
            await query<any>(
              "SELECT trial_days FROM mk_companies WHERE id=$1",
              [ownerActor.companyId],
            )
          )[0].trial_days,
          originalDays,
        );
        assert.equal((await publicConfiguration()).trialDays, 7);
      },
    );
    await t.test(
      "public contact and owner support honor saved gates and hourly limit",
      async () => {
        const { createInquiry } = await import("../src/saas/inquiries");
        const body = {
          name: "Settings Test",
          email: "settings@example.com",
          subject: "Settings effect",
          message: "Testing a saved support setting.",
        };
        const request = new Request(
          "http://localhost:3999/api/public/inquiries",
          { headers: { "x-forwarded-for": "192.0.2.244" } },
        );
        await patch({ contactEnabled: false, companyInquiriesEnabled: false });
        await assert.rejects(
          createInquiry(body, null, request),
          (e: ApiError) => e.code === "INQUIRIES_CLOSED",
        );
        await assert.rejects(
          createInquiry(body, ownerActor, request),
          (e: ApiError) => e.code === "INQUIRIES_CLOSED",
        );
        await patch({
          contactEnabled: true,
          companyInquiriesEnabled: true,
          inquiryHourlyLimit: 1,
        });
        assert.ok((await createInquiry(body, null, request)).id);
        await assert.rejects(
          createInquiry(body, null, request),
          (e: ApiError) => e.status === 429,
        );
      },
    );
    await t.test(
      "integration secrets encrypt with random authenticated IV; APIs and audits never return plaintext",
      async () => {
        const value = "settings-secret-do-not-expose-7890";
        const sealed = sealSecret("RESEND_API_KEY", value);
        assert.notEqual(sealed, sealSecret("RESEND_API_KEY", value));
        assert.equal(openSecret("RESEND_API_KEY", sealed), value);
        assert.throws(() => openSecret("STREAM_API_KEY", sealed));
        assert.throws(() =>
          openSecret("RESEND_API_KEY", sealed.slice(0, -4) + "abcd"),
        );
        await patch(
          {
            platformName: "مكث الاختبار",
            emailFrom: "Makth <configured@makth.example>",
            emailReplyTo: "reply@makth.example",
            streamBranchId: "20000000-0000-4000-8000-000000000001",
          },
          {
            RESEND_API_KEY: { value },
            STREAM_API_KEY: { value: "stored-api-key-1234" },
            STREAM_API_SECRET: { value: "stored-api-secret-5678" },
            STREAM_WEBHOOK_SECRET: { value: "stored-webhook-secret-9012" },
          },
        );
        assert.equal((await getSecrets()).RESEND_API_KEY, value);
        const database = JSON.stringify(
          await query("SELECT * FROM mk_integration_secrets"),
        );
        assert.ok(!database.includes(value));
        const masked = await adminSettings(actor);
        assert.equal(masked.secrets.RESEND_API_KEY.lastFour, "7890");
        assert.ok(!JSON.stringify(masked).includes(value));
        const publicData = JSON.stringify(await publicConfiguration());
        assert.ok(
          !publicData.includes(value) &&
            !publicData.includes("emailFrom") &&
            !publicData.includes("streamBranchId"),
        );
        const audit = JSON.stringify(
          await query(
            "SELECT * FROM mk_audit WHERE action='platform.settings.updated'",
          ),
        );
        assert.ok(!audit.includes(value));
        await patch({}, { RESEND_API_KEY: { value: "" } });
        assert.equal((await getSecrets()).RESEND_API_KEY, value);
        await patch({}, { RESEND_API_KEY: { clear: true } });
        assert.equal((await getSecrets()).RESEND_API_KEY, null); // existing environment value must NOT revive it.
        assert.equal(
          (await publicConfiguration()).registrationAvailable,
          false,
        );
        await patch({}, { RESEND_API_KEY: { value } });
      },
    );
    await t.test(
      "saved mail sender, reply-to, StreamPay credentials/branch and webhook signature are consumed",
      async () => {
        const { sendPlatformEmail } = await import("../src/saas/mail");
        const { StreamPay } = await import("../src/billing/provider");
        const { createCheckout } = await import("../src/billing/service");
        const deliveries: any[] = [];
        globalThis.fetch = async (input, init) => {
          assert.ok(String(input).startsWith("https://api.resend.com/"));
          deliveries.push(JSON.parse(String(init?.body)));
          return Response.json({ id: "settings-mail" });
        };
        await sendPlatformEmail(actor.email!, "مكث", "رسالة مكث");
        assert.equal(deliveries[0].from, "Makth <configured@makth.example>");
        assert.equal(deliveries[0].reply_to, "reply@makth.example");
        assert.equal(deliveries[0].subject, "مكث الاختبار");
        const { inviteAdmin, adminAccess, testIntegration } =
          await import("../src/saas/admin-access");
        await inviteAdmin(actor, { email: "new-admin-settings@makth.example" });
        const invitation = (await adminAccess(actor)).invites.find(
          (i: any) => i.email === "new-admin-settings@makth.example",
        ) as any;
        assert.ok(invitation);
        assert.ok(!("token" in invitation) && !("token_hash" in invitation));
        await inviteAdmin(actor, { action: "revoke", id: invitation.id });
        assert.ok(
          (
            (await adminAccess(actor)).invites.find(
              (i: any) => i.id === invitation.id,
            ) as any
          ).revoked_at,
        );
        await testIntegration(actor, "email");
        assert.equal(deliveries.at(-1).to, actor.email);
        let calls = 0;
        const provider = new StreamPay(async (url, init) => {
          calls++;
          assert.ok(
            String(url).startsWith(
              "https://stream-app-service.streampay.sa/api/v2/",
            ),
          );
          assert.equal(
            (init.headers as any)["x-api-key"],
            Buffer.from("stored-api-key-1234:stored-api-secret-5678").toString(
              "base64",
            ),
          );
          assert.equal(
            (init.headers as any)["x-branch-id"],
            "20000000-0000-4000-8000-000000000001",
          );
          return Response.json({ id: "ok" });
        });
        await patch({ checkoutEnabled: false });
        await assert.rejects(
          createCheckout(
            ownerActor.companyId!,
            ownerActor.userId,
            ownerActor.email!,
            {},
          ),
          (e: ApiError) => e.code === "CHECKOUT_DISABLED",
        );
        await provider.cancel("30000000-0000-4000-8000-000000000001");
        assert.equal(calls, 1);
        const webhook = await import("../app/api/webhooks/streampay/route");
        const raw =
            '{ "event_type":"SUBSCRIPTION_UPDATED", "entity_id":"30000000-0000-4000-8000-000000000001" }',
          ts = Math.floor(Date.now() / 1000);
        const signed = (secret: string) =>
          new Request("http://localhost:3999/api/webhooks/streampay", {
            method: "POST",
            headers: {
              "x-webhook-signature": `t=${ts},v1=${createHmac("sha256", secret)
                .update(ts + "." + raw)
                .digest("hex")}`,
            },
            body: raw,
          });
        assert.equal((await webhook.POST(signed("wrong-secret"))).status, 401);
        assert.equal(
          (await webhook.POST(signed("stored-webhook-secret-9012"))).status,
          202,
        );
        assert.equal(
          (
            await (
              await webhook.POST(signed("stored-webhook-secret-9012"))
            ).json()
          ).duplicate,
          true,
        );
        globalThis.fetch = oldFetch;
      },
    );
    await t.test(
      "reminder thresholds/gate and Riyadh report date boundaries change actual SQL results",
      async () => {
        const { queueReminders, sendNotices } =
          await import("../src/billing/notices");
        const { platformReports } = await import("../src/saas/admin");
        const [sub] = await query<any>(
          "SELECT id,trial_end FROM mk_subscriptions WHERE company_id=$1 LIMIT 1",
          [ownerActor.companyId],
        );
        assert.ok(sub);
        const count = async () =>
          Number(
            (
              await query<any>(
                "SELECT count(*)::int AS n FROM mk_billing_notices",
              )
            )[0].n,
          );
        await patch({ billingNoticesEnabled: false, reminderDays: [2] });
        const before = await count();
        await queueReminders();
        assert.equal(await count(), before);
        assert.equal((await sendNotices()).configuration, "notices_disabled");
        await patch({ billingNoticesEnabled: true });
        await queueReminders();
        assert.ok((await count()) > before);
        assert.equal((await sendNotices()).sent, 0); // the two-day thresholds are not due yet.
        await query(
          "UPDATE mk_subscriptions SET trial_end=now()+interval '2 days'-interval '1 minute' WHERE id=$1",
          [sub.id],
        );
        await queueReminders();
        assert.ok((await sendNotices()).sent >= 1);
        await query("UPDATE mk_subscriptions SET trial_end=$2 WHERE id=$1", [
          sub.id,
          sub.trial_end,
        ]);
        const notices = await query<any>(
          "SELECT notice_key FROM mk_billing_notices WHERE company_id=$1",
          [ownerActor.companyId],
        );
        assert.ok(notices.some((n) => n.notice_key.endsWith(":2")));
        // Test-only date straddles the Riyadh local midnight; no provider totals are modified.
        const [invoice] = await query<any>(
          "SELECT id,created_at FROM mk_invoices WHERE company_id=$1 LIMIT 1",
          [ownerActor.companyId],
        );
        await query(
          "UPDATE mk_invoices SET created_at='2026-01-01T22:00:00Z' WHERE id=$1",
          [invoice.id],
        );
        const request = new Request(
          "http://localhost:3999/api/platform/reports?from=2026-01-02&to=2026-01-02&companyId=" +
            ownerActor.companyId,
        );
        await patch({ reportTimeZone: "UTC", reportRangeDays: 7 });
        assert.equal((await platformReports(request)).totals.invoices, 0);
        await patch({ reportTimeZone: "Asia/Riyadh" });
        const report = await platformReports(request);
        assert.equal(report.totals.invoices, 1);
        assert.equal(report.daily[0].day, "2026-01-02");
        assert.equal(report.period.timezone, "Asia/Riyadh");
        const defaults = (
          await platformReports(
            new Request("http://localhost:3999/api/platform/reports"),
          )
        ).period;
        assert.equal(
          (Date.parse(defaults.to) - Date.parse(defaults.from)) / 86400000,
          6,
        );
        await query("UPDATE mk_invoices SET created_at=$2 WHERE id=$1", [
          invoice.id,
          invoice.created_at,
        ]);
      },
    );
  } finally {
    globalThis.fetch = oldFetch;
    await patch(original.config);
    await query("DELETE FROM mk_integration_secrets");
    for (const row of oldSecretRows)
      await query(
        "INSERT INTO mk_integration_secrets(key,ciphertext,last_four,updated_by,updated_at) VALUES($1,$2,$3,$4,$5)",
        [
          row.key,
          row.ciphertext,
          row.last_four,
          row.updated_by,
          row.updated_at,
        ],
      );
  }
}
