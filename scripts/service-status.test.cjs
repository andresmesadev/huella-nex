const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const ts = require('../frontend/node_modules/typescript');
const context = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('frontend/lib/service-status.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
const { parseServiceStatus, SERVICE_STATES } = context.exports;
const valid = { tenantId: 'own', checkedAt: '2026-10-30T18:00:00Z', dashboard: { state: 'responding' }, whatsapp: { state: 'paused' }, ai: { state: 'unverified' } };
test('rejects foreign, malformed and unexpected status responses instead of showing success', () => {
  assert.equal(parseServiceStatus(valid, 'own'), valid);
  for (const value of [null, {}, { ...valid, tenantId: 'other' }, { ...valid, checkedAt: 'invalid' }, { ...valid, whatsapp: { state: '__proto__' } }, { ...valid, ai: { state: 'all_good' } }, { ...valid, ai: { state: 'degraded', observedAt: 'invalid' } }]) {
    assert.throws(() => parseServiceStatus(value, 'own'));
  }
});
test('wording distinguishes configuration and limited observation from guaranteed availability', () => {
  assert.match(SERVICE_STATES.whatsapp.configured[1], /no confirma la entrega/);
  assert.match(SERVICE_STATES.ai.observed_ok[1], /no garantiza/);
  assert.match(SERVICE_STATES.ai.unverified[1], /No se ha comprobado/);
  assert.match(SERVICE_STATES.ai.degraded[1], /atención manual/);
});

function readerFixture(fetch) {
  let now = 0;
  const deps = {
    './api': { proxyUrl: url => url },
    './dashboard-polling': { retryDelay: header => Number(header) * 1000 },
    './service-status': { parseServiceStatus },
  };
  const reader = { exports: {}, require: name => deps[name], fetch, AbortSignal, URLSearchParams, Date: { now: () => now } };
  const source = fs.readFileSync('frontend/lib/service-status-reader.ts', 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, reader);
  return { read: reader.exports.readServiceStatus, advance: ms => { now += ms; } };
}

test('coalesces simultaneous reads and reuses a fresh response only for the same viewer and tenant', async () => {
  let calls = 0;
  const { read, advance } = readerFixture(async url => {
    calls++;
    const tenantId = new URL(url, 'https://fixture.invalid').searchParams.get('tenantId');
    return { status: 200, ok: true, json: async () => ({ ...valid, tenantId }) };
  });
  await Promise.all([read('own', 'viewer'), read('own', 'viewer')]);
  await read('own', 'viewer');
  assert.equal(calls, 1);
  await read('own', 'other-viewer');
  await read('another', 'viewer');
  assert.equal(calls, 3);
  advance(15_000);
  await read('own', 'viewer');
  assert.equal(calls, 4);
});

test('keeps a shared Retry-After deadline and makes no automatic retry', async () => {
  let calls = 0;
  const { read, advance } = readerFixture(async () => {
    calls++;
    if (calls === 1) return { status: 429, headers: new Headers({ 'Retry-After': '10' }) };
    return { status: 200, ok: true, json: async () => valid };
  });
  assert.equal((await read('own', 'viewer')).retryAt, 10_000);
  advance(9_999);
  assert.equal((await read('own', 'viewer')).retryAt, 10_000);
  assert.equal(calls, 1);
  advance(1);
  assert.equal(calls, 1);
  assert.equal((await read('own', 'viewer')).status, valid);
  assert.equal(calls, 2);
});
