import test from 'node:test';
import assert from 'node:assert/strict';
import {migrationHashes} from '../scripts/migration-hash.mjs';
test('migration checksums ignore checkout line endings while rejecting changed SQL',()=>{
 const lf=migrationHashes('CREATE TABLE a(id text);\n-- migration\n');
 const crlf=migrationHashes('CREATE TABLE a(id text);\r\n-- migration\r\n');
 assert.equal(lf.checksum,crlf.checksum);
 assert.ok(crlf.compatible.has(lf.checksum));
 assert.ok(!lf.compatible.has(migrationHashes('CREATE TABLE b(id text);\n-- migration\n').checksum));
});
