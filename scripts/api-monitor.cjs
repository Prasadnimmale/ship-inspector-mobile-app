#!/usr/bin/env node
'use strict';
/**
 * SHIP backend API monitor.
 *
 *   node scripts/api-monitor.cjs [options]
 *
 * Fetches the backend OpenAPI document, validates it, diffs it against the saved
 * baseline, records the result, and notifies on meaningful changes.
 *
 * Uses only Node built-ins (no npm install required) and the project's existing
 * CJS-script convention (see scripts/check-connection.cjs).
 *
 * Options
 *   --once                single run (default; this is what the scheduler uses)
 *   --dry-run             fetch + validate + diff, but write nothing and notify nobody
 *   --refresh-inventory   also refresh the API_INVENTORY.md block even with no changes
 *   --no-notify           update baseline but skip notifications
 *   --print-config        show resolved configuration and exit
 *   --json                print the raw change report as JSON to stdout
 *   --help                this text
 *
 * Safety
 *   - The last valid baseline is NEVER overwritten with an invalid/incomplete spec.
 *   - All baseline writes are atomic (temp file + rename).
 *   - No credentials are written to the log. The spec URL carries no secrets.
 *
 * Environment (all optional, no secrets are stored in the repo)
 *   SHIP_MONITOR_SPEC_URL     full URL of the OpenAPI JSON (default derived from .env)
 *   SHIP_MONITOR_TOKEN        optional Bearer token, only if the docs endpoint is protected
 *   SHIP_MONITOR_TIMEOUT_MS   request timeout (default 30000)
 *   SHIP_MONITOR_MIN_PATHS    abort if the new spec has fewer paths than this (default 50)
 *   SHIP_MONITOR_SHRINK_PCT   abort if paths shrink by more than this % vs baseline (default 40)
 *   SHIP_MONITOR_WEBHOOK_URL  optional webhook to POST change notifications to
 *   SHIP_MONITOR_WEBHOOK_KIND generic | slack | discord (default generic)
 *   SHIP_MONITOR_TOAST        set to 0 to disable Windows toast notifications
 *   SHIP_MONITOR_NO_NOTIFY    set to 1 to disable all notifications
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const ROOT = path.resolve(__dirname, '..');
const BASELINE_DIR = path.join(ROOT, 'api-baseline');
const MONITOR_DIR = path.join(BASELINE_DIR, 'monitor');
const SNAPSHOT_DIR = path.join(MONITOR_DIR, 'snapshots');
const STATE_FILE = path.join(MONITOR_DIR, 'state.json');
const LOG_FILE = path.join(MONITOR_DIR, 'monitor.log');
const CHANGELOG_FILE = path.join(MONITOR_DIR, 'CHANGELOG.md');
const REPORT_FILE = path.join(MONITOR_DIR, 'latest-report.md');
const RAW_BASELINE = path.join(BASELINE_DIR, 'openapi.raw-from-server.json');
const WORK_BASELINE = path.join(BASELINE_DIR, 'openapi.json');
const INVENTORY_FILE = path.join(ROOT, 'API_INVENTORY.md');
const ENV_FILE = path.join(ROOT, '.env');

const INVENTORY_BEGIN = '<!-- MONITOR:BEGIN -->';
const INVENTORY_END = '<!-- MONITOR:END -->';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function readDotEnv() {
  const out = {};
  try {
    const text = fs.readFileSync(ENV_FILE, 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!m) continue;
      out[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
    }
  } catch {
    /* .env is optional */
  }
  return out;
}

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeFileAtomic(file, data) {
  ensureDir(path.dirname(file));
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function localStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return (
    d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
    '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds())
  );
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

function defaultSpecUrl() {
  const env = readDotEnv();
  const apiUrl = process.env.EXPO_PUBLIC_API_URL || env.EXPO_PUBLIC_API_URL;
  if (apiUrl) {
    const origin = apiUrl.replace(/\/+$/, '').replace(/\/api\/v1$/, '');
    if (/^https?:\/\//i.test(origin)) return origin + '/api/docs-json';
  }
  return 'http://192.168.1.44:4000/api/docs-json';
}

function loadConfig() {
  // A Scheduled Task does not inherit shell environment variables, so every
  // setting may also live in the project `.env` file (process env wins).
  const dot = readDotEnv();
  const pick = (key, fallback) => {
    const fromEnv = process.env[key];
    if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
    if (dot[key] !== undefined && dot[key] !== '') return dot[key];
    return fallback;
  };
  return {
    specUrl: String(pick('SHIP_MONITOR_SPEC_URL', defaultSpecUrl())).trim(),
    token: String(pick('SHIP_MONITOR_TOKEN', '')),
    timeoutMs: Number(pick('SHIP_MONITOR_TIMEOUT_MS', 30000)),
    minPaths: Number(pick('SHIP_MONITOR_MIN_PATHS', 50)),
    shrinkPct: Number(pick('SHIP_MONITOR_SHRINK_PCT', 40)),
    webhookUrl: String(pick('SHIP_MONITOR_WEBHOOK_URL', '')),
    webhookKind: String(pick('SHIP_MONITOR_WEBHOOK_KIND', 'generic')).toLowerCase(),
    toast: String(pick('SHIP_MONITOR_TOAST', '1')) !== '0',
    noNotify: String(pick('SHIP_MONITOR_NO_NOTIFY', '0')) === '1' || flag('--no-notify'),
    dryRun: flag('--dry-run'),
    quiet: String(pick('SHIP_MONITOR_QUIET', '0')) === '1',
  };
}

// ---------------------------------------------------------------------------
// Logging (append-only, secrets never written)
// ---------------------------------------------------------------------------

/** Keep the append-only log bounded so a scheduled task cannot fill the disk. */
function rotateLogIfNeeded(maxBytes) {
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > (maxBytes || 2 * 1024 * 1024)) {
      fs.renameSync(LOG_FILE, LOG_FILE + '.1');
    }
  } catch {
    /* rotation is best-effort */
  }
}

