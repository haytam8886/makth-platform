-- مخطط سُرى على Postgres (Neon). يتشغّل تلقائي من التطبيق أول مرة (idempotent)، وممكن يتشغّل يدويًا.
-- كل جدول فيه tenant_id، والمفتاح (tenant_id, id). الحقول في data (jsonb)، والأعمدة المهمة مولّدة منها ومفهرسة.
-- العزل: RLS مع FORCE، والتطبيق يشتغل بدور sora_app (مو المالك) عبر SET LOCAL ROLE، و app.tenant_id يتحدد لكل معاملة.
-- الأساس المشترك: بدون بادئة. الصيانة: maint_. طلبات النزلاء (لاحقًا): guest_.

SELECT pg_advisory_xact_lock(7349001); -- تشغيلين بنفس الوقت ما يتصادمون

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sora_app') THEN CREATE ROLE sora_app NOLOGIN; END IF;
END $$;
DO $$ BEGIN EXECUTE format('GRANT sora_app TO %I', current_user); EXCEPTION WHEN others THEN NULL; END $$;
-- دور التطبيق ما يتجاوز RLS أبدًا (LOGIN وكلمة السر يضبطها scripts/migrate.mjs من متغير بيئة، وما تنكتب هنا)
DO $$ BEGIN ALTER ROLE sora_app NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE; EXCEPTION WHEN others THEN NULL; END $$;
GRANT USAGE ON SCHEMA public TO sora_app;

