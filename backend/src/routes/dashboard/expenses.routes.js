const express = require("express");
const router = express.Router();
const prisma = require("../../lib/prisma");
const { paymentTotals } = require('../../contexts/finance/domain/payment-allocation');
const { HistoryQueryError, readHistoryQuery, readFinancialHistoryPage } = require("./financial-history-page");
const { getBogotaYmd, bogotaDayStart } = require("./shared");
const { civilDateLabel, civilDayBounds } = require("../../contexts/shared/business-day");
const { actorSnapshot } = require("../../services/dashboard-access.service");
const { registerExpense, voidExpense, fixedExpenses } = require("../../contexts/finance");
const { FixedExpenseError } = require("../../contexts/finance/application/fixed-expenses");
const {
  InvalidExpenseAttributesError,
  ExpenseNotFoundError,
  ExpenseAlreadyVoidedError,
  DailyCloseAlreadyExistsForDateError,
  MissingTenantError,
} = require("../../contexts/finance/domain/errors");

const VALID_PAYMENT_METHODS = ["cash", "transfer", "card", "other"];

function mapExpense(e) {
  return {
    id: e.id,
    tenantId: e.tenantId ?? null,
    date: e.date.toISOString(),
    category: e.category,
    description: e.description,
    amount: Number(e.amount),
    fixedExpenseId: e.fixedExpenseId ?? e.deletedFixedExpenseId ?? null,
    adjustedDailyCloseId: e.adjustedDailyCloseId ?? null,
    closeAdjustmentReason: e.closeAdjustmentReason ?? null,
    paymentMethod: e.paymentMethod,
    notes: e.notes ?? null,
    createdAt: e.createdAt.toISOString(),
    // Aditivos — Entregable Puente (patrón de anulación, 2.3/ADR 009)
    responsible: e.responsible ?? null,
    status: e.status,
    voidedAt: e.voidedAt?.toISOString() ?? null,
    voidReason: e.voidReason ?? null,
  };
}

function mapExpenseDomainError(res, error) {
  if (error instanceof FixedExpenseError) return res.status(error.status).json({ error: error.message });
  if (error instanceof InvalidExpenseAttributesError || error instanceof MissingTenantError) {
    return res.status(400).json({ error: error.message });
  }
  if (error instanceof ExpenseNotFoundError) {
    return res.status(404).json({ error: error.message });
  }
  if (error instanceof ExpenseAlreadyVoidedError || error instanceof DailyCloseAlreadyExistsForDateError) {
    return res.status(409).json({ error: error.message });
  }
  return null;
}

router.use("/fixed-expenses", (req, res, next) => {
  if (!req.access?.capabilities.administration) return res.status(403).json({ error: "Los gastos fijos requieren acceso administrativo." });
  if (!req.tenant?.tenantId) return res.status(400).json({ error: "Selecciona un establecimiento." });
  next();
});

router.get("/fixed-expenses", async (req, res) => {
  try {
    res.json(await fixedExpenses.list(req.tenant.tenantId, req.query.month ?? getBogotaYmd().slice(0, 7)));
  } catch (error) {
    if (!mapExpenseDomainError(res, error)) {
      console.error("[Dashboard] Fixed expense list failed:", error.code || error.name);
      res.status(503).json({ error: "No se pudieron consultar los gastos fijos." });
    }
  }
});

router.post("/fixed-expenses", async (req, res) => {
  try {
    res.status(201).json(await fixedExpenses.create(req.tenant.tenantId, req.body ?? {}));
  } catch (error) {
    if (!mapExpenseDomainError(res, error)) {
      console.error("[Dashboard] Fixed expense setup failed:", error.code || error.name);
      res.status(503).json({ error: "No se pudo confirmar la programación. Puedes reintentar." });
    }
  }
});

router.patch("/fixed-expenses/:id", async (req, res) => {
  try {
    res.json(await fixedExpenses.update({ tenantId: req.tenant.tenantId, id: req.params.id, input: req.body ?? {} }));
  } catch (error) {
    if (!mapExpenseDomainError(res, error)) {
      console.error("[Dashboard] Fixed expense update failed:", error.code || error.name);
      res.status(503).json({ error: "No se pudo confirmar el cambio. Consulta la programación antes de reintentar." });
    }
  }
});

router.delete("/fixed-expenses/:id", async (req, res) => {
  try {
    res.json(await fixedExpenses.remove({ tenantId: req.tenant.tenantId, id: req.params.id }));
  } catch (error) {
    if (!mapExpenseDomainError(res, error)) {
      console.error("[Dashboard] Fixed expense deletion failed:", error.code || error.name);
      res.status(503).json({ error: "No se pudo eliminar el gasto fijo. Puedes reintentar." });
    }
  }
});

