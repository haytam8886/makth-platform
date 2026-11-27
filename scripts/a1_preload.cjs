const fs = require('fs');
const path = require('path');
const Module = require('module');
function context(dir, _deep, re) {
  const base = path.join(__dirname, '../src/platform/i18n');
  const keys = [];
  const map = {};
  for (const f of fs.readdirSync(base)) {
    const k = './' + f;
    if (re && re.test(k) && f.endsWith('.json')) {
      keys.push(k);
      map[k] = require(path.join(base, f));
    }
  }
  const fn = (k) => map[k];
  fn.keys = () => keys;
  return fn;
}
if (typeof Module.prototype.require === 'function') Module.prototype.require.context = context;
if (typeof require === 'function') require.context = context;
