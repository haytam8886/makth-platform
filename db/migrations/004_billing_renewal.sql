-- Additive after 002: do not edit previously deployed migrations.
ALTER TABLE mk_subscriptions ADD COLUMN IF NOT EXISTS provider_updated_at timestamptz;
ALTER TABLE mk_subscriptions ADD COLUMN IF NOT EXISTS renewal_configured_at timestamptz;