function logLine(level, message) {
  const line = '[' + nowIso() + '] ' + level.padEnd(5) + ' ' + message;
  if (!config.quiet) console.log(line);
  try {
    ensureDir(MONITOR_DIR);
    fs.appendFileSync(LOG_FILE, line + '\n');
  } catch {
    /* logging must never crash the run */
  }
}

let config; // assigned in main()

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

async function fetchSpec(cfg) {
  const headers = { Accept: 'application/json' };
  if (cfg.token) headers.Authorization = 'Bearer ' + cfg.token; // never logged
  const res = await fetch(cfg.specUrl, {
    headers,
    redirect: 'follow',
    signal: AbortSignal.timeout(cfg.timeoutMs),
  });
  const body = await res.text();
  const contentType = res.headers.get('content-type') || '';
  return { status: res.status, contentType, body };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace'];

function countPaths(spec) {
  return Object.keys(spec && spec.paths ? spec.paths : {}).length;
}

/**
 * Structural validation. Returns { ok, errors[], warnings[] }.
 * A spec must pass ALL errors before it may replace the baseline.
 */
function validateSpec(spec, rawText, contentType, baseline) {
  const minPaths = (config && config.minPaths) || 50;
  const shrinkPct = (config && config.shrinkPct) || 40;
  const errors = [];
  const warnings = [];

  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    errors.push('top level is not a JSON object');
    return { ok: false, errors, warnings };
  }
  if (typeof spec.openapi !== 'string' || !/^3\.\d+/.test(spec.openapi)) {
    errors.push('missing/unsupported "openapi" version (expected 3.x), got: ' + JSON.stringify(spec.openapi));
  }
  if (!spec.paths || typeof spec.paths !== 'object' || Array.isArray(spec.paths)) {
    errors.push('"paths" is missing or not an object');
  } else {
    const keys = Object.keys(spec.paths);
    if (keys.length === 0) errors.push('"paths" is empty');
    let noMethod = 0;
    for (const [p, item] of Object.entries(spec.paths)) {
      if (!p.startsWith('/')) errors.push('path does not start with "/": ' + p);
      if (!item || typeof item !== 'object') {
        noMethod++;
        continue;
      }
      if (!Object.keys(item).some((k) => METHODS.includes(k))) noMethod++;
    }
    if (noMethod > 0) errors.push(noMethod + ' path item(s) contain no HTTP method');
  }
  if (spec.components && typeof spec.components !== 'object') {
    errors.push('"components" is present but not an object');
  }

  // Incomplete-response guard: a drastically smaller spec is treated as suspect.
  const paths = countPaths(spec);
  if (paths < minPaths) {
    errors.push('only ' + paths + ' paths (minimum accepted is ' + minPaths + ') - refusing to treat this as complete');
  }
  if (baseline) {
    const base = countPaths(baseline);
    if (base > 0) {
      const shrink = ((base - paths) / base) * 100;
      if (shrink > shrinkPct) {
        errors.push(
          'path count shrank from ' + base + ' to ' + paths + ' (-' + shrink.toFixed(1) + '%) which exceeds the ' +
            shrinkPct + '% safety threshold'
        );
      }
    }
  }
  if (contentType && !/json/i.test(contentType)) {
    warnings.push('content-type is "' + contentType + '" (expected JSON)');
  }
  if (rawText.trimStart().startsWith('<')) {
    errors.push('response looks like HTML (Swagger UI page), not OpenAPI JSON');
  }

  return { ok: errors.length === 0, errors, warnings };
}

// ---------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------

/**
 * The server emits an invalid `name`/`in` pair on http security schemes.
 * Those keys are only legal for `type: "apiKey"` (OpenAPI 3.0:
 * HTTPSecurityScheme.additionalProperties = false). The working copy keeps the
 * document spec-valid; the raw copy preserves the server bytes verbatim.
 */
