// Connection self-check for the SHIP Inspector app.
//
//   node scripts/check-connection.cjs
//
// Part 1 unit-tests the REAL services/apiUrl.js resolution logic (the file text
// is evaluated directly, so the actual source is exercised).
// Part 2 runs live integration checks against the resolved backend.
//
// Login credentials are read from the environment so no secret is stored here:
//   SHIP_TEST_EMAIL / SHIP_TEST_PASSWORD
// Without them the login assertions are skipped (marked SKIP).
const fs = require('fs');
const path = require('path');

// --- load the real apiUrl.js (ESM -> evaluated as CommonJS) ------------------
const SRC = path.join(__dirname, '..', 'services', 'apiUrl.js');
const src = fs
  .readFileSync(SRC, 'utf8')
  .replace(/^export /gm, '')
  .concat(
    '\nmodule.exports = { normalizeApiBaseUrl, hostFromScriptUrl, baseUrlForHost, resolveApiBaseUrl, DEFAULT_API_HOST, API_PORT, API_PREFIX };'
  );
const mod = {};
// eslint-disable-next-line no-new-func
new Function('module', 'exports', 'process', src)(mod, mod.exports, process);
const { resolveApiBaseUrl, normalizeApiBaseUrl, DEFAULT_API_HOST } = mod.exports;

let pass = 0;
let fail = 0;
let skip = 0;
function ok(cond, label, extra) {
  cond ? pass++ : fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra && !cond ? `\n        ${extra}` : ''}`);
}
function eq(actual, expected, label) {
  ok(actual === expected, label, `got: ${actual}  want: ${expected}`);
}
function withEnv(vars, fn) {
  const keys = ['EXPO_PUBLIC_API_URL', 'EXPO_PUBLIC_API_HOST', 'EXPO_PUBLIC_USE_METRO_HOST'];
  const saved = {};
  for (const k of keys) {
    saved[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    return fn();
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

const METRO_LAN = 'http://192.168.1.47:8081/index.bundle?platform=android';

console.log('=== Part 1: resolveApiBaseUrl / normalizeApiBaseUrl (services/apiUrl.js) ===');
eq(normalizeApiBaseUrl('http://10.0.0.5:4000/api/v1/'), 'http://10.0.0.5:4000/api/v1', 'strip trailing slash');
eq(normalizeApiBaseUrl('10.0.0.5:4000'), 'http://10.0.0.5:4000/api/v1', 'add scheme + /api/v1');
eq(normalizeApiBaseUrl('http://10.0.0.5:4000/api/v1/api/v1'), 'http://10.0.0.5:4000/api/v1', 'collapse duplicate /api/v1');
eq(normalizeApiBaseUrl('http://10.0.0.5:4000/api'), 'http://10.0.0.5:4000/api/v1', 'fix bare /api');
eq(withEnv({}, () => resolveApiBaseUrl(METRO_LAN)), `http://${DEFAULT_API_HOST}:4000/api/v1`, 'default host, Metro host NOT used');
eq(
  withEnv({ EXPO_PUBLIC_API_URL: `http://${DEFAULT_API_HOST}:4000/api/v1` }, () => resolveApiBaseUrl(METRO_LAN)),
  `http://${DEFAULT_API_HOST}:4000/api/v1`,
  'EXPO_PUBLIC_API_URL wins'
);
eq(
  withEnv({ EXPO_PUBLIC_API_URL: 'http://10.0.0.5:4000/api/v1', EXPO_PUBLIC_API_HOST: '10.0.0.9' }, () =>
    resolveApiBaseUrl(METRO_LAN)
  ),
  'http://10.0.0.5:4000/api/v1',
  'API_URL beats API_HOST'
);
eq(
  withEnv({ EXPO_PUBLIC_API_HOST: '10.0.0.9' }, () => resolveApiBaseUrl(METRO_LAN)),
  'http://10.0.0.9:4000/api/v1',
  'API_HOST adds port + /api/v1'
);
eq(
  withEnv({ EXPO_PUBLIC_USE_METRO_HOST: '1' }, () => resolveApiBaseUrl(METRO_LAN)),
  'http://192.168.1.47:4000/api/v1',
  'opt-in Metro host'
);
eq(
  withEnv({}, () => resolveApiBaseUrl('http://localhost:8081/index.bundle')),
  `http://${DEFAULT_API_HOST}:4000/api/v1`,
  'localhost never leaks into the API URL'
);
console.log(`\nUnit: ${pass} passed, ${fail} failed\n`);

// --- Part 2: live integration ------------------------------------------------
const resolved = withEnv({}, () => resolveApiBaseUrl(METRO_LAN));
const email = process.env.SHIP_TEST_EMAIL;
const password = process.env.SHIP_TEST_PASSWORD;

async function post(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text().catch(() => '');
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {}
  return { status: res.status, payload };
}

(async () => {
  console.log(`=== Part 2: live backend at ${resolved} ===`);

  // Reachability: any HTTP response proves the server is up.
  let reachable = false;
  let status = 0;
  try {
    const res = await fetch(resolved, { headers: { Accept: 'application/json' } });
    reachable = true;
    status = res.status;
  } catch {}
  ok(reachable, `backend reachable at ${resolved}`, 'transport failure: connection refused / no route');
  if (reachable) console.log(`        server answered HTTP ${status} (404 at the base path is expected)`);

  // Wrong path (missing /api/v1) must be a 404, i.e. an HTTP error - not a
  // "cannot reach the server" network error.
  if (reachable) {
    try {
      const res = await fetch(`${new URL(resolved).origin}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'x@y.z', password: 'nope' }),
      });
      ok(res.status === 404, `missing /api/v1 -> HTTP 404 (got ${res.status})`);
    } catch (e) {
      ok(false, 'missing /api/v1 -> HTTP 404', `threw: ${e.message}`);
    }
  }

  // Unreachable host must be a transport failure (drives the NETWORK message).
  try {
    await fetch('http://192.168.1.99:4000/api/v1', { signal: AbortSignal.timeout(4000) });
    ok(false, 'unused host -> transport failure (network error, not HTTP)');
  } catch {
    ok(true, 'unused host -> transport failure (network error, not HTTP)');
  }

  if (!email || !password) {
    skip += 4;
    console.log('SKIP  login/profile checks (set SHIP_TEST_EMAIL + SHIP_TEST_PASSWORD to run them)');
  } else if (reachable) {
    const good = await post(`${resolved}/auth/login`, { email, password });
    const token = good.payload && good.payload.data && good.payload.data.accessToken;
    // The app accepts any 2xx (res.ok); NestJS returns 201 for POST by default.
    ok(good.status >= 200 && good.status < 300 && !!token, `login with valid credentials -> token (HTTP ${good.status})`);

    const bad = await post(`${resolved}/auth/login`, { email, password: 'wrong-password-xyz' });
    ok(bad.status === 401, `login with wrong password -> 401 bad credentials (got ${bad.status})`);

    if (token) {
      const prof = await fetch(`${resolved}/auth/profile`, { headers: { Authorization: `Bearer ${token}` } });
      ok(prof.status === 200, `GET /auth/profile with token -> 200 (got ${prof.status})`);
    } else {
      skip++;
    }
  }

  console.log(`\nTOTAL: ${pass} passed, ${fail} failed, ${skip} skipped`);
  process.exit(fail ? 1 : 0);
})();