CREATE TABLE IF NOT EXISTS tenants (
  tenant_id text not null,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenants_tenant ON tenants;
CREATE POLICY tenants_tenant ON tenants USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON tenants TO sora_app;

CREATE TABLE IF NOT EXISTS hotels (
  tenant_id text not null,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
ALTER TABLE hotels ENABLE ROW LEVEL SECURITY;
ALTER TABLE hotels FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hotels_tenant ON hotels;
CREATE POLICY hotels_tenant ON hotels USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON hotels TO sora_app;

CREATE TABLE IF NOT EXISTS locations (
  tenant_id text not null,
  id text not null,
  data jsonb not null,
  hotel_id text generated always as (data->>'hotel_id') stored,
  public_token text generated always as (data->>'public_token') stored,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS locations_hotel_id_ix ON locations (tenant_id, hotel_id);
-- رمز الغرفة العام (QR/طلبات النزلاء): فريد على مستوى القاعدة كلها
CREATE UNIQUE INDEX IF NOT EXISTS locations_public_token_uq ON locations (public_token) WHERE public_token IS NOT NULL;
ALTER TABLE locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE locations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS locations_tenant ON locations;
CREATE POLICY locations_tenant ON locations USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON locations TO sora_app;

CREATE TABLE IF NOT EXISTS users (
  tenant_id text not null,
  id text not null,
  data jsonb not null,
  role text generated always as (data->>'role') stored,
  tg_chat_id text generated always as (data->>'tg_chat_id') stored,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
-- الدخول بالرمز بس (الدفعة 6): بصمة الرمز HMAC-SHA256 بمفتاح سري على الخادم (pin_hmac داخل data). فريدة لكل tenant ومفهرسة للبحث. ما فيه رمز نصي أبدًا
ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_hmac text generated always as (data->>'pin_hmac') stored;
CREATE UNIQUE INDEX IF NOT EXISTS users_pin_hmac_uq ON users (tenant_id, pin_hmac) WHERE pin_hmac IS NOT NULL;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS users_tenant ON users;
CREATE POLICY users_tenant ON users USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON users TO sora_app;

CREATE TABLE IF NOT EXISTS memberships (
  tenant_id text not null,
  id text not null,
  data jsonb not null,
  user_id text generated always as (data->>'user_id') stored,
  hotel_id text generated always as (data->>'hotel_id') stored,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS memberships_user_id_ix ON memberships (tenant_id, user_id);
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS memberships_tenant ON memberships;
CREATE POLICY memberships_tenant ON memberships USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON memberships TO sora_app;

CREATE TABLE IF NOT EXISTS tenant_modules (
  tenant_id text not null,
  id text not null,
  data jsonb not null,
  module text generated always as (data->>'module') stored,
  hotel_id text generated always as (data->>'hotel_id') stored,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
ALTER TABLE tenant_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_modules FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_modules_tenant ON tenant_modules;
CREATE POLICY tenant_modules_tenant ON tenant_modules USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_modules TO sora_app;

CREATE TABLE IF NOT EXISTS notifications (
  tenant_id text not null,
  id text not null,
  data jsonb not null,
  user_id text generated always as (data->>'user_id') stored,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS notifications_user_id_ix ON notifications (tenant_id, user_id);
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notifications_tenant ON notifications;
CREATE POLICY notifications_tenant ON notifications USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON notifications TO sora_app;

CREATE TABLE IF NOT EXISTS outbox (
  tenant_id text not null,
  id text not null,
  data jsonb not null,
  event_key text generated always as (data->>'event_key') stored,
  status text generated always as (data->>'status') stored,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS outbox_event_key_uq ON outbox (tenant_id, event_key);
ALTER TABLE outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS outbox_tenant ON outbox;
CREATE POLICY outbox_tenant ON outbox USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON outbox TO sora_app;

CREATE TABLE IF NOT EXISTS invites (
  tenant_id text not null,
  id text not null,
  data jsonb not null,
  token_hash text generated always as (data->>'token_hash') stored,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS invites_token_hash_uq ON invites (tenant_id, token_hash);
ALTER TABLE invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE invites FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS invites_tenant ON invites;
CREATE POLICY invites_tenant ON invites USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON invites TO sora_app;

CREATE TABLE IF NOT EXISTS tg_links (
  tenant_id text not null,
  id text not null,
  data jsonb not null,
  token_hash text generated always as (data->>'token_hash') stored,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS tg_links_token_hash_uq ON tg_links (tenant_id, token_hash);
ALTER TABLE tg_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE tg_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tg_links_tenant ON tg_links;
CREATE POLICY tg_links_tenant ON tg_links USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON tg_links TO sora_app;

CREATE TABLE IF NOT EXISTS attachments (
  tenant_id text not null,
  id text not null,
  data jsonb not null,
  ref_id text generated always as (data->>'ref_id') stored,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
ALTER TABLE attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE attachments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS attachments_tenant ON attachments;
CREATE POLICY attachments_tenant ON attachments USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON attachments TO sora_app;

CREATE TABLE IF NOT EXISTS maint_categories (
  tenant_id text not null,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
ALTER TABLE maint_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE maint_categories FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS maint_categories_tenant ON maint_categories;
CREATE POLICY maint_categories_tenant ON maint_categories USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON maint_categories TO sora_app;

CREATE TABLE IF NOT EXISTS maint_tickets (
  tenant_id text not null,
  id text not null,
  data jsonb not null,
  no int generated always as ((data->>'no')::int) stored,
  status text generated always as (data->>'status') stored,
  version int generated always as ((data->>'version')::int) stored,
  hotel_id text generated always as (data->>'hotel_id') stored,
  client_id text generated always as (data->>'client_id') stored,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS maint_tickets_no_uq ON maint_tickets (tenant_id, no);
CREATE INDEX IF NOT EXISTS maint_tickets_status_ix ON maint_tickets (tenant_id, status);
CREATE INDEX IF NOT EXISTS maint_tickets_hotel_id_ix ON maint_tickets (tenant_id, hotel_id);
ALTER TABLE maint_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE maint_tickets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS maint_tickets_tenant ON maint_tickets;
CREATE POLICY maint_tickets_tenant ON maint_tickets USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON maint_tickets TO sora_app;

-- hotel_modules: التطبيقات المفعّلة لكل فندق (عرض على tenant_modules؛ hotel_id فاضي = كل فنادق الحساب)
CREATE OR REPLACE VIEW hotel_modules WITH (security_invoker = true) AS
  SELECT tenant_id, id, module, hotel_id, (data->>'enabled')::boolean AS enabled FROM tenant_modules;
GRANT SELECT ON hotel_modules TO sora_app;

-- جدول بحث قبل الجلسة (رابط الدعوة، رابط تلقرام، رقم محادثة تلقرام): يرجع tenant بس، وsora_app ما يقدر يقراه مباشرة
CREATE TABLE IF NOT EXISTS auth_lookup (kind text not null, key text not null, tenant_id text not null, primary key (kind, key));
REVOKE ALL ON auth_lookup FROM sora_app;
CREATE OR REPLACE FUNCTION app_lookup_tenant(p_kind text, p_key text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT tenant_id FROM auth_lookup WHERE kind = p_kind AND key = p_key $$;
-- يسجّل المفتاح للـ tenant الحالي بس (ما يقدر tenant يسجّل باسم غيره)
CREATE OR REPLACE FUNCTION app_set_lookup(p_kind text, p_key text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t text := current_setting('app.tenant_id', true);
BEGIN
  IF t IS NULL OR t = '' THEN RAISE EXCEPTION 'no tenant'; END IF;
  INSERT INTO auth_lookup(kind, key, tenant_id) VALUES (p_kind, p_key, t)
    ON CONFLICT (kind, key) DO UPDATE SET tenant_id = EXCLUDED.tenant_id WHERE auth_lookup.tenant_id = t;
END $$;
CREATE OR REPLACE FUNCTION app_tenants() RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT tenant_id FROM auth_lookup WHERE kind = 'tenant' $$;
REVOKE ALL ON FUNCTION app_lookup_tenant(text, text), app_set_lookup(text, text), app_tenants() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_lookup_tenant(text, text), app_set_lookup(text, text), app_tenants() TO sora_app;

-- حماية الدخول بالرمز من التخمين: بالقاعدة (مو بالذاكرة، لأن السيرفرلس ما يحتفظ بها). المفاتيح بصمات (IP/جهاز) مو قيم خام، و'g' = العداد العام.
-- 5 غلط من نفس IP أو نفس الجهاز ← قفل 15 دقيقة، وبعدها كل قفل ساعة. sora_app ما يقرا الجدول مباشرة، بس عبر الدوال.
CREATE TABLE IF NOT EXISTS login_throttle (k text primary key, fails int not null default 0, win_start timestamptz not null default now(), locks int not null default 0, locked_until timestamptz, updated_at timestamptz not null default now());
REVOKE ALL ON login_throttle FROM sora_app;
CREATE OR REPLACE FUNCTION app_login_gate(p_keys text[]) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'wait_s', coalesce((SELECT ceil(extract(epoch FROM max(locked_until) - now()))::int FROM login_throttle WHERE k = ANY(p_keys) AND k <> 'g' AND locked_until > now()), 0),
    'global', coalesce((SELECT fails FROM login_throttle WHERE k = 'g' AND win_start > now() - interval '10 minutes'), 0)) $$;
CREATE OR REPLACE FUNCTION app_login_fail(p_keys text[]) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE kk text; r login_throttle; lock_s int := 0; gl int;
BEGIN
  FOREACH kk IN ARRAY p_keys LOOP
    CONTINUE WHEN kk = 'g';
    INSERT INTO login_throttle(k) VALUES (kk) ON CONFLICT (k) DO NOTHING;
    SELECT * INTO r FROM login_throttle t WHERE t.k = kk FOR UPDATE;
    IF r.updated_at < now() - interval '24 hours' THEN r.locks := 0; END IF;
    IF r.win_start < now() - interval '15 minutes' THEN r.fails := 0; r.win_start := now(); END IF;
    r.fails := r.fails + 1;
    IF r.fails >= 5 THEN
      r.locks := r.locks + 1; r.fails := 0; r.win_start := now();
      r.locked_until := now() + CASE WHEN r.locks = 1 THEN interval '15 minutes' ELSE interval '1 hour' END;
      lock_s := greatest(lock_s, ceil(extract(epoch FROM r.locked_until - now()))::int);
    END IF;
    UPDATE login_throttle t SET fails = r.fails, win_start = r.win_start, locks = r.locks, locked_until = r.locked_until, updated_at = now() WHERE t.k = kk;
  END LOOP;
  INSERT INTO login_throttle(k) VALUES ('g') ON CONFLICT (k) DO NOTHING;
  UPDATE login_throttle t SET
    fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now()
    WHERE t.k = 'g' RETURNING t.fails INTO gl;
  RETURN jsonb_build_object('lock_s', lock_s, 'global', gl);
END $$;
CREATE OR REPLACE FUNCTION app_login_ok(p_keys text[]) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS
  $$ UPDATE login_throttle SET fails = 0, locks = 0, locked_until = NULL, updated_at = now() WHERE k = ANY(p_keys) AND k <> 'g' $$;
REVOKE ALL ON FUNCTION app_login_gate(text[]), app_login_fail(text[]), app_login_ok(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_gate(text[]), app_login_fail(text[]), app_login_ok(text[]) TO sora_app;

-- الدفعة 9 (ح3-1 + ع3-1): العدّ قبل التحقق بخطوة ذرّية وحدة (INSERT … ON CONFLICT DO UPDATE … RETURNING)، فالطلبات المتوازية ما تتجاوز الحد.
-- الجهاز (كوكي): 5 محاولات ← قفل كامل 15 دقيقة ثم ساعة. الـ IP: تأخير متصاعد بالثواني (5، 10، 20 … لين 10 دقايق) بدل قفل كامل،
-- والجهاز الموثوق (سبق له دخول ناجح، توكن موقّع) ما يمر على الـ IP ولا العداد العام. العداد العام 'g' له سقف صارم.
-- النجاح ما يصفّر شي: بس يرجّع محاولته هو (−1)، فرمز صحيح معروف ما يمسح محاولات غلط.
-- الدوال القديمة (فوق) تبقى للتوافق وقت التبديل بين النسخ بس، والتطبيق ما يستخدمها.
CREATE OR REPLACE FUNCTION app_login_try(p_dev text, p_ip text, p_trusted boolean, p_free int, p_hard int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d login_throttle; i login_throttle; gl int := 0; gw timestamptz;
BEGIN
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (p_dev, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    locks = CASE WHEN t.updated_at < now() - interval '24 hours' THEN 0 ELSE t.locks END,
    fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.win_start < now() - interval '15 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.win_start < now() - interval '15 minutes' THEN now() ELSE t.win_start END,
    updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
  RETURNING * INTO d;
  IF d.locked_until > now() THEN RETURN jsonb_build_object('ok', false, 'why', 'dev', 'wait_s', ceil(extract(epoch FROM d.locked_until - now()))::int, 'global', 0); END IF;
  IF d.fails > p_free THEN -- سباق متوازي تجاوز الحد: قفل الجهاز بدون تحقق
    UPDATE login_throttle t SET locks = d.locks + 1, fails = 0, win_start = now(), locked_until = now() + CASE WHEN d.locks + 1 = 1 THEN interval '15 minutes' ELSE interval '1 hour' END, updated_at = now() WHERE t.k = p_dev RETURNING * INTO d;
    RETURN jsonb_build_object('ok', false, 'why', 'dev', 'wait_s', ceil(extract(epoch FROM d.locked_until - now()))::int, 'global', 0);
  END IF;
  IF p_trusted THEN RETURN jsonb_build_object('ok', true, 'wait_s', 0, 'global', 0); END IF;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (p_ip, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.updated_at < now() - interval '60 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.updated_at < now() - interval '60 minutes' THEN now() ELSE t.win_start END,
    updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
  RETURNING * INTO i;
  IF i.locked_until > now() THEN
    UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = p_dev; -- رفض بسبب الـ IP ما ينحسب على الجهاز
    RETURN jsonb_build_object('ok', false, 'why', 'ip', 'wait_s', ceil(extract(epoch FROM i.locked_until - now()))::int, 'global', 0);
  END IF;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES ('g', 1, now())
  ON CONFLICT (k) DO UPDATE SET
    fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now()
  RETURNING fails, win_start INTO gl, gw;
  IF gl > p_hard THEN -- السقف العام الصارم: نرفض بدون تحقق
    UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = ANY(ARRAY[p_dev, p_ip]);
    RETURN jsonb_build_object('ok', false, 'why', 'global', 'wait_s', greatest(1, ceil(extract(epoch FROM gw + interval '10 minutes' - now()))::int), 'global', gl);
  END IF;
  IF i.fails > p_free THEN -- تأخير متصاعد للـ IP للمحاولة الجاية
    UPDATE login_throttle t SET locked_until = now() + make_interval(secs => least(5 * power(2, least(i.fails - p_free - 1, 12)), 600)) WHERE t.k = p_ip;
  END IF;
  RETURN jsonb_build_object('ok', true, 'wait_s', 0, 'global', gl);
END $$;
-- بعد تحقق غلط: الجهاز اللي خلّص محاولاته يتقفل على طول (رسالة القفل من نفس الرد)
CREATE OR REPLACE FUNCTION app_login_fail2(p_dev text, p_free int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d login_throttle;
BEGIN
  SELECT * INTO d FROM login_throttle t WHERE t.k = p_dev FOR UPDATE;
  IF d.k IS NULL OR d.fails < p_free OR d.locked_until > now() THEN RETURN jsonb_build_object('lock_s', 0); END IF;
  UPDATE login_throttle t SET locks = d.locks + 1, fails = 0, win_start = now(), locked_until = now() + CASE WHEN d.locks + 1 = 1 THEN interval '15 minutes' ELSE interval '1 hour' END, updated_at = now() WHERE t.k = p_dev RETURNING * INTO d;
  RETURN jsonb_build_object('lock_s', ceil(extract(epoch FROM d.locked_until - now()))::int);
END $$;
-- بعد نجاح: نرجّع محاولة هالطلب بس (−1)، ما نصفّر الأقفال ولا محاولات الغلط
CREATE OR REPLACE FUNCTION app_login_ok2(p_dev text, p_ip text, p_trusted boolean, p_free int) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = p_dev;
  IF NOT p_trusted THEN
    UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0), locked_until = CASE WHEN t.fails - 1 <= p_free THEN NULL ELSE t.locked_until END WHERE t.k = p_ip;
    UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = 'g';
  END IF;
END $$;
REVOKE ALL ON FUNCTION app_login_try(text, text, boolean, int, int), app_login_fail2(text, int), app_login_ok2(text, text, boolean, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_try(text, text, boolean, int, int), app_login_fail2(text, int), app_login_ok2(text, text, boolean, int) TO sora_app;
-- الدفعة 10 (ح4-1): ثقة الجهاز بالقاعدة لكل (مستخدم، جهاز). التوكن عشوائي من الخادم (كوكي sora_t)، والمحفوظ بصمته بس (h)، مربوط بـ user_id.
-- حد 3 أجهزة لكل مستخدم (الأقدم يتلغى)، والمسؤول يشوفها ويلغيها. الإلغاء علامة revoked_at (ما نحذف). sora_app ما يلمس الجدول إلا عبر الدوال.
CREATE TABLE IF NOT EXISTS device_trust (id text primary key, h text not null unique, tenant_id text not null, user_id text not null, ua text, created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz, revoked_why text);
CREATE INDEX IF NOT EXISTS device_trust_user_ix ON device_trust (tenant_id, user_id) WHERE revoked_at IS NULL;
REVOKE ALL ON device_trust FROM sora_app;
CREATE OR REPLACE FUNCTION app_trust_get(p_h text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT jsonb_build_object('tenant_id', tenant_id, 'user_id', user_id) FROM device_trust WHERE h = p_h AND revoked_at IS NULL AND created_at > now() - interval '90 days' $$;
CREATE OR REPLACE FUNCTION app_trust_add(p_h text, p_tenant text, p_user text, p_ua text, p_max int) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO device_trust (id, h, tenant_id, user_id, ua) VALUES ('dt_' || substr(md5(p_h || clock_timestamp()::text), 1, 16), p_h, p_tenant, p_user, left(p_ua, 120)) ON CONFLICT (h) DO NOTHING;
  UPDATE device_trust SET revoked_at = now(), revoked_why = 'evicted' WHERE id IN (SELECT id FROM device_trust WHERE tenant_id = p_tenant AND user_id = p_user AND revoked_at IS NULL ORDER BY created_at DESC, id DESC OFFSET p_max);
END $$;
CREATE OR REPLACE FUNCTION app_trust_used(p_h text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS
  $$ UPDATE device_trust SET last_used_at = now() WHERE h = p_h AND revoked_at IS NULL $$;
CREATE OR REPLACE FUNCTION app_trust_revoke(p_h text, p_why text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS
  $$ UPDATE device_trust SET revoked_at = now(), revoked_why = p_why WHERE h = p_h AND revoked_at IS NULL $$;
-- للمسؤول: محصورة في الـ tenant الحالي (app.tenant_id من الجلسة)
CREATE OR REPLACE FUNCTION app_trust_list(p_user text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'ua', ua, 'created_at', (extract(epoch FROM created_at) * 1000)::bigint, 'last_used_at', (extract(epoch FROM last_used_at) * 1000)::bigint) ORDER BY created_at DESC), '[]'::jsonb)
     FROM device_trust WHERE tenant_id = current_setting('app.tenant_id', true) AND user_id = p_user AND revoked_at IS NULL $$;
CREATE OR REPLACE FUNCTION app_trust_revoke_id(p_user text, p_id text, p_why text) RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = public AS
  $$ WITH u AS (UPDATE device_trust SET revoked_at = now(), revoked_why = p_why WHERE tenant_id = current_setting('app.tenant_id', true) AND user_id = p_user AND (p_id IS NULL OR id = p_id) AND revoked_at IS NULL RETURNING 1) SELECT count(*)::int FROM u $$;
REVOKE ALL ON FUNCTION app_trust_get(text), app_trust_add(text, text, text, text, int), app_trust_used(text), app_trust_revoke(text, text), app_trust_list(text), app_trust_revoke_id(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_trust_get(text), app_trust_add(text, text, text, text, int), app_trust_used(text), app_trust_revoke(text, text), app_trust_list(text), app_trust_revoke_id(text, text, text) TO sora_app;

-- الدفعة 10 (ح4-1 + م4-1): العدّ الذرّي قبل التحقق. الجهاز الموثوق يتجاوز تأخير الـ IP بس. ما فيه أي استرجاع للمحاولة بعد النجاح.
-- السقف: الجهاز غير الموثوق (ما نعرف الـ tenant قبل التحقق) على العداد العام 'g'، والموثوق على عداد الـ tenant 't:<tenant>' (له سقف بعد)، فهجوم عام ما يقفل أجهزة الفنادق الموثوقة.
CREATE OR REPLACE FUNCTION app_login_try2(p_dev text, p_ip text, p_tenant text, p_free int, p_hard int, p_thard int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d login_throttle; i login_throttle; gk text; gl int := 0; gw timestamptz; cap int;
BEGIN
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (p_dev, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    locks = CASE WHEN t.updated_at < now() - interval '24 hours' THEN 0 ELSE t.locks END,
    fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.win_start < now() - interval '15 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.win_start < now() - interval '15 minutes' THEN now() ELSE t.win_start END,
    updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
  RETURNING * INTO d;
  IF d.locked_until > now() THEN RETURN jsonb_build_object('ok', false, 'why', 'dev', 'wait_s', ceil(extract(epoch FROM d.locked_until - now()))::int, 'global', 0); END IF;
  IF d.fails > p_free THEN
    UPDATE login_throttle t SET locks = d.locks + 1, fails = 0, win_start = now(), locked_until = now() + CASE WHEN d.locks + 1 = 1 THEN interval '15 minutes' ELSE interval '1 hour' END, updated_at = now() WHERE t.k = p_dev RETURNING * INTO d;
    RETURN jsonb_build_object('ok', false, 'why', 'dev', 'wait_s', ceil(extract(epoch FROM d.locked_until - now()))::int, 'global', 0);
  END IF;
  IF p_tenant IS NULL THEN
    INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (p_ip, 1, now())
    ON CONFLICT (k) DO UPDATE SET
      fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.updated_at < now() - interval '60 minutes' THEN 1 ELSE t.fails + 1 END,
      win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.updated_at < now() - interval '60 minutes' THEN now() ELSE t.win_start END,
      updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
    RETURNING * INTO i;
    IF i.locked_until > now() THEN
      UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = p_dev;
      RETURN jsonb_build_object('ok', false, 'why', 'ip', 'wait_s', ceil(extract(epoch FROM i.locked_until - now()))::int, 'global', 0);
    END IF;
  END IF;
  gk := CASE WHEN p_tenant IS NULL THEN 'g' ELSE 't:' || p_tenant END; cap := CASE WHEN p_tenant IS NULL THEN p_hard ELSE p_thard END;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (gk, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now()
  RETURNING fails, win_start INTO gl, gw;
  IF gl > cap THEN
    UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = p_dev OR (p_tenant IS NULL AND t.k = p_ip);
    RETURN jsonb_build_object('ok', false, 'why', 'global', 'wait_s', greatest(1, ceil(extract(epoch FROM gw + interval '10 minutes' - now()))::int), 'global', gl, 'scope', gk);
  END IF;
  IF p_tenant IS NULL AND i.fails > p_free THEN
    UPDATE login_throttle t SET locked_until = now() + make_interval(secs => least(5 * power(2, least(i.fails - p_free - 1, 12)), 600)) WHERE t.k = p_ip;
  END IF;
  RETURN jsonb_build_object('ok', true, 'wait_s', 0, 'global', gl, 'scope', gk);
END $$;
-- النجاح: عداد الجهاز والعام والفندق ما تتغير أبدًا. بس الـ IP (لجهاز غير موثوق) يرجّع محاولته هو (−1، مو تصفير)، عشان أول دخول لموظفين كثير على شبكة فندق وحدة ما يتأخر
CREATE OR REPLACE FUNCTION app_login_ok3(p_ip text, p_free int) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS
  $$ UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0), locked_until = CASE WHEN t.fails - 1 <= p_free THEN NULL ELSE t.locked_until END WHERE t.k = p_ip $$;
REVOKE ALL ON FUNCTION app_login_try2(text, text, text, int, int, int), app_login_ok3(text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_try2(text, text, text, int, int, int), app_login_ok3(text, int) TO sora_app;
-- ن4-2: الدوال القديمة ما عاد التطبيق يستخدمها (app_login_ok يصفّر الأقفال): نسحب صلاحيتها من sora_app
REVOKE EXECUTE ON FUNCTION app_login_gate(text[]), app_login_fail(text[]), app_login_ok(text[]), app_login_try(text, text, boolean, int, int), app_login_ok2(text, text, boolean, int) FROM sora_app;

-- الدفعة 11 (د11): م5-1 + ن5-2 + م5-2 + م5-4 + ن5-1
-- م5-1/ن5-2: الثقة مربوطة بكوكي الجهاز sora_d وقت الإصدار (dh = بصمته)، وتنحجز ذرّيًا داخل app_login_try3 بتحديث مشروط واحد (علامة busy_until):
--   طلب ثاني بنفس التوكن قبل ما يخلص الأول ما يلقى الصف (القفل على الصف + الشرط) فيكمّل كجهاز غير موثوق. وقفل الجهاز للموثوق على مفتاح مربوط بالمستخدم ('tu:')، مو بكوكي يغيّرها المهاجم.
--   الثقة القديمة (الدفعة 10، بدون dh) ما عاد تنقبل: صاحبها ياخذ ثقة جديدة مربوطة بجهازه أول دخول.
-- ن5-1: مدة الثقة 90 يوم.
ALTER TABLE device_trust ADD COLUMN IF NOT EXISTS dh text;
ALTER TABLE device_trust ADD COLUMN IF NOT EXISTS busy_until timestamptz;
-- م5-4: قفل advisory لكل (tenant, user) داخل نفس المعاملة، فإصدارين متوازيين ما يتجاوزون حد الأجهزة. ويرجّع false لو صنع الثقة تجاوز حده بالفندق (حد لصنع الثقة)
CREATE OR REPLACE FUNCTION app_trust_add2(p_h text, p_dh text, p_tenant text, p_user text, p_ua text, p_max int, p_rate int) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('trust:' || p_tenant)); -- ن6-2 (الدفعة 12): حد صنع الثقة تحت قفل الفندق كله
  PERFORM pg_advisory_xact_lock(hashtext('trust:' || p_tenant || ':' || p_user));
  IF (SELECT count(*) FROM device_trust WHERE tenant_id = p_tenant AND created_at > now() - interval '10 minutes') >= p_rate THEN RETURN false; END IF;
  INSERT INTO device_trust (id, h, dh, tenant_id, user_id, ua) VALUES ('dt_' || substr(md5(p_h || clock_timestamp()::text), 1, 16), p_h, p_dh, p_tenant, p_user, left(p_ua, 120)) ON CONFLICT (h) DO NOTHING;
  UPDATE device_trust SET revoked_at = now(), revoked_why = 'evicted' WHERE id IN (SELECT id FROM device_trust WHERE tenant_id = p_tenant AND user_id = p_user AND revoked_at IS NULL ORDER BY created_at DESC, id DESC OFFSET p_max);
  RETURN true;
END $$;
-- العدّ الذرّي قبل التحقق، مع حجز الثقة. السقوف:
--   'g' = محاولات الأجهزة غير الموثوقة اللي لسا ما نجحت (الغلط والجارية): النجاح يرجّع محاولته منه. سقف صارم p_hard.
--   (الدفعة 12: حد النجاح انتقل لـ app_login_ok5 بعد التحقق: لكل مستخدم ثم لكل فندق 'gs:<tenant>'. p_shard هنا ما عاد يُستخدم)
--   't:<tenant>' = محاولات الأجهزة الموثوقة لفندقها، بنفس منطق الغلط بس.
CREATE OR REPLACE FUNCTION app_login_try3(p_dev text, p_ip text, p_th text, p_dh text, p_free int, p_hard int, p_shard int, p_thard int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d login_throttle; i login_throttle; tt text; tu text; dk text; gk text; gl int := 0; gw timestamptz; cap int; sc int; tr jsonb := NULL;
BEGIN
  IF p_th IS NOT NULL AND p_dh IS NOT NULL THEN
    UPDATE device_trust SET busy_until = now() + interval '30 seconds'
     WHERE h = p_th AND dh = p_dh AND revoked_at IS NULL AND created_at > now() - interval '90 days' AND (busy_until IS NULL OR busy_until < now())
     RETURNING tenant_id, user_id INTO tt, tu;
  END IF;
  IF tt IS NOT NULL THEN dk := 'tu:' || md5(tt || '|' || tu); tr := jsonb_build_object('tenant_id', tt, 'user_id', tu); ELSE dk := p_dev; END IF;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (dk, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    locks = CASE WHEN t.updated_at < now() - interval '24 hours' THEN 0 ELSE t.locks END,
    fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.win_start < now() - interval '15 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.win_start < now() - interval '15 minutes' THEN now() ELSE t.win_start END,
    updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
  RETURNING * INTO d;
  IF d.fails > p_free AND NOT coalesce(d.locked_until > now(), false) THEN
    UPDATE login_throttle t SET locks = d.locks + 1, fails = 0, win_start = now(), locked_until = now() + CASE WHEN d.locks + 1 = 1 THEN interval '15 minutes' ELSE interval '1 hour' END, updated_at = now() WHERE t.k = dk RETURNING * INTO d;
  END IF;
  IF d.locked_until > now() THEN
    IF tt IS NOT NULL THEN UPDATE device_trust SET busy_until = NULL WHERE h = p_th; END IF;
    RETURN jsonb_build_object('ok', false, 'why', 'dev', 'wait_s', ceil(extract(epoch FROM d.locked_until - now()))::int, 'global', 0);
  END IF;
  IF tt IS NULL THEN
    -- الدفعة 12 (م6-1): حد النجاح صار بعد التحقق (لكل مستخدم ثم لكل فندق) في app_login_ok5، فما فيه فحص 'gs' عام هنا. p_shard ما عاد يُستخدم
    INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (p_ip, 1, now())
    ON CONFLICT (k) DO UPDATE SET
      fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.updated_at < now() - interval '60 minutes' THEN 1 ELSE t.fails + 1 END,
      win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.updated_at < now() - interval '60 minutes' THEN now() ELSE t.win_start END,
      updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
    RETURNING * INTO i;
    IF i.locked_until > now() THEN
      UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk;
      RETURN jsonb_build_object('ok', false, 'why', 'ip', 'wait_s', ceil(extract(epoch FROM i.locked_until - now()))::int, 'global', 0);
    END IF;
  END IF;
  gk := CASE WHEN tt IS NULL THEN 'g' ELSE 't:' || tt END; cap := CASE WHEN tt IS NULL THEN p_hard ELSE p_thard END;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (gk, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now()
  RETURNING fails, win_start INTO gl, gw;
  IF gl > cap THEN
    UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk OR (tt IS NULL AND t.k = p_ip) OR t.k = gk;
    IF tt IS NOT NULL THEN UPDATE device_trust SET busy_until = NULL WHERE h = p_th; END IF;
    RETURN jsonb_build_object('ok', false, 'why', 'global', 'wait_s', greatest(1, ceil(extract(epoch FROM gw + interval '10 minutes' - now()))::int), 'global', gl, 'scope', gk);
  END IF;
  IF tt IS NULL AND i.fails > p_free THEN
    UPDATE login_throttle t SET locked_until = now() + make_interval(secs => least(5 * power(2, least(i.fails - p_free - 1, 12)), 600)) WHERE t.k = p_ip;
  END IF;
  RETURN jsonb_build_object('ok', true, 'wait_s', 0, 'global', gl, 'scope', gk, 'dk', dk, 'trust', tr);
END $$;
-- النجاح (م5-2): يرجّع محاولته هو (−1، مو تصفير) من الجهاز ومن عداد الغلط (g أو t:)، ومن الـ IP للجهاز غير الموثوق، ويُحسب على صف النجاح 'gs'.
-- ويفك حجز الثقة (وآخر استخدام لو الثقة لنفس المستخدم)
CREATE OR REPLACE FUNCTION app_login_ok4(p_dk text, p_ip text, p_scope text, p_th text, p_mine boolean, p_free int) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = p_dk OR t.k = p_scope;
  IF p_scope = 'g' THEN
    UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0), locked_until = CASE WHEN t.fails - 1 <= p_free THEN NULL ELSE t.locked_until END WHERE t.k = p_ip;
    INSERT INTO login_throttle AS t (k, fails, win_start) VALUES ('gs', 1, now())
    ON CONFLICT (k) DO UPDATE SET fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
      win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now();
  END IF;
  IF p_th IS NOT NULL THEN UPDATE device_trust SET busy_until = NULL, last_used_at = CASE WHEN p_mine THEN now() ELSE last_used_at END WHERE h = p_th AND revoked_at IS NULL; END IF;
END $$;
-- رمز غلط: لو الطلب كان بثقة محجوزة، تنلغي (الحجز يضمن طلب واحد بس بالتوكن)، وبعدها قفل الجهاز/المستخدم لو خلّص محاولاته
CREATE OR REPLACE FUNCTION app_login_bad(p_dk text, p_th text, p_free int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_th IS NOT NULL THEN UPDATE device_trust SET revoked_at = now(), revoked_why = 'bad_pin', busy_until = NULL WHERE h = p_th AND revoked_at IS NULL; END IF;
  RETURN app_login_fail2(p_dk, p_free);
END $$;
REVOKE ALL ON FUNCTION app_trust_add2(text, text, text, text, text, int, int), app_login_try3(text, text, text, text, int, int, int, int), app_login_ok4(text, text, text, text, boolean, int), app_login_bad(text, text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_trust_add2(text, text, text, text, text, int, int), app_login_try3(text, text, text, text, int, int, int, int), app_login_ok4(text, text, text, text, boolean, int), app_login_bad(text, text, int) TO sora_app;
-- اللي استبدلناه ما عاد التطبيق يستخدمه: نسحب صلاحيته (التحقق حيًا من admin/dbinfo → login_fn_exec)
REVOKE EXECUTE ON FUNCTION app_login_try2(text, text, text, int, int, int), app_login_ok3(text, int), app_trust_get(text), app_trust_add(text, text, text, text, int), app_trust_used(text) FROM sora_app;
-- الثقة القديمة بدون ربط بالجهاز تنتهي (علامة، ما نحذف)
UPDATE device_trust SET revoked_at = now(), revoked_why = 'unbound_b10' WHERE dh IS NULL AND revoked_at IS NULL;
-- app_login_fail2 تنستدعى من app_login_bad (SECURITY DEFINER)، والتطبيق ما يحتاجها مباشرة
REVOKE EXECUTE ON FUNCTION app_login_fail2(text, int) FROM sora_app;


-- الدفعة 12 (د12، م6-1): حد النجاح بعد التحقق، للأجهزة غير الموثوقة بس:
--   1) لكل مستخدم أول ('us:'): p_ulim بكل ساعة (10 للحقيقي). الموثوق ما ينحسب، فالدخول العادي (جهاز موثوق، أو جلسة باقية) ما يقرب الحد.
--   2) بعده لكل فندق ('gs:<tenant>'): p_shard بكل 10 دقائق. حسابات الاختبار/التجريبية على صف منفصل للفندق ('gst:<tenant>') بحد أصغر، فما تعبّي صف الموظفين الحقيقيين.
--   النجاح يرجّع محاولته من الجهاز والعداد والـ IP (مثل قبل). لو تجاوز حد: ok=false بدون جلسة، وما ينحسب على اللي بعده.
CREATE OR REPLACE FUNCTION app_login_ok5(p_dk text, p_ip text, p_scope text, p_th text, p_mine boolean, p_free int, p_tenant text, p_user text, p_test boolean, p_ulim int, p_shard int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uk text; sk text; un int; uw timestamptz; sn int; sw timestamptz;
BEGIN
  UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = p_dk OR t.k = p_scope;
  IF p_th IS NOT NULL THEN UPDATE device_trust SET busy_until = NULL, last_used_at = CASE WHEN p_mine THEN now() ELSE last_used_at END WHERE h = p_th AND revoked_at IS NULL; END IF;
  IF p_scope <> 'g' THEN RETURN jsonb_build_object('ok', true); END IF;
  UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0), locked_until = CASE WHEN t.fails - 1 <= p_free THEN NULL ELSE t.locked_until END WHERE t.k = p_ip;
  IF p_user IS NULL OR p_user = '' THEN RETURN jsonb_build_object('ok', true); END IF; -- بدون مستخدم (خطأ إعداد قبل التحقق): نرجّع المحاولة بس
  uk := 'us:' || md5(p_tenant || '|' || p_user); sk := CASE WHEN p_test THEN 'gst:' ELSE 'gs:' END || p_tenant;
  PERFORM pg_advisory_xact_lock(hashtext(sk));
  SELECT CASE WHEN t.win_start < now() - interval '60 minutes' THEN 0 ELSE t.fails END, t.win_start INTO un, uw FROM login_throttle t WHERE t.k = uk FOR UPDATE;
  IF coalesce(un, 0) >= p_ulim THEN
    RETURN jsonb_build_object('ok', false, 'why', 'user', 'wait_s', greatest(1, ceil(extract(epoch FROM uw + interval '60 minutes' - now()))::int));
  END IF;
  SELECT CASE WHEN t.win_start < now() - interval '10 minutes' THEN 0 ELSE t.fails END, t.win_start INTO sn, sw FROM login_throttle t WHERE t.k = sk FOR UPDATE;
  IF coalesce(sn, 0) >= p_shard THEN
    RETURN jsonb_build_object('ok', false, 'why', 'global', 'wait_s', greatest(1, ceil(extract(epoch FROM sw + interval '10 minutes' - now()))::int));
  END IF;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (uk, 1, now())
  ON CONFLICT (k) DO UPDATE SET fails = CASE WHEN t.win_start < now() - interval '60 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.win_start < now() - interval '60 minutes' THEN now() ELSE t.win_start END, updated_at = now();
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (sk, 1, now())
  ON CONFLICT (k) DO UPDATE SET fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now();
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION app_login_ok5(text, text, text, text, boolean, int, text, text, boolean, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_ok5(text, text, text, text, boolean, int, text, text, boolean, int, int) TO sora_app;
REVOKE EXECUTE ON FUNCTION app_login_ok4(text, text, text, text, boolean, int) FROM sora_app;

-- تنبيهات فعّالة (م3-1): القراءة تحمّل غير المؤرشف بس
CREATE INDEX IF NOT EXISTS notifications_live_ix ON notifications (tenant_id, (data->>'user_id')) WHERE (data->>'archived_at') IS NULL;

-- الدفعة 13 (م7-1 + ن7-3): app_login_try4 = try3 بدون p_shard وsc، وعداد الغلط ما يرفض الكل لما يمتلي (تحت). try3 تنسحب صلاحيتها
CREATE OR REPLACE FUNCTION app_login_try4(p_dev text, p_ip text, p_th text, p_dh text, p_free int, p_hard int, p_thard int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d login_throttle; i login_throttle; tt text; tu text; dk text; gk text; gl int := 0; gw timestamptz; cap int; tr jsonb := NULL; hot boolean := false; fr int;
BEGIN
  IF p_th IS NOT NULL AND p_dh IS NOT NULL THEN
    UPDATE device_trust SET busy_until = now() + interval '30 seconds'
     WHERE h = p_th AND dh = p_dh AND revoked_at IS NULL AND created_at > now() - interval '90 days' AND (busy_until IS NULL OR busy_until < now())
     RETURNING tenant_id, user_id INTO tt, tu;
  END IF;
  IF tt IS NOT NULL THEN dk := 'tu:' || md5(tt || '|' || tu); tr := jsonb_build_object('tenant_id', tt, 'user_id', tu); ELSE dk := p_dev; END IF;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (dk, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    locks = CASE WHEN t.updated_at < now() - interval '24 hours' THEN 0 ELSE t.locks END,
    fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.win_start < now() - interval '15 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.win_start < now() - interval '15 minutes' THEN now() ELSE t.win_start END,
    updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
  RETURNING * INTO d;
  IF d.fails > p_free AND NOT coalesce(d.locked_until > now(), false) THEN
    UPDATE login_throttle t SET locks = d.locks + 1, fails = 0, win_start = now(), locked_until = now() + CASE WHEN d.locks + 1 = 1 THEN interval '15 minutes' ELSE interval '1 hour' END, updated_at = now() WHERE t.k = dk RETURNING * INTO d;
  END IF;
  IF d.locked_until > now() THEN
    IF tt IS NOT NULL THEN UPDATE device_trust SET busy_until = NULL WHERE h = p_th; END IF;
    RETURN jsonb_build_object('ok', false, 'why', 'dev', 'wait_s', ceil(extract(epoch FROM d.locked_until - now()))::int, 'global', 0);
  END IF;
  IF tt IS NULL THEN
    INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (p_ip, 1, now())
    ON CONFLICT (k) DO UPDATE SET
      fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.updated_at < now() - interval '60 minutes' THEN 1 ELSE t.fails + 1 END,
      win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.updated_at < now() - interval '60 minutes' THEN now() ELSE t.win_start END,
      updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
    RETURNING * INTO i;
    IF i.locked_until > now() THEN
      UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk;
      RETURN jsonb_build_object('ok', false, 'why', 'ip', 'wait_s', ceil(extract(epoch FROM i.locked_until - now()))::int, 'global', 0);
    END IF;
  END IF;
  gk := CASE WHEN tt IS NULL THEN 'g' ELSE 't:' || tt END; cap := CASE WHEN tt IS NULL THEN p_hard ELSE p_thard END;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (gk, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now()
  RETURNING fails, win_start INTO gl, gw;
  -- م7-1 (الدفعة 13): العداد فوق السقف ما يرفض أحد. يصير «وضع الحماية»: كل محاولة من IP تحط له تأخير متصاعد من أول محاولة
  -- (5 ثواني، 10، 20 … لين 600) بدل بعد 5 مجانية. الدخول الصحيح يرجّع محاولته ويفك التأخير (app_login_ok5)، فاللي يتأخر هو اللي عليه غلط بس،
  -- والنظيف يمر (التطبيق يبطّئه ثانيتين). فما ينفع أحد بدون رمز صحيح يوقف دخول الأجهزة الجديدة لأي فندق.
  hot := gl > cap; fr := CASE WHEN hot THEN 0 ELSE p_free END;
  IF tt IS NULL AND i.fails > fr THEN
    UPDATE login_throttle t SET locked_until = now() + make_interval(secs => least(5 * power(2, least(i.fails - fr - 1, 12)), 600)) WHERE t.k = p_ip;
  END IF;
  RETURN jsonb_build_object('ok', true, 'wait_s', 0, 'global', gl, 'hot', hot, 'scope', gk, 'dk', dk, 'trust', tr);
END $$;
REVOKE ALL ON FUNCTION app_login_try4(text, text, text, text, int, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_try4(text, text, text, text, int, int, int) TO sora_app;
REVOKE EXECUTE ON FUNCTION app_login_try3(text, text, text, text, int, int, int, int) FROM sora_app;

-- الدفعة 13 (B): كل حساب اختبار أو تجريبي «(مثال)» يصير test=true بالقاعدة (نفس isTestUser: علامة test، أو DEMO_IDS، أو الاسم فيه اختبار/(مثال)/test/qa).
-- قبل التعديل: نسخة كاملة من كل صف بيتغير في backup_b13 (التطبيق ما يقراها). وبلاغات هالحسابات (غير بيانات المثال الأصلية #1001–#1006 وغير المرحّلة) تصير test بعد،
-- عشان تبقى عندهم بجهة الاختبار وتطلع من جهة الحقيقي.
CREATE TABLE IF NOT EXISTS backup_b13 (tbl text not null, tenant_id text not null, id text not null, data jsonb not null, at timestamptz not null default now(), primary key (tbl, tenant_id, id));
REVOKE ALL ON backup_b13 FROM sora_app;
-- الجداول عليها FORCE RLS، فالترحيل يمر على كل tenant ويضبط app.tenant_id له (نفس سياسة التطبيق)
DO $mig13$ DECLARE tn text; BEGIN
  FOR tn IN SELECT tenant_id FROM auth_lookup WHERE kind = 'tenant' LOOP
    PERFORM set_config('app.tenant_id', tn, true);
    INSERT INTO backup_b13 (tbl, tenant_id, id, data)
      SELECT 'users', tenant_id, id, data FROM users
       WHERE tenant_id = tn AND coalesce(data->>'test', 'false') <> 'true'
         AND (id IN ('u_rep1', 'u_rep2', 'u_tech1', 'u_tech2', 'u_tech3', 'u_admin') OR coalesce(data->>'name', '') ~* '(اختبار|\(مثال\)|\mtest\M|\mqa\M)')
    ON CONFLICT DO NOTHING;
    UPDATE users u SET data = u.data || '{"test": true}'::jsonb, updated_at = now()
      FROM backup_b13 b WHERE b.tbl = 'users' AND b.tenant_id = u.tenant_id AND b.id = u.id AND coalesce(u.data->>'test', 'false') <> 'true';
    INSERT INTO backup_b13 (tbl, tenant_id, id, data)
      SELECT 'maint_tickets', t.tenant_id, t.id, t.data FROM maint_tickets t JOIN users u ON u.tenant_id = t.tenant_id AND u.id = t.data->>'reporter_id'
       WHERE t.tenant_id = tn AND coalesce(t.data->>'test', 'false') <> 'true' AND u.data->>'test' = 'true'
         AND NOT coalesce(t.data->'events' @> '[{"type": "migrated"}]'::jsonb, false) AND t.no NOT BETWEEN 1001 AND 1006
    ON CONFLICT DO NOTHING;
    UPDATE maint_tickets t SET data = t.data || '{"test": true}'::jsonb
      FROM backup_b13 b WHERE b.tbl = 'maint_tickets' AND b.tenant_id = t.tenant_id AND b.id = t.id AND coalesce(t.data->>'test', 'false') <> 'true';
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $mig13$;
-- الدفعة 14 (ع8-1، الخيار 1 من غوجي): يرجع حد كلّي للتخمين الموزّع بدون ما يوقف الموظفين.
-- IP «معروف» = صار منه دخول صحيح لحساب حقيقي خلال 30 يوم (يتسجل لكل tenant في login_known_ip. قبل التحقق ما نعرف الفندق، فأي tenant يكفي).
-- للـ IP الجديد (مو معروف) وجهاز غير موثوق:
--   (1) بوضع الحماية (العداد العام g وصل السقف): أول طلب منه ياخذ تأخير p_ndelay ثانية قبل التحقق من الرمز (الرمز ما ينفحص أصلًا).
--   (2) سقف كلّي خاص بالـ IP الجديدة 'gn' (p_nhard بكل 10 دقائق). فوقه الـ IP الجديدة تنتظر نهاية النافذة. والدخول الصحيح يرجّع محاولته منه.
-- الـ IP المعروفة: نفس الدفعة 13، بس أقصى تأخير بوضع الحماية p_kmax (60 ثانية) بدل 600. والأجهزة الموثوقة تمر مثل قبل (عدّاد t:<tenant>).
CREATE TABLE IF NOT EXISTS login_known_ip (ip text not null, tenant_id text not null, last_ok timestamptz not null default now(), primary key (ip, tenant_id));
REVOKE ALL ON login_known_ip FROM sora_app;
CREATE OR REPLACE FUNCTION app_login_try5(p_dev text, p_ip text, p_th text, p_dh text, p_free int, p_hard int, p_thard int, p_nhard int, p_ndelay int, p_kmax int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d login_throttle; i login_throttle; n login_throttle; tt text; tu text; dk text; gk text; gl int := 0; gw timestamptz; cap int; tr jsonb := NULL;
  hot boolean := false; hotp boolean := false; fr int; known boolean := false; gn int := 0; gnw timestamptz; mx int;
BEGIN
  IF p_th IS NOT NULL AND p_dh IS NOT NULL THEN
    UPDATE device_trust SET busy_until = now() + interval '30 seconds'
     WHERE h = p_th AND dh = p_dh AND revoked_at IS NULL AND created_at > now() - interval '90 days' AND (busy_until IS NULL OR busy_until < now())
     RETURNING tenant_id, user_id INTO tt, tu;
  END IF;
  IF tt IS NOT NULL THEN dk := 'tu:' || md5(tt || '|' || tu); tr := jsonb_build_object('tenant_id', tt, 'user_id', tu); ELSE dk := p_dev; END IF;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (dk, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    locks = CASE WHEN t.updated_at < now() - interval '24 hours' THEN 0 ELSE t.locks END,
    fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.win_start < now() - interval '15 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.win_start < now() - interval '15 minutes' THEN now() ELSE t.win_start END,
    updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
  RETURNING * INTO d;
  IF d.fails > p_free AND NOT coalesce(d.locked_until > now(), false) THEN
    UPDATE login_throttle t SET locks = d.locks + 1, fails = 0, win_start = now(), locked_until = now() + CASE WHEN d.locks + 1 = 1 THEN interval '15 minutes' ELSE interval '1 hour' END, updated_at = now() WHERE t.k = dk RETURNING * INTO d;
  END IF;
  IF d.locked_until > now() THEN
    IF tt IS NOT NULL THEN UPDATE device_trust SET busy_until = NULL WHERE h = p_th; END IF;
    RETURN jsonb_build_object('ok', false, 'why', 'dev', 'wait_s', ceil(extract(epoch FROM d.locked_until - now()))::int, 'global', 0);
  END IF;
  IF tt IS NULL THEN
    known := EXISTS (SELECT 1 FROM login_known_ip WHERE ip = p_ip AND last_ok > now() - interval '30 days');
    SELECT coalesce(t.fails, 0) >= p_hard INTO hotp FROM login_throttle t WHERE t.k = 'g' AND t.win_start > now() - interval '10 minutes';
    hotp := coalesce(hotp, false);
    INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (p_ip, 1, now())
    ON CONFLICT (k) DO UPDATE SET
      fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.updated_at < now() - interval '60 minutes' THEN 1 ELSE t.fails + 1 END,
      win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.updated_at < now() - interval '60 minutes' THEN now() ELSE t.win_start END,
      updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
    RETURNING * INTO i;
    IF i.locked_until > now() THEN
      UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk;
      RETURN jsonb_build_object('ok', false, 'why', 'ip', 'wait_s', ceil(extract(epoch FROM i.locked_until - now()))::int, 'global', 0);
    END IF;
    IF NOT known THEN
      -- (1) وضع الحماية: الـ IP الجديد ياخذ تأخير قبل التحقق، مرة لكل ساعة (صف 'n:<ip>')
      IF hotp THEN
        SELECT * INTO n FROM login_throttle t WHERE t.k = 'n:' || p_ip AND t.win_start > now() - interval '60 minutes';
        IF n.k IS NULL OR n.locked_until > now() THEN
          IF n.k IS NULL THEN
            INSERT INTO login_throttle AS t (k, fails, win_start, locked_until) VALUES ('n:' || p_ip, 0, now(), now() + make_interval(secs => p_ndelay))
            ON CONFLICT (k) DO UPDATE SET fails = 0, win_start = now(), locked_until = now() + make_interval(secs => p_ndelay), updated_at = now() RETURNING * INTO n;
          END IF;
          UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk OR t.k = p_ip;
          RETURN jsonb_build_object('ok', false, 'why', 'new', 'wait_s', greatest(1, ceil(extract(epoch FROM n.locked_until - now()))::int), 'global', 0);
        END IF;
      END IF;
      -- (2) السقف الكلّي للـ IP الجديدة
      INSERT INTO login_throttle AS t (k, fails, win_start) VALUES ('gn', 1, now())
      ON CONFLICT (k) DO UPDATE SET
        fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
        win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now()
      RETURNING fails, win_start INTO gn, gnw;
      IF gn > p_nhard THEN
        UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk OR t.k = p_ip OR t.k = 'gn';
        RETURN jsonb_build_object('ok', false, 'why', 'global', 'wait_s', greatest(1, ceil(extract(epoch FROM gnw + interval '10 minutes' - now()))::int), 'global', 0, 'new', true);
      END IF;
    END IF;
  END IF;
  gk := CASE WHEN tt IS NULL THEN 'g' ELSE 't:' || tt END; cap := CASE WHEN tt IS NULL THEN p_hard ELSE p_thard END;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (gk, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now()
  RETURNING fails, win_start INTO gl, gw;
  hot := gl > cap; fr := CASE WHEN hot THEN 0 ELSE p_free END; mx := CASE WHEN known THEN p_kmax ELSE 600 END;
  IF tt IS NULL AND i.fails > fr THEN
    UPDATE login_throttle t SET locked_until = now() + make_interval(secs => least(5 * power(2, least(i.fails - fr - 1, 12)), mx)) WHERE t.k = p_ip;
  END IF;
  RETURN jsonb_build_object('ok', true, 'wait_s', 0, 'global', gl, 'hot', hot, 'scope', gk, 'dk', dk, 'trust', tr, 'new', tt IS NULL AND NOT known, 'known', known, 'gn', gn);
END $$;
REVOKE ALL ON FUNCTION app_login_try5(text, text, text, text, int, int, int, int, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_try5(text, text, text, text, int, int, int, int, int, int) TO sora_app;
REVOKE EXECUTE ON FUNCTION app_login_try4(text, text, text, text, int, int, int) FROM sora_app;
-- ok6 = ok5 + (p_new: يرجّع محاولة 'gn' للدخول الصحيح من IP جديد) + تسجيل الـ IP كمعروف للفندق بعد دخول صحيح لحساب حقيقي (الاختبار ما يسجّل)
CREATE OR REPLACE FUNCTION app_login_ok6(p_dk text, p_ip text, p_scope text, p_th text, p_mine boolean, p_free int, p_tenant text, p_user text, p_test boolean, p_ulim int, p_shard int, p_new boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb;
BEGIN
  r := app_login_ok5(p_dk, p_ip, p_scope, p_th, p_mine, p_free, p_tenant, p_user, p_test, p_ulim, p_shard);
  IF p_new AND p_user IS NOT NULL AND p_user <> '' THEN UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = 'gn'; END IF;
  IF (r->>'ok')::boolean AND NOT p_test AND p_user IS NOT NULL AND p_user <> '' AND p_tenant IS NOT NULL AND p_tenant <> '' THEN
    INSERT INTO login_known_ip AS k (ip, tenant_id, last_ok) VALUES (p_ip, p_tenant, now()) ON CONFLICT (ip, tenant_id) DO UPDATE SET last_ok = now();
    DELETE FROM login_throttle t WHERE t.k = 'n:' || p_ip;
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION app_login_ok6(text, text, text, text, boolean, int, text, text, boolean, int, int, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_ok6(text, text, text, text, boolean, int, text, text, boolean, int, int, boolean) TO sora_app;
REVOKE EXECUTE ON FUNCTION app_login_ok5(text, text, text, text, boolean, int, text, text, boolean, int, int) FROM sora_app;
DELETE FROM login_known_ip WHERE last_ok < now() - interval '60 days'; -- (د17: التنظيف على 7 أيام تحت، بعد النسخة backup_b17_known_ip)

-- الدفعة 16 (ع9-1 + م9-1، أمر غوجي 7:21ص 14 نوفمبر). قبل أي تغيير: نسخة من login_known_ip في backup_b16_known_ip (التطبيق ما يقراها).
--  ع9-1: IP «معروف» يصير بس بدخول صحيح لحساب حقيقي ينحسب على حده ('us:'، يعني جهاز غير موثوق ومستخدم حقيقي). الموثوق والاختبار ما يسجّلون.
--        حد التسجيل: 3 IP جديدة معروفة لكل حساب باليوم ('ku:')، و30 لكل فندق باليوم ('kt:'). المعروف ينتهي بعد 7 أيام بدون دخول صحيح منه.
--        غلطات الـ IP المعروفة لها عدّاد كلّي 'gk' (100 بكل 10 دقائق). فوقه ما نرفض: المعروف يفقد ميزته ويتبطّأ مثل الجديد بوضع الحماية.
--        أقصى تأخير المعروف 60 ثانية (تجربة v9، الدفعة 15) يبقى. المعروف فوق 'gk' يرجع لأقصى 600 مثل الجديد.
--  م9-1: ما فيه رفض «مزدحم» (انشال سقف 'gn'). بوضع الحماية: كل محاولة من IP جديد (أو معروف فوق 'gk') تنتظر 60 ثانية ثابتة قبل فحص الرمز
--        (صف 'n:<ip>': التذكرة تنصرف لمحاولة وحدة). الرسالة err.protect بلغة المستخدم مع عدّ تنازلي. والموثوق ما تغيّر.
CREATE TABLE IF NOT EXISTS backup_b16_known_ip (ip text not null, tenant_id text not null, last_ok timestamptz not null, at timestamptz not null default now(), primary key (ip, tenant_id));
REVOKE ALL ON backup_b16_known_ip FROM sora_app;
INSERT INTO backup_b16_known_ip (ip, tenant_id, last_ok) SELECT ip, tenant_id, last_ok FROM login_known_ip ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION app_login_try6(p_dev text, p_ip text, p_th text, p_dh text, p_free int, p_hard int, p_thard int, p_khard int, p_pwait int, p_kmax int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d login_throttle; i login_throttle; n login_throttle; tt text; tu text; dk text; gk text; gl int := 0; gw timestamptz; cap int; tr jsonb := NULL;
  hot boolean := false; hotp boolean := false; fr int; known boolean := false; kc boolean := false; kn int := 0; slow boolean := false; prot boolean := false; mx int;
BEGIN
  IF p_th IS NOT NULL AND p_dh IS NOT NULL THEN
    UPDATE device_trust SET busy_until = now() + interval '30 seconds'
     WHERE h = p_th AND dh = p_dh AND revoked_at IS NULL AND created_at > now() - interval '90 days' AND (busy_until IS NULL OR busy_until < now())
     RETURNING tenant_id, user_id INTO tt, tu;
  END IF;
  IF tt IS NOT NULL THEN dk := 'tu:' || md5(tt || '|' || tu); tr := jsonb_build_object('tenant_id', tt, 'user_id', tu); ELSE dk := p_dev; END IF;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (dk, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    locks = CASE WHEN t.updated_at < now() - interval '24 hours' THEN 0 ELSE t.locks END,
    fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.win_start < now() - interval '15 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.win_start < now() - interval '15 minutes' THEN now() ELSE t.win_start END,
    updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
  RETURNING * INTO d;
  IF d.fails > p_free AND NOT coalesce(d.locked_until > now(), false) THEN
    UPDATE login_throttle t SET locks = d.locks + 1, fails = 0, win_start = now(), locked_until = now() + CASE WHEN d.locks + 1 = 1 THEN interval '15 minutes' ELSE interval '1 hour' END, updated_at = now() WHERE t.k = dk RETURNING * INTO d;
  END IF;
  IF d.locked_until > now() THEN
    IF tt IS NOT NULL THEN UPDATE device_trust SET busy_until = NULL WHERE h = p_th; END IF;
    RETURN jsonb_build_object('ok', false, 'why', 'dev', 'wait_s', ceil(extract(epoch FROM d.locked_until - now()))::int, 'global', 0);
  END IF;
  IF tt IS NULL THEN
    known := EXISTS (SELECT 1 FROM login_known_ip WHERE ip = p_ip AND last_ok > now() - interval '7 days');
    SELECT coalesce(t.fails, 0) >= p_hard INTO hotp FROM login_throttle t WHERE t.k = 'g' AND t.win_start > now() - interval '10 minutes';
    hotp := coalesce(hotp, false);
    INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (p_ip, 1, now())
    ON CONFLICT (k) DO UPDATE SET
      fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.updated_at < now() - interval '60 minutes' THEN 1 ELSE t.fails + 1 END,
      win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.updated_at < now() - interval '60 minutes' THEN now() ELSE t.win_start END,
      updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
    RETURNING * INTO i;
    IF i.locked_until > now() THEN
      UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk;
      RETURN jsonb_build_object('ok', false, 'why', 'ip', 'wait_s', ceil(extract(epoch FROM i.locked_until - now()))::int, 'global', 0);
    END IF;
    IF known THEN -- ع9-1 (4): عدّاد غلطات المعروف الكلّي. النجاح يرجّع محاولته (app_login_ok7)
      INSERT INTO login_throttle AS t (k, fails, win_start) VALUES ('gk', 1, now())
      ON CONFLICT (k) DO UPDATE SET
        fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
        win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now()
      RETURNING fails INTO kn;
      kc := true;
      IF kn > p_khard THEN known := false; slow := true; END IF; -- فوق السقف: يتبطّأ مثل الجديد، ما ينرفض
    END IF;
    IF (NOT known AND hotp) OR slow THEN -- م9-1: انتظار ثابت قبل فحص الرمز، تذكرة لكل محاولة
      SELECT * INTO n FROM login_throttle t WHERE t.k = 'n:' || p_ip;
      IF n.k IS NULL OR n.fails >= 1 OR n.win_start < now() - interval '60 minutes' THEN
        INSERT INTO login_throttle AS t (k, fails, win_start, locked_until) VALUES ('n:' || p_ip, 0, now(), now() + make_interval(secs => p_pwait))
        ON CONFLICT (k) DO UPDATE SET fails = 0, win_start = now(), locked_until = now() + make_interval(secs => p_pwait), updated_at = now() RETURNING * INTO n;
        UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk OR t.k = p_ip OR (kc AND t.k = 'gk');
        RETURN jsonb_build_object('ok', false, 'why', 'protect', 'wait_s', p_pwait, 'global', 0);
      ELSIF n.locked_until > now() THEN
        UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk OR t.k = p_ip OR (kc AND t.k = 'gk');
        RETURN jsonb_build_object('ok', false, 'why', 'protect', 'wait_s', greatest(1, ceil(extract(epoch FROM n.locked_until - now()))::int), 'global', 0);
      END IF;
      UPDATE login_throttle t SET fails = 1, updated_at = now() WHERE t.k = 'n:' || p_ip; prot := true; -- انتظر وخلص: هالمحاولة تنفحص، والتذكرة انصرفت
    END IF;
  END IF;
  gk := CASE WHEN tt IS NULL THEN 'g' ELSE 't:' || tt END; cap := CASE WHEN tt IS NULL THEN p_hard ELSE p_thard END;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (gk, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now()
  RETURNING fails, win_start INTO gl, gw;
  hot := gl > cap; fr := CASE WHEN hot THEN 0 ELSE p_free END; mx := CASE WHEN known THEN p_kmax ELSE 600 END;
  IF tt IS NULL AND i.fails > fr THEN
    UPDATE login_throttle t SET locked_until = now() + make_interval(secs => least(5 * power(2, least(i.fails - fr - 1, 12)), mx)) WHERE t.k = p_ip;
  END IF;
  RETURN jsonb_build_object('ok', true, 'wait_s', 0, 'global', gl, 'hot', hot, 'scope', gk, 'dk', dk, 'trust', tr, 'new', tt IS NULL AND NOT known, 'known', known, 'kc', kc, 'kn', kn, 'slow', slow, 'protect', prot);
END $$;
REVOKE ALL ON FUNCTION app_login_try6(text, text, text, text, int, int, int, int, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_try6(text, text, text, text, int, int, int, int, int, int) TO sora_app;
REVOKE EXECUTE ON FUNCTION app_login_try5(text, text, text, text, int, int, int, int, int, int) FROM sora_app;
-- ok7 = ok5 + (p_kc: يرجّع محاولة 'gk') + تسجيل IP معروف بشروط ع9-1: نجاح بنطاق 'g' (انحسب على 'us:') لحساب حقيقي، وبحد 3 للحساب و30 للفندق باليوم
CREATE OR REPLACE FUNCTION app_login_ok7(p_dk text, p_ip text, p_scope text, p_th text, p_mine boolean, p_free int, p_tenant text, p_user text, p_test boolean, p_ulim int, p_shard int, p_kc boolean, p_kday int, p_tday int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb; uk text; tk text; un int; tn int;
BEGIN
  r := app_login_ok5(p_dk, p_ip, p_scope, p_th, p_mine, p_free, p_tenant, p_user, p_test, p_ulim, p_shard);
  IF p_kc AND p_user IS NOT NULL AND p_user <> '' THEN UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = 'gk'; END IF;
  IF (r->>'ok')::boolean AND p_scope = 'g' AND NOT p_test AND p_user IS NOT NULL AND p_user <> '' AND p_tenant IS NOT NULL AND p_tenant <> '' THEN
    DELETE FROM login_throttle t WHERE t.k = 'n:' || p_ip;
    IF EXISTS (SELECT 1 FROM login_known_ip WHERE ip = p_ip AND tenant_id = p_tenant AND last_ok > now() - interval '7 days') THEN
      UPDATE login_known_ip SET last_ok = now() WHERE ip = p_ip AND tenant_id = p_tenant;
      r := r || jsonb_build_object('known', 'refresh');
    ELSE
      uk := 'ku:' || md5(p_tenant || '|' || p_user); tk := 'kt:' || p_tenant;
      PERFORM pg_advisory_xact_lock(hashtext(tk));
      SELECT CASE WHEN t.win_start < now() - interval '24 hours' THEN 0 ELSE t.fails END INTO un FROM login_throttle t WHERE t.k = uk;
      SELECT CASE WHEN t.win_start < now() - interval '24 hours' THEN 0 ELSE t.fails END INTO tn FROM login_throttle t WHERE t.k = tk;
      IF coalesce(un, 0) < p_kday AND coalesce(tn, 0) < p_tday THEN
        INSERT INTO login_known_ip AS k (ip, tenant_id, last_ok) VALUES (p_ip, p_tenant, now()) ON CONFLICT (ip, tenant_id) DO UPDATE SET last_ok = now();
        INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (uk, 1, now())
        ON CONFLICT (k) DO UPDATE SET fails = CASE WHEN t.win_start < now() - interval '24 hours' THEN 1 ELSE t.fails + 1 END,
          win_start = CASE WHEN t.win_start < now() - interval '24 hours' THEN now() ELSE t.win_start END, updated_at = now();
        INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (tk, 1, now())
        ON CONFLICT (k) DO UPDATE SET fails = CASE WHEN t.win_start < now() - interval '24 hours' THEN 1 ELSE t.fails + 1 END,
          win_start = CASE WHEN t.win_start < now() - interval '24 hours' THEN now() ELSE t.win_start END, updated_at = now();
        r := r || jsonb_build_object('known', 'new');
      ELSE
        r := r || jsonb_build_object('known', 'limit');
      END IF;
    END IF;
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION app_login_ok7(text, text, text, text, boolean, int, text, text, boolean, int, int, boolean, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_ok7(text, text, text, text, boolean, int, text, text, boolean, int, int, boolean, int, int) TO sora_app;
REVOKE EXECUTE ON FUNCTION app_login_ok6(text, text, text, text, boolean, int, text, text, boolean, int, int, boolean) FROM sora_app;
DELETE FROM login_throttle WHERE k = 'gn'; -- عدّاد السقف الملغي

-- الدفعة 17 (ع10-1، شرط حاجز من حكم الدفعة 16 + ع9-1 + ن10-1). قبل أي تغيير: نسخة login_known_ip في backup_b17_known_ip.
--  ع10-1 (البديل 1 من حكم الدفعة 16، مواصفة غوجي 8:13): سقف كلّي على مسار الـ IP الجديدة (مو معروف ولا جهاز موثوق) = دلو رموز 'gb'
--         (رمز كل 15 ث، سعة 40 = 40/10 دقائق مثل الدفعة 12). يعدّ كل فحص حتى بوضع الحماية. فوق السقف ما فيه رفض: انتظار قبل الفحص
--         يتصاعد 60 ← 120 ← 300 ثانية مع استمرار الهجوم ('gp'، مستوى كل 10 دقائق)، وما ينزل عن دور الدلو المحجوز ('n:<ip>').
--         + البديل 3: عدّاد لكل نطاق /24 (/48 لـ IPv6). الأجهزة الموثوقة والـ IP المعروفة ما يتأثرون.
--  ع9-1: أقصى تأخير 60 ثانية للمعروف بوضع الحماية بس، وبرّاه 600.
--  ن10-1: تنظيف login_known_ip على 7 أيام (نفس فحص «معروف»).
CREATE TABLE IF NOT EXISTS backup_b17_known_ip (ip text not null, tenant_id text not null, last_ok timestamptz not null, at timestamptz not null default now(), primary key (ip, tenant_id));
REVOKE ALL ON backup_b17_known_ip FROM sora_app;
INSERT INTO backup_b17_known_ip (ip, tenant_id, last_ok) SELECT ip, tenant_id, last_ok FROM login_known_ip ON CONFLICT DO NOTHING;
DELETE FROM login_known_ip WHERE last_ok < now() - interval '7 days';
CREATE OR REPLACE FUNCTION app_login_try7(p_dev text, p_ip text, p_net text, p_th text, p_dh text, p_free int, p_hard int, p_thard int, p_khard int, p_pwait int, p_kmax int, p_rate_s int, p_burst int, p_netfree int, p_netmax int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d login_throttle; i login_throttle; n login_throttle; q login_throttle; b login_throttle; nt login_throttle; gp login_throttle; tt text; tu text; dk text; gk text; gl int := 0; gw timestamptz; cap int; tr jsonb := NULL;
  hot boolean := false; hotp boolean := false; fr int; known boolean := false; kc boolean := false; kn int := 0; slow boolean := false; prot boolean := false; mx int;
  tat timestamptz; slot timestamptz; nb boolean := false; lvl int := 0; hotg boolean := false; room boolean; wy text;
BEGIN
  IF p_th IS NOT NULL AND p_dh IS NOT NULL THEN
    UPDATE device_trust SET busy_until = now() + interval '30 seconds'
     WHERE h = p_th AND dh = p_dh AND revoked_at IS NULL AND created_at > now() - interval '90 days' AND (busy_until IS NULL OR busy_until < now())
     RETURNING tenant_id, user_id INTO tt, tu;
  END IF;
  IF tt IS NOT NULL THEN dk := 'tu:' || md5(tt || '|' || tu); tr := jsonb_build_object('tenant_id', tt, 'user_id', tu); ELSE dk := p_dev; END IF;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (dk, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    locks = CASE WHEN t.updated_at < now() - interval '24 hours' THEN 0 ELSE t.locks END,
    fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.win_start < now() - interval '15 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.win_start < now() - interval '15 minutes' THEN now() ELSE t.win_start END,
    updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
  RETURNING * INTO d;
  IF d.fails > p_free AND NOT coalesce(d.locked_until > now(), false) THEN
    UPDATE login_throttle t SET locks = d.locks + 1, fails = 0, win_start = now(), locked_until = now() + CASE WHEN d.locks + 1 = 1 THEN interval '15 minutes' ELSE interval '1 hour' END, updated_at = now() WHERE t.k = dk RETURNING * INTO d;
  END IF;
  IF d.locked_until > now() THEN
    IF tt IS NOT NULL THEN UPDATE device_trust SET busy_until = NULL WHERE h = p_th; END IF;
    RETURN jsonb_build_object('ok', false, 'why', 'dev', 'wait_s', ceil(extract(epoch FROM d.locked_until - now()))::int, 'global', 0);
  END IF;
  IF tt IS NULL THEN
    known := EXISTS (SELECT 1 FROM login_known_ip WHERE ip = p_ip AND last_ok > now() - interval '7 days');
    SELECT coalesce(t.fails, 0) >= p_hard INTO hotg FROM login_throttle t WHERE t.k = 'g' AND t.win_start > now() - interval '10 minutes'; hotg := coalesce(hotg, false);
    hotp := hotg OR EXISTS (SELECT 1 FROM login_throttle t WHERE t.k = 'gp' AND t.locked_until > now()); -- ع10-1: مدة الحماية المتصاعدة
    INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (p_ip, 1, now())
    ON CONFLICT (k) DO UPDATE SET
      fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.updated_at < now() - interval '60 minutes' THEN 1 ELSE t.fails + 1 END,
      win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.updated_at < now() - interval '60 minutes' THEN now() ELSE t.win_start END,
      updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
    RETURNING * INTO i;
    IF i.locked_until > now() THEN
      UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk;
      RETURN jsonb_build_object('ok', false, 'why', 'ip', 'wait_s', ceil(extract(epoch FROM i.locked_until - now()))::int, 'global', 0);
    END IF;
    IF known THEN
      INSERT INTO login_throttle AS t (k, fails, win_start) VALUES ('gk', 1, now())
      ON CONFLICT (k) DO UPDATE SET
        fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
        win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now()
      RETURNING fails INTO kn;
      kc := true;
      IF kn > p_khard THEN known := false; slow := true; END IF;
    END IF;
    IF NOT known THEN -- ع10-1 (البديل 1 من الحكم): مسار الـ IP الجديدة (والمعروف فوق gk) عليه سقف كلّي يبطّئ وما يرفض
      nb := true;
      -- (أ) البديل 3: عدّاد لكل نطاق /24 (أو /48). فوق المجاني بالساعة، النطاق ينتظر (تصاعد لين p_netmax)
      SELECT * INTO nt FROM login_throttle t WHERE t.k = p_net;
      IF nt.locked_until > now() THEN
        UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk OR t.k = p_ip OR (kc AND t.k = 'gk');
        RETURN jsonb_build_object('ok', false, 'why', 'new', 'wait_s', greatest(1, ceil(extract(epoch FROM nt.locked_until - now()))::int), 'global', 0, 'net', true); -- رسالة «الشبكة»
      END IF;
      PERFORM pg_advisory_xact_lock(hashtext('gb'));
      SELECT * INTO q FROM login_throttle t WHERE t.k = 'n:' || p_ip;
      IF q.k IS NOT NULL AND q.fails = 0 AND q.locked_until > now() THEN -- لسا ينتظر دوره
        UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk OR t.k = p_ip OR (kc AND t.k = 'gk');
        wy := CASE WHEN q.locked_until - now() <= interval '300 seconds' THEN 'protect' ELSE 'queue' END; -- لين 300 ث: رسالة وضع الحماية بالثواني، وفوقها «دورك بعد»
        RETURN jsonb_build_object('ok', false, 'why', wy, 'wait_s', greatest(1, ceil(extract(epoch FROM q.locked_until - now()))::int), 'global', 0);
      ELSIF q.k IS NOT NULL AND q.fails = 0 AND q.locked_until > now() - interval '10 minutes' THEN -- جا دوره: رمزه محجوز من قبل، يُفحص الحين (تذكرة لمحاولة وحدة)
        UPDATE login_throttle t SET fails = 1, updated_at = now() WHERE t.k = 'n:' || p_ip; prot := true;
      ELSE
        -- (ب) السقف الكلّي = دلو رموز: رمز كل p_rate_s ثانية (15 = 240/ساعة) وسعة p_burst (40 = نفس سقف الدفعة 12: 40 بكل 10 دقائق).
        --     كل فحص من مسار الـ IP الجديدة ياخذ رمز، حتى بوضع الحماية (يبقى يعدّ).
        SELECT * INTO b FROM login_throttle t WHERE t.k = 'gb';
        tat := greatest(coalesce(b.locked_until, now()), now());
        room := tat + make_interval(secs => p_rate_s) - now() <= make_interval(secs => p_rate_s * p_burst);
        IF NOT hotp AND NOT slow AND room THEN -- المعروف فوق gk (slow) ينتظر مثل وضع الحماية
          INSERT INTO login_throttle AS t (k, fails, win_start, locked_until) VALUES ('gb', 1, now(), tat + make_interval(secs => p_rate_s))
          ON CONFLICT (k) DO UPDATE SET locked_until = tat + make_interval(secs => p_rate_s), fails = t.fails + 1, updated_at = now();
        ELSE
          -- فوق السقف (أو وضع الحماية): انتظار قبل الفحص يتصاعد مع استمرار الهجوم: 60 ← 120 ← 300 ثانية (مستوى كل 10 دقائق)،
          -- وما ينزل عن دور الدلو، فالمجموع الكلّي ما يتعدى السقف مهما كثرت الـ IP. ما فيه رفض ولا «مزدحم».
          SELECT * INTO gp FROM login_throttle t WHERE t.k = 'gp';
          IF hotg OR slow OR NOT room THEN -- الهجوم مستمر (العداد العام ساخن أو السقف فاضي): نمدّد الحماية 10 دقائق، والمستوى يطلع كل 10 دقائق
            IF gp.k IS NULL OR gp.locked_until < now() THEN lvl := 1;
            ELSIF gp.win_start < now() - interval '10 minutes' THEN lvl := least(gp.fails + 1, 3);
            ELSE lvl := greatest(gp.fails, 1); END IF;
            INSERT INTO login_throttle AS t (k, fails, win_start, locked_until) VALUES ('gp', lvl, now(), now() + interval '10 minutes')
            ON CONFLICT (k) DO UPDATE SET fails = lvl, win_start = CASE WHEN lvl <> t.fails OR t.locked_until < now() THEN now() ELSE t.win_start END, locked_until = now() + interval '10 minutes', updated_at = now();
          ELSE lvl := greatest(coalesce(gp.fails, 1), 1); END IF; -- الهجوم وقف: باقي مدة الحماية بس، بدون تمديد (الدخول العادي ما يطوّلها)
          slot := greatest(tat + make_interval(secs => p_rate_s) - make_interval(secs => p_rate_s * p_burst), now() + make_interval(secs => p_pwait * CASE lvl WHEN 1 THEN 1 WHEN 2 THEN 2 ELSE 5 END));
          INSERT INTO login_throttle AS t (k, fails, win_start, locked_until) VALUES ('gb', 1, now(), tat + make_interval(secs => p_rate_s))
          ON CONFLICT (k) DO UPDATE SET locked_until = tat + make_interval(secs => p_rate_s), fails = t.fails + 1, updated_at = now();
          INSERT INTO login_throttle AS t (k, fails, win_start, locked_until) VALUES ('n:' || p_ip, 0, now(), slot)
          ON CONFLICT (k) DO UPDATE SET fails = 0, win_start = now(), locked_until = slot, updated_at = now();
          UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk OR t.k = p_ip OR (kc AND t.k = 'gk');
          wy := CASE WHEN slot - now() <= interval '300 seconds' THEN 'protect' ELSE 'queue' END;
          RETURN jsonb_build_object('ok', false, 'why', wy, 'wait_s', greatest(1, ceil(extract(epoch FROM slot - now()))::int), 'global', 0, 'lvl', lvl);
        END IF;
      END IF;
      -- (ج) عدّ النطاق للمحاولات اللي وصلت الفحص
      INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (p_net, 1, now())
      ON CONFLICT (k) DO UPDATE SET
        fails = CASE WHEN t.win_start < now() - interval '60 minutes' THEN 1 ELSE t.fails + 1 END,
        win_start = CASE WHEN t.win_start < now() - interval '60 minutes' THEN now() ELSE t.win_start END, updated_at = now()
      RETURNING * INTO nt;
      IF nt.fails > p_netfree THEN
        UPDATE login_throttle t SET locked_until = now() + make_interval(secs => least(15 * power(2, least(nt.fails - p_netfree - 1, 12)), p_netmax)) WHERE t.k = p_net;
      END IF;
    END IF;
  END IF;
  gk := CASE WHEN tt IS NULL THEN 'g' ELSE 't:' || tt END; cap := CASE WHEN tt IS NULL THEN p_hard ELSE p_thard END;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (gk, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now()
  RETURNING fails, win_start INTO gl, gw;
  hot := gl > cap;
  fr := CASE WHEN hot THEN 0 ELSE p_free END; mx := CASE WHEN known AND (hot OR hotp) THEN p_kmax ELSE 600 END; -- ع9-1: 60 للمعروف بوضع الحماية بس
  IF tt IS NULL AND i.fails > fr THEN
    UPDATE login_throttle t SET locked_until = now() + make_interval(secs => least(5 * power(2, least(i.fails - fr - 1, 12)), mx)) WHERE t.k = p_ip;
  END IF;
  RETURN jsonb_build_object('ok', true, 'wait_s', 0, 'global', gl, 'hot', hot OR hotp, 'scope', gk, 'dk', dk, 'trust', tr, 'new', tt IS NULL AND NOT known, 'known', known, 'kc', kc, 'kn', kn, 'slow', slow, 'protect', prot, 'nb', nb);
END $$;
REVOKE ALL ON FUNCTION app_login_try7(text, text, text, text, text, int, int, int, int, int, int, int, int, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_try7(text, text, text, text, text, int, int, int, int, int, int, int, int, int, int) TO sora_app;
REVOKE EXECUTE ON FUNCTION app_login_try6(text, text, text, text, int, int, int, int, int, int) FROM sora_app;
-- ok8 = ok7 + نجاح من مسار الـ IP الجديدة يرجّع محاولته من عدّاد النطاق /24 (الدلو ما يرجع: الرمز انصرف على فحص فعلي)
CREATE OR REPLACE FUNCTION app_login_ok8(p_dk text, p_ip text, p_net text, p_scope text, p_th text, p_mine boolean, p_free int, p_tenant text, p_user text, p_test boolean, p_ulim int, p_shard int, p_kc boolean, p_kday int, p_tday int, p_nb boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb;
BEGIN
  r := app_login_ok7(p_dk, p_ip, p_scope, p_th, p_mine, p_free, p_tenant, p_user, p_test, p_ulim, p_shard, p_kc, p_kday, p_tday);
  IF p_nb AND p_user IS NOT NULL AND p_user <> '' AND p_net IS NOT NULL THEN
    UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = p_net;
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION app_login_ok8(text, text, text, text, text, boolean, int, text, text, boolean, int, int, boolean, int, int, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_ok8(text, text, text, text, text, boolean, int, text, text, boolean, int, int, boolean, int, int, boolean) TO sora_app;
REVOKE EXECUTE ON FUNCTION app_login_ok7(text, text, text, text, boolean, int, text, text, boolean, int, int, boolean, int, int) FROM sora_app;

-- الدفعة 18 (حكم الدفعة 17: ع11-1 + م10-1 + ن10-1، وأمر غوجي 9:08 + توضيح 9:09). إضافات بس (جدول جديد + دوال)، ما فيه تعديل بيانات، فالرجوع = نشر 0404bcf (يرجّع صلاحيات try7/ok8 تلقائيًا).
--  ع11-1: حد أعلى صلب للانتظار (p_maxwait = 600 ث)، ودلو لكل فندق (gb:<فندق>) للأجهزة اللي فندقها معروف، والدلو المشترك للباقي.
--  م10-1: المعروف أقصاه 60 ث دايمًا؛ سقف غلط لكل IP معروف (kf:، بالساعة) فوقه يفقد ميزته وينبّه؛ وgk لكل فندق.
CREATE OR REPLACE FUNCTION app_login_try8(p_dev text, p_ip text, p_net text, p_th text, p_dh text, p_free int, p_hard int, p_thard int, p_khard int, p_pwait int, p_kmax int, p_rate_s int, p_burst int, p_netfree int, p_netmax int, p_hint text, p_maxwait int, p_kipcap int, p_mode text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d login_throttle; i login_throttle; n login_throttle; q login_throttle; b login_throttle; nt login_throttle; gp login_throttle; tt text; tu text; dk text; gk text; gl int := 0; gw timestamptz; cap int; tr jsonb := NULL;
  hot boolean := false; hotp boolean := false; fr int; known boolean := false; kc boolean := false; kn int := 0; slow boolean := false; prot boolean := false; mx int;
  tat timestamptz; slot timestamptz; nb boolean := false; lvl int := 0; hotg boolean := false; room boolean; wy text;
  kt text; gkk text := 'gk'; kcap boolean := false; bk text := 'gb'; gpk text := 'gp'; kf int; gtn int; gw2 timestamptz;
BEGIN
  IF p_th IS NOT NULL AND p_dh IS NOT NULL THEN
    UPDATE device_trust SET busy_until = now() + interval '30 seconds'
     WHERE h = p_th AND dh = p_dh AND revoked_at IS NULL AND created_at > now() - interval '90 days' AND (busy_until IS NULL OR busy_until < now())
     RETURNING tenant_id, user_id INTO tt, tu;
  END IF;
  IF tt IS NOT NULL THEN dk := 'tu:' || md5(tt || '|' || tu); tr := jsonb_build_object('tenant_id', tt, 'user_id', tu); ELSE dk := p_dev; END IF;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (dk, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    locks = CASE WHEN t.updated_at < now() - interval '24 hours' THEN 0 ELSE t.locks END,
    fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.win_start < now() - interval '15 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.win_start < now() - interval '15 minutes' THEN now() ELSE t.win_start END,
    updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
  RETURNING * INTO d;
  IF d.fails > p_free AND NOT coalesce(d.locked_until > now(), false) THEN
    UPDATE login_throttle t SET locks = d.locks + 1, fails = 0, win_start = now(), locked_until = now() + CASE WHEN d.locks + 1 = 1 THEN interval '15 minutes' ELSE interval '1 hour' END, updated_at = now() WHERE t.k = dk RETURNING * INTO d;
  END IF;
  IF d.locked_until > now() THEN
    IF tt IS NOT NULL THEN UPDATE device_trust SET busy_until = NULL WHERE h = p_th; END IF;
    RETURN jsonb_build_object('ok', false, 'why', 'dev', 'wait_s', ceil(extract(epoch FROM d.locked_until - now()))::int, 'global', 0);
  END IF;
  IF tt IS NULL THEN
    -- د18: «معروف» لفندق محدد (kt)، وعدّاد غلطاته لكل فندق gk:<فندق>، وسقف غلط لكل IP معروف (kf:) فوقه يفقد ميزته وينبّه المسؤول
    SELECT k.tenant_id INTO kt FROM login_known_ip k WHERE k.ip = p_ip AND k.last_ok > now() - interval '7 days' ORDER BY k.last_ok DESC LIMIT 1;
    known := kt IS NOT NULL AND p_mode = 'pin';
    IF known THEN
      gkk := 'gk:' || kt;
      SELECT t.fails INTO kf FROM login_throttle t WHERE t.k = 'kf:' || p_ip AND t.win_start > now() - interval '60 minutes';
      IF coalesce(kf, 0) >= p_kipcap THEN known := false; kcap := true; END IF;
    END IF;
    SELECT coalesce(t.fails, 0) >= p_hard INTO hotg FROM login_throttle t WHERE t.k = 'g' AND t.win_start > now() - interval '10 minutes'; hotg := coalesce(hotg, false);
    hotp := hotg OR EXISTS (SELECT 1 FROM login_throttle t WHERE t.k = 'gp' AND t.locked_until > now()); -- ع10-1: مدة الحماية المتصاعدة
    INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (p_ip, 1, now())
    ON CONFLICT (k) DO UPDATE SET
      fails = CASE WHEN t.locked_until > now() THEN t.fails WHEN t.updated_at < now() - interval '60 minutes' THEN 1 ELSE t.fails + 1 END,
      win_start = CASE WHEN t.locked_until > now() THEN t.win_start WHEN t.updated_at < now() - interval '60 minutes' THEN now() ELSE t.win_start END,
      updated_at = CASE WHEN t.locked_until > now() THEN t.updated_at ELSE now() END
    RETURNING * INTO i;
    IF i.locked_until > now() THEN
      UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk;
      RETURN jsonb_build_object('ok', false, 'why', 'ip', 'wait_s', ceil(extract(epoch FROM i.locked_until - now()))::int, 'global', 0);
    END IF;
    IF p_mode = 'pin' THEN
    IF known THEN
      INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (gkk, 1, now())
      ON CONFLICT (k) DO UPDATE SET
        fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
        win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now()
      RETURNING fails INTO kn;
      kc := true;
      IF kn > p_khard THEN known := false; slow := true; END IF;
    END IF;
    IF NOT known THEN -- ع10-1 (البديل 1 من الحكم): مسار الـ IP الجديدة (والمعروف فوق gk) عليه سقف كلّي يبطّئ وما يرفض
      nb := true;
      -- د18 (ع11-1): دلو لكل فندق لو الجهاز معروف فندقه (p_hint)، والفحص وقتها على مستخدمي هالفندق بس. بدون فندق: الدلو المشترك
      IF p_hint IS NOT NULL THEN bk := 'gb:' || p_hint; gpk := 'gp:' || p_hint; END IF;
      hotp := (p_hint IS NULL AND hotg) OR EXISTS (SELECT 1 FROM login_throttle t WHERE t.k = gpk AND t.locked_until > now());
      -- (أ) البديل 3: عدّاد لكل نطاق /24 (أو /48). فوق المجاني بالساعة، النطاق ينتظر (تصاعد لين p_netmax)
      SELECT * INTO nt FROM login_throttle t WHERE t.k = p_net;
      IF nt.locked_until > now() THEN
        UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk OR t.k = p_ip OR (kc AND t.k = gkk);
        RETURN jsonb_build_object('ok', false, 'why', 'new', 'wait_s', greatest(1, ceil(extract(epoch FROM nt.locked_until - now()))::int), 'global', 0, 'net', true); -- رسالة «الشبكة»
      END IF;
      PERFORM pg_advisory_xact_lock(hashtext(bk));
      SELECT * INTO q FROM login_throttle t WHERE t.k = 'n:' || p_ip;
      IF q.k IS NOT NULL AND q.fails = 0 AND q.locked_until > now() THEN -- لسا ينتظر دوره
        UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk OR t.k = p_ip OR (kc AND t.k = gkk);
        wy := CASE WHEN q.locked_until - now() <= interval '300 seconds' THEN 'protect' ELSE 'queue' END; -- لين 300 ث: رسالة وضع الحماية بالثواني، وفوقها «دورك بعد»
        RETURN jsonb_build_object('ok', false, 'why', wy, 'wait_s', greatest(1, ceil(extract(epoch FROM q.locked_until - now()))::int), 'global', 0);
      ELSIF q.k IS NOT NULL AND q.fails = 0 AND q.locked_until > now() - interval '10 minutes' THEN -- جا دوره: رمزه محجوز من قبل، يُفحص الحين (تذكرة لمحاولة وحدة)
        UPDATE login_throttle t SET fails = 1, updated_at = now() WHERE t.k = 'n:' || p_ip; prot := true;
      ELSE
        -- (ب) السقف الكلّي = دلو رموز: رمز كل p_rate_s ثانية (15 = 240/ساعة) وسعة p_burst (40 = نفس سقف الدفعة 12: 40 بكل 10 دقائق).
        --     كل فحص من مسار الـ IP الجديدة ياخذ رمز، حتى بوضع الحماية (يبقى يعدّ).
        SELECT * INTO b FROM login_throttle t WHERE t.k = bk;
        tat := greatest(coalesce(b.locked_until, now()), now());
        room := tat + make_interval(secs => p_rate_s) - now() <= make_interval(secs => p_rate_s * p_burst);
        IF NOT hotp AND NOT slow AND room THEN -- المعروف فوق gk (slow) ينتظر مثل وضع الحماية
          INSERT INTO login_throttle AS t (k, fails, win_start, locked_until) VALUES (bk, 1, now(), tat + make_interval(secs => p_rate_s))
          ON CONFLICT (k) DO UPDATE SET locked_until = tat + make_interval(secs => p_rate_s), fails = t.fails + 1, updated_at = now();
        ELSE
          -- فوق السقف (أو وضع الحماية): انتظار قبل الفحص يتصاعد مع استمرار الهجوم: 60 ← 120 ← 300 ثانية (مستوى كل 10 دقائق)،
          -- وما ينزل عن دور الدلو، فالمجموع الكلّي ما يتعدى السقف مهما كثرت الـ IP. ما فيه رفض ولا «مزدحم».
          SELECT * INTO gp FROM login_throttle t WHERE t.k = gpk;
          IF (p_hint IS NULL AND hotg) OR slow OR NOT room THEN -- الهجوم مستمر (العداد العام ساخن أو السقف فاضي): نمدّد الحماية 10 دقائق، والمستوى يطلع كل 10 دقائق
            IF gp.k IS NULL OR gp.locked_until < now() THEN lvl := 1;
            ELSIF gp.win_start < now() - interval '10 minutes' THEN lvl := least(gp.fails + 1, 3);
            ELSE lvl := greatest(gp.fails, 1); END IF;
            INSERT INTO login_throttle AS t (k, fails, win_start, locked_until) VALUES (gpk, lvl, now(), now() + interval '10 minutes')
            ON CONFLICT (k) DO UPDATE SET fails = lvl, win_start = CASE WHEN lvl <> t.fails OR t.locked_until < now() THEN now() ELSE t.win_start END, locked_until = now() + interval '10 minutes', updated_at = now();
          ELSE lvl := greatest(coalesce(gp.fails, 1), 1); END IF; -- الهجوم وقف: باقي مدة الحماية بس، بدون تمديد (الدخول العادي ما يطوّلها)
          slot := greatest(tat + make_interval(secs => p_rate_s) - make_interval(secs => p_rate_s * p_burst), now() + make_interval(secs => p_pwait * CASE lvl WHEN 1 THEN 1 WHEN 2 THEN 2 ELSE 5 END));
          IF slot - now() > make_interval(secs => p_maxwait) THEN -- د18 (ع11-1): حد أعلى صلب للانتظار. ما نحجز دور أبعد؛ الجهاز ينتظر الحد ويقدر المسؤول يعتمده أو يعطيه رمز مؤقت
            UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk OR t.k = p_ip OR (kc AND t.k = gkk);
            RETURN jsonb_build_object('ok', false, 'why', 'full', 'wait_s', p_maxwait, 'global', 0, 'lvl', lvl);
          END IF;
          INSERT INTO login_throttle AS t (k, fails, win_start, locked_until) VALUES (bk, 1, now(), tat + make_interval(secs => p_rate_s))
          ON CONFLICT (k) DO UPDATE SET locked_until = tat + make_interval(secs => p_rate_s), fails = t.fails + 1, updated_at = now();
          INSERT INTO login_throttle AS t (k, fails, win_start, locked_until) VALUES ('n:' || p_ip, 0, now(), slot)
          ON CONFLICT (k) DO UPDATE SET fails = 0, win_start = now(), locked_until = slot, updated_at = now();
          UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk OR t.k = p_ip OR (kc AND t.k = gkk);
          wy := CASE WHEN slot - now() <= interval '300 seconds' THEN 'protect' ELSE 'queue' END;
          RETURN jsonb_build_object('ok', false, 'why', wy, 'wait_s', greatest(1, ceil(extract(epoch FROM slot - now()))::int), 'global', 0, 'lvl', lvl);
        END IF;
      END IF;
      -- (ج) عدّ النطاق للمحاولات اللي وصلت الفحص
      INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (p_net, 1, now())
      ON CONFLICT (k) DO UPDATE SET
        fails = CASE WHEN t.win_start < now() - interval '60 minutes' THEN 1 ELSE t.fails + 1 END,
        win_start = CASE WHEN t.win_start < now() - interval '60 minutes' THEN now() ELSE t.win_start END, updated_at = now()
      RETURNING * INTO nt;
      IF nt.fails > p_netfree THEN
        UPDATE login_throttle t SET locked_until = now() + make_interval(secs => least(15 * power(2, least(nt.fails - p_netfree - 1, 12)), p_netmax)) WHERE t.k = p_net;
      END IF;
    END IF;
    ELSE -- د18: الرمز المؤقت / الجهاز المعتمد: ما يمر على الدلو (فضاؤه أكبر بكثير)، بس عليه نفس عدّادات الجهاز والـ IP + عدّاد كلّي gt
      INSERT INTO login_throttle AS t (k, fails, win_start) VALUES ('gt', 1, now())
      ON CONFLICT (k) DO UPDATE SET fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
        win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now()
      RETURNING fails, win_start INTO gtn, gw2;
      IF gtn > p_hard THEN
        UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = dk OR t.k = p_ip OR t.k = 'gt';
        RETURN jsonb_build_object('ok', false, 'why', 'protect', 'wait_s', greatest(1, ceil(extract(epoch FROM gw2 + interval '10 minutes' - now()))::int), 'global', 0);
      END IF;
    END IF;
  END IF;
  gk := CASE WHEN tt IS NULL THEN 'g' ELSE 't:' || tt END; cap := CASE WHEN tt IS NULL THEN p_hard ELSE p_thard END;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES (gk, 1, now())
  ON CONFLICT (k) DO UPDATE SET
    fails = CASE WHEN t.win_start < now() - interval '10 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.win_start < now() - interval '10 minutes' THEN now() ELSE t.win_start END, updated_at = now()
  RETURNING fails, win_start INTO gl, gw;
  hot := gl > cap;
  fr := CASE WHEN hot THEN 0 ELSE p_free END; mx := CASE WHEN known THEN p_kmax ELSE 600 END; -- د18 (أمر 9:09): المعروف أقصاه 60 ث دايمًا مثل الدفعة 16؛ الحماية من سقف الغلط لكل IP معروف وgk لكل فندق
  IF tt IS NULL AND i.fails > fr THEN
    UPDATE login_throttle t SET locked_until = now() + make_interval(secs => least(5 * power(2, least(i.fails - fr - 1, 12)), mx)) WHERE t.k = p_ip;
  END IF;
  RETURN jsonb_build_object('ok', true, 'wait_s', 0, 'global', gl, 'hot', hot OR hotp, 'scope', gk, 'dk', dk, 'trust', tr, 'new', tt IS NULL AND NOT known, 'known', known, 'kc', kc, 'kn', kn, 'slow', slow, 'protect', prot, 'nb', nb, 'kt', kt, 'gkk', CASE WHEN kc THEN gkk END, 'kcap', kcap, 'bk', CASE WHEN nb THEN bk END);
END $$;
REVOKE ALL ON FUNCTION app_login_try8(text, text, text, text, text, int, int, int, int, int, int, int, int, int, int, text, int, int, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_try8(text, text, text, text, text, int, int, int, int, int, int, int, int, int, int, text, int, int, text) TO sora_app;
REVOKE EXECUTE ON FUNCTION app_login_try7(text, text, text, text, text, int, int, int, int, int, int, int, int, int, int) FROM sora_app;
-- ok9 = ok7 (بدون رد gk الكلّي) + يرجّع محاولة النجاح من gk الفندق (p_gkk) ومن عدّاد النطاق (مثل ok8)
DROP FUNCTION IF EXISTS app_login_ok9(text, text, text, text, text, boolean, int, text, text, boolean, int, int, text, int, int, boolean); -- نسخة محلية قبل النشر (ما انشرت)
CREATE OR REPLACE FUNCTION app_login_ok9(p_dk text, p_ip text, p_net text, p_scope text, p_th text, p_mine boolean, p_free int, p_tenant text, p_user text, p_test boolean, p_ulim int, p_shard int, p_gkk text, p_kday int, p_tday int, p_nb boolean, p_bk text, p_rate int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb;
BEGIN
  r := app_login_ok7(p_dk, p_ip, p_scope, p_th, p_mine, p_free, p_tenant, p_user, p_test, p_ulim, p_shard, false, p_kday, p_tday);
  IF p_user IS NOT NULL AND p_user <> '' THEN
    IF p_gkk IS NOT NULL THEN UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = p_gkk; END IF;
    IF p_nb AND p_net IS NOT NULL THEN UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k = p_net; END IF;
    -- د18: الدخول الصحيح يرجّع رمزه للدلو (الدلو يحدّ التخمين الغلط بس، فالتشغيل الأول لعدة موظفين ما يتأخر)
    IF p_nb AND p_bk IS NOT NULL THEN UPDATE login_throttle t SET locked_until = greatest(t.locked_until - make_interval(secs => p_rate), now()), fails = greatest(t.fails - 1, 0) WHERE t.k = p_bk AND t.locked_until > now(); END IF;
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION app_login_ok9(text, text, text, text, text, boolean, int, text, text, boolean, int, int, text, int, int, boolean, text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_ok9(text, text, text, text, text, boolean, int, text, text, boolean, int, int, text, int, int, boolean, text, int) TO sora_app;
REVOKE EXECUTE ON FUNCTION app_login_ok8(text, text, text, text, text, boolean, int, text, text, boolean, int, int, boolean, int, int, boolean) FROM sora_app;
-- bad2 = bad + لو الـ IP معروف لفندق: عدّاد غلط لكل IP معروف بالساعة (kf:). يرجّع العدد عشان التنبيه مرة وحدة عند السقف
CREATE OR REPLACE FUNCTION app_login_bad2(p_dk text, p_th text, p_free int, p_ip text, p_kt text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb; n int;
BEGIN
  r := app_login_bad(p_dk, p_th, p_free);
  IF p_kt IS NOT NULL AND p_ip IS NOT NULL THEN
    INSERT INTO login_throttle AS t (k, fails, win_start) VALUES ('kf:' || p_ip, 1, now())
    ON CONFLICT (k) DO UPDATE SET fails = CASE WHEN t.win_start < now() - interval '60 minutes' THEN 1 ELSE t.fails + 1 END,
      win_start = CASE WHEN t.win_start < now() - interval '60 minutes' THEN now() ELSE t.win_start END, updated_at = now()
    RETURNING fails INTO n;
    r := r || jsonb_build_object('kf', n, 'kt', p_kt);
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION app_login_bad2(text, text, int, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_bad2(text, text, int, text, text) TO sora_app;
REVOKE EXECUTE ON FUNCTION app_login_bad(text, text, int) FROM sora_app;
-- د18 (ع11-1، أمر 9:09): بدائل المسؤول بعد الحد الأعلى للانتظار، بدون روابط ولا كابتشا:
--  (أ) «طلب جهاز» برقم 6 أرقام يظهر على شاشة الجهاز (pend)، والمسؤول يعتمده لمستخدم محدد (appr): الجهاز يتجاوز الدور، بس رمزه لازم يطابق هالمستخدم، و3 محاولات بالأكثر، 15 دقيقة.
--  (ب) رمز مؤقت 9 أرقام (code) لمستخدم محدد، لمرة وحدة، 15 دقيقة، ينكتب بنفس شاشة الرمز. ينحفظ بصمة HMAC بس (ما ينحفظ ولا ينطبع نصًا).
CREATE TABLE IF NOT EXISTS login_pass (h text primary key, kind text not null, dev text, tenant_id text, user_id text, by_user text, tries int not null default 0, exp timestamptz not null, used_at timestamptz, created_at timestamptz not null default now());
CREATE INDEX IF NOT EXISTS login_pass_dev_ix ON login_pass (dev) WHERE dev IS NOT NULL;
REVOKE ALL ON login_pass FROM sora_app;
CREATE OR REPLACE FUNCTION app_pass_pending(p_dev text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE num text; i int := 0;
BEGIN
  SELECT substr(h, 4) INTO num FROM login_pass WHERE dev = p_dev AND kind IN ('pend', 'appr') AND used_at IS NULL AND exp > now() ORDER BY created_at DESC LIMIT 1;
  IF num IS NOT NULL THEN RETURN num; END IF;
  IF (SELECT count(*) FROM login_pass WHERE kind = 'pend' AND exp > now()) >= 5000 THEN RETURN NULL; END IF; -- سقف للطلبات المفتوحة
  LOOP
    i := i + 1; num := lpad((floor(random() * 1000000))::int::text, 6, '0');
    BEGIN
      DELETE FROM login_pass WHERE h = 'pd:' || num AND exp <= now();
      INSERT INTO login_pass (h, kind, dev, exp) VALUES ('pd:' || num, 'pend', p_dev, now() + interval '15 minutes');
      RETURN num;
    EXCEPTION WHEN unique_violation THEN IF i > 20 THEN RETURN NULL; END IF;
    END;
  END LOOP;
END $$;
CREATE OR REPLACE FUNCTION app_pass_approve(p_num text, p_tenant text, p_user text, p_by text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE login_pass SET kind = 'appr', tenant_id = p_tenant, user_id = p_user, by_user = p_by, tries = 0, exp = now() + interval '15 minutes'
   WHERE h = 'pd:' || p_num AND kind = 'pend' AND used_at IS NULL AND exp > now();
  RETURN FOUND;
END $$;
CREATE OR REPLACE FUNCTION app_pass_appr_get(p_dev text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('h', h, 'tenant_id', tenant_id, 'user_id', user_id) FROM login_pass WHERE dev = p_dev AND kind = 'appr' AND used_at IS NULL AND exp > now() AND tries < 3 ORDER BY created_at DESC LIMIT 1 $$;
CREATE OR REPLACE FUNCTION app_pass_appr_done(p_h text, p_ok boolean) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE login_pass SET used_at = CASE WHEN p_ok OR tries + 1 >= 3 THEN now() ELSE used_at END, tries = tries + CASE WHEN p_ok THEN 0 ELSE 1 END WHERE h = p_h AND kind = 'appr' $$;
CREATE OR REPLACE FUNCTION app_pass_issue(p_h text, p_tenant text, p_user text, p_by text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE login_pass SET used_at = now() WHERE kind = 'code' AND tenant_id = p_tenant AND user_id = p_user AND used_at IS NULL; -- الرمز المؤقت السابق لنفس المستخدم يوقف
  INSERT INTO login_pass (h, kind, tenant_id, user_id, by_user, exp) VALUES (p_h, 'code', p_tenant, p_user, p_by, now() + interval '15 minutes');
  RETURN true;
EXCEPTION WHEN unique_violation THEN RETURN false;
END $$;
CREATE OR REPLACE FUNCTION app_pass_code(p_h text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE login_pass SET used_at = now() WHERE h = p_h AND kind = 'code' AND used_at IS NULL AND exp > now() RETURNING jsonb_build_object('tenant_id', tenant_id, 'user_id', user_id) $$;
-- ن10-1 (د18): تنظيف يومي من الـ cron (مو بس مع النشر): المعروف بعد 7 أيام، والطلبات/الرموز المنتهية بعد يوم
CREATE OR REPLACE FUNCTION app_login_cleanup() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a int; b int;
BEGIN
  DELETE FROM login_known_ip WHERE last_ok < now() - interval '7 days'; GET DIAGNOSTICS a = ROW_COUNT;
  DELETE FROM login_pass WHERE exp < now() - interval '1 day'; GET DIAGNOSTICS b = ROW_COUNT;
  RETURN jsonb_build_object('known_ip', a, 'pass', b);
END $$;
-- د18 (UX v11-1): احتياط الصور بالقاعدة. Blob الفريق موقوف (حد الخطة المجانية) فرفع الصور رجّع 500 للجميع.
-- لو فشل Blob: الصورة تنحفظ هنا بسقف (للفندق وللكل) عشان القاعدة المجانية ما تمتلي. القراءة تحت RLS، والكتابة بالدالة بس.
CREATE TABLE IF NOT EXISTS file_store (path text PRIMARY KEY, tenant_id text NOT NULL, ct text NOT NULL, data bytea NOT NULL, size int NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS file_store_tenant ON file_store (tenant_id);
ALTER TABLE file_store ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_store FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS file_store_tenant ON file_store;
CREATE POLICY file_store_tenant ON file_store USING (tenant_id = current_setting('app.tenant_id', true));
REVOKE ALL ON file_store FROM sora_app;
GRANT SELECT ON file_store TO sora_app;
CREATE OR REPLACE FUNCTION app_file_put(p_path text, p_ct text, p_data bytea, p_cap_t bigint, p_cap_all bigint) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t text := current_setting('app.tenant_id', true); n int := octet_length(p_data);
BEGIN
  IF t IS NULL OR t = '' OR p_path NOT LIKE 'sora/files/' || t || '/%' OR p_ct NOT IN ('image/jpeg', 'image/png', 'image/webp') OR n > 2621440 THEN RETURN 'bad'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('file_store'));
  IF (SELECT coalesce(sum(size), 0) FROM file_store WHERE tenant_id = t) + n > p_cap_t THEN RETURN 'cap'; END IF;
  IF (SELECT coalesce(sum(size), 0) FROM file_store) + n > p_cap_all THEN RETURN 'cap'; END IF;
  INSERT INTO file_store (path, tenant_id, ct, data, size) VALUES (p_path, t, p_ct, p_data, n);
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION app_file_put(text, text, bytea, bigint, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_file_put(text, text, bytea, bigint, bigint) TO sora_app;
REVOKE ALL ON FUNCTION app_pass_pending(text), app_pass_approve(text, text, text, text), app_pass_appr_get(text), app_pass_appr_done(text, boolean), app_pass_issue(text, text, text, text), app_pass_code(text), app_login_cleanup() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_pass_pending(text), app_pass_approve(text, text, text, text), app_pass_appr_get(text), app_pass_appr_done(text, boolean), app_pass_issue(text, text, text, text), app_pass_code(text), app_login_cleanup() TO sora_app;

-- د13 (إثبات B): أعداد فقط (بدون بيانات) لـ dbinfo: حسابات «(مثال)» وعلامة test بالقاعدة نفسها، وكم صف انحفظ في backup_b13 للـ tenant الحالي
CREATE OR REPLACE FUNCTION app_b13_counts() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $f$
  SELECT jsonb_build_object(
    'mithal_total', (SELECT count(*) FROM users WHERE data->>'name' LIKE '%(مثال)%'),
    'mithal_test_true', (SELECT count(*) FROM users WHERE data->>'name' LIKE '%(مثال)%' AND data->>'test' = 'true'),
    'users_test_true', (SELECT count(*) FROM users WHERE data->>'test' = 'true'),
    'users_total', (SELECT count(*) FROM users),
    'backup_users', (SELECT count(*) FROM backup_b13 WHERE tbl = 'users' AND tenant_id = current_setting('app.tenant_id', true)),
    'backup_users_mithal', (SELECT count(*) FROM backup_b13 WHERE tbl = 'users' AND tenant_id = current_setting('app.tenant_id', true) AND data->>'name' LIKE '%(مثال)%'),
    'backup_mithal_test_before', (SELECT count(*) FROM backup_b13 WHERE tbl = 'users' AND tenant_id = current_setting('app.tenant_id', true) AND data->>'name' LIKE '%(مثال)%' AND data->>'test' = 'true'),
    'backup_tickets', (SELECT count(*) FROM backup_b13 WHERE tbl = 'maint_tickets' AND tenant_id = current_setting('app.tenant_id', true)),
    'backup_at', (SELECT min(at) FROM backup_b13 WHERE tenant_id = current_setting('app.tenant_id', true)))
$f$;
REVOKE ALL ON FUNCTION app_b13_counts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_b13_counts() TO sora_app;

-- ===== الدفعة 19 (schema v15، أمر غوجي 10:24 + 10:26، 14 نوفمبر). إضافات بس: ما فيه حذف ولا تعديل بيانات إلا علامة test لصور الاحتياط (مع نسخة قبلها). =====
-- قبل أي تغيير: نسخة من أعمدة file_store الوصفية (بدون البيانات نفسها) في backup_b19_file_store. التطبيق ما يقراها.
CREATE TABLE IF NOT EXISTS backup_b19_file_store (path text primary key, tenant_id text not null, size int not null, created_at timestamptz not null, at timestamptz not null default now());
REVOKE ALL ON backup_b19_file_store FROM sora_app;
INSERT INTO backup_b19_file_store (path, tenant_id, size, created_at) SELECT path, tenant_id, size, created_at FROM file_store ON CONFLICT DO NOTHING;
-- ن11-1: صور الاحتياط معزولة بالفندق وبعلامة الاختبار (مو بالمسار). العلامة تُكتب وقت الرفع من جلسة الرافع.
ALTER TABLE file_store ADD COLUMN IF NOT EXISTS test boolean NOT NULL DEFAULT false;
-- ترحيل لمرة وحدة: الصور اللي رفعها حساب اختبار/«(مثال)» قبل v15 تاخذ test=true (من سجل المرفقات نفسه)
UPDATE file_store f SET test = true
 WHERE NOT f.test AND EXISTS (
   SELECT 1 FROM attachments a JOIN users u ON u.tenant_id = a.tenant_id AND u.id = a.data->>'uploaded_by'
    WHERE a.tenant_id = f.tenant_id AND a.data->>'path' = 'db:' || f.path
      AND (u.data->>'test' = 'true' OR u.id IN ('u_rep1', 'u_rep2', 'u_tech1', 'u_tech2', 'u_tech3', 'u_admin') OR u.data->>'name' LIKE '%(مثال)%' OR u.data->>'name' LIKE '%اختبار%'));
-- القراءة: فندق الجلسة + علامة اختبار الجلسة. RLS على الفندق باقية (FORCE)
CREATE OR REPLACE FUNCTION app_file_get2(p_path text, p_test boolean) RETURNS bytea LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT data FROM file_store WHERE path = p_path AND tenant_id = current_setting('app.tenant_id', true) AND test = p_test $$;
REVOKE ALL ON FUNCTION app_file_get2(text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_file_get2(text, boolean) TO sora_app;
-- ن11-2: السقف الكلّي ما يوقف الفنادق الثانية. القواعد:
--  (1) سقف الفندق p_cap_t (60MB) مثل قبل.
--  (2) لو المجموع تعدّى p_cap_all (150MB): يتوقف بس الفندق اللي تعدّى حصته العادلة (p_cap_all ÷ عدد الفنادق). الفندق تحت حصته يكمل.
--  (3) سقف صلب p_cap_hard (300MB = 2 × 150) لحماية Neon المجاني. رياضيًا ما يوصله فندق تحت حصته: الفنادق فوق حصتها توقفت عند 150، واللي تحتها مجموعها ≤ 150.
-- ما فيه حذف تلقائي أبدًا (الحذف قرار غوجي). يرجّع 'ok:<حجم الفندق>:<المجموع>' عشان التنبيه.
CREATE OR REPLACE FUNCTION app_file_put2(p_path text, p_ct text, p_data bytea, p_test boolean, p_cap_t bigint, p_cap_all bigint, p_cap_hard bigint, p_ntenants int) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t text := current_setting('app.tenant_id', true); n int := octet_length(p_data); st bigint; sa bigint; share bigint;
BEGIN
  IF t IS NULL OR t = '' OR p_path NOT LIKE 'sora/files/' || t || '/%' OR p_ct NOT IN ('image/jpeg', 'image/png', 'image/webp') OR n > 2621440 THEN RETURN 'bad'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('file_store'));
  SELECT coalesce(sum(size), 0) INTO st FROM file_store WHERE tenant_id = t;
  SELECT coalesce(sum(size), 0) INTO sa FROM file_store;
  share := p_cap_all / greatest(p_ntenants, 1);
  IF st + n > p_cap_t THEN RETURN 'cap'; END IF;
  IF sa + n > p_cap_hard THEN RETURN 'cap'; END IF;
  IF sa + n > p_cap_all AND st + n > share THEN RETURN 'cap'; END IF;
  INSERT INTO file_store (path, tenant_id, ct, data, size, test) VALUES (p_path, t, p_ct, p_data, n, coalesce(p_test, false));
  RETURN 'ok:' || (st + n) || ':' || (sa + n);
END $$;
REVOKE ALL ON FUNCTION app_file_put2(text, text, bytea, boolean, bigint, bigint, bigint, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_file_put2(text, text, bytea, boolean, bigint, bigint, bigint, int) TO sora_app;
REVOKE EXECUTE ON FUNCTION app_file_put(text, text, bytea, bigint, bigint) FROM sora_app;
CREATE OR REPLACE FUNCTION app_file_usage() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('tenant_bytes', (SELECT coalesce(sum(size), 0) FROM file_store WHERE tenant_id = current_setting('app.tenant_id', true)),
    'tenant_n', (SELECT count(*) FROM file_store WHERE tenant_id = current_setting('app.tenant_id', true)),
    'all_bytes', (SELECT coalesce(sum(size), 0) FROM file_store), 'all_n', (SELECT count(*) FROM file_store)) $$;
REVOKE ALL ON FUNCTION app_file_usage() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_file_usage() TO sora_app;

-- ن10-1 (شرط حكم 18): سجل تشغيل التنظيف (متى، ومن وين: vercel-cron أو selftest أو build، والأعداد). بدون أي سر.
CREATE TABLE IF NOT EXISTS job_log (id bigserial primary key, job text not null, src text not null, result jsonb not null, at timestamptz not null default now());
REVOKE ALL ON job_log FROM sora_app;
CREATE OR REPLACE FUNCTION app_job_cleanup(p_src text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb; n_seen int; n_hits int;
BEGIN
  r := app_login_cleanup();
  DELETE FROM integ_seen_sigs WHERE seen_at < now() - interval '10 minutes';
  GET DIAGNOSTICS n_seen = ROW_COUNT;
  DELETE FROM integ_hits WHERE at < now() - interval '1 hour';
  GET DIAGNOSTICS n_hits = ROW_COUNT;
  r := r || jsonb_build_object('integ_seen_purged', n_seen, 'integ_hits_purged', n_hits);
  INSERT INTO job_log (job, src, result) VALUES ('cleanup', left(coalesce(p_src, '?'), 20), r);
  DELETE FROM job_log WHERE at < now() - interval '90 days'; -- سجل التشغيل نفسه بس (مو بيانات)
  RETURN r || jsonb_build_object('at', now());
END $$;
CREATE OR REPLACE FUNCTION app_job_last() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('src', src, 'at', at, 'result', result) ORDER BY at DESC), '[]'::jsonb) FROM (SELECT * FROM job_log WHERE job = 'cleanup' ORDER BY at DESC LIMIT 5) x $$;
REVOKE ALL ON FUNCTION app_job_cleanup(text), app_job_last() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_job_cleanup(text), app_job_last() TO sora_app;

-- قرار 49.6% (أمر 10:24): وضع الحماية = ما فيه تخمين رمز إطلاقًا لجهاز جديد/غير موثوق. يدخل بس باعتماد المسؤول أو رمز مؤقت.
--  النطاق: 'h:<فندق>' لجهاز فندقه معروف (كوكي sora_h موقّع ومربوط بالجهاز) أو IP معروف لفندق، و's' (المشترك) للباقي.
--  التشغيل تلقائي: كل فحص رمز من جهاز غير موثوق «يُحجز» بعدّاد النطاق قبل الفحص (ذرّي، بقفل)، والدخول الصحيح يرجّع حجزه.
--   النطاق يدخل الحماية لما المحجوز/الغلط يوصل p_hcap (10) خلال ساعة أو p_dcap (30) خلال 24 ساعة.
--  خلال الحماية: ما فيه فحص رمز. كل محاولة تنعدّ (العدّ مستمر: pm.fails + عدّادات الساعة/اليوم) وتمدّد الحماية p_quiet (30 دقيقة) من آخر محاولة.
--  الخروج: بس لما (ما فيه محاولة من 30 دقيقة) و(عدّاد الساعة < 10) و(عدّاد اليوم < 30). يعني ما تطفى والهجوم مستمر.
--  الجهاز الموثوق، والجهاز المعتمد من المسؤول، والرمز المؤقت: ما عليهم وضع الحماية (مثل قبل).
CREATE OR REPLACE FUNCTION app_pm_check(p_th text, p_dh text, p_hint text, p_ip text, p_hcap int, p_dcap int, p_quiet int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s text; kt text; vh login_throttle; vd login_throttle; vp login_throttle; act boolean; was boolean;
BEGIN
  IF p_th IS NOT NULL AND p_dh IS NOT NULL AND EXISTS (SELECT 1 FROM device_trust dt WHERE dt.h = p_th AND dt.dh = p_dh AND dt.revoked_at IS NULL AND dt.created_at > now() - interval '90 days' ) THEN
    RETURN jsonb_build_object('pm', false, 'trusted', true);
  END IF;
  IF p_hint IS NOT NULL THEN s := 'h:' || p_hint;
  ELSE
    SELECT k.tenant_id INTO kt FROM login_known_ip k WHERE k.ip = p_ip AND k.last_ok > now() - interval '7 days' ORDER BY k.last_ok DESC LIMIT 1;
    s := CASE WHEN kt IS NOT NULL THEN 'h:' || kt ELSE 's' END;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pm:' || s));
  SELECT * INTO vh FROM login_throttle t WHERE t.k = 'pfh:' || s AND t.win_start > now() - interval '60 minutes';
  SELECT * INTO vd FROM login_throttle t WHERE t.k = 'pfd:' || s AND t.win_start > now() - interval '24 hours';
  SELECT * INTO vp FROM login_throttle t WHERE t.k = 'pm:' || s;
  was := coalesce(vp.locked_until > now(), false);
  act := was OR coalesce(vh.fails, 0) >= p_hcap OR coalesce(vd.fails, 0) >= p_dcap;
  -- العدّ (حجز/محاولة) يستمر بكل الأحوال
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES ('pfh:' || s, 1, now())
  ON CONFLICT (k) DO UPDATE SET fails = CASE WHEN t.win_start <= now() - interval '60 minutes' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.win_start <= now() - interval '60 minutes' THEN now() ELSE t.win_start END, updated_at = now()
  RETURNING * INTO vh;
  INSERT INTO login_throttle AS t (k, fails, win_start) VALUES ('pfd:' || s, 1, now())
  ON CONFLICT (k) DO UPDATE SET fails = CASE WHEN t.win_start <= now() - interval '24 hours' THEN 1 ELSE t.fails + 1 END,
    win_start = CASE WHEN t.win_start <= now() - interval '24 hours' THEN now() ELSE t.win_start END, updated_at = now()
  RETURNING * INTO vd;
  IF act THEN
    INSERT INTO login_throttle AS t (k, fails, win_start, locked_until) VALUES ('pm:' || s, 1, now(), now() + make_interval(secs => p_quiet))
    ON CONFLICT (k) DO UPDATE SET fails = CASE WHEN was THEN t.fails + 1 ELSE 1 END, win_start = CASE WHEN was THEN t.win_start ELSE now() END,
      locked_until = now() + make_interval(secs => p_quiet), locks = CASE WHEN was THEN t.locks ELSE t.locks + 1 END, updated_at = now()
    RETURNING * INTO vp;
    RETURN jsonb_build_object('pm', true, 'scope', s, 'on', NOT was, 'blocked', vp.fails, 'since', vp.win_start, 'h', vh.fails, 'd', vd.fails);
  END IF;
  RETURN jsonb_build_object('pm', false, 'scope', s, 'h', vh.fails, 'd', vd.fails);
END $$;
-- رجوع الحجز: الدخول الصحيح، أو محاولة ما وصلت الفحص (دور/انتظار/قفل جهاز)
CREATE OR REPLACE FUNCTION app_pm_refund(p_scope text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE login_throttle t SET fails = greatest(t.fails - 1, 0) WHERE t.k IN ('pfh:' || p_scope, 'pfd:' || p_scope) $$;
-- حالة وضع الحماية (للمسؤول/dbinfo): أعداد بس
CREATE OR REPLACE FUNCTION app_pm_status(p_hcap int, p_dcap int) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('scope', x.s, 'on', x.on, 'blocked', x.blocked, 'since', x.since, 'until', x.until, 'h', x.h, 'd', x.d)), '[]'::jsonb) FROM (
    SELECT sc.s,
      (coalesce(p.locked_until > now(), false) OR coalesce(h.fails, 0) >= p_hcap OR coalesce(d.fails, 0) >= p_dcap) AS on,
      CASE WHEN p.locked_until > now() THEN p.fails ELSE 0 END AS blocked, CASE WHEN p.locked_until > now() THEN p.win_start END AS since, p.locked_until AS until,
      coalesce(h.fails, 0) AS h, coalesce(d.fails, 0) AS d
    FROM (SELECT DISTINCT substr(k, strpos(k, ':') + 1) AS s FROM login_throttle WHERE k LIKE 'pfh:%' OR k LIKE 'pfd:%' OR k LIKE 'pm:%') sc
    LEFT JOIN login_throttle p ON p.k = 'pm:' || sc.s
    LEFT JOIN login_throttle h ON h.k = 'pfh:' || sc.s AND h.win_start > now() - interval '60 minutes'
    LEFT JOIN login_throttle d ON d.k = 'pfd:' || sc.s AND d.win_start > now() - interval '24 hours') x $$;
REVOKE ALL ON FUNCTION app_pm_check(text, text, text, text, int, int, int), app_pm_refund(text), app_pm_status(int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_pm_check(text, text, text, text, int, int, int), app_pm_refund(text), app_pm_status(int, int) TO sora_app;

-- أ1 / schema v16: جسر النزلاء (إضافة بس، ما يأثر على المسارات القديمة)
CREATE TABLE IF NOT EXISTS integ_seen_sigs (
  sig text primary key,
  kid text not null,
  seen_at timestamptz not null default now()
);
REVOKE ALL ON integ_seen_sigs FROM PUBLIC;
-- ن5: الوصول عبر app_integ_seen (SECURITY DEFINER) بس، بدون GRANT على الجدول

CREATE TABLE IF NOT EXISTS integ_hits (
  id bigserial primary key,
  kid text not null,
  tenant_id text not null,
  scope text not null,
  at timestamptz not null default now()
);
CREATE INDEX IF NOT EXISTS integ_hits_scope_at_ix ON integ_hits (kid, tenant_id, scope, at);
REVOKE ALL ON integ_hits FROM PUBLIC;
REVOKE ALL ON SEQUENCE integ_hits_id_seq FROM PUBLIC;
-- ن5: الوصول عبر app_integ_hits_take (SECURITY DEFINER) بس

CREATE TABLE IF NOT EXISTS integ_fault_map (
  tenant_id text not null,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
ALTER TABLE integ_fault_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE integ_fault_map FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS integ_fault_map_tenant ON integ_fault_map;
CREATE POLICY integ_fault_map_tenant ON integ_fault_map USING (tenant_id = current_setting('app.tenant_id', true)) WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON integ_fault_map TO sora_app;

-- يسجّل التوقيع. true = تكرار (replay) خلال نافذة 10 دقائق
CREATE OR REPLACE FUNCTION app_integ_seen(p_sig text, p_kid text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_sig IS NULL OR length(p_sig) < 32 OR length(p_sig) > 128 OR p_kid IS NULL OR length(p_kid) > 64 THEN
    RETURN true;
  END IF;
  DELETE FROM integ_seen_sigs WHERE seen_at < now() - interval '10 minutes';
  INSERT INTO integ_seen_sigs (sig, kid, seen_at) VALUES (p_sig, p_kid, now())
  ON CONFLICT (sig) DO NOTHING;
  IF NOT FOUND THEN RETURN true; END IF;
  RETURN false;
END $$;

-- p_items: [{"scope":"…","limit":30,"win_s":60}, …] — يفحص الكل ثم يسجّل، أو يرجع retry_after بدون تسجيل
CREATE OR REPLACE FUNCTION app_integ_hits_take(p_kid text, p_tenant text, p_items jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE it jsonb; n int; oldest timestamptz; retry int; win int; lim int; sc text;
BEGIN
  IF p_kid IS NULL OR p_tenant IS NULL OR p_items IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'retry_after', 60);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('integ:' || p_kid || ':' || p_tenant));
  DELETE FROM integ_hits WHERE at < now() - interval '1 hour';
  FOR it IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    sc := left(it->>'scope', 120); lim := greatest(1, (it->>'limit')::int); win := greatest(1, (it->>'win_s')::int);
    SELECT count(*), min(at) INTO n, oldest FROM integ_hits
      WHERE kid = p_kid AND tenant_id = p_tenant AND scope = sc AND at > now() - make_interval(secs => win);
    IF n >= lim THEN
      retry := greatest(1, ceil(extract(epoch from (oldest + make_interval(secs => win) - now())))::int);
      RETURN jsonb_build_object('ok', false, 'retry_after', retry);
    END IF;
  END LOOP;
  FOR it IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    INSERT INTO integ_hits (kid, tenant_id, scope, at) VALUES (p_kid, p_tenant, left(it->>'scope', 120), now());
  END LOOP;
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE ALL ON FUNCTION app_integ_seen(text, text), app_integ_hits_take(text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_integ_seen(text, text), app_integ_hits_take(text, text, jsonb) TO sora_app;

CREATE TABLE IF NOT EXISTS schema_meta (k text primary key, v text not null);
REVOKE ALL ON schema_meta FROM sora_app;
INSERT INTO schema_meta(k, v) VALUES ('version', '16') ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v;
