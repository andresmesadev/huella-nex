const { civilDateKey, civilDateLabel, civilDayBounds } = require("../../shared/business-day");

const PAYMENT_METHODS = ["cash", "transfer", "card", "other"];
const FIXED_EXPENSE_CATEGORIES = ["rent", "salary", "utilities", "other"];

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

function scheduleTerms(category, input) {
  const { firstDay, secondDay, frequency } = input;
  if (!Number.isInteger(firstDay) || firstDay < 1 || firstDay > 31) throw new FixedExpenseError("Ingresa un día entre 1 y 31.");
  if (frequency !== "monthly" && frequency !== "semimonthly") throw new FixedExpenseError("Selecciona una frecuencia válida.");
  if (frequency === "semimonthly" && (firstDay > 15 || !Number.isInteger(secondDay) || secondDay < 16 || secondDay > 31)) {
    throw new FixedExpenseError("Indica un día del 1 al 15 y otro del 16 al 31.");
  }
  const amount = requireAmount(input.amount);
  const amountIsMonthly = category === "salary";
  if (amountIsMonthly && frequency === "semimonthly" && amount < 0.02) {
    throw new FixedExpenseError("Ingresa un valor mensual de al menos $0,02 para dividirlo en dos pagos.");
  }
  const startsOn = requireDate(input.startsOn, "Ingresa una fecha de inicio válida.");
  return { amount, amountIsMonthly, frequency, firstDay, secondDay: frequency === "semimonthly" ? secondDay : null, startsOn };
}

function requireDescription(value) {
  const description = typeof value === "string" ? value.trim() : "";
  if (!description || description.length > 200) throw new FixedExpenseError("Escribe un concepto de hasta 200 caracteres.");
  return description;
}

