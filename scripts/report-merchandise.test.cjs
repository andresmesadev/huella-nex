const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { renderToStaticMarkup } = require("../frontend/node_modules/react-dom/server");
const { createElement } = require("../frontend/node_modules/react");
const Excel = require("../frontend/node_modules/exceljs");
const ts = require("../frontend/node_modules/typescript");
const reports = require("../frontend/lib/pos-reports.ts");
const brand = require("../frontend/lib/product-brand.ts");

// Preserve application imports and aliases when running the report adapters outside Next.js.
function load(file) {
  const url = resolve(__dirname, "../frontend", file);
  const local = createRequire(url);
  const source = readFileSync(url, "utf8");
  const { outputText } = ts.transpileModule(source, { fileName: file, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX,
  } });
  const exports = {};
  new Function("exports", "require", outputText)(exports, name => {
    if (name === "./pos-reports" || name === "@/lib/pos-reports") return reports;
    if (name === "./product-brand") return brand;
    return local(name);
  });
  return exports;
}
const { MerchandiseReport } = load("components/dashboard/pos/merchandise-report.tsx");
const { createReportWorkbook } = load("lib/pos-report-export.ts");
const view = (data, print = false) => renderToStaticMarkup(createElement(MerchandiseReport, { data, print }));
const metric = value => ({ value, prev: 0, delta: value, pct: null });
const summary = {
  establishment: { id: "seed", name: "Tienda de prueba" },
  period: "month", offset: 0, comparison: "full", comparisonClamped: false, partial: true, year: 2026,
  asOf: "2026-12-15T05:00:00Z", rangeStart: "2026-12-01T05:00:00Z", rangeEnd: "2027-01-01T05:00:00Z",
  previousRangeStart: "2026-11-01T05:00:00Z", previousRangeEnd: "2026-12-01T05:00:00Z",
  transactionCount: 1, professionals: [], appointments: metric(0), petsAttended: metric(0), newClients: metric(0),
  revenue: metric(50000), expenses: metric(5000), professionalShare: metric(0), difference: metric(45000), afterProfessionalShare: metric(45000),
};
const breakdown = { ...summary, count: 1, total: 50000, unallocatedTotal: 0,
  byMethod: [{ method: "cash", count: 1, total: 50000 }], byKind: [{ kind: "product", quantity: 2, lines: 1, total: 50000 }] };
const complete = { sales: 50000, units: 2, missingUnits: 0, cost: 30000, grossMargin: 20000, operatingResult: 15000, reason: "complete" };
const missing = { ...complete, missingUnits: 1, cost: null, grossMargin: null, operatingResult: null, reason: "missing_cost" };
const parse = merchandise => reports.parseReportSummary({ ...summary, merchandise }).merchandise;

test("sin autorización o ventas se conserva el resumen sin afirmar un margen", () => {
  assert.equal(view(reports.parseReportSummary(summary).merchandise), "");
  const none = { sales: 0, units: 0, missingUnits: 0, cost: 0, grossMargin: 0, operatingResult: null, reason: "no_sales" };
  assert.equal(view(parse(none)), "");
  assert.match(view(parse({ ...none, reason: "unclassified" })), /sin detalle/);
});

test("pantalla e impresión muestran por separado las ventas, el costo, el margen y el resultado", () => {
  for (const print of [true, false]) {
    const html = view(parse(complete), print);
    for (const n of ["50.000", "30.000", "20.000", "15.000"]) assert(html.includes(n));
    assert(!html.includes("45.000"));
    assert.match(view(parse(missing), print), /1 unidad.*Inventario/);
    assert.equal(view(parse(missing), print).match(/Sin calcular/g).length, 3);
    for (const reason of ["possible_duplicate", "unclassified"]) {
      const warning = view(parse({ ...complete, reason, operatingResult: null }), print);
      assert(warning.includes("20.000") && !warning.includes("15.000"));
      assert.match(warning, reason === "possible_duplicate" ? /dos veces/ : /sin detalle/);
    }
  }
});

test("distingue el costo cero de uno desconocido y admite pérdidas con centavos", () => {
  const free = { ...complete, cost: 0, grossMargin: 50000, operatingResult: 45000 };
  assert.equal(parse(free).cost, 0);
  const loss = { ...complete, cost: 50000.12, grossMargin: -0.12, operatingResult: -5000.12 };
  assert.match(view(parse(loss)), /-.*5\.000,12/);
  for (const invalid of [{ ...missing, cost: 0 }, { ...missing, missingUnits: 3 }, { ...complete, reason: "new" },
    { ...complete, sales: NaN }, { ...complete, units: 0.5 }, { ...complete, grossMargin: 1 },
    { ...complete, operatingResult: 45000 }, { ...complete, reason: "possible_duplicate" }]) assert.throws(() => parse(invalid));
});

test("Excel conserva importes numéricos y distingue importes pendientes de cero", async () => {
  for (const merchandise of [complete, missing]) {
    const book = new Excel.Workbook();
    await book.xlsx.load(await createReportWorkbook({ ...summary, merchandise }, breakdown));
    const values = new Map();
    book.getWorksheet("Resumen").eachRow(row => values.set(row.getCell(1).value, row.getCell(2).value));
    for (const [label, value] of reports.merchandiseRows(merchandise)) assert.equal(values.get(label), value ?? "Sin calcular");
    assert.equal(values.get("Saldo tras reservar profesionales"), 45000);
  }
  await assert.rejects(createReportWorkbook({ ...summary, merchandise: complete }, { ...breakdown, byKind: [] }));
});
