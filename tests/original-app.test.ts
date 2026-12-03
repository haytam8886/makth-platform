import test from 'node:test';
import assert from 'node:assert/strict';
import { compareOriginalApplication } from '../scripts/verify-original-app.mjs';

test('the original application is unchanged except the explicitly permitted Makth name replacement', () => {
  const result = compareOriginalApplication();
  assert.deepEqual(result.mismatches.map(file => file.file), [], 'Operational application files differ from the supplied Sora source');
  assert.equal(result.files.length, 24);
});
