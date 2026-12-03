-- Makth subscription ledger. No production prices or customer records are seeded.
CREATE TABLE IF NOT EXISTS mk_plans (
  id text PRIMARY KEY,
  plan_key text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  name text NOT NULL,
  months integer NOT NULL CHECK (months IN (3,6,12)),
  currency text NOT NULL DEFAULT 'SAR' CHECK (currency='SAR'),
  price_halalas integer CHECK (price_halalas >= 100),
  limits jsonb NOT NULL DEFAULT '{}'::jsonb,
  vat_exempt boolean NOT NULL DEFAULT false,
  provider_product_id text UNIQUE,
  provisioning_state text NOT NULL DEFAULT 'draft' CHECK (provisioning_state IN ('draft','creating','ready','review')),
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(plan_key,version),
  CHECK (NOT enabled OR (price_halalas IS NOT NULL AND provider_product_id IS NOT NULL AND provisioning_state='ready'
    AND limits ?& ARRAY['hotels','rooms','users']
    AND (limits->>'hotels')::integer > 0 AND (limits->>'rooms')::integer > 0 AND (limits->>'users')::integer > 0))
);
INSERT INTO mk_plans(id,plan_key,version,name,months) VALUES
 ('quarterly-v1','quarterly',1,'ربع سنوية',3),
 ('half-yearly-v1','half-yearly',1,'نصف سنوية',6),
 ('yearly-v1','yearly',1,'سنوية',12)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS mk_billing_accounts (
  company_id text PRIMARY KEY REFERENCES mk_companies(id),
  provider_customer_id text UNIQUE,
  customer_state text NOT NULL DEFAULT 'new' CHECK (customer_state IN ('new','creating','ready','review')),
  trial_used boolean NOT NULL DEFAULT false,
  original_trial_end timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS mk_billing_orders (
  id text PRIMARY KEY,
  company_id text NOT NULL REFERENCES mk_companies(id),
  plan_id text NOT NULL REFERENCES mk_plans(id),
  provider_customer_id text,
  provider_link_id text UNIQUE,
  checkout_url text,
  state text NOT NULL CHECK (state IN ('creating','ready','completed','expired','review')),
  trial_days integer NOT NULL CHECK (trial_days BETWEEN 0 AND 365),
  consent_version text NOT NULL,
  consented_by text NOT NULL,
  consented_at timestamptz NOT NULL,
  valid_until timestamptz NOT NULL,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mk_one_pending_order ON mk_billing_orders(company_id) WHERE state IN ('creating','ready','review');
CREATE TABLE IF NOT EXISTS mk_subscriptions (
  id text PRIMARY KEY,
  company_id text NOT NULL REFERENCES mk_companies(id),
  plan_id text NOT NULL REFERENCES mk_plans(id),
  order_id text NOT NULL UNIQUE REFERENCES mk_billing_orders(id),
  provider_subscription_id text NOT NULL UNIQUE,
  provider_customer_id text NOT NULL,
  provider_status text NOT NULL,
  trial_start timestamptz,
  trial_end timestamptz,
  paid_through timestamptz,
  next_charge_at timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  cancel_requested_at timestamptz,
  renewal_configured_at timestamptz,
  closed_at timestamptz,
  last_verified_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mk_one_ongoing_subscription ON mk_subscriptions(company_id) WHERE closed_at IS NULL;
CREATE TABLE IF NOT EXISTS mk_invoices (
  id text PRIMARY KEY,
  company_id text NOT NULL REFERENCES mk_companies(id),
  subscription_id text NOT NULL REFERENCES mk_subscriptions(id),
  provider_invoice_id text NOT NULL UNIQUE,
  amount_halalas integer NOT NULL,
  paid_halalas integer NOT NULL,
  currency text NOT NULL CHECK(currency='SAR'),
  status text NOT NULL,
  period_start timestamptz,
  period_end timestamptz,
  granted_at timestamptz,
  needs_review boolean NOT NULL DEFAULT false,
  verified_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS mk_payments (
  id text PRIMARY KEY,
  company_id text NOT NULL REFERENCES mk_companies(id),
  provider_payment_id text NOT NULL UNIQUE,
  provider_invoice_id text,
  status text NOT NULL,
  amount_halalas integer,
  refund_halalas integer,
  needs_review boolean NOT NULL DEFAULT false,
  verified_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS mk_webhook_events (
  id text PRIMARY KEY,
  provider_event_key text NOT NULL UNIQUE,
  event_type text NOT NULL,
  entity_id text,
  sorting_order bigint,
  payload jsonb NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','processing','done','review')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  error_code text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS mk_webhook_pending ON mk_webhook_events(state,available_at);
CREATE TABLE IF NOT EXISTS mk_billing_actions (
  id text PRIMARY KEY,
  company_id text NOT NULL REFERENCES mk_companies(id),
  subscription_id text NOT NULL REFERENCES mk_subscriptions(id),
  kind text NOT NULL CHECK(kind='cancel'),
  dedupe_key text NOT NULL UNIQUE,
  actor_id text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','processing','done','review')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE TABLE IF NOT EXISTS mk_billing_notices (
  id text PRIMARY KEY,
  company_id text NOT NULL REFERENCES mk_companies(id),
  notice_key text NOT NULL UNIQUE,
  kind text NOT NULL,
  due_at timestamptz NOT NULL,
  sent_at timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Grants are applied by the deployment role bootstrap, after all migrations.