function normalizeSpec(spec) {
  const clone = JSON.parse(JSON.stringify(spec));
  const schemes = clone.components && clone.components.securitySchemes;
  const removed = [];
  if (schemes && typeof schemes === 'object') {
    for (const [name, s] of Object.entries(schemes)) {
      if (!s || typeof s !== 'object') continue;
      if (s.type === 'http') {
        for (const k of ['name', 'in']) {
          if (k in s) {
            delete s[k];
            removed.push(name + '.' + k);
          }
        }
      }
    }
  }
  return { spec: clone, removed };
}

// ---------------------------------------------------------------------------
// Diff
// ---------------------------------------------------------------------------

function flattenOperations(spec) {
  const map = new Map();
  for (const [p, item] of Object.entries((spec && spec.paths) || {})) {
    if (!item || typeof item !== 'object') continue;
    for (const [m, op] of Object.entries(item)) {
      if (!METHODS.includes(m)) continue;
      map.set(m.toUpperCase() + ' ' + p, op || {});
    }
  }
  return map;
}

function paramKey(prm) {
  return String(prm.in || '?') + ':' + String(prm.name || '?');
}

function describeParams(list) {
  const out = {};
  for (const prm of Array.isArray(list) ? list : []) {
    out[paramKey(prm)] = {
      required: !!prm.required,
      type: (prm.schema && prm.schema.type) || null,
      enum: (prm.schema && prm.schema.enum) || null,
      ref: (prm.schema && prm.schema.$ref) || null,
    };
  }
  return out;
}

function bodySignature(op) {
  const rb = op.requestBody;
  if (!rb) return null;
  const content = rb.content || {};
  const out = { required: !!rb.required, content: {} };
  for (const [ct, c] of Object.entries(content)) {
    const s = (c && c.schema) || {};
    out.content[ct] = s.$ref || { type: s.type, properties: s.properties ? Object.keys(s.properties).sort() : null };
  }
  return out;
}

function securitySignature(op) {
  if (!op.security) return null;
  return op.security.map((s) => Object.keys(s).sort());
}

/**
 * Produces a list of change records:
 *   { severity: 'breaking'|'additive'|'info', kind, target, detail }
 */
function diffSpecs(oldSpec, newSpec) {
  const changes = [];
  const push = (severity, kind, target, detail) => changes.push({ severity, kind, target, detail });

  // --- info block ---------------------------------------------------------
  const oi = (oldSpec && oldSpec.info) || {};
  const ni = (newSpec && newSpec.info) || {};
  if (oi.version !== ni.version) push('info', 'info.version', 'info.version', JSON.stringify(oi.version) + ' -> ' + JSON.stringify(ni.version));
  if (oi.title !== ni.title) push('info', 'info.title', 'info.title', JSON.stringify(oi.title) + ' -> ' + JSON.stringify(ni.title));

  // --- endpoints ----------------------------------------------------------
  const oOps = flattenOperations(oldSpec);
  const nOps = flattenOperations(newSpec);

  for (const key of nOps.keys()) if (!oOps.has(key)) push('additive', 'endpoint.added', key, 'new endpoint');
  for (const key of oOps.keys()) if (!nOps.has(key)) push('breaking', 'endpoint.removed', key, 'endpoint removed');

  for (const key of nOps.keys()) {
    if (!oOps.has(key)) continue;
    const a = oOps.get(key);
    const b = nOps.get(key);

    if (a.operationId !== b.operationId) {
      push('info', 'operationId.changed', key, JSON.stringify(a.operationId) + ' -> ' + JSON.stringify(b.operationId));
    }

    // parameters
    const pa = describeParams(a.parameters);
    const pb = describeParams(b.parameters);
    for (const k of Object.keys(pb)) {
      if (!(k in pa)) {
        push(pb[k].required ? 'breaking' : 'additive', 'param.added', key, k + (pb[k].required ? ' (REQUIRED)' : ' (optional)'));
      } else {
        if (pa[k].required !== pb[k].required) {
          push(pb[k].required ? 'breaking' : 'info', 'param.required', key, k + ' required: ' + pa[k].required + ' -> ' + pb[k].required);
        }
        if (pa[k].type !== pb[k].type) push('breaking', 'param.type', key, k + ' type: ' + pa[k].type + ' -> ' + pb[k].type);
        if (stableStringify(pa[k].enum) !== stableStringify(pb[k].enum)) {
          push('breaking', 'param.enum', key, k + ' enum: ' + JSON.stringify(pa[k].enum) + ' -> ' + JSON.stringify(pb[k].enum));
        }
      }
    }
    for (const k of Object.keys(pa)) {
      if (!(k in pb)) push('breaking', 'param.removed', key, k + ' removed');
    }

    // request body
    const ba = stableStringify(bodySignature(a));
    const bb = stableStringify(bodySignature(b));
    if (ba !== bb) push('breaking', 'requestBody.changed', key, 'request body schema changed');

    // responses
    const ra = Object.keys(a.responses || {}).sort();
    const rb = Object.keys(b.responses || {}).sort();
    for (const c of rb) if (!ra.includes(c)) push('additive', 'response.added', key, 'HTTP ' + c);
    for (const c of ra) if (!rb.includes(c)) push('breaking', 'response.removed', key, 'HTTP ' + c);

    // security
    const sa = stableStringify(securitySignature(a));
    const sb = stableStringify(securitySignature(b));
    if (sa !== sb) push('breaking', 'security.changed', key, sa + ' -> ' + sb);
  }

  // --- component schemas --------------------------------------------------
  const os_ = (oldSpec && oldSpec.components && oldSpec.components.schemas) || {};
  const ns_ = (newSpec && newSpec.components && newSpec.components.schemas) || {};
  for (const name of Object.keys(ns_)) {
    if (!(name in os_)) {
      push('additive', 'schema.added', name, 'new schema');
      continue;
    }
    const a = os_[name];
    const b = ns_[name];
    if (stableStringify(a) === stableStringify(b)) continue;
    const ap = (a && a.properties) || {};
    const bp = (b && b.properties) || {};
    for (const p of Object.keys(bp)) if (!(p in ap)) push('additive', 'schema.property.added', name + '.' + p, 'new property');
    for (const p of Object.keys(ap)) if (!(p in bp)) push('breaking', 'schema.property.removed', name + '.' + p, 'property removed');
    for (const p of Object.keys(ap)) {
      if (p in bp && stableStringify(ap[p]) !== stableStringify(bp[p])) {
        push('breaking', 'schema.property.changed', name + '.' + p, 'definition changed');
      }
    }
    const ar = (a && a.required) || [];
    const br = (b && b.required) || [];
    for (const r of br) if (!ar.includes(r)) push('breaking', 'schema.required.added', name + '.' + r, 'now required');
    for (const r of ar) if (!br.includes(r)) push('info', 'schema.required.removed', name + '.' + r, 'no longer required');
  }
  for (const name of Object.keys(os_)) {
    if (!(name in ns_)) push('breaking', 'schema.removed', name, 'schema removed');
  }

  // --- security schemes ---------------------------------------------------
  const oss = (oldSpec && oldSpec.components && oldSpec.components.securitySchemes) || {};
  const nss = (newSpec && newSpec.components && newSpec.components.securitySchemes) || {};
  for (const name of Object.keys(nss)) if (!(name in oss)) push('additive', 'securityScheme.added', name, 'new security scheme');
  for (const name of Object.keys(oss)) if (!(name in nss)) push('breaking', 'securityScheme.removed', name, 'security scheme removed');

  changes.sort((x, y) => (x.severity + x.kind + x.target).localeCompare(y.severity + y.kind + y.target));
  return changes;
}

