const { civilDateKey, civilDateLabel, civilDayBounds } = require("../../shared/business-day");
const { EXPENSE_CATEGORIES } = require("../../shared/expense-categories");

const PAYMENT_METHODS = ["cash", "transfer", "card", "other"];

class FixedExpenseError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function requireDate(value, message) {
  const date = typeof value === "string" && /^[2-9]\d{3}-\d{2}-\d{2}$/.test(value)
    ? civilDateLabel(value)
    : null;
  if (!date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new FixedExpenseError(message);
  }
  return date;
}

function requireId(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)) {
    throw new FixedExpenseError("Identificador de la operación no válido.");
  }
  return value.toLowerCase();
}

function requireAmount(amount) {
  if (!Number.isFinite(amount) || amount < 0.01 || amount > 99999999.99 || Number(amount.toFixed(2)) !== amount) {
    throw new FixedExpenseError("Ingresa un valor positivo con máximo dos decimales.");
  }
  return amount;
}

function monthBounds(month) {
  const start = requireDate(typeof month === "string" ? month + "-01" : null, "Selecciona un mes válido.");
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  return { start, end };
}

function datesForMonth(schedule, month, end) {
  const lastDay = end.getUTCDate();
  const days = schedule.secondDay === null ? [schedule.firstDay] : [schedule.firstDay, schedule.secondDay];
  return days
    .map(day => month + "-" + String(Math.min(day, lastDay)).padStart(2, "0"))
    .filter(key => {
      const due = civilDateLabel(key);
      return due >= schedule.startsOn && (!schedule.endsOn || due <= schedule.endsOn);
    });
}

function mapPayment(payment) {
  return {
    id: payment.id,
    amount: Number(payment.amount),
    paymentMethod: payment.paymentMethod,
    status: payment.status,
    paidOn: civilDateKey(payment.date),
  };
}

