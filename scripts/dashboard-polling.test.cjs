const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("../frontend/node_modules/typescript");

const code = ts.transpileModule(fs.readFileSync("frontend/lib/dashboard-polling.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function setup(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  const document = new EventTarget();
  const requests = [];
  const context = {
    exports: {}, document, Date, setTimeout, clearTimeout,
    fetch: async (url) => {
      requests.push([url, Date.now()]);
      return new Response(null, { status: 429, headers: { "Retry-After": "3" } });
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
