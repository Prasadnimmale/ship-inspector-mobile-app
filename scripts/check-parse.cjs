// Parse every app JS file with Babel to catch syntax errors.
//
//   node scripts/check-parse.cjs
//
// Cheap guard: a typo in any screen/component/service breaks the bundle, so
// this parses App.js plus every .js under components/, screens/, services/,
// navigation/ and utils/ with the same Babel config Expo uses.
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

const ROOT = path.join(__dirname, '..');
const ROOTS = ['App.js', 'components', 'screens', 'services', 'navigation', 'utils'];

const files = [];
function walk(p) {
  if (!fs.existsSync(p)) return;
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    fs.readdirSync(p).forEach((f) => walk(path.join(p, f)));
  } else if (p.endsWith('.js')) {
    files.push(p);
  }
}
ROOTS.forEach((r) => walk(path.join(ROOT, r)));

let bad = 0;
files.forEach((f) => {
  const code = fs.readFileSync(f, 'utf8');
  try {
    babel.parseSync(code, {
      filename: f,
      presets: [['babel-preset-expo', { jsx: true }]],
      babelrc: false,
      configFile: false,
    });
  } catch (e) {
    bad += 1;
    console.log('PARSE FAIL', path.relative(ROOT, f), e.message);
  }
});

console.log(bad === 0 ? `OK: ${files.length} files parsed` : `FAILED: ${bad}/${files.length} files`);
process.exit(bad === 0 ? 0 : 1);