function buildFixedExpenses({ prisma, registerExpense, wrap, now = () => new Date() }) {
  async function list(tenantId, month) {
    const { start, end } = monthBounds(month);
    const payments = { status: "active", fixedExpenseDueOn: { gte: start, lte: end } };
    const [schedules, staff] = await Promise.all([
      prisma.fixedExpense.findMany({
        where: { tenantId, OR: [{ endsOn: null }, { startsOn: { lte: end }, endsOn: { gte: start } }, { expenses: { some: payments } }] },
        orderBy: [{ description: "asc" }, { id: "asc" }],
        include: { expenses: { where: payments } },
      }),
      prisma.staff.findMany({ where: { tenantId, active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    ]);
    const installments = schedules.flatMap(schedule => {
      const paid = new Map(schedule.expenses.map(payment => [payment.fixedExpenseDueOn.toISOString().slice(0, 10), mapPayment(payment)]));
      const dueDates = new Set([...datesForMonth(schedule, month, end), ...paid.keys()]);
      return [...dueDates].map(dueOn => ({
        scheduleId: schedule.id,
        description: schedule.description,
        category: schedule.category,
        dueOn,
        expectedAmount: Number(schedule.amount),
        payment: paid.get(dueOn) ?? null,
      }));
    });
    installments.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.description.localeCompare(b.description, "es"));
    return {
      staff,
      schedules: schedules.filter(row => !row.endsOn).map(row => ({
        id: row.id, description: row.description, category: row.category,
        amount: Number(row.amount), firstDay: row.firstDay, secondDay: row.secondDay,
        frequency: row.frequency, startsOn: row.startsOn.toISOString().slice(0, 10),
      })),
      installments,
    };
  }

  async function create(tenantId, input) {
    const id = requireId(input.id);
    const where = { tenantId_id: { tenantId, id } };
    const existing = await prisma.fixedExpense.findUnique({ where, select: { id: true } });
    if (existing) return existing;
    const { category, firstDay, secondDay, frequency } = input;
    if (!EXPENSE_CATEGORIES.includes(category)) throw new FixedExpenseError("Selecciona una categoría válida.");
    if (!Number.isInteger(firstDay) || firstDay < 1 || firstDay > 31) throw new FixedExpenseError("Ingresa un día entre 1 y 31.");
    if (frequency !== "monthly" && frequency !== "semimonthly") throw new FixedExpenseError("Selecciona una frecuencia válida.");
    if (frequency === "semimonthly" && (firstDay > 15 || !Number.isInteger(secondDay) || secondDay < 16 || secondDay > 31)) {
      throw new FixedExpenseError("Indica un día del 1 al 15 y otro del 16 al 31.");
    }
    const amount = requireAmount(input.amount);
    const startsOn = requireDate(input.startsOn, "Ingresa una fecha de inicio válida.");
    let description = typeof input.description === "string" ? input.description.trim() : "";
    let staffId = null;
    if (category === "salary") {
      if (typeof input.staffId !== "string" || !input.staffId) throw new FixedExpenseError("Selecciona a la persona que recibe el sueldo.");
      const staff = await prisma.staff.findFirst({ where: { id: input.staffId, tenantId, active: true }, select: { id: true, name: true } });
      if (!staff) throw new FixedExpenseError("La persona seleccionada no está activa en este establecimiento.");
      staffId = staff.id;
      description = "Sueldo de " + staff.name;
    }
    if (!description || description.length > 200) throw new FixedExpenseError("Escribe un concepto de hasta 200 caracteres.");
    return prisma.fixedExpense.upsert({
      where, update: {}, select: { id: true },
      create: { id, tenantId, staffId, description, category, amount, frequency, firstDay, secondDay: frequency === "semimonthly" ? secondDay : null, startsOn },
    });
  }

  async function stop(tenantId, id) {
    const { count } = await prisma.fixedExpense.updateMany({
      where: { tenantId, id, endsOn: null },
      data: { endsOn: civilDateLabel(civilDateKey(now())) },
    });
    if (!count && !await prisma.fixedExpense.findFirst({ where: { tenantId, id }, select: { id: true } })) {
      throw new FixedExpenseError("Gasto fijo no encontrado.", 404);
    }
    return { id };
  }

  const payTransaction = wrap(async ({ tenantId, id, input, responsible }, ctx) => {
    const paymentId = requireId(input.id);
    const dueOn = requireDate(input.dueOn, "El vencimiento no es válido.");
    const previous = await ctx.tx.expense.findFirst({ where: { tenantId, id: paymentId } });
    if (previous) {
      if (previous.fixedExpenseId !== id || previous.fixedExpenseDueOn?.getTime() !== dueOn.getTime()) {
        throw new FixedExpenseError("Este identificador pertenece a otro pago.", 409);
      }
      return { payment: mapPayment(previous), replayed: true };
    }

    const [locked] = await ctx.tx.$queryRaw`SELECT "id" FROM "FixedExpense" WHERE "id" = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`;
    if (!locked) throw new FixedExpenseError("Gasto fijo no encontrado.", 404);
    const schedule = await ctx.tx.fixedExpense.findUniqueOrThrow({ where: { tenantId_id: { tenantId, id } } });
    const month = input.dueOn.slice(0, 7);
    if (!datesForMonth(schedule, month, monthBounds(month).end).includes(input.dueOn)) {
      throw new FixedExpenseError("Este vencimiento no está programado.", 409);
    }
    const paid = await ctx.tx.expense.findFirst({
      where: { tenantId, fixedExpenseId: id, fixedExpenseDueOn: dueOn, status: "active" },
      select: { id: true },
    });
    if (paid) throw new FixedExpenseError("Este vencimiento ya tiene un pago registrado.", 409);

    const timestamp = now();
    const today = civilDateKey(timestamp);
    requireDate(input.paidOn, "Selecciona una fecha de pago válida.");
    if (input.paidOn > today) throw new FixedExpenseError("La fecha del pago no puede ser futura.");
    if (!PAYMENT_METHODS.includes(input.paymentMethod)) throw new FixedExpenseError("Selecciona el medio de pago.");
    const { start, end } = civilDayBounds(input.paidOn);
    const { expense } = await registerExpense({
      tenantId, responsible, date: input.paidOn === today ? timestamp : new Date((start.getTime() + end.getTime()) / 2),
      amount: requireAmount(input.amount), category: schedule.category, description: schedule.description,
      paymentMethod: input.paymentMethod,
      fixedPayment: { id: paymentId, scheduleId: id, dueOn },
    }, ctx);
    return { payment: mapPayment(expense), replayed: false };
  });

  async function pay(command) {
    try {
      return await payTransaction(command);
    } catch (error) {
      // A concurrent insert can win the unique constraint before it is visible
      // to this serializable snapshot. Resolve the result in a new transaction.
      if (error.code !== "P2002") throw error;
      return payTransaction(command);
    }
  }

  return { list, create, stop, pay };
}

module.exports = { buildFixedExpenses, datesForMonth, monthBounds, FixedExpenseError };
