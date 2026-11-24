#!/usr/bin/env node
'use strict';
/**
 * Self-test for scripts/api-monitor.cjs
 *
 *   node scripts/api-monitor-selftest.cjs
 *
 * Proves the safety guarantees without needing the real backend:
 *   - unreachable host, HTML response, invalid JSON, empty object,
 *     truncated spec and HTTP 404 must all FAIL and leave the baseline untouched
 *   - a good spec must pass validation and diff cleanly
 *
 * Uses async spawn (not spawnSync) so the in-process test server can answer.
 * Exit code 0 = every assertion passed.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const MONITOR = path.join(__dirname, 'api-monitor.cjs');
const RAW_BASELINE = path.join(ROOT, 'api-baseline', 'openapi.raw-from-server.json');
const WORK_BASELINE = path.join(ROOT, 'api-baseline', 'openapi.json');

const sha = (f) => (fs.existsSync(f) ? crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') : '(missing)');

let pass = 0;
let fail = 0;
function ok(cond, label, extra) {
  cond ? pass++ : fail++;
  console.log((cond ? 'PASS  ' : 'FAIL  ') + label + (!cond && extra ? '\n        ' + extra : ''));
}

function buildSpec(pathCount) {
  const paths = {};
  for (let i = 0; i < pathCount; i++) {
    paths['/api/v1/thing' + i] = {
      get: { operationId: 'getThing' + i, responses: { 200: { description: '' } } },
      post: { operationId: 'createThing' + i, responses: { 201: { description: '' } } },
    };
  }
  return {
    openapi: '3.0.0',
    info: { title: 'Self-test API', version: '1.0.0' },
    paths,
    components: { schemas: { Thing: { type: 'object', properties: { id: { type: 'number' } } } } },
  };
}

/** Async so the in-process HTTP server keeps serving while the child runs. */
function runMonitor(url, extraEnv, extraArgs) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [MONITOR, ...(extraArgs || [])], {
      cwd: ROOT,
      env: {
        ...process.env,
        SHIP_MONITOR_SPEC_URL: url,
        SHIP_MONITOR_NO_NOTIFY: '1',
        SHIP_MONITOR_TOAST: '0',
        SHIP_MONITOR_TIMEOUT_MS: '8000',
        ...(extraEnv || {}),
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (status) => resolve({ status, out: stdout + stderr }));
  });
}

const server = http.createServer((req, res) => {
  const send = (code, type, body) => {
    res.writeHead(code, { 'Content-Type': type });
    res.end(body);
  };
  if (req.url === '/docs-html') return send(200, 'text/html; charset=utf-8', '<!doctype html><html><body>Swagger UI</body></html>');
  if (req.url === '/docs-badjson') return send(200, 'application/json; charset=utf-8', '{ "openapi": "3.0.0", oops');
  if (req.url === '/docs-empty') return send(200, 'application/json; charset=utf-8', '{}');
  if (req.url === '/docs-tiny') return send(200, 'application/json; charset=utf-8', JSON.stringify(buildSpec(2)));
  if (req.url === '/docs-good') return send(200, 'application/json; charset=utf-8', JSON.stringify(buildSpec(150)));
  return send(404, 'text/plain', 'not found');
});

