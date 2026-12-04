import test from "node:test";
import assert from "node:assert/strict";
import { adminPreviewApi } from "../src/ui/admin-preview-data";
test("public admin preview rejects every mutation and does not contact a real API", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw Error("No network is permitted in fixture preview");
  };
  try {
    for (const path of [
      "/api/platform/companies/demo-company-1",
      "/api/platform/plans",
      "/api/platform/inquiries/demo-inquiry-1",
      "/api/auth/sign-in/email",
      "/api/platform/settings",
      "/api/platform/access",
      "/api/platform/settings/test",
    ]) {
      await assert.rejects(adminPreviewApi(path, { action: "approve" }));
      await assert.rejects(adminPreviewApi(path, undefined, "DELETE"));
    }
    const before = await adminPreviewApi(
      "/api/platform/companies?status=pending",
    );
    assert.equal(before.total, 1);
    assert.equal(
      (await adminPreviewApi("/api/platform/overview")).summary.companies,
      3,
    );
    const plans = (await adminPreviewApi("/api/platform/plans")).plans;
    assert.deepEqual(
      plans.map((p) => p.price_halalas),
      [90000, 150000, 300000],
    );
    assert.ok(
      plans.every((p) => !p.enabled && Object.keys(p.limits).length === 0),
    );
    assert.equal(
      (await adminPreviewApi("/api/platform/reports")).totals
        .confirmed_paid_halalas,
      300000,
    );
    assert.equal(calls, 0);
    const settings = await adminPreviewApi("/api/platform/settings");
    assert.equal(settings.config.defaultTrialDays, 14);
    assert.equal(settings.actor.email, "admin@example.com");
    assert.ok(Object.values(settings.secrets).every((s: any) => !s.configured));
    assert.equal(
      (await adminPreviewApi("/api/platform/access")).admins.length,
      1,
    );
  } finally {
    globalThis.fetch = original;
  }
});