// ---------------------------------------------------------------------------
// Screen mapping (task 9)
// ---------------------------------------------------------------------------

const SCREEN_MAP = [
  // Mobile-purpose-built aggregation endpoints (added by the backend specifically
  // for the inspector app). Listed first so they win over the generic rules.
  { re: /^\/api\/v1\/mobile\/inspector\/dashboard(\/|$)/, mobile: ['Dashboard'], web: [] },
  { re: /^\/api\/v1\/mobile\/inspector\/jobs\/[^/]+\/checklist(\/|$)/, mobile: ['Checklist', 'Remarks', 'Photo Evidence'], web: [] },
  { re: /^\/api\/v1\/mobile\/inspector\/jobs(\/|$)/, mobile: ['My Inspections', 'Inspection Details', 'Vessel Details', 'Reports'], web: ['Report Review'] },
  { re: /^\/api\/v1\/mobile\/inspector\/documents/, mobile: ['Documents', 'Document Review'], web: ['Document Verification'] },
  { re: /^\/api\/v1\/mobile\/inspector\/(upload-photo|save-response|batch-save-responses)/, mobile: ['Checklist', 'Evidence'], web: [] },
  { re: /^\/api\/v1\/mobile\/inspector(\/|$)/, mobile: ['Dashboard', 'My Inspections', 'Checklist', 'Findings', 'Documents'], web: [] },
  { re: /^\/(api\/v1\/)?checklists\/upload/i, mobile: ['Checklist', 'Photo Evidence'], web: [] },
  { re: /^\/(api\/v1\/)?auth(\/|$)/, mobile: ['Login', 'Profile / session'], web: [] },
  { re: /^\/(api\/v1\/)?dashboard(\/|$)/, mobile: ['Dashboard'], web: [] },
  { re: /^\/(api\/v1\/)?jobs(\/|$)/, mobile: ['My Inspections', 'Vessel Details', 'Inspection Details'], web: ['Report Review'] },
  { re: /^\/(api\/v1\/)?checklists(\/|$)/, mobile: ['Checklist', 'Remarks', 'Photo Evidence'], web: [] },
  { re: /^\/(api\/v1\/)?findings(\/|$)/, mobile: ['Findings', 'Evidence'], web: ['Report Review'] },
  { re: /^\/(api\/v1\/)?documents(\/|$)/, mobile: ['Documents', 'Document Review'], web: ['Document Verification'] },
  { re: /^\/(api\/v1\/)?reports(\/|$)/, mobile: ['Reports'], web: ['Report Review'] },
  { re: /^\/(api\/v1\/)?vessels(\/|$)/, mobile: ['Vessel Details', 'Dashboard'], web: ['Vessel Management'] },
  { re: /^\/(api\/v1\/)?assignments(\/|$)/, mobile: ['My Inspections'], web: ['Inspector Assignment'] },
  { re: /^\/(api\/v1\/)?users(\/|$)/, mobile: ['Profile'], web: ['User Management'] },
  { re: /^\/(api\/v1\/)?notifications(\/|$)/, mobile: ['Notifications'], web: [] },
  { re: /^\/(api\/v1\/)?projects(\/|$)/, mobile: [], web: ['Vessel Management'] },
  { re: /^\/(api\/v1\/)?settings(\/|$)/, mobile: [], web: ['System Settings'] },
  { re: /^\/(api\/v1\/)?audit-logs(\/|$)/, mobile: [], web: ['Audit Logs'] },
  { re: /^\/(api\/v1\/)?health(\/|$)/, mobile: ['Help & Support'], web: [] },
];

