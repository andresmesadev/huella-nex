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
  return async function execute({ tenantId, amount, category, responsible, date, description, paymentMethod, notes, fixedPayment, closeAdjustment }, ctx) {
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
    if (existingClose && !closeAdjustment) {
      throw new DailyCloseAlreadyExistsForDateError(ymd);
    }

    let adjustmentEvidence;
    if (closeAdjustment) {
      const { id, actorId, reason: inputReason } = closeAdjustment;
      const reason = typeof inputReason === "string" ? inputReason.trim() : "";
      if (typeof id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id) ||
          typeof actorId !== "string" || !actorId.trim() || !reason || reason.length > 500 ||
          !["cash", "transfer", "card", "other"].includes(paymentMethod) ||
          typeof description !== "string" || !description.trim() || description.length > 200 ||
          (fixedPayment && fixedPayment.id !== id)) {
        throw new InvalidExpenseAttributesError("Completa el concepto, el medio de pago y el motivo de la corrección.");
      }
      if (!existingClose) throw new InvalidExpenseAttributesError("La corrección requiere un cierre oficial de este día.");
      const previous = await expenseRepository.findById(id, ctx);
      if (previous) {
        if (previous.tenantId === tenantId && previous.adjustedDailyCloseId === existingClose.id &&
            previous.closeAdjustmentActorId === actorId && previous.closeAdjustmentReason === reason &&
            previous.status === "active" && Number(previous.amount) === amount && previous.description === description &&
            previous.category === (category ?? "other") && previous.paymentMethod === paymentMethod &&
            (previous.fixedExpenseId ?? null) === (fixedPayment?.scheduleId ?? null)) {
          return { expense: previous, replayed: true };
        }
        throw new InvalidExpenseAttributesError("El identificador ya corresponde a otro movimiento. Consulta el cierre antes de reintentar.");
      }
      if (existingClose.financialPeriodId) {
        throw new InvalidExpenseAttributesError("El cierre pertenece a un período oficial. La corrección del día está bloqueada.");
      }
      adjustmentEvidence = {
        id,
        adjustedDailyCloseId: existingClose.id,
        closeAdjustmentReason: reason,
        closeAdjustmentActorId: actorId,
      };
    }

    const expense = await expenseRepository.create({
      ...(fixedPayment && { id: fixedPayment.id, fixedExpenseId: fixedPayment.scheduleId, fixedExpenseDueOn: fixedPayment.dueOn }),
      ...adjustmentEvidence,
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
