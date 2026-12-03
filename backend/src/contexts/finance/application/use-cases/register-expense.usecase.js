const {
  InvalidExpenseAttributesError,
  DailyCloseAlreadyExistsForDateError,
  MissingTenantError,
} = require("../../domain/errors");
const { civilDateKey, civilDateLabel } = require("../../../shared/business-day");

// Categorías propias del dominio Finanzas — no configurables desde Negocio
// (decidido en la Etapa 3 de sistema-operativo-finanzas.md).
const { EXPENSE_CATEGORIES: VALID_CATEGORIES } = require("../../../shared/expense-categories");

/**
 * RegisterExpenseUseCase — Administración.
 * Implementa "Registrar Gasto". Un gasto no puede pertenecer a un día civil
 * (ADR 008) que ya tenga un Cierre del Día generado. Entregable Puente:
 * rechaza tenant nulo (hallazgo M1) y acepta los atributos del contrato del
 * canal (description, paymentMethod, notes) como passthrough.
 *
 * @param {Object} deps
 * @param {import("../ports/expense-repository.port").ExpenseRepositoryPort} deps.expenseRepository
 * @param {import("../ports/daily-close-repository.port").DailyCloseRepositoryPort} deps.dailyCloseRepository
 * @param {import("../ports/domain-event-publisher.port").DomainEventPublisherPort} deps.eventPublisher
 */
function createRegisterExpenseUseCase({ expenseRepository, dailyCloseRepository, eventPublisher, businessDayGate }) {
  return async function execute({ tenantId, amount, category, responsible, date, description, paymentMethod, notes, fixedPayment }, ctx) {
    if (!tenantId) {
      throw new MissingTenantError();
    }
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0.01 || amount > 99999999.99 || Number(amount.toFixed(2)) !== amount) {
      throw new InvalidExpenseAttributesError("el monto debe ser positivo, hasta 99.999.999,99 y con máximo dos decimales.");
    }
    if (category && !VALID_CATEGORIES.includes(category)) {
      throw new InvalidExpenseAttributesError(`categoría "${category}" no reconocida.`);
    }
    if (typeof responsible !== "string" || !responsible.trim()) {
      throw new InvalidExpenseAttributesError("responsible es obligatorio.");
    }

    const expenseDate = date ? new Date(date) : new Date();
    if (!Number.isFinite(expenseDate.getTime())) throw new InvalidExpenseAttributesError("la fecha del gasto no es válida.");
    const ymd = civilDateKey(expenseDate);

    if (businessDayGate) await businessDayGate.acquire(tenantId, ymd, ctx);
    const existingClose = await dailyCloseRepository.findByDate(tenantId, civilDateLabel(ymd), ctx);
    if (existingClose) {
      throw new DailyCloseAlreadyExistsForDateError(ymd);
    }

    const expense = await expenseRepository.create({
      ...(fixedPayment && { id: fixedPayment.id, fixedExpenseId: fixedPayment.scheduleId, fixedExpenseDueOn: fixedPayment.dueOn }),
      tenantId,
      amount,
      category: category ?? "other",
      responsible,
      date: expenseDate,
      status: "active",
      ...(description !== undefined ? { description } : {}),
      ...(paymentMethod !== undefined ? { paymentMethod } : {}),
      ...(notes !== undefined ? { notes } : {}),
    }, ctx);

    await (ctx?.eventPublisher ?? eventPublisher).publish("GastoRegistrado", { expense });

    return { expense };
  };
}

module.exports = { createRegisterExpenseUseCase, VALID_CATEGORIES };