function mapToScreens(target) {
  const pathOnly = target.split(' ').slice(1).join(' ');
  for (const rule of SCREEN_MAP) if (rule.re.test(pathOnly)) return { mobile: rule.mobile, web: rule.web };
  return { mobile: [], web: [] };
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

function changeId(changes) {
  return sha256(stableStringify(changes.map((c) => c.severity + '|' + c.kind + '|' + c.target + '|' + c.detail))).slice(0, 16);
}

function renderReport(meta, changes) {
  const L = [];
  L.push('# SHIP API monitor - change report');
  L.push('');
  L.push('- Checked at      : ' + meta.checkedAt);
  L.push('- Spec URL       : ' + meta.specUrl);
  L.push('- HTTP status    : ' + meta.status);
  L.push('- Validation     : ' + (meta.valid ? 'PASSED' : 'FAILED'));
  L.push('- New spec bytes : ' + meta.bytes);
  L.push('- New SHA-256    : ' + meta.sha256);
  L.push('- Baseline SHA   : ' + (meta.baselineSha || '(none)'));
  L.push('- Paths          : ' + meta.pathsBefore + ' -> ' + meta.pathsAfter);
  L.push('- Operations     : ' + meta.opsBefore + ' -> ' + meta.opsAfter);
  L.push('- Change id      : ' + meta.changeId);
  L.push('');

  if (!changes.length) {
    L.push('**No API changes detected.** The baseline is unchanged.');
    return L.join('\n') + '\n';
  }

  const by = (s) => changes.filter((c) => c.severity === s);
  const breaking = by('breaking');
  const additive = by('additive');
  const info = by('info');

  L.push('## Summary');
  L.push('');
  L.push('| Severity | Count |');
  L.push('|---|---|');
  L.push('| BREAKING | ' + breaking.length + ' |');
  L.push('| ADDITIVE | ' + additive.length + ' |');
  L.push('| INFO | ' + info.length + ' |');
  L.push('');

  for (const [title, list] of [['BREAKING changes', breaking], ['New / additive APIs', additive], ['Informational', info]]) {
    if (!list.length) continue;
    L.push('## ' + title);
    L.push('');
    for (const c of list) {
      L.push('- **' + c.kind + '** `' + c.target + '` - ' + c.detail);
      const map = mapToScreens(c.target);
      if (map.mobile.length || map.web.length) {
        L.push('  - Mobile: ' + (map.mobile.join(', ') || '-'));
        L.push('  - Web admin: ' + (map.web.join(', ') || '-'));
      }
    }
    L.push('');
  }
  L.push('> A documentation change proves the contract changed, not that the backend');
  L.push('> behaviour works. Verify with a live call before relying on a new endpoint.');
  return L.join('\n') + '\n';
}

function renderNotificationText(meta, changes) {
  const breaking = changes.filter((c) => c.severity === 'breaking');
  const additive = changes.filter((c) => c.severity === 'additive');
  const lines = [];
  lines.push('SHIP API change: ' + (breaking.length ? breaking.length + ' breaking, ' : '') + additive.length + ' new');
  for (const c of additive.slice(0, 6)) lines.push('+ ' + c.target);
  for (const c of breaking.slice(0, 6)) lines.push('! ' + c.target);
  if (changes.length > 12) lines.push('...and ' + (changes.length - 12) + ' more');
  lines.push('Report: api-baseline/monitor/latest-report.md');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Notification
// ---------------------------------------------------------------------------

function sendToast(title, message) {
  // Windows toast via BurntToast, if the module is installed. Never fatal.
  try {
    const script =
      "if (Get-Module -ListAvailable -Name BurntToast) { Import-Module BurntToast; " +
      'New-BurntToastNotification -Text ' + psQuote(title) + ',' + psQuote(message) + ' } else { exit 3 }';
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      timeout: 15000,
      windowsHide: true,
      encoding: 'utf8',
    });
    return r.status === 0;
  } catch {
    return false;
  }
}

