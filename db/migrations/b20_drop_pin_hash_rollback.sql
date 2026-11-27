-- الرجوع عن b20_drop_pin_hash.sql: يرجّع مفتاح pin_hash بقيمته الأصلية (null) من جدول backup_b20_pin_hash.
-- لو الجدول انحذف: استخدم scripts/b20_pin_hash_rollback_from_file.py (يفك الملف المشفّر بالذاكرة ويولّد نفس التحديث).
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
DECLARE n_bk int; n_upd int;
BEGIN
  IF to_regclass('public.backup_b20_pin_hash') IS NULL THEN
    RAISE EXCEPTION 'b20 rollback: backup_b20_pin_hash missing: use the encrypted file script';
  END IF;
  SELECT count(*) INTO n_bk FROM backup_b20_pin_hash;
  UPDATE users u SET data = u.data || jsonb_build_object('pin_hash', b.pin_hash)
    FROM backup_b20_pin_hash b WHERE u.tenant_id = b.tenant_id AND u.id = b.id AND NOT (u.data ? 'pin_hash');
  GET DIAGNOSTICS n_upd = ROW_COUNT;
  RAISE NOTICE 'b20 rollback: restored pin_hash on % of % backed-up row(s)', n_upd, n_bk;
END $$;
COMMIT;
-- جدول backup_b20_pin_hash ما ينحذف هنا (بدون حذف تلقائي).