(async () => {
  const port = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const base = 'http://127.0.0.1:' + port;
  console.log('self-test server on ' + base + '\n');

  const rawBefore = sha(RAW_BASELINE);
  const workBefore = sha(WORK_BASELINE);

  const cases = [
    ['unreachable host (connection refused)', 'http://127.0.0.1:1/api/docs-json', /fetch failed|ECONNREFUSED|aborted/i],
    ['HTML instead of JSON', base + '/docs-html', /looks like HTML/i],
    ['invalid JSON', base + '/docs-badjson', /invalid JSON/i],
    ['empty object', base + '/docs-empty', /missing\/unsupported .openapi.|paths/i],
    ['truncated spec (2 paths)', base + '/docs-tiny', /minimum accepted/i],
    ['HTTP 404', base + '/docs-notfound', /non-2xx|404/],
  ];

  for (const [label, url, expect] of cases) {
    const r = await runMonitor(url);
    ok(r.status === 1, 'FAILS as expected: ' + label, 'exit code was ' + r.status);
    ok(expect.test(r.out), '  reports the right reason: ' + label, 'last lines: ' + r.out.split('\n').filter(Boolean).slice(-2).join(' | '));
    ok(sha(RAW_BASELINE) === rawBefore, '  raw baseline untouched: ' + label);
    ok(sha(WORK_BASELINE) === workBefore, '  working baseline untouched: ' + label);
  }

  // Success path in dry-run: must validate and diff, but write nothing.
  const good = await runMonitor(base + '/docs-good', { SHIP_MONITOR_MIN_PATHS: '10' }, ['--dry-run']);
  ok(good.status === 0, 'good spec exits 0 (dry run)', 'exit code ' + good.status + ' :: ' + good.out);
  ok(/validation passed/i.test(good.out), '  good spec passes validation');
  ok(/changes detected|no changes detected/i.test(good.out), '  good spec produced a diff');
  ok(sha(RAW_BASELINE) === rawBefore, '  dry run did not touch the raw baseline');
  ok(sha(WORK_BASELINE) === workBefore, '  dry run did not touch the working baseline');

  // -------------------------------------------------------------------------
  // Diff-engine unit tests: the classification is what makes alerts actionable.
  // -------------------------------------------------------------------------
  console.log('\n--- diff engine ---');
  const { diffSpecs, normalizeSpec, mapToScreens } = require('./api-monitor.cjs');

  const specA = {
    openapi: '3.0.0',
    info: { title: 'Unit', version: '1.0.0' },
    paths: {
      '/api/v1/a': {
        get: {
          operationId: 'getA',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 200: { description: '' }, 404: { description: '' } },
        },
      },
      '/api/v1/gone': { get: { operationId: 'getGone', responses: { 200: { description: '' } } } },
    },
    components: {
      schemas: {
        Thing: { type: 'object', properties: { x: { type: 'string' }, y: { type: 'number' } }, required: ['x'] },
      },
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
    },
  };
  const specB = JSON.parse(JSON.stringify(specA));
  delete specB.paths['/api/v1/gone']; // -> breaking endpoint.removed
  specB.paths['/api/v1/new'] = { post: { operationId: 'createNew', responses: { 201: { description: '' } } } }; // -> additive
  specB.paths['/api/v1/a'].get.parameters.push({ name: 'tenant', in: 'query', required: true, schema: { type: 'string' } }); // -> breaking
  specB.paths['/api/v1/a'].get.parameters[0].schema.type = 'integer'; // -> breaking param.type
  delete specB.paths['/api/v1/a'].get.responses['404']; // -> breaking response.removed
  delete specB.components.schemas.Thing.properties.y; // -> breaking schema.property.removed
  specB.components.schemas.Thing.properties.z = { type: 'boolean' }; // -> additive schema.property.added
  specB.components.schemas.Thing.required.push('z'); // -> breaking schema.required.added
  specB.components.schemas.Extra = { type: 'object' }; // -> additive schema.added
  delete specB.components.securitySchemes.bearer; // -> breaking securityScheme.removed

  const changes = diffSpecs(specA, specB);
  const has = (sev, kind, needle) =>
    changes.some((c) => c.severity === sev && c.kind === kind && (!needle || (c.target + ' ' + c.detail).includes(needle)));

  ok(has('breaking', 'endpoint.removed', '/api/v1/gone'), 'breaking: endpoint removed');
  ok(has('additive', 'endpoint.added', '/api/v1/new'), 'additive: endpoint added');
  ok(has('breaking', 'param.added', 'query:tenant'), 'breaking: required param added');
  ok(has('breaking', 'param.type', 'path:id'), 'breaking: param type changed');
  ok(has('breaking', 'response.removed', '/api/v1/a'), 'breaking: response code removed');
  ok(has('breaking', 'schema.property.removed', 'Thing.y'), 'breaking: schema property removed');
  ok(has('additive', 'schema.property.added', 'Thing.z'), 'additive: schema property added');
  ok(has('breaking', 'schema.required.added', 'Thing.z'), 'breaking: property became required');
  ok(has('additive', 'schema.added', 'Extra'), 'additive: schema added');
  ok(has('breaking', 'securityScheme.removed', 'bearer'), 'breaking: security scheme removed');
  ok(diffSpecs(specA, specA).length === 0, 'identical specs produce no changes');

  // Normalisation must strip apiKey-only keys from http schemes but keep them on apiKey.
  const norm = normalizeSpec({
    openapi: '3.0.0',
    components: {
      securitySchemes: {
        bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', name: 'X', in: 'header' },
        key: { type: 'apiKey', name: 'X-Key', in: 'header' },
      },
    },
  });
  ok(norm.removed.length === 2, 'normalisation removed exactly 2 illegal keys', JSON.stringify(norm.removed));
  ok(!('name' in norm.spec.components.securitySchemes.bearer), 'normalisation: http scheme no longer has name');
  ok(norm.spec.components.securitySchemes.key.name === 'X-Key', 'normalisation: apiKey scheme untouched');

  // Screen mapping for the new mobile-purpose-built group.
  ok(mapToScreens('GET /api/v1/mobile/inspector/jobs/{jobId}/checklist').mobile.includes('Checklist'), 'screen map: inspector checklist -> Checklist');
  ok(mapToScreens('GET /api/v1/mobile/inspector/dashboard').mobile.includes('Dashboard'), 'screen map: inspector dashboard -> Dashboard');

  console.log('\nSELF-TEST: ' + pass + ' passed, ' + fail + ' failed');
  server.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('self-test crashed:', e);
  server.close();
  process.exit(1);
});