function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

async function sendWebhook(cfg, meta, changes) {
  if (!cfg.webhookUrl) return { sent: false, reason: 'no webhook configured' };
  const text = renderNotificationText(meta, changes);
  let payload;
  if (cfg.webhookKind === 'slack') payload = { text };
  else if (cfg.webhookKind === 'discord') payload = { content: text };
  else payload = { source: 'ship-api-monitor', text, changeId: meta.changeId, checkedAt: meta.checkedAt, url: meta.specUrl, changes };

  const res = await fetch(cfg.webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  return { sent: res.ok, reason: 'HTTP ' + res.status };
}

async function notify(cfg, meta, changes, state) {
  if (!changes.length) {
    logLine('INFO', 'no changes - nothing to notify');
    return { notified: false, reason: 'no changes' };
  }
  const meaningful = changes.some((c) => c.severity !== 'info');
  if (!meaningful) {
    logLine('INFO', 'only informational changes - notification suppressed');
    return { notified: false, reason: 'informational only' };
  }
  if (state.notified && state.notified[meta.changeId]) {
    logLine('INFO', 'change ' + meta.changeId + ' already notified - skipping duplicate');
    return { notified: false, reason: 'duplicate' };
  }
  if (cfg.noNotify) {
    logLine('INFO', 'notifications disabled (--no-notify / SHIP_MONITOR_NO_NOTIFY)');
    return { notified: false, reason: 'disabled' };
  }

  const text = renderNotificationText(meta, changes);
  let delivered = false;

  if (cfg.toast) {
    const ok = sendToast('SHIP API monitor', text);
    logLine('INFO', 'windows toast: ' + (ok ? 'sent' : 'unavailable (install BurntToast to enable)'));
    if (ok) delivered = true;
  }
  if (cfg.webhookUrl) {
    try {
      const r = await sendWebhook(cfg, meta, changes);
      logLine('INFO', 'webhook: ' + (r.sent ? 'sent (' + r.reason + ')' : 'failed (' + r.reason + ')'));
      if (r.sent) delivered = true;
    } catch (e) {
      logLine('WARN', 'webhook failed: ' + e.message);
    }
  }

  // The report file is always written, so an alert is never lost.
  logLine('INFO', 'notification ' + (delivered ? 'delivered' : 'recorded in report only'));
  return { notified: true, delivered };
}

// ---------------------------------------------------------------------------
// State / baseline persistence
// ---------------------------------------------------------------------------

function loadState() {
  return readJson(STATE_FILE) || { lastCheckedAt: null, lastValidAt: null, lastSha: null, notified: {}, runs: 0, failures: 0 };
}

function saveState(state) {
  if (config && config.dryRun) return; // a dry run must not write anything
  writeFileAtomic(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
}

function appendChangelog(meta, changes) {
  const L = [];
  const first = !fs.existsSync(CHANGELOG_FILE);
  if (first) {
    L.push('# SHIP API change log');
    L.push('');
    L.push('Append-only history of backend OpenAPI changes detected by `scripts/api-monitor.cjs`.');
    L.push('');
  }
  L.push('## ' + meta.checkedAt + '  (`' + meta.changeId + '`)');
  L.push('');
  L.push('- Paths: ' + meta.pathsBefore + ' -> ' + meta.pathsAfter + ' | Operations: ' + meta.opsBefore + ' -> ' + meta.opsAfter);
  L.push('- SHA-256: ' + meta.sha256);
  if (!changes.length) {
    L.push('- No changes.');
  } else {
    for (const c of changes) L.push('- `' + c.severity.toUpperCase() + '` **' + c.kind + '** `' + c.target + '` - ' + c.detail);
  }
  L.push('');
  ensureDir(MONITOR_DIR);
  fs.appendFileSync(CHANGELOG_FILE, L.join('\n') + '\n');
}

/** Count distinct operationIds (the server aliases most operations on two paths). */
function uniqueOperations(spec) {
  const ids = new Set();
  for (const op of flattenOperations(spec).values()) if (op.operationId) ids.add(op.operationId);
  return ids.size;
}

/** Replace the value cell of a `| **Label** | value |` markdown table row. */
function setHeaderRow(text, label, value) {
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(\\|\\s*\\*\\*' + esc + '\\*\\*\\s*\\|)[^|]*(\\|)');
  return text.replace(re, '$1 ' + value + ' $2');
}

function updateInventoryBlock(meta, changes, normalizationRemoved) {
  if (!fs.existsSync(INVENTORY_FILE)) return;
  const text = fs.readFileSync(INVENTORY_FILE, 'utf8');
  const start = text.indexOf(INVENTORY_BEGIN);
  const end = text.indexOf(INVENTORY_END);
  if (start === -1 || end === -1) {
    logLine('WARN', 'API_INVENTORY.md has no MONITOR block markers - skipping inventory update');
    return;
  }
  const L = [];
  L.push(INVENTORY_BEGIN);
  L.push('');
  L.push('## Automated monitoring status');
  L.push('');
  L.push('_This block is maintained by `scripts/api-monitor.cjs`. Do not edit it by hand._');
  L.push('_The header table above is also refreshed by the monitor. The detailed sections');
  L.push('below were written during the last manual review and may lag the live spec._');
  L.push('');
  L.push('| | |');
  L.push('|---|---|');
  L.push('| Last successful check | ' + meta.checkedAt + ' |');
  L.push('| Spec URL | `' + meta.specUrl + '` |');
  L.push('| Raw baseline SHA-256 | `' + meta.sha256 + '` |');
  L.push('| Working SHA-256 | `' + meta.workingSha + '` |');
  L.push('| Paths / operations | ' + meta.pathsAfter + ' / ' + meta.opsAfter + ' |');
  L.push('| Unique operations | ' + meta.uniqueOps + ' |');
  L.push('| Last change id | `' + meta.changeId + '` |');
  L.push('| Changes in last check | ' + changes.length + ' |');
  L.push('');
  if (changes.length) {
    L.push('### Latest detected changes');
    L.push('');
    for (const c of changes.slice(0, 40)) {
      L.push('- `' + c.severity.toUpperCase() + '` **' + c.kind + '** `' + c.target + '` - ' + c.detail);
    }
    if (changes.length > 40) L.push('- _...and ' + (changes.length - 40) + ' more (see CHANGELOG.md)_');
    L.push('');
  }
  if (normalizationRemoved.length) {
    L.push('> Normalisation applied to the working copy: removed ' + normalizationRemoved.join(', ') +
      ' (apiKey-only keys on an http security scheme). The raw capture is unchanged.');
    L.push('');
  }
  L.push('Full history: `api-baseline/monitor/CHANGELOG.md` - latest report: `api-baseline/monitor/latest-report.md`');
  L.push('');
  L.push(INVENTORY_END);

  let updated = text.slice(0, start) + L.join('\n') + text.slice(end + INVENTORY_END.length);

  // Keep the summary table at the top of the document truthful.
  updated = setHeaderRow(updated, 'Last checked', meta.checkedAt + ' (auto monitor)');
  updated = setHeaderRow(updated, 'Raw SHA-256', '`' + meta.sha256 + '`');
  updated = setHeaderRow(updated, 'Working SHA-256', '`' + meta.workingSha + '`');
  updated = setHeaderRow(
    updated,
    'Scale',
    '**' + meta.pathsAfter + ' paths \u00b7 ' + meta.opsAfter + ' operations \u00b7 ' + meta.uniqueOps + ' unique operations**'
  );

  writeFileAtomic(INVENTORY_FILE, updated);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  config = loadConfig();

  if (flag('--help')) {
    const src = fs.readFileSync(__filename, 'utf8');
    const block = /\/\*\*([\s\S]*?)\*\//.exec(src);
    const text = block
      ? block[1].split('\n').map((l) => l.replace(/^\s*\*?\s?/, '')).join('\n').trim()
      : 'Usage: node scripts/api-monitor.cjs [--once|--dry-run|--json|--print-config|--refresh-inventory|--no-notify]';
    console.log(text);
    return 0;
  }
  if (flag('--print-config')) {
    console.log(JSON.stringify({ ...config, token: config.token ? '<set>' : '<unset>' }, null, 2));
    return 0;
  }

  ensureDir(MONITOR_DIR);
  ensureDir(SNAPSHOT_DIR);
  rotateLogIfNeeded();

  const state = loadState();
  state.runs = (state.runs || 0) + 1;

  logLine('INFO', 'run start (run #' + state.runs + ') spec=' + config.specUrl);
  if (config.dryRun) logLine('INFO', 'DRY RUN - no files will be written and no notifications sent');

  // 1. fetch ----------------------------------------------------------------
  let res;
  try {
    res = await fetchSpec(config);
  } catch (e) {
    state.failures = (state.failures || 0) + 1;
    saveState(state);
    logLine('ERROR', 'fetch failed: ' + e.message + ' (baseline left untouched)');
    return 1;
  }

  const bytes = Buffer.byteLength(res.body, 'utf8');
  const digest = sha256(res.body);
  logLine('INFO', 'fetched HTTP ' + res.status + ', ' + bytes + ' bytes, sha256=' + digest);

  if (res.status < 200 || res.status >= 300) {
    state.failures = (state.failures || 0) + 1;
    saveState(state);
    logLine('ERROR', 'non-2xx response (' + res.status + ') - baseline left untouched');
    return 1;
  }

  // 2. parse ----------------------------------------------------------------
  // Detect a Swagger UI page / proxy error page before attempting JSON.parse,
  // so "documentation unavailable" produces a clear message.
  if (/^\s*</.test(res.body)) {
    state.failures = (state.failures || 0) + 1;
    saveState(state);
    logLine('ERROR', 'response looks like HTML, not OpenAPI JSON (Swagger UI page or proxy error) - baseline left untouched');
    return 1;
  }

  let newSpec;
  try {
    newSpec = JSON.parse(res.body);
  } catch (e) {
    state.failures = (state.failures || 0) + 1;
    saveState(state);
    logLine('ERROR', 'invalid JSON: ' + e.message + ' - baseline left untouched');
    return 1;
  }

  // 3. validate -------------------------------------------------------------
  const baselineRaw = readJson(RAW_BASELINE);
  const validation = validateSpec(newSpec, res.body, res.contentType, baselineRaw);
  if (!validation.ok) {
    state.failures = (state.failures || 0) + 1;
    saveState(state);
    logLine('ERROR', 'validation FAILED - baseline left untouched');
    for (const err of validation.errors) logLine('ERROR', '  - ' + err);
    return 1;
  }
  for (const w of validation.warnings) logLine('WARN', w);
  logLine('INFO', 'validation passed (openapi ' + newSpec.openapi + ', ' + countPaths(newSpec) + ' paths)');

  // 4. normalise + diff -----------------------------------------------------
  const norm = normalizeSpec(newSpec);
  const ops = flattenOperations(newSpec);
  const changes = baselineRaw ? diffSpecs(baselineRaw, newSpec) : [];
  const meta = {
    checkedAt: nowIso(),
    specUrl: config.specUrl,
    status: res.status,
    valid: true,
    bytes,
    sha256: digest,
    workingSha: sha256(JSON.stringify(norm.spec, null, 0)),
    baselineSha: baselineRaw ? sha256(JSON.stringify(baselineRaw)) : null,
    pathsBefore: baselineRaw ? countPaths(baselineRaw) : 0,
    pathsAfter: countPaths(newSpec),
    opsBefore: baselineRaw ? flattenOperations(baselineRaw).size : 0,
    opsAfter: ops.size,
    uniqueOps: uniqueOperations(newSpec),
    changeId: changeId(changes),
  };

  const report = renderReport(meta, changes);
  if (flag('--json')) {
    console.log(JSON.stringify({ meta, changes }, null, 2));
  }

  if (!baselineRaw) {
    logLine('INFO', 'no baseline found - establishing initial baseline');
  } else if (!changes.length) {
    logLine('INFO', 'no changes detected (sha ' + digest.slice(0, 12) + ')');
  } else {
    const b = changes.filter((c) => c.severity === 'breaking').length;
    const a = changes.filter((c) => c.severity === 'additive').length;
    logLine('INFO', 'changes detected: ' + changes.length + ' total (' + b + ' breaking, ' + a + ' additive)');
    for (const c of changes) logLine('CHANGE', c.severity.toUpperCase() + ' ' + c.kind + ' ' + c.target + ' :: ' + c.detail);
  }

  // 5. persist (dry run stops here) ----------------------------------------
  if (config.dryRun) {
    logLine('INFO', 'dry run complete - nothing written');
    return 0;
  }

  const rawText = JSON.stringify(newSpec, null, 0);
  const shouldWriteBaseline = changes.length > 0 || !baselineRaw;
  if (shouldWriteBaseline) {
    writeFileAtomic(path.join(SNAPSHOT_DIR, 'openapi-' + localStamp() + '.json'), rawText);
    writeFileAtomic(RAW_BASELINE, rawText);
    writeFileAtomic(WORK_BASELINE, JSON.stringify(norm.spec, null, 0));
    logLine('INFO', 'baseline updated (raw + normalised)');
    appendChangelog(meta, changes);
  }
  if (shouldWriteBaseline || flag('--refresh-inventory')) {
    updateInventoryBlock(meta, changes, norm.removed);
    logLine('INFO', 'API_INVENTORY.md monitor block refreshed');
  }
  writeFileAtomic(REPORT_FILE, report);

  // 6. notify --------------------------------------------------------------
  const outcome = await notify(config, meta, changes, state);
  if (outcome.notified) state.notified[meta.changeId] = meta.checkedAt;

  // prune old notified ids (keep the most recent 200)
  const ids = Object.keys(state.notified || {});
  if (ids.length > 200) {
    const keep = ids.slice(-200);
    const pruned = {};
    for (const k of keep) pruned[k] = state.notified[k];
    state.notified = pruned;
  }

  state.lastCheckedAt = meta.checkedAt;
  state.lastValidAt = meta.checkedAt;
  state.lastSha = digest;
  state.failures = 0;
  saveState(state);

  logLine('INFO', 'run complete');
  return 0;
}

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((e) => {
      try {
        logLine('ERROR', 'unhandled: ' + (e && e.stack ? e.stack : e));
      } catch {}
      process.exit(1);
    });
}

// Exported for scripts/api-monitor-selftest.cjs (pure functions only - no side effects).
module.exports = {
  diffSpecs,
  validateSpec,
  normalizeSpec,
  flattenOperations,
  mapToScreens,
  renderReport,
  changeId,
  countPaths,
};
