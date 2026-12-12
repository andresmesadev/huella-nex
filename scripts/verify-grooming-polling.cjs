// From the repository root with Playwright and Chrome: node scripts/verify-grooming-polling.cjs
// Run the actual React components in an empty page with synthetic data and no server.
const { chromium } = require("playwright"),
  fs = require("fs"),
  ts = require("../frontend/node_modules/typescript"),
  assert = require("node:assert/strict");
const sources = {};
for (const [k, n] of Object.entries({
  react: "react",
  "react/jsx-runtime": "react-jsx-runtime",
  "react-dom": "react-dom",
  "react-dom/client": "react-dom-client",
  scheduler: "scheduler",
}))
  sources[k] = fs.readFileSync(
    "frontend/node_modules/" + k.split("/")[0] + "/cjs/" + n + ".production.js",
    "utf8",
  );
for (const [k, n] of Object.entries({
  "@/lib/dashboard-polling": "lib/dashboard-polling.ts",
  "@/lib/service-status": "lib/service-status.ts",
  status: "components/dashboard/home/service-status.tsx",
  "@/lib/grooming-transport": "lib/grooming-transport.ts",
  "./grooming-transport-fields":
    "components/dashboard/grooming-transport-fields.tsx",
  editor: "components/dashboard/grooming-transport-editor.tsx",
}))
  sources[k] = ts.transpileModule(fs.readFileSync("frontend/" + n, "utf8"), {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
(async () => {
  const b = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const p = await b.newPage();
    p.setDefaultTimeout(5000);
    p.on("pageerror", console.error);
    await p.setContent('<div id="root"></div>');
    await p.evaluate((sources) => {
      const modules = {
        "lucide-react": { RefreshCw: "span", Activity: "span" },
        "@/components/ui/button": { Button: "button" },
        "@/lib/api": { proxyUrl: (p) => p },
        "@/lib/use-tenant": {
          tenantQuery: () => "",
          useTenant: () => "fixture",
        },
        "./dashboard-access-provider": {
          useDashboardAccess: () => ({
            role: "admin",
            capabilities: { appointmentPrice: true, schedule: true },
          }),
        },
        "@/lib/transactions": { formatCOP: String },
      };
      function req(name) {
        if (modules[name]) return modules[name];
        if (!sources[name]) throw Error(name);
        const mod = { exports: {} };
        new Function("module", "exports", "require", "process", sources[name])(
          mod,
          mod.exports,
          req,
          { env: { NODE_ENV: "production" } },
        );
        return (modules[name] = mod.exports);
      }
      const React = req("react");
      const root = req("react-dom/client").createRoot(
        document.getElementById("root"),
      );
      window.renderStatus = () =>
        root.render(
          React.createElement(req("status").ServiceStatusPanel, {
            tenantId: "fixture",
          }),
        );
      window.calls = [];
      window.fetch = async (url, opts) => {
        calls.push([opts.method, JSON.parse(opts.body)]);
        if (opts.method === "PUT")
          return Response.json({ error: "Espera 9 s." }, { status: 429 });
        if (JSON.parse(opts.body).transport.address === "Tope")
          return Response.json(
            { error: "Espera" },
            { status: 429, headers: { "Retry-After": "2" } },
          );
        if (JSON.parse(opts.body).transport.address === "Lenta") {
          await new Promise((r) => setTimeout(r, 1200));
          return Response.json({
            quote: { totalPrice: 99999 },
            sharedCandidates: [],
          });
        }
        return Response.json({
          quote: { transportReferencePrice: 7000, totalPrice: 18000 },
          sharedCandidates: [],
        });
      };
      root.render(
        React.createElement(req("editor").GroomingTransportEditor, {
          appointment: {
            id: "abc",
            petId: "pet",
            serviceId: "service",
            date: "2026-12-12",
            clientAddress: "Inicial",
            transport: {
              mode: "pickup",
              price: 8000,
              address: "Inicial",
              pending: false,
            },
          },
          onUpdated: () => {},
        }),
      );
    }, sources);
    await p.getByText("Configurar domicilio").click();
    const a = p.locator('input[maxlength="500"]'),
      m = p.locator("input[type=number]");
    await m.fill("0");
    for (const v of ["Casa", "Casa 1", "Casa 12"]) {
      await a.fill(v);
      await p.waitForTimeout(250);
    }
    await p.getByText("18000").waitFor();
    await a.fill("Casa 12 ");
    await p.waitForTimeout(750);
    assert.equal(await p.evaluate(() => calls.length), 1);
    assert.equal(await m.inputValue(), "0");
    console.log("PASS debounce, normalization, manual zero");
    await a.fill("Lenta");
    await p.waitForFunction(() => calls.length === 2);
    await a.fill("Final");
    await p.waitForTimeout(1400);
    await p.getByText("18000").waitFor();
    console.log("PASS stale response");
    await a.fill("Tope");
    await p.getByRole("alert").waitFor();
    await a.fill("Final nueva");
    await p.waitForTimeout(950);
    assert.equal(await p.evaluate(() => calls.length), 4);
    await p.getByText("18000").waitFor();
    assert.equal(await p.evaluate(() => calls.length), 5);
    console.log("PASS Retry-After");
    await p.locator("select").first().selectOption("none");
    await p.locator("select").first().selectOption("pickup");
    await p.waitForFunction(
      () => document.querySelector("input[type=number]").value === "7000",
    );
    await m.fill("0");
    await a.fill("Final");
    console.log("PASS mode reset");
    await p.getByRole("button", { name: "Guardar domicilio" }).click();
    await p.getByRole("alert").waitFor();
    await p.waitForTimeout(800);
    assert.equal(await a.inputValue(), "Final");
    assert.equal(await m.inputValue(), "0");
    assert.equal(await p.getByRole("alert").innerText(), "Espera 9 s.");
    assert.equal(
      await p.evaluate(() => calls.filter((x) => x[0] === "PUT").length),
      1,
    );
    console.log("PASS 429, draft, no automatic writes");
    await m.fill("");
    await p.getByText("Calculando domicilio…").waitFor();
    await p
      .getByRole("button", { name: "Guardar con precio pendiente" })
      .click();
    await p.waitForFunction(
      () => calls.filter((x) => x[0] === "PUT").length === 2,
    );
    const draft = await p.evaluate(
      () => calls.filter((x) => x[0] === "PUT").at(-1)[1],
    );
    assert.equal(draft.amount, null);
    assert.equal(draft.confirmed, false);
    console.log("PASS explicit pending price");
    await p.evaluate(() => {
      window.fetch = async () =>
        Response.json({}, { status: 429, headers: { "Retry-After": "1" } });
      window.renderStatus();
    });
    await p.getByText(/Límite temporal/).waitFor();
    const button = p.getByRole("button", { name: "Actualizar estado" });
    assert(await button.isDisabled());
    await p.getByText(/Ya puedes actualizar/).waitFor();
    assert(await button.isEnabled());
    console.log("PASS service cooldown");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