router.post("/fixed-expenses/:id/pay", async (req, res) => {
  try {
    const result = await fixedExpenses.pay({
      tenantId: req.tenant.tenantId, id: req.params.id, input: req.body ?? {},
      responsible: req.actor?.name || req.actor?.email,
    });
    res.status(result.replayed ? 200 : 201).json(result.payment);
  } catch (error) {
    if (!mapExpenseDomainError(res, error)) {
      console.error("[Dashboard] Fixed expense payment failed:", error.code || error.name);
      res.status(503).json({ error: "No se pudo confirmar el pago. Puedes reintentar desde este vencimiento." });
    }
  }
});

// POST /expenses — Entregable Puente: delega en RegisterExpenseUseCase.
router.post("/expenses", async (req, res) => {
  try {
    const { tenantId } = req.tenant;
    const { category, description, amount, paymentMethod, notes, date, responsible } = req.body ?? {};

    if (typeof description !== "string" || !description.trim()) return res.status(400).json({ error: "Agrega una descripción del gasto." });
    if (notes !== undefined && notes !== null && typeof notes !== "string") return res.status(400).json({ error: "Las notas deben ser texto." });
    if (paymentMethod && !VALID_PAYMENT_METHODS.includes(paymentMethod)) {
      return res.status(400).json({ error: "paymentMethod inválido" });
    }

    const { expense } = await registerExpense({
      tenantId,
      amount: typeof amount === "number" ? amount : Number(amount),
      category,
      responsible,
      date,
      description: description.trim(),
      paymentMethod: paymentMethod ?? "cash",
      notes: notes?.trim() || null,
    });

    res.status(201).json(mapExpense(expense));
  } catch (error) {
    if (mapExpenseDomainError(res, error)) return;
    console.error("[Dashboard] Create expense error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/expenses/close-adjustments", async (req, res) => {
  if (!req.access?.capabilities.administration) return res.status(403).json({ error: "La corrección del cierre requiere acceso administrativo." });
  try {
    const { id, date, amount, category, description, paymentMethod, reason } = req.body ?? {};
    if (typeof date !== "string" || !/^[2-9]\d{3}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: "Indica la fecha real del pago." });
    }
    const day = civilDateLabel(date);
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date || date > getBogotaYmd()) {
      return res.status(400).json({ error: "Indica una fecha de pago válida." });
    }
    const actor = actorSnapshot(req.actor, "adjustment");
    const { start, end } = civilDayBounds(date);
    const result = await registerExpense({
      tenantId: req.tenant.tenantId, amount, category, description: typeof description === "string" ? description.trim() : "", paymentMethod,
      date: new Date((start.getTime() + end.getTime()) / 2), responsible: actor.adjustmentActorName || req.actor?.email,
      closeAdjustment: { id, actorId: actor.adjustmentActorId, reason },
    });
    return res.status(result.replayed ? 200 : 201).json(mapExpense(result.expense));
  } catch (error) {
    if (mapExpenseDomainError(res, error)) return;
    console.error("[Dashboard] Closed-day expense adjustment failed:", error.code || error.name);
    res.status(503).json({ error: "No se pudo confirmar el ajuste. Comprueba el cierre o reintenta desde este formulario." });
  }
});

