const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("../frontend/node_modules/typescript");

const code = ts.transpileModule(fs.readFileSync("frontend/lib/dashboard-polling.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function setup(t, respond = () => new Response(null, { status: 429, headers: { "Retry-After": "3" } })) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  const document = new EventTarget();
  const requests = [];
  const context = {
    exports: {}, document, Date, setTimeout, clearTimeout, AbortSignal,
    fetch: async (url) => {
      requests.push([url, Date.now()]);
      return respond(url);
    },
  };
  vm.runInNewContext(code, context);
  return {
    ...context.exports, requests,
    hide(hidden) {
      document.hidden = hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    },
    async advance(ms) {
      t.mock.timers.tick(ms);
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}

test("hidden tabs miss several ticks and resume exactly once, cleanup stops updates", async t => {
  const { pollWhileVisible, hide, advance } = setup(t);
  let calls = 0;
  const stop = pollWhileVisible(() => calls++, 30000);
  await advance(30000);
  hide(true);
  await advance(150000);
  assert.equal(calls, 1);
  hide(false);
  hide(false);
  assert.equal(calls, 2);
  stop();
  await advance(30000);
  hide(false);
  assert.equal(calls, 2);
});

test("Retry-After supports seconds, HTTP dates and a missing header", t => {
  const { retryDelay } = setup(t);
  assert.equal(retryDelay("7"), 7000);
  assert.equal(retryDelay(new Date(9000).toUTCString()), 9000);
  assert.equal(retryDelay(null), 60000);
});

test("a read retries only once and waits until visible after the deadline", async t => {
  const { createAgendaReader, hide, advance, requests } = setup(t);
  const pending = createAgendaReader()("/today", new AbortController().signal);
  await advance(0);
  await advance(2999);
  assert.equal(requests.length, 1);
  hide(true);
  await advance(5001);
  assert.equal(requests.length, 1);
  hide(false);
  assert.equal((await pending).status, 429);
  assert.deepEqual(requests, [["/today", 0], ["/today", 8000]]);
});

test("a new filter cancels the previous lookup but keeps its cooldown", async t => {
  const { createAgendaReader, advance, requests } = setup(t);
  const read = createAgendaReader();
  const first = new AbortController();
  const old = read("/old", first.signal);
  await advance(0);
  first.abort();
  await assert.rejects(old, { name: "AbortError" });
  const current = read("/new", new AbortController().signal);
  await advance(2999);
  assert.equal(requests.length, 1);
  await advance(1);
  await advance(3000);
  assert.equal((await current).status, 429);
  assert.deepEqual(requests, [["/old", 0], ["/new", 3000], ["/new", 6000]]);
});

test("repeated calendar lookups share a request and short cache while fresh slots are never cached", async t => {
  const { createAgendaReader, advance, requests } = setup(t, url => Response.json({ url }));
  const read = createAgendaReader();
  const signal = new AbortController().signal;
  const url = "/clients?tenantId=one&search=fixture";
  const responses = await Promise.all([read(url, signal, 15_000), read(url, signal, 15_000)]);
  for (const response of responses) assert.deepEqual(await response.json(), { url });
  assert.equal(requests.length, 1);
  await read(url, signal, 15_000);
  await read("/clients?tenantId=two&search=fixture", signal, 15_000);
  assert.equal(requests.length, 2);
  await advance(15_001);
  await read(url, signal, 15_000);
  await read("/available-slots", signal);
  await read("/available-slots", signal);
  assert.equal(requests.length, 5);
});

test("a rate limited search pauses other calendar reads without retrying a cancelled search", async t => {
  const { createAgendaReader, advance, requests } = setup(t, url => url === "/clients"
    ? new Response(null, { status: 429, headers: { "Retry-After": "3" } })
    : Response.json([]));
  const read = createAgendaReader();
  const cancelled = new AbortController();
  const lookup = read("/clients", cancelled.signal, 15_000);
  await advance(0);
  cancelled.abort();
  await assert.rejects(lookup, { name: "AbortError" });
  const services = read("/services", new AbortController().signal, 15_000);
  await advance(2999);
  assert.deepEqual(requests, [["/clients", 0]]);
  await advance(1);
  assert.equal((await services).status, 200);
  assert.deepEqual(requests, [["/clients", 0], ["/services", 3000]]);
});
