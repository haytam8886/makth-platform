#!/usr/bin/env python3
# الرجوع من الملف المشفّر (gpg) بدون ما ينكتب نص صريح على القرص. يطبع SQL على stdout يُمرَّر لـ psql.
# الاستخدام: python3 b20_pin_hash_rollback_from_file.py <backup.json.gpg> <passphrase_file> | psql "$URL" -v ON_ERROR_STOP=1
# يرجّع مفتاح pin_hash بس (بقيمته المحفوظة) للصفوف اللي كان عندها المفتاح وما عندها الحين. ما يلمس أي مفتاح ثاني.
import json, subprocess, sys
src, pw = sys.argv[1], sys.argv[2]
plain = subprocess.run(['gpg', '--batch', '--quiet', '--pinentry-mode', 'loopback', '--passphrase-file', pw, '-d', src], check=True, capture_output=True).stdout
doc = json.loads(plain)
def lit(s): return "'" + str(s).replace("'", "''") + "'"
rows = [r for r in doc['rows'] if 'pin_hash' in (r['data'] if isinstance(r['data'], dict) else json.loads(r['data']))]
print('BEGIN;')
for r in rows:
    d = r['data'] if isinstance(r['data'], dict) else json.loads(r['data'])
    print("UPDATE users SET data = data || jsonb_build_object('pin_hash', %s::jsonb) WHERE tenant_id=%s AND id=%s AND NOT (data ? 'pin_hash');" % (lit(json.dumps(d['pin_hash'])), lit(r['tenant_id']), lit(r['id'])))
print('COMMIT;')
print('-- rows=%d' % len(rows), file=sys.stderr)
