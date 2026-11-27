-- قراءة فقط بعد نشر أ1 (حتى لو GUEST_BRIDGE_MODE=off). ما فيه أسرار.
-- ن5 (حكم dffbb31): الجداول عليها FORCE ROW LEVEL SECURITY، فالمالك غير superuser يشوف 0 صف بدون app.tenant_id (إنذار كاذب).
-- لذلك الكل داخل معاملة READ ONLY مع tenant محلي، وتنتهي ROLLBACK: أي كتابة بالغلط ترفضها القاعدة (25006).
-- عبر نقطة Neon HTTPS SQL: نفس الجمل بدفعة وحدة مع Neon-Batch-Read-Only: true وأول جملة SELECT set_config('app.tenant_id','sora',true).
-- تذكير: النشر يطبّق schema v16. c_general ومستخدمين الجسر وخريطة الأعطال
-- تنكتب عند أول طلب بجلسة (ensureDefaults)، حتى والوضع off.

BEGIN TRANSACTION READ ONLY;
SET LOCAL app.tenant_id = 'sora';
SELECT current_setting('transaction_read_only') AS ro, current_setting('app.tenant_id', true) AS tenant;

SELECT v AS schema_version FROM schema_meta WHERE k = 'version';

SELECT id,
       data->>'name' AS name,
       data->>'active' AS active,
       data->>'tech_id' AS tech_id
  FROM maint_categories
 WHERE id = 'c_general'
 ORDER BY tenant_id, id;

SELECT id,
       data->>'name' AS name,
       data->>'test' AS test,
       (data ? 'pin_hmac' AND coalesce(data->>'pin_hmac','') <> '') AS has_pin
  FROM users
 WHERE id LIKE 'u_gb_%' OR id LIKE 'u_gbt_%'
 ORDER BY tenant_id, id;

SELECT id,
       data->>'source' AS source,
       data->>'source_code' AS source_code,
       data->>'category_id' AS category_id,
       data->>'issue' AS issue,
       data->>'active' AS active
  FROM integ_fault_map
 ORDER BY tenant_id, id;

ROLLBACK;

-- المتوقع بعد أول طلب بجلسة: version=16، صف c_general active=true tech_id فارغ،
-- مستخدمان بدون رمز (has_pin=false)، وخمسة صفوف خريطة كلها active=true
-- (ما عدا صف بذرة تصنيفها الحي معطّل — يُسجَّل inactive حسب التصميم 2.4).
