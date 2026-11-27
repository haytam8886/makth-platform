-- الدفعة 20 (مُجهّز، ما انشغّل على الحي): شيل مفتاح pin_hash (scrypt القديم) من users.data
-- ملاحظة: pin_hash مو عمود SQL. هو مفتاح داخل users.data (jsonb). "حذف العمود" = حذف المفتاح من كل الصفوف.
-- الشروط (غوجي): نسخة مشفّرة مفحوصة قبلها + scrypt_only = 0 + العدد ينرفع لغوجي قبل التشغيل.
-- الترتيب: انشر كود فرع b20-pinhash-drop-prep أول (ما يكتب pin_hash)، بعدين شغّل هذا الملف كمالك القاعدة.
-- الرجوع: db/migrations/b20_drop_pin_hash_rollback.sql (من جدول backup_b20_pin_hash) أو من الملف المشفّر.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE n_scrypt int; n_key int; n_bk int;
BEGIN
  SELECT count(*) FILTER (WHERE coalesce(data->>'pin_hash','') <> ''), count(*) FILTER (WHERE data ? 'pin_hash')
    INTO n_scrypt, n_key FROM users;
  IF n_scrypt > 0 THEN
    RAISE EXCEPTION 'b20: % user(s) still have a scrypt pin_hash: abort (no change)', n_scrypt;
  END IF;
  IF to_regclass('public.backup_b20_pin_hash') IS NOT NULL THEN
    RAISE EXCEPTION 'b20: backup_b20_pin_hash already exists: migration already ran? abort';
  END IF;
  CREATE TABLE backup_b20_pin_hash AS
    SELECT tenant_id, id, data->'pin_hash' AS pin_hash, now() AS at FROM users WHERE data ? 'pin_hash';
  ALTER TABLE backup_b20_pin_hash ADD PRIMARY KEY (tenant_id, id);
  REVOKE ALL ON backup_b20_pin_hash FROM PUBLIC;
  SELECT count(*) INTO n_bk FROM backup_b20_pin_hash;
  IF n_bk <> n_key THEN RAISE EXCEPTION 'b20: backup count % <> key count %', n_bk, n_key; END IF;
  UPDATE users SET data = data - 'pin_hash' WHERE data ? 'pin_hash';
  IF EXISTS (SELECT 1 FROM users WHERE data ? 'pin_hash') THEN RAISE EXCEPTION 'b20: pin_hash still present'; END IF;
  RAISE NOTICE 'b20: removed pin_hash key from % row(s); scrypt_only=0; backup rows=%', n_key, n_bk;
END $$;
COMMIT;
