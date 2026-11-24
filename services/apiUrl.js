// Pure backend-address logic for the SHIP API.
//
// Deliberately free of React Native / Expo imports so it can be exercised with
// plain Node during development (see the check script in the report) — the
// module only needs the Metro bundle URL passed in.
//
// The SHIP API runs on its own machine (the backend server), which is NOT the
// laptop that runs Metro. Deriving the backend host from Metro therefore points
// the phone at the laptop — which has no backend — so the host is configured
// explicitly and is only guessed as an explicit opt-in.
//
// Priority:
//   1. EXPO_PUBLIC_API_URL   full base URL, e.g. http://192.168.1.44:4000/api/v1
//   2. EXPO_PUBLIC_API_HOST  host only, e.g. 192.168.1.44 (port + /api/v1 added)
//   3. EXPO_PUBLIC_USE_METRO_HOST=1  opt-in: use the host Metro served the app
//      from — only correct when the backend runs on the same machine as Metro
//   4. DEFAULT_API_HOST      the known SHIP backend machine
//
// Set 1 or 2 in `.env` at the project root (see `.env.example`). Never uses
// localhost: on a phone that is the phone itself, not the server.
//
// `process.env.EXPO_PUBLIC_*` is a static member expression on purpose — Expo's
// Babel transform inlines exactly these at build time.

export const API_PORT = 4000;
export const API_PREFIX = '/api/v1';
// DESKTOP-ATJH4PQ — the machine that runs the SHIP API + database.
export const DEFAULT_API_HOST = '192.168.1.34';

/**
 * Normalise a configured backend URL so it always ends in exactly one
 * `/api/v1`: adds a missing scheme, strips trailing slashes and collapses a
 * duplicated `/api/v1/api/v1`. Prevents both a missing and a doubled prefix.
 */
export function normalizeApiBaseUrl(raw) {
  let url = String(raw || '').trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  url = url.replace(/\/+$/, '');
  url = url.replace(/(\/api\/v1)(?:\/api\/v1)+/gi, '$1');
  if (!/\/api\/v1$/i.test(url)) {
    url = url.replace(/\/api$/i, '');
    url = `${url}${API_PREFIX}`;
  }
  return url;
}

/** Host that served the current JS bundle (Metro), or null when localhost. */
export function hostFromScriptUrl(scriptURL) {
  if (!scriptURL) return null;
  const host = String(scriptURL).split('://')[1]?.split('/')[0]?.split(':')[0];
  if (!host || host === 'localhost' || host === '127.0.0.1') return null;
  return host;
}

/** Full base URL for a bare host, e.g. '192.168.1.44' -> http://...:4000/api/v1 */
export function baseUrlForHost(host) {
  return `http://${host}:${API_PORT}${API_PREFIX}`;
}

/**
 * Resolve the backend base URL. `metroScriptURL` is the JS bundle URL that the
 * native runtime is using (NativeModules.SourceCode.scriptURL).
 */
export function resolveApiBaseUrl(metroScriptURL) {
  const explicitUrl = process.env.EXPO_PUBLIC_API_URL;
  if (explicitUrl && String(explicitUrl).trim()) {
    return normalizeApiBaseUrl(explicitUrl);
  }

  const explicitHost = process.env.EXPO_PUBLIC_API_HOST;
  if (explicitHost && String(explicitHost).trim()) {
    return normalizeApiBaseUrl(`http://${String(explicitHost).trim()}:${API_PORT}`);
  }

  if (String(process.env.EXPO_PUBLIC_USE_METRO_HOST || '') === '1') {
    const host = hostFromScriptUrl(metroScriptURL);
    if (host) return baseUrlForHost(host);
  }

  return baseUrlForHost(DEFAULT_API_HOST);
}
