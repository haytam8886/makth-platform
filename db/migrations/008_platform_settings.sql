CREATE TABLE mk_platform_settings (
  id text PRIMARY KEY CHECK(id='platform'),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  config jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(config)='object'),
  updated_by text REFERENCES mk_auth_user(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO mk_platform_settings(id) VALUES('platform');
CREATE TABLE mk_integration_secrets (
  key text PRIMARY KEY CHECK(key IN ('RESEND_API_KEY','STREAM_API_KEY','STREAM_API_SECRET','STREAM_WEBHOOK_SECRET')),
  ciphertext text,
  last_four text,
  updated_by text REFERENCES mk_auth_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK((ciphertext IS NULL)=(last_four IS NULL))
);
REVOKE ALL ON mk_platform_settings,mk_integration_secrets FROM PUBLIC,sora_app;
-- The migration runner grants access to the private runtime role after bootstrap.
