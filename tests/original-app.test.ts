import test from 'node:test';
import assert from 'node:assert/strict';
import { compareOriginalApplication } from '../scripts/verify-original-app.mjs';

test('original screens, maintenance workflow, styles and defaults survive the approved server binding', () => {
  const result = compareOriginalApplication();
  assert.deepEqual(result.mismatches.map(file => file.file), [], 'Operational application files differ from the supplied Sora source');
  assert.equal(result.files.length, 19);
  assert.ok(result.screen.match&&result.screen.jsxNodes>100);
  assert.ok(result.seed.match&&result.defaults.match);
  assert.equal(result.authorizedFiles.length,5);
});
