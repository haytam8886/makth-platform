// ينسخ db/schema.sql لملف TS عشان ينضم للبناء (المصدر الوحيد هو db/schema.sql)
import fs from 'fs';
const sql = fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8');
fs.writeFileSync(new URL('../src/platform/schema.gen.ts', import.meta.url), '// مولّد من db/schema.sql — لا تعدّله يدويًا\nexport const SCHEMA_SQL = ' + JSON.stringify(sql) + ';\n');
