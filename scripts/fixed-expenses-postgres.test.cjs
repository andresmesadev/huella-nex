const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mock, test } = require("node:test");

const db = new URL(process.env.DATABASE_URL);
assert(["localhost", "127.0.0.1", "[::1]"].includes(db.hostname) && ["/mateos_dev", "/fixed_expenses_test"].includes(db.pathname), "Requires isolated PostgreSQL");

const express = require("../backend/node_modules/express");
const request = require("../backend/node_modules/supertest");
const prisma = require("../backend/src/lib/prisma");
const { civilDateKey, civilDateLabel } = require("../backend/src/contexts/shared/business-day");
const { allowVeterinaryDashboard } = require("../backend/src/middleware/allowVeterinaryDashboard");
const publish = mock.method(require("../backend/src/contexts/events"), "registerDomainEvent", async () => {});
const routes = require("../backend/src/routes/dashboard/expenses.routes");

function client(tenantId, type = "admin") {
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    req.tenant = { tenantId };
    req.actor = { type, name: "Administrador de prueba" };
    next();
  }, allowVeterinaryDashboard, routes);
  return request(app);
}

test("Fixed expenses schedule real dates and confirm only one active payment", async () => {
  const ids = [randomUUID(), randomUUID()];
  const tenantFilter = { tenantId: { in: ids } };
  const [tenantId, otherTenant] = ids;
  const today = civilDateKey(new Date());
  const api = client(tenantId);
  const expensePath = "/fixed-expenses";

  try {
    for (const id of ids) {
      await prisma.tenant.create({ data: { id, slug: "fixed-" + id, name: "Fixed expense fixture", phone: "fixed-" + id } });
    }
    const staff = await prisma.staff.create({ data: { tenantId, name: "Persona ficticia", role: "receptionist" } });
    const salary = {
      id: randomUUID(), staffId: staff.id, category: "salary", amount: 500000,
      frequency: "semimonthly", firstDay: 15, secondDay: 31, startsOn: "2024-02-01",
    };
    const utilities = {
      id: randomUUID(), description: "Servicios de prueba", category: "utilities", amount: 90000,
      frequency: "monthly", firstDay: 30, startsOn: "2025-02-01",
    };
    await client(tenantId, "receptionist").get(expensePath).expect(403);
    await client(otherTenant).post(expensePath).send(salary).expect(400);
    await api.post(expensePath).send({ ...salary, startsOn: "2024-02-30" }).expect(400);
    await api.post(expensePath).send({ ...salary, firstDay: 16 }).expect(400);
    await api.post(expensePath).send(salary).expect(201, { id: salary.id });
    await api.post(expensePath).send(salary).expect(201, { id: salary.id });
    await api.post(expensePath).send(utilities).expect(201);
    await api.get(expensePath).query({ month: "2025-13" }).expect(400);

    const leap = (await api.get(expensePath).query({ month: "2024-02" }).expect(200)).body;
    assert.deepEqual(leap.installments.map(row => row.dueOn), ["2024-02-15", "2024-02-29"]);
    assert(leap.installments.every(row => row.description === "Sueldo de Persona ficticia" && row.payment === null));
    const normal = (await api.get(expensePath).query({ month: "2025-02" }).expect(200)).body;
    assert.deepEqual(normal.installments.map(row => row.dueOn), ["2025-02-15", "2025-02-28", "2025-02-28"]);
    assert.equal(await prisma.expense.count({ where: tenantFilter }), 0);

    const path = expensePath + "/" + salary.id + "/pay";
    const payment = { id: randomUUID(), dueOn: "2024-02-29", paidOn: today, amount: 550000, paymentMethod: "transfer" };
    await client(otherTenant).post(path).send(payment).expect(404);
    await api.post(path).send({ ...payment, dueOn: "2024-02-28" }).expect(409);
    await prisma.dailyClose.create({ data: {
      tenantId, date: civilDateLabel("2024-02-29"), incomeTotal: 0, expenseTotal: 0, netAmount: 0, staffBreakdown: [],
    } });
    await api.post(path).send({ ...payment, paidOn: "2024-02-29" }).expect(409);

    const [first, repeat] = await Promise.all([api.post(path).send(payment), api.post(path).send(payment)]);
    assert.deepEqual([first.status, repeat.status].sort(), [200, 201]);
    assert.equal(first.body.id, repeat.body.id);
    assert.equal(publish.mock.calls.filter(call => call.arguments[0].eventTypeName === "GastoRegistrado").length, 1);
    await api.post(path).send({ ...payment, id: randomUUID() }).expect(409);

    const cashbox = (await api.get("/metrics/cashbox").query({ date: today }).expect(200)).body;
    assert.equal(cashbox.expenseCount, 1);
    assert.equal(cashbox.totalExpenses, 550000);
    assert.equal(cashbox.expenses[0].paymentMethod, "transfer");
    assert.equal(cashbox.expenses[0].fixedExpenseId, salary.id);

    await api.post("/expenses/" + payment.id + "/void").send({ reason: "Corrección de prueba" }).expect(200);
    const pending = (await api.get(expensePath).query({ month: "2024-02" }).expect(200)).body;
    assert.equal(pending.installments.find(row => row.dueOn === payment.dueOn).payment, null);
    assert.equal((await api.post(path).send(payment).expect(200)).body.status, "voided");
    const correction = { ...payment, id: randomUUID(), amount: 510000, paymentMethod: "cash" };
    await api.post(path).send(correction).expect(201);
    assert.equal(await prisma.expense.count({ where: { tenantId, fixedExpenseId: salary.id } }), 2);
    const another = { ...payment, dueOn: "2024-02-15", id: randomUUID() };
    const competing = await Promise.all([
      api.post(path).send(another),
      api.post(path).send({ ...another, id: randomUUID() }),
    ]);
    assert.deepEqual(competing.map(response => response.status).sort(), [201, 409]);
    await api.post(expensePath + "/" + salary.id + "/stop").expect(200);
    const afterStop = (await api.get(expensePath).query({ month: "2024-02" }).expect(200)).body;
    assert.equal(afterStop.installments.find(row => row.dueOn === payment.dueOn).payment.id, correction.id);
    assert(!afterStop.schedules.some(row => row.id === salary.id));
  } finally {
    try {
      await prisma.$transaction([
        prisma.expense.deleteMany({ where: tenantFilter }),
        prisma.fixedExpense.deleteMany({ where: tenantFilter }),
        prisma.dailyClose.deleteMany({ where: tenantFilter }),
        prisma.staff.deleteMany({ where: tenantFilter }),
        prisma.tenant.deleteMany({ where: { id: { in: ids } } }),
      ]);
    } finally {
      await prisma.$disconnect();
    }
  }
});