function editableFrom(schedule, latestDueOn, today) {
  if (!latestDueOn) return schedule.editNotBefore;
  const nextMonth = new Date(Date.UTC(latestDueOn.getUTCFullYear(), latestDueOn.getUTCMonth() + 1, 1));
  const currentMonth = monthBounds(today.slice(0, 7)).start;
  return new Date(Math.max(nextMonth, currentMonth, schedule.editNotBefore ?? 0));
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

function installmentAmount(schedule, dueOn) {
  const amount = Number(schedule.amount);
  if (!schedule.amountIsMonthly || schedule.frequency !== "semimonthly") return amount;
  const monthlyCents = Math.round(amount * 100);
  const firstHalf = Math.floor(monthlyCents / 2);
  return (Number(dueOn.slice(-2)) <= 15 ? firstHalf : monthlyCents - firstHalf) / 100;
}

async function lockSchedule(tx, tenantId, id) {
  const [schedule] = await tx.$queryRaw`SELECT "id" FROM "FixedExpense" WHERE "id" = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`;
  return schedule;
}

function buildFixedExpenses({ prisma, registerExpense, wrap, now = () => new Date() }) {
  const fixedStaff = { active: true, contractType: "fixed" };

  async function list(tenantId, month) {
    const { start, end } = monthBounds(month);
    const payments = { status: "active", fixedExpenseDueOn: { gte: start, lte: end } };
    const [schedules, staff, historicalPayments, latestPayments] = await prisma.$transaction([
      prisma.fixedExpense.findMany({
        where: { tenantId, OR: [{ endsOn: null }, { startsOn: { lte: end }, endsOn: { gte: start } }, { expenses: { some: payments } }] },
        orderBy: [{ description: "asc" }, { id: "asc" }],
        include: { expenses: { where: payments } },
      }),
      prisma.staff.findMany({ where: { tenantId, ...fixedStaff }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      prisma.expense.findMany({ where: { tenantId, ...payments, deletedFixedExpenseId: { not: null } } }),
      prisma.expense.groupBy({
        by: ["fixedExpenseId"],
        where: { tenantId, fixedExpense: { endsOn: null } },
        _max: { fixedExpenseDueOn: true },
      }),
    ], { isolationLevel: "RepeatableRead" });
    const installments = schedules.flatMap(schedule => {
      const paid = new Map(schedule.expenses.map(payment => [payment.fixedExpenseDueOn.toISOString().slice(0, 10), mapPayment(payment)]));
      const dueDates = new Set([...datesForMonth(schedule, month, end), ...paid.keys()]);
      return [...dueDates].map(dueOn => ({
        scheduleId: schedule.id,
        description: schedule.description,
        category: schedule.category,
        dueOn,
        expectedAmount: installmentAmount(schedule, dueOn),
        payment: paid.get(dueOn) ?? null,
      }));
    });
    installments.push(...historicalPayments.map(payment => ({
      scheduleId: payment.deletedFixedExpenseId,
      description: payment.description,
      category: payment.category,
      dueOn: payment.fixedExpenseDueOn.toISOString().slice(0, 10),
      expectedAmount: Number(payment.amount),
      payment: mapPayment(payment),
    })));
    installments.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.description.localeCompare(b.description, "es"));
    const today = civilDateKey(now());
    const latestDueBySchedule = new Map(latestPayments.map(row => [row.fixedExpenseId, row._max.fixedExpenseDueOn]));
    return {
      staff,
      schedules: schedules.filter(row => !row.endsOn).map(row => ({
        id: row.id, description: row.description, category: row.category,
        amount: Number(row.amount), amountIsMonthly: row.amountIsMonthly, firstDay: row.firstDay, secondDay: row.secondDay,
        frequency: row.frequency, startsOn: row.startsOn.toISOString().slice(0, 10),
        editableFrom: editableFrom(row, latestDueBySchedule.get(row.id), today)?.toISOString().slice(0, 10) ?? null,
      })),
      installments,
    };
  }

  async function create(tenantId, input) {
    const id = requireId(input.id);
    const where = { tenantId_id: { tenantId, id } };
    const existing = await prisma.fixedExpense.findUnique({ where, select: { id: true } });
    if (existing) return existing;
    const { category } = input;
    if (!FIXED_EXPENSE_CATEGORIES.includes(category)) throw new FixedExpenseError("Selecciona Arriendo, Nómina, Servicios públicos u Otros gastos.");
    const terms = scheduleTerms(category, input);
    let description = input.description;
    let staffId = null;
    if (category === "salary") {
      if (typeof input.staffId !== "string" || !input.staffId) throw new FixedExpenseError("Selecciona a la persona que recibe el sueldo.");
      const staff = await prisma.staff.findFirst({
        where: { id: input.staffId, tenantId, ...fixedStaff },
        select: { id: true, name: true },
      });
      if (!staff) throw new FixedExpenseError("Selecciona una persona activa con contrato fijo de este establecimiento.");
      staffId = staff.id;
      description = "Sueldo de " + staff.name;
    }
    return prisma.fixedExpense.upsert({
      where, update: {}, select: { id: true },
      create: { id, tenantId, staffId, description: requireDescription(description), category, ...terms },
    });
  }

  const update = wrap(async ({ tenantId, id: inputId, input }, { tx }) => {
    const id = requireId(inputId);
    if (!await lockSchedule(tx, tenantId, id)) throw new FixedExpenseError("Gasto fijo no encontrado.", 404);
    const where = { tenantId_id: { tenantId, id } };
    const schedule = await tx.fixedExpense.findUniqueOrThrow({ where });
    if (schedule.endsOn) throw new FixedExpenseError("La programación cambió. Vuelve a abrir el gasto vigente.", 409);

    const { category, staffId } = schedule;
    const terms = scheduleTerms(category, input);
    const description = category === "salary" || category === "rent"
      ? schedule.description
      : requireDescription(input.description);
    const { _max: { fixedExpenseDueOn: lastDueOn } } = await tx.expense.aggregate({
      where: { tenantId, fixedExpenseId: id },
      _max: { fixedExpenseDueOn: true },
    });
    const boundary = editableFrom(schedule, lastDueOn, civilDateKey(now()));
    if (boundary && terms.startsOn < boundary) {
      throw new FixedExpenseError("Elige una fecha a partir de " + boundary.toISOString().slice(0, 10) + " para conservar los períodos anteriores.", 409);
    }

    const data = { ...terms, description };
    if (!lastDueOn) return tx.fixedExpense.update({ where, data, select: { id: true } });

    const nextId = requireId(input.id);
    const endsOn = new Date(Date.UTC(boundary.getUTCFullYear(), boundary.getUTCMonth(), 0));
    await tx.fixedExpense.update({ where, data: { endsOn } });
    return tx.fixedExpense.create({
      data: { ...data, id: nextId, tenantId, category, staffId, editNotBefore: boundary },
      select: { id: true },
    });
  });

  const remove = wrap(async ({ tenantId, id: inputId }, { tx }) => {
    const id = requireId(inputId);
    if (!await lockSchedule(tx, tenantId, id)) return { id };
    const where = { tenantId_id: { tenantId, id } };
    const schedule = await tx.fixedExpense.findUniqueOrThrow({ where, select: { endsOn: true } });
    if (schedule.endsOn) throw new FixedExpenseError("La programación cambió. Vuelve a consultar los gastos fijos.", 409);
    await tx.expense.updateMany({
      where: { tenantId, fixedExpenseId: id },
      data: { fixedExpenseId: null, deletedFixedExpenseId: id },
    });
    await tx.fixedExpense.delete({ where });
    return { id };
  });

  const payTransaction = wrap(async ({ tenantId, id, input, responsible }, ctx) => {
    const paymentId = requireId(input.id);
    const dueOn = requireDate(input.dueOn, "El vencimiento no es válido.");
    const previous = await ctx.tx.expense.findFirst({ where: { tenantId, id: paymentId } });
    if (previous) {
      const originalScheduleId = previous.fixedExpenseId ?? previous.deletedFixedExpenseId;
      if (originalScheduleId !== id || previous.fixedExpenseDueOn?.getTime() !== dueOn.getTime()) {
        throw new FixedExpenseError("Este identificador pertenece a otro pago.", 409);
      }
      return { payment: mapPayment(previous), replayed: true };
    }

    if (!await lockSchedule(ctx.tx, tenantId, id)) throw new FixedExpenseError("Gasto fijo no encontrado.", 404);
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

  return { list, create, update, remove, pay };
}

module.exports = { buildFixedExpenses, datesForMonth, monthBounds, FixedExpenseError };