// POST /expenses/:id/void — Entregable Puente: anulación (nunca edición).
router.post("/expenses/:id/void", async (req, res) => {
  try {
    const { tenantId } = req.tenant;
    const { reason } = req.body ?? {};

    if (typeof reason !== "string" || !reason.trim()) return res.status(400).json({ error: "Indica el motivo de la anulación." });

    const adjustmentActorId = req.access?.capabilities.administration ? actorSnapshot(req.actor, "adjustment").adjustmentActorId : null;
    const { expense } = await voidExpense({ tenantId, expenseId: req.params.id, reason, adjustmentActorId });

    res.json(mapExpense(expense));
  } catch (error) {
    if (mapExpenseDomainError(res, error)) return;
    console.error("[Dashboard] Void expense error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Administrative read: check the persisted result without repeating a command.
router.get("/expenses/:id", async (req, res) => {
  try {
    const { tenantId } = req.tenant;
    if (!tenantId) return res.status(400).json({ error: "Se requiere un establecimiento." });
    const expense = await prisma.expense.findFirst({ where: { id: req.params.id, tenantId } });
    if (!expense) return res.status(404).json({ error: "No se encontró el egreso." });
    return res.json(mapExpense(expense));
  } catch {
    return res.status(500).json({ error: "No se pudo consultar el egreso." });
  }
});

// GET /expenses?from=YYYY-MM-DD&to=YYYY-MM-DD — contrato preservado; status aditivo.
router.get("/expenses", async (req, res) => {
  try {
    const { tenantId } = req.tenant;
    const tenantFilter = tenantId ? { tenantId } : {};
    const { from, to } = req.query;
    if (req.query.pagination !== undefined) {
      const query = readHistoryQuery(req.query, "expenses");
      return res.json(await readFinancialHistoryPage(prisma, "expenses", tenantId, query, null, mapExpense));
    }

    const dateFilter = {};
    if (from) dateFilter.gte = bogotaDayStart(from);
    if (to) dateFilter.lt = new Date(bogotaDayStart(to).getTime() + 86_400_000);

    const rows = await prisma.expense.findMany({
      where: {
        ...tenantFilter,
        ...(Object.keys(dateFilter).length ? { date: dateFilter } : {}),
      },
      orderBy: { date: "desc" },
      take: 500,
    });

    res.json(rows.map(mapExpense));
  } catch (error) {
    if (error instanceof HistoryQueryError) return res.status(400).json({ error: error.message });
    console.error("[Dashboard] List expenses error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /metrics/cashbox?date=YYYY-MM-DD — arqueo del día.
// Entregable Puente: la vista en vivo consolida solo hechos ACTIVOS — misma
// regla que el Cierre oficial ("una vista preliminar y un hecho consolidado
// comparten las mismas reglas de dominio").
router.get("/metrics/cashbox", async (req, res) => {
  try {
    const { tenantId } = req.tenant;
    const tenantFilter = tenantId ? { tenantId } : {};

    const date =
      typeof req.query.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : getBogotaYmd();

    const dayStart = bogotaDayStart(date);
    const dayEnd = new Date(dayStart.getTime() + 86_400_000);

    const [transactions, expenses] = await Promise.all([
      prisma.transaction.findMany({
        where: { ...tenantFilter, status: "active", paidAt: { gte: dayStart, lt: dayEnd } },
        include: {
          user: { select: { name: true, phone: true } },
          pet: { select: { name: true, type: true } },
          items: { orderBy: { id: "asc" } },
        },
        orderBy: { paidAt: "desc" },
      }),
      prisma.expense.findMany({
        where: { ...tenantFilter, status: "active", date: { gte: dayStart, lt: dayEnd } },
        orderBy: { date: "desc" },
      }),
    ]);

    const totalIncome = transactions.reduce((s, t) => s + Number(t.total), 0);
    const totalExpenses = expenses.reduce((s, e) => s + Number(e.amount), 0);

    const incomeByMethod = paymentTotals(transactions);

    const expensesByCategory = {};
    for (const e of expenses) {
      const c = e.category;
      if (!expensesByCategory[c]) expensesByCategory[c] = { category: c, count: 0, total: 0 };
      expensesByCategory[c].count++;
      expensesByCategory[c].total += Number(e.amount);
    }

    res.json({
      date,
      totalIncome: Math.round(totalIncome),
      totalExpenses: Math.round(totalExpenses),
      netBalance: Math.round(totalIncome - totalExpenses),
      transactionCount: transactions.length,
      expenseCount: expenses.length,
      incomeByMethod,
      expensesByCategory: Object.values(expensesByCategory),
      transactions: transactions.map((t) => ({
        id: t.id,
        clientName: t.user?.name ?? null,
        petName: t.pet?.name ?? null,
        petType: t.pet?.type ?? null,
        total: Number(t.total),
        paymentMethod: t.paymentMethod,
        cashAmount: t.cashAmount == null ? null : Number(t.cashAmount),
        transferAmount: t.transferAmount == null ? null : Number(t.transferAmount),
        notes: t.notes ?? null,
        paidAt: t.paidAt.toISOString(),
        items: (t.items ?? []).map((i) => ({
          description: i.description,
          quantity: i.quantity,
          unitPrice: Number(i.unitPrice),
          total: Number(i.total),
        })),
      })),
      expenses: expenses.map((e) => ({
        id: e.id,
        fixedExpenseId: e.fixedExpenseId ?? e.deletedFixedExpenseId ?? null,
        closeAdjustmentReason: e.closeAdjustmentReason ?? null,
        responsible: e.responsible ?? null,
        category: e.category,
        description: e.description,
        amount: Number(e.amount),
        paymentMethod: e.paymentMethod,
        notes: e.notes ?? null,
        date: e.date.toISOString(),
      })),
    });
  } catch (error) {
    console.error("[Dashboard] Cashbox metrics error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

module.exports = router;
