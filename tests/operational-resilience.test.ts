import test from "node:test";
import assert from "node:assert/strict";
import {
  losesOperationalAccess,
  preserveQueuedWork,
} from "../src/operations/client-resilience";

test("permission refusal and stale versions do not log out or indefinitely pause the queue", () => {
  for (const e of [
    { status: 403, code: "err.forbidden" },
    { status: 403, code: "OWNER_PROTECTED" },
    { status: 409, code: "err.conflict" },
    { status: 428 },
  ]) {
    assert.equal(losesOperationalAccess(e), false);
    assert.equal(preserveQueuedWork(e), false);
  }
});
test("network, throttling and temporary server failures retain queued reports and actions", () => {
  for (const e of [
    {},
    { status: 408 },
    { status: 425 },
    { status: 429 },
    { status: 500 },
    { status: 502 },
    { status: 503 },
    { status: 504 },
  ]) {
    assert.equal(losesOperationalAccess(e), false);
    assert.equal(preserveQueuedWork(e), true);
  }
});
test("expiry, suspension and a changed account clear the screen while keeping pending work", () => {
  for (const e of [
    { status: 401 },
    { status: 402 },
    { status: 403, code: "COMPANY_BLOCKED" },
    { status: 403, code: "PLAN_INCOMPLETE" },
    { status: 403, code: "COMPANY_MODULE_DISABLED" },
    { status: 409, code: "ACTOR_CHANGED" },
  ]) {
    assert.equal(losesOperationalAccess(e), true);
    assert.equal(preserveQueuedWork(e), true);
  }
});
