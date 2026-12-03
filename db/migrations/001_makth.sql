-- Makth control plane and Better Auth 1.7 schema. Run explicitly, never during builds.
CREATE TABLE mk_auth_user (
  id text PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL DEFAULT false, image text,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "twoFactorEnabled" boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX mk_auth_user_email_ci ON mk_auth_user(lower(email));
CREATE TABLE mk_auth_session (
  id text PRIMARY KEY, "expiresAt" timestamptz NOT NULL, token text NOT NULL UNIQUE,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "ipAddress" text, "userAgent" text, "userId" text NOT NULL REFERENCES mk_auth_user(id) ON DELETE CASCADE,
  mfa_verified_at timestamptz
);
CREATE INDEX mk_auth_session_user ON mk_auth_session("userId");
CREATE INDEX mk_auth_session_expiry ON mk_auth_session("expiresAt");
CREATE TABLE mk_auth_account (
  id text PRIMARY KEY, "accountId" text NOT NULL, "providerId" text NOT NULL,
  "userId" text NOT NULL REFERENCES mk_auth_user(id) ON DELETE CASCADE,
  "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz, scope text, password text,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE("providerId","accountId")
);
CREATE INDEX mk_auth_account_user ON mk_auth_account("userId");
CREATE TABLE mk_auth_verification (
  id text PRIMARY KEY, identifier text NOT NULL, value text NOT NULL, "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mk_auth_verification_identifier ON mk_auth_verification(identifier);
CREATE TABLE mk_auth_two_factor (
  id text PRIMARY KEY, secret text NOT NULL, "backupCodes" text NOT NULL,
  "userId" text NOT NULL REFERENCES mk_auth_user(id) ON DELETE CASCADE,
  verified boolean NOT NULL DEFAULT true, "failedVerificationCount" integer NOT NULL DEFAULT 0,
  "lockedUntil" timestamptz
);
CREATE INDEX mk_auth_two_factor_user ON mk_auth_two_factor("userId");
CREATE INDEX mk_auth_two_factor_secret ON mk_auth_two_factor(secret);
CREATE TABLE mk_auth_rate_limit (
  id text PRIMARY KEY, key text NOT NULL UNIQUE, count integer NOT NULL, "lastRequest" bigint NOT NULL
);
CREATE TABLE mk_companies (
  id text PRIMARY KEY, name text NOT NULL CHECK(length(name) BETWEEN 2 AND 120),
  slug text NOT NULL UNIQUE CHECK(slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'),
  owner_user_id text NOT NULL UNIQUE REFERENCES mk_auth_user(id),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','suspended','rejected')),
  trial_days integer NOT NULL DEFAULT 14 CHECK(trial_days BETWEEN 0 AND 90),
  cancel_follow_up boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mk_companies_status ON mk_companies(status,created_at DESC);
CREATE TABLE mk_memberships (
  user_id text PRIMARY KEY REFERENCES mk_auth_user(id), company_id text NOT NULL REFERENCES mk_companies(id),
  legacy_user_id text NOT NULL, role text NOT NULL CHECK(role IN ('owner','manager','tech','reporter','service')),
  UNIQUE(company_id,legacy_user_id)
);
CREATE UNIQUE INDEX mk_memberships_one_owner ON mk_memberships(company_id) WHERE role='owner';
CREATE TABLE mk_platform_admins (
  user_id text PRIMARY KEY REFERENCES mk_auth_user(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE mk_admin_invites (
  id text PRIMARY KEY, email text NOT NULL, token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz, revoked_at timestamptz
);
CREATE INDEX mk_admin_invites_email ON mk_admin_invites(lower(email));
CREATE TABLE mk_audit (
  id text PRIMARY KEY, company_id text REFERENCES mk_companies(id), actor_id text NOT NULL,
  action text NOT NULL, data jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mk_audit_company ON mk_audit(company_id,created_at DESC);
CREATE TABLE mk_rate_limits (
  key text PRIMARY KEY, window_start timestamptz NOT NULL, attempts integer NOT NULL CHECK(attempts>0)
);

-- Only the private server runtime role can read identity/control data. Operational callers
-- that have SET ROLE sora_app may append audit events and read their own company policy.
REVOKE ALL ON mk_auth_user,mk_auth_session,mk_auth_account,mk_auth_verification,mk_auth_two_factor,
  mk_auth_rate_limit,mk_companies,mk_memberships,mk_platform_admins,mk_admin_invites,mk_audit,mk_rate_limits FROM PUBLIC;
GRANT INSERT ON mk_audit TO sora_app;
