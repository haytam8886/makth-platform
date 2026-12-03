-- Guest links expose a room, never its history. Per-request tracking hashes are
-- registered in the existing narrow auth_lookup resolver, not readable tables.
CREATE TABLE IF NOT EXISTS mk_guest_requests (
  id text PRIMARY KEY,
  company_id text NOT NULL REFERENCES mk_companies(id),
  hotel_id text NOT NULL,
  location_id text NOT NULL,
  request_no bigint NOT NULL CHECK (request_no > 0),
  department text NOT NULL CHECK (department IN ('maintenance','cleaning','hospitality','reception')),
  description text NOT NULL CHECK (char_length(description) BETWEEN 3 AND 600),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','accepted','in_progress','done','closed','cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  tracking_hash text NOT NULL UNIQUE CHECK (tracking_hash ~ '^[0-9a-f]{64}$'),
  client_key_hash text NOT NULL CHECK (client_key_hash ~ '^[0-9a-f]{64}$'),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  linked_ticket_id text,
  assigned_to text,
  last_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, request_no),
  UNIQUE (company_id, location_id, client_key_hash),
  FOREIGN KEY (company_id, hotel_id) REFERENCES hotels(tenant_id,id),
  FOREIGN KEY (company_id, location_id) REFERENCES locations(tenant_id,id),
  FOREIGN KEY (company_id, linked_ticket_id) REFERENCES maint_tickets(tenant_id,id),
  CHECK ((department = 'maintenance') = (linked_ticket_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS mk_guest_requests_queue_ix ON mk_guest_requests(company_id,hotel_id,department,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS mk_guest_requests_ticket_ix ON mk_guest_requests(company_id,linked_ticket_id) WHERE linked_ticket_id IS NOT NULL;
ALTER TABLE mk_guest_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE mk_guest_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mk_guest_requests_company ON mk_guest_requests;
CREATE POLICY mk_guest_requests_company ON mk_guest_requests
  USING (company_id = current_setting('app.tenant_id',true))
  WITH CHECK (company_id = current_setting('app.tenant_id',true));
REVOKE ALL ON mk_guest_requests FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON mk_guest_requests TO sora_app;

CREATE TABLE IF NOT EXISTS mk_guest_rate_limits (
  company_id text NOT NULL REFERENCES mk_companies(id),
  bucket text NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (company_id,bucket)
);
ALTER TABLE mk_guest_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE mk_guest_rate_limits FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mk_guest_rate_limits_company ON mk_guest_rate_limits;
CREATE POLICY mk_guest_rate_limits_company ON mk_guest_rate_limits
  USING (company_id = current_setting('app.tenant_id',true))
  WITH CHECK (company_id = current_setting('app.tenant_id',true));
REVOKE ALL ON mk_guest_rate_limits FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON mk_guest_rate_limits TO sora_app;
