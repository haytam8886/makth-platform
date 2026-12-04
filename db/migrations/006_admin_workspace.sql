-- Additive admin/customer records; original maintenance tables are unchanged.
ALTER TABLE mk_companies ADD COLUMN contact_name text;
ALTER TABLE mk_companies ADD COLUMN contact_phone text;
ALTER TABLE mk_companies ADD COLUMN city text;
ALTER TABLE mk_companies ADD COLUMN activity text;
ALTER TABLE mk_companies ADD COLUMN reviewed_at timestamptz;
ALTER TABLE mk_companies ADD COLUMN reviewed_by text REFERENCES mk_auth_user(id);
ALTER TABLE mk_companies ADD COLUMN review_note text;
ALTER TABLE mk_payments ADD COLUMN first_seen_at timestamptz;
UPDATE mk_payments SET first_seen_at=verified_at WHERE first_seen_at IS NULL;
ALTER TABLE mk_payments ALTER COLUMN first_seen_at SET DEFAULT now();
ALTER TABLE mk_payments ALTER COLUMN first_seen_at SET NOT NULL;

CREATE TABLE mk_inquiries (
  id text PRIMARY KEY,
  company_id text REFERENCES mk_companies(id),
  user_id text REFERENCES mk_auth_user(id),
  kind text NOT NULL CHECK(kind IN ('sales','support','billing')),
  name text NOT NULL CHECK(length(name) BETWEEN 2 AND 120),
  email text NOT NULL CHECK(length(email) BETWEEN 3 AND 254),
  phone text CHECK(length(phone)<=40),
  subject text NOT NULL CHECK(length(subject) BETWEEN 3 AND 160),
  message text NOT NULL CHECK(length(message) BETWEEN 10 AND 4000),
  status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','waiting','resolved')),
  response text,
  internal_note text,
  responded_by text REFERENCES mk_auth_user(id),
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK((company_id IS NULL)=(user_id IS NULL))
);
CREATE INDEX mk_inquiries_queue ON mk_inquiries(status,created_at DESC,id);
CREATE INDEX mk_inquiries_company ON mk_inquiries(company_id,created_at DESC,id);
REVOKE ALL ON mk_inquiries FROM PUBLIC,sora_app;
-- This is private control-plane data, accessed through authenticated server APIs.
-- Runtime grants are applied by migrate-makth after the role is bootstrapped.
CREATE INDEX mk_payments_company_date ON mk_payments(company_id,first_seen_at DESC);
