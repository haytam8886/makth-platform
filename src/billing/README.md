# StreamPay integration contract

**Scope:** the owner approved server integration on 2026-12-04 while preserving the maintenance screens and workflow. Confirmed trial/paid periods and company approval now gate operational reads/writes, uploads, files, export and integrations. Database triggers enforce resource quotas. A verified owner provisions and enters the company's empty operational tenant through `POST /api/company/launch`; staff PINs are scoped to the selected company. Billing remains available after expiry or suspension. See [the application boundary](../../docs/APPLICATION_SCOPE.md) and [operational binding](../../docs/OPERATIONAL_BINDING.md).

Implemented against the official API reference reviewed on 2026-12-03:

- [Complete API reference](https://docs.streampay.sa/llms-full.txt)
- [Webhook signatures, logical IDs and event ordering](https://docs.streampay.sa/raw/webhooks/)
- [Trials and saved cards](https://streampay.sa/en/help-center/articles/how-recurring-billing-and-saved-cards-work)
- [Cancellation behavior](https://streampay.sa/en/help-center/articles/pausing-and-cancelling-subscriptions)

No gateway or email account is configured yet. Approved draft prices are SAR 900/1500/3000 for 3/6/12 months; limits remain unset until configured. Incomplete drafts cannot accept payment. Real sandbox acceptance and production activation remain prerequisites; mocked remote responses do not establish that a merchant account is enabled for recurring payments.

## Configuration

Server-only variables: `STREAM_API_KEY`, `STREAM_API_SECRET`, `STREAM_WEBHOOK_SECRET`, optional `STREAM_BRANCH_ID`. The API header is `x-api-key: base64(key:secret)`; it is not HTTP Basic. The fixed API origin is `https://stream-app-service.streampay.sa/api/v2`.

`BETTER_AUTH_URL` / `APP_URL` determines return URLs. `STREAM_HOSTED_DOMAINS` is an optional comma-separated allowlist for hosted checkout and portal domains; the default accepts `streampay.sa` and `stream.sa` and their subdomains. Confirm actual sandbox hosts before changing it. `RESEND_API_KEY` and `RESEND_FROM` enable notices. A long random `CRON_SECRET` protects the five-minute job.

Admin creates an immutable plan price version with positive hotels/rooms/users limits and an explicit VAT setting. Enabled versions provision a **RECURRING** product using `recurring_interval: MONTH` and `recurring_interval_count: 3 | 6 | 12`, with a SAR price. `QUARTER` appears in some response schemas but is not used in product creation. Existing subscriptions retain their product and price version.

These resource limits are stored plan metadata; this release does not enforce them on the original application's resources or provide replacement team, room or guest interfaces.

The billing consumer stores the company name and verified payer email. A legal BUSINESS tax profile additionally requires a real address in StreamPay; no address, VAT registration, or commercial registration is fabricated. Configure legal invoice details with the merchant before a business tax-invoice launch.

## Checkout and Makth entitlement

`POST /api/billing/checkout` accepts `{planId, consent:true}`. The owner must explicitly agree to saved payment details and recurring automatic deductions. The server records the price version, amount, interval, trial days, user, time, and consent version. StreamPay hosted checkout collects card authorization; Makth never receives PAN or CVV.

One pending order and one ongoing subscription per company are enforced by database indexes and advisory locks. The payment link is bound to one provider customer, one product with quantity one, one company/order, and at most one use. It expires after 24 hours. Trial days are included only when the company has never used its trial. Redirect query parameters grant nothing.

Checkout enables card methods and disables bank transfer, installments and BNPL for the recurring setup. Confirm the merchant's supported card networks and automatic-tokenization configuration in sandbox.

An API-verified TRIALING subscription with the expected customer/product/amount/interval starts the Makth trial. TRIAL_PENDING grants no Makth entitlement. A one-time initial subscription update explicitly enables `subscription_auto_renewal` and verifies it by GET, keeping the same items and interval. Later syncs preserve cancellation decisions. This update schedules no independent charge; StreamPay performs the recurring collection.

`ACTIVE` status and `current_period_end` alone grant no paid Makth entitlement. The canonical invoice must belong to the same subscription/customer/product, be SAR, COMPLETED, fully paid with zero remaining balance, match the complete contracted amount, and carry a valid billing period. An invoice upsert and `greatest(paid_through, verified_period_end)` happen atomically. Duplicate or late events cannot add a second period. Underpayments do not extend the entitlement. Overpayments and refunds require administrative review; no automatic refund API exists here.

Makth entitlement uses database time-limited trial/paid periods and the company's administrative status. Payment cannot lift its administrative suspension. Expiry retains billing records and owner billing access. These decisions are not an operating gate in the original application, whose APIs and authorization remain unchanged.

## Webhooks and jobs

`POST /api/webhooks/streampay` verifies HMAC-SHA256 on exact bytes with `t=...,v1=...`, constant-time comparison and five-minute signature tolerance. The header timestamp describes delivery signing time, not event occurrence time. It commits a durable inbox row before returning 202. Only whitelisted entity references and internal metadata are persisted; card fields, arbitrary URLs and raw provider payloads are not stored.

`event_idempotency_id` deduplicates logical events. Legacy envelopes use a raw-body hash; invoice uniqueness still prevents repeated fulfillment. Workers fetch canonical entities over the fixed API origin, verify bindings, and compare provider update timestamps. Untrusted entity URLs are never fetched. Webhook statuses or ordering fields never directly grant Makth entitlement.

`GET|POST /api/jobs/billing` requires `Authorization: Bearer CRON_SECRET`. It retries durable events/actions, reconciles subscriptions and known pending orders, queues reminders at 7/3/1 days, and sends notices through Resend idempotency keys. It does not issue charge requests. Worker leases, bounded exponential backoff, and review states preserve failures for operators. Audits are append-only for the runtime role.

Owner cancellation first creates a durable cancellation action, then requests provider cancellation and verifies by GET. Paid Makth entitlement remains through the confirmed paid date; cancellation during trial preserves the original local trial end. Cancellation failures set `mk_companies.cancel_follow_up` and appear in the administration API. Administrative suspension blocks operational access immediately and uses the same durable action to stop the next provider renewal; a payment never lifts that suspension.

An unconsumed hosted payment link can remain usable until its provider expiry; the public API reference reviewed here does not document a link-deactivation endpoint. When suspending a company with a pending checkout, review/deactivate that link in the merchant dashboard and confirm behavior in sandbox. Newly discovered subscriptions for suspended companies are immediately queued for cancellation and never grant Makth entitlement.

## Administration and recovery

- `GET /api/platform/billing?companyId=...`: subscription, invoice, payment, cancellation, checkout review and sanitized event evidence. Requires platform MFA.
- `POST /api/platform/billing` `{action:'retry_event'|'retry_cancellation',id}`: requeue a review item after the underlying cause is fixed. This cannot mark an invoice paid or grant Makth entitlement.
- `{action:'bind_checkout',companyId,orderId,providerCustomerId,providerLinkId?}`: resolve an ambiguous create result using API-verified customer external ID and complete link metadata/product/amount/trial binding. A customer-only repair is allowed solely when the failed stage was consumer creation, before any link POST.
- `GET /api/platform/audit?companyId=...&before=...`: recent append-only administrative/worker evidence.

Consumer/link POSTs have no documented provider idempotency guarantee. Ambiguous results enter review instead of being silently retried. Operators reconcile the existing provider objects; they must not manually create another ongoing subscription. A new price version can map a verified unbound existing provider product, or create a fresh product. No provider credentials or account exports belong in the public repository.

## Verification

`node --import tsx --test tests/billing.test.ts` runs pure policy, signature and transport tests. The database lifecycle runs only with an explicitly supplied `MAKTH_TEST_DATABASE_URL`, plus `MAKTH_TEST_ADMIN_DATABASE_URL` (or the isolated migration admin URL) for deleting its own fixtures. It verifies real PostgreSQL constraints/transactions with a mocked remote provider. Cleanup checks that the admin and runtime URLs select the same test database and touches only generated fixture IDs.

These tests validate billing records and Makth entitlement calculations, not an original-application subscription gate or new operating isolation. The isolated staging run passed 19/19 tests; local source-parity, TypeScript and build checks also passed. GitHub Actions did not start because of a GitHub account billing restriction, not a code test failure; local verification is the current reference. See [verification](../../docs/VERIFICATION.md).

Live acceptance must still exercise hosted card setup, no charge during trial, the first real sandbox deduction, all three intervals, delayed/duplicate signed delivery, partial/failing collection, card replacement, hosted portal cancellation, cancellation during trial, administrative suspension, provider outages and backups/restoration. Enable production prices only after these succeed and the account is approved for automatic recurring collection.
