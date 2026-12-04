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
const { closeAdjustmentTotals, summarizePeriod } = require("../backend/src/contexts/finance/domain/rules/financial-summary.rules");
const publish = mock.method(require("../backend/src/contexts/events"), "registerDomainEvent", async () => {});
const routes = require("../backend/src/routes/dashboard/expenses.routes");

function client(tenantId, type = "admin") {
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    req.tenant = { tenantId };
    req.actor = { type, name: "Administrador de prueba", email: "sintetico@example.invalid" };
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
    const staff = await prisma.staff.create({ data: { tenantId, name: "Persona ficticia", role: "receptionist", contractType: "fixed" } });
    const serviceStaff = await prisma.staff.create({ data: { tenantId, name: "Por prestación", role: "groomer", contractType: "service", commissionRate: 0.5 } });
    await prisma.staff.create({ data: { tenantId, name: "Personal inactivo", role: "receptionist", contractType: "fixed", active: false } });
    const salary = {
      id: randomUUID(), staffId: staff.id, category: "salary", amount: 2200000,
      frequency: "semimonthly", firstDay: 15, secondDay: 31, startsOn: "2024-02-01",
    };
    const utilities = {
      id: randomUUID(), description: "Servicios de prueba", category: "utilities", amount: 90000,
      frequency: "monthly", firstDay: 30, startsOn: "2025-02-01",
    };
    await client(tenantId, "receptionist").get(expensePath).expect(403);
    await api.post(expensePath).send({ ...utilities, category: "software" }).expect(400);
    await client(otherTenant).post(expensePath).send(salary).expect(400);
    await api.post(expensePath).send({ ...salary, staffId: serviceStaff.id }).expect(400);
    await api.post(expensePath).send({ ...salary, amount: 0.01 }).expect(400);
    await api.post(expensePath).send({ ...salary, startsOn: "2024-02-30" }).expect(400);
    await api.post(expensePath).send({ ...salary, firstDay: 16 }).expect(400);
    await api.post(expensePath).send(salary).expect(201, { id: salary.id });
    await api.post(expensePath).send(salary).expect(201, { id: salary.id });
    await api.post(expensePath).send(utilities).expect(201);
    await api.get(expensePath).query({ month: "2025-13" }).expect(400);

    const leap = (await api.get(expensePath).query({ month: "2024-02" }).expect(200)).body;
    assert.deepEqual(leap.staff, [{ id: staff.id, name: staff.name }]);
    assert.deepEqual(leap.installments.map(row => row.dueOn), ["2024-02-15", "2024-02-29"]);
    assert.deepEqual(leap.installments.map(row => row.expectedAmount), [1100000, 1100000]);
    assert(leap.installments.every(row => row.description === "Sueldo de Persona ficticia" && row.payment === null));
    const normal = (await api.get(expensePath).query({ month: "2025-02" }).expect(200)).body;
    assert.deepEqual(normal.installments.map(row => row.dueOn), ["2025-02-15", "2025-02-28", "2025-02-28"]);
    assert.equal(await prisma.expense.count({ where: tenantFilter }), 0);

    const legacy = await prisma.fixedExpense.create({ data: {
      ...salary, id: randomUUID(), tenantId, description: "Sueldo anterior",
      startsOn: civilDateLabel("2025-03-01"), amount: 180000,
    } });
    const oddSalary = { ...salary, id: randomUUID(), startsOn: "2025-03-01", amount: 2200000.01 };
    const monthlySalary = { ...salary, id: randomUUID(), startsOn: "2025-03-15", frequency: "monthly" };
    await api.post(expensePath).send(oddSalary).expect(201);
    await api.post(expensePath).send(monthlySalary).expect(201);
    const march = (await api.get(expensePath).query({ month: "2025-03" }).expect(200)).body;
    const installmentsFor = id => march.installments.filter(row => row.scheduleId === id).map(row => row.expectedAmount);
    assert.deepEqual(installmentsFor(legacy.id), [180000, 180000]);
    assert.deepEqual(installmentsFor(oddSalary.id), [1100000, 1100000.01]);
    assert.deepEqual(installmentsFor(monthlySalary.id), [2200000]);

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
    const salaryPath = expensePath + "/" + salary.id;
    await client(tenantId, "receptionist").delete(salaryPath).expect(403);
    await client(otherTenant).delete(salaryPath).expect(200);
    assert.equal(await prisma.fixedExpense.count({ where: { tenantId, id: salary.id } }), 1);
    await api.delete(salaryPath).expect(200, { id: salary.id });
    await api.delete(salaryPath).expect(200, { id: salary.id });
    assert.equal(await prisma.fixedExpense.count({ where: { tenantId, id: salary.id } }), 0);
    const priorPayments = await prisma.expense.findMany({ where: { tenantId, deletedFixedExpenseId: salary.id } });
    assert.equal(priorPayments.length, 3);
    assert(priorPayments.every(row => row.fixedExpenseId === null && row.fixedExpenseDueOn));
    assert.equal(priorPayments.find(row => row.id === payment.id).status, "voided");
    const afterRemoval = (await api.get(expensePath).query({ month: "2024-02" }).expect(200)).body;
    assert.equal(afterRemoval.installments.length, 2);
    assert.equal(afterRemoval.installments.find(row => row.dueOn === payment.dueOn).payment.id, correction.id);
    assert(!afterRemoval.schedules.some(row => row.id === salary.id));
    const correctedCashbox = (await api.get("/metrics/cashbox").query({ date: today }).expect(200)).body;
    assert.equal(correctedCashbox.totalExpenses, 1060000);
    assert(correctedCashbox.expenses.every(row => row.fixedExpenseId === salary.id));
    await api.post(path).send(correction).expect(200);
    await api.post(path).send({ ...correction, id: randomUUID() }).expect(404);

    const updateUtilities = { ...utilities, description: "Energía actualizada", amount: 120000, firstDay: 20, startsOn: "2025-02-20" };
    const utilitiesPath = expensePath + "/" + utilities.id;
    await client(otherTenant).patch(utilitiesPath).send(updateUtilities).expect(404);
    await client(tenantId, "receptionist").patch(utilitiesPath).send(updateUtilities).expect(403);
    await api.patch(utilitiesPath).send(updateUtilities).expect(200, { id: utilities.id });
    const changedMonth = (await api.get(expensePath).query({ month: "2025-02" }).expect(200)).body;
    const changed = changedMonth.installments.filter(row => row.scheduleId === utilities.id);
    assert.deepEqual(changed.map(row => [row.description, row.dueOn, row.expectedAmount]), [["Energía actualizada", "2025-02-20", 120000]]);

    await api.delete(expensePath + "/" + utilities.id).expect(200);
    assert.equal(await prisma.fixedExpense.count({ where: { tenantId, id: utilities.id } }), 0);
    const withoutUtilities = (await api.get(expensePath).query({ month: "2025-02" }).expect(200)).body;
    assert(!withoutUtilities.installments.some(row => row.scheduleId === utilities.id));

    const prepaidSalary = { ...salary, id: randomUUID(), startsOn: "2090-02-01" };
    const prepaidPath = expensePath + "/" + prepaidSalary.id;
    const advance = { ...payment, id: randomUUID(), dueOn: "2090-02-15", amount: 1100000 };
    await api.post(expensePath).send(prepaidSalary).expect(201);
    await api.post(prepaidPath + "/pay").send(advance).expect(201);
    const beforeEdit = (await api.get(expensePath).query({ month: "2090-02" }).expect(200)).body;
    assert.equal(beforeEdit.schedules.find(row => row.id === prepaidSalary.id).editableFrom, "2090-03-01");
    const changedSalary = { ...prepaidSalary, id: randomUUID(), amount: 2400000, firstDay: 10, frequency: "monthly", startsOn: "2090-03-10" };
    await api.patch(prepaidPath).send({ ...changedSalary, startsOn: "2090-02-10" }).expect(409);
    await api.patch(prepaidPath).send(changedSalary).expect(200, { id: changedSalary.id });
    await api.delete(prepaidPath).expect(409);
    await api.patch(expensePath + "/" + changedSalary.id).send({ ...changedSalary, startsOn: "2090-02-10" }).expect(409);
    const preservedMonth = (await api.get(expensePath).query({ month: "2090-02" }).expect(200)).body;
    assert.deepEqual(preservedMonth.installments.filter(row => row.scheduleId === prepaidSalary.id),
      beforeEdit.installments.filter(row => row.scheduleId === prepaidSalary.id));
    const newMonth = (await api.get(expensePath).query({ month: "2090-03" }).expect(200)).body;
    assert(!newMonth.installments.some(row => row.scheduleId === prepaidSalary.id));
    assert.deepEqual(newMonth.installments.filter(row => row.scheduleId === changedSalary.id)
      .map(row => [row.dueOn, row.expectedAmount, row.payment]), [["2090-03-10", 2400000, null]]);

    const adjustmentPath = "/expenses/close-adjustments";
    const adjustment = { id: randomUUID(), date: "2024-02-29", amount: 1173000, category: "salary",
      description: "Saldo nómina de prueba", paymentMethod: "transfer", reason: "Pago omitido en el cierre original." };
    await client(tenantId, "receptionist").post(adjustmentPath).send(adjustment).expect(403);
    await api.post(adjustmentPath).send({ ...adjustment, date: "2024-02-28" }).expect(400);
    await api.post(adjustmentPath).send({ ...adjustment, reason: " " }).expect(400);
    await api.post(adjustmentPath).send(adjustment).expect(201);
    await api.post(adjustmentPath).send(adjustment).expect(200);
    await api.post(adjustmentPath).send({ ...adjustment, amount: 1 }).expect(400);
    const { PrismaDailyCloseRepository } = require("../backend/src/contexts/finance/infrastructure/persistence/prisma-daily-close.repository");
    const closeRepository = new PrismaDailyCloseRepository();
    const original = await closeRepository.findByDate(tenantId, civilDateLabel(adjustment.date));
    assert.equal(Number(original.expenseTotal), 0);
    assert.equal(Number(original.netAmount), 0);
    assert.deepEqual(closeAdjustmentTotals(original), { adjustmentTotal: 1173000, expenseTotal: 1173000, netAmount: -1173000 });
    assert.equal(summarizePeriod([original]).netAmount, -1173000);
    const reloadedCashbox = (await api.get("/metrics/cashbox").query({ date: adjustment.date }).expect(200)).body;
    assert.equal(reloadedCashbox.expenseCount, 1);
    assert.equal(reloadedCashbox.totalExpenses, 1173000);
    assert.equal(reloadedCashbox.expenses[0].closeAdjustmentReason, adjustment.reason);
    await api.post("/expenses/" + adjustment.id + "/void").send({ reason: "Verificar reversión de ajuste" }).expect(200);
    const restoredClose = await closeRepository.findByDate(tenantId, civilDateLabel(adjustment.date));
    assert.deepEqual(closeAdjustmentTotals(restoredClose), { adjustmentTotal: 0, expenseTotal: 0, netAmount: 0 });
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
