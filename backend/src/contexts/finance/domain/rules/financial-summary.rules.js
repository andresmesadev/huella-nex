/**
 * Única regla de consolidación del contexto Finanzas. La usan tanto
 * GenerateDailyCloseUseCase (hecho oficial) como GetFinancialHistoryUseCase
 * (vista preliminar de un día no cerrado) — mismo algoritmo, distinto estado
 * de los datos que recibe. Ver sistema-operativo-finanzas.md, sección 3.
 */

function round2(n) {
  return Math.round(n * 100) / 100;
}

function closeAdjustmentTotals(close) {
  const adjustmentTotal = round2((close.expenseAdjustments ?? []).reduce((sum, row) => sum + Number(row.amount), 0));
  return {
    adjustmentTotal,
    expenseTotal: round2(Number(close.expenseTotal) + adjustmentTotal),
    netAmount: round2(Number(close.netAmount) - adjustmentTotal),
  };
}

/**
 * @param {{ charges: Array<{total:any}>, expenses: Array<{amount:any}>, commissions: Array<{staffId:?string, staffShare:any, businessShare:any}> }} data
 */
function summarizeDay({ charges, expenses, commissions }) {
  const incomeTotal = charges.reduce((sum, c) => sum + Number(c.total), 0);
  const expenseTotal = expenses.reduce((sum, e) => sum + Number(e.amount), 0);
  const netAmount = incomeTotal - expenseTotal;

  return {
    incomeTotal: round2(incomeTotal),
    expenseTotal: round2(expenseTotal),
    netAmount: round2(netAmount),
    staffBreakdown: summarizeCommissions(commissions),
  };
}

function summarizeCommissions(commissions) {
  const byStaff = new Map();
  for (const commission of commissions) {
    const key = commission.staffId ?? "__unassigned__";
    if (!byStaff.has(key)) {
      byStaff.set(key, {
        staffId: commission.staffId ?? null, count: 0, staffShare: 0, businessShare: 0,
        activity: { groomingAppointments: 0, otherAppointments: 0, additionalItems: 0 },
      });
    }
    const entry = byStaff.get(key);
    entry.count += 1;
    if (commission.transactionItemId) entry.activity.additionalItems++;
    else if (commission.appointmentId) {
      // The database allows only one active principal commission per appointment.
      if (commission.serviceCategory === 'grooming') entry.activity.groomingAppointments++;
      else entry.activity.otherAppointments++;
    }
    entry.staffShare += Number(commission.staffShare);
    entry.businessShare += Number(commission.businessShare);
  }

  return [...byStaff.values()].map(entry => ({
    ...entry,
    staffShare: round2(entry.staffShare),
    businessShare: round2(entry.businessShare),
  }));
}

/**
 * @param {Array<{date: Date, incomeTotal:any, expenseTotal:any, netAmount:any}>} dailyCloses
 */
function summarizePeriod(dailyCloses) {
  const breakdown = dailyCloses.map(close => {
    const totals = closeAdjustmentTotals(close);
    return {
      date: close.date,
      incomeTotal: Number(close.incomeTotal),
      expenseTotal: totals.expenseTotal,
      netAmount: totals.netAmount,
      ...(totals.adjustmentTotal > 0 && { adjustmentTotal: totals.adjustmentTotal }),
    };
  });
  const incomeTotal = breakdown.reduce((sum, day) => sum + day.incomeTotal, 0);
  const expenseTotal = breakdown.reduce((sum, day) => sum + day.expenseTotal, 0);
  const netAmount = incomeTotal - expenseTotal;

  return {
    incomeTotal: round2(incomeTotal),
    expenseTotal: round2(expenseTotal),
    netAmount: round2(netAmount),
    breakdown,
  };
}

// Reserva del profesional, distinta del dinero efectivamente pagado.
// Un día cerrado usa exclusivamente su snapshot; netAmount conserva su
// significado histórico (ingresos recibidos menos gastos registrados).
function commissionReserve(summary) {
  const cents = (summary.staffBreakdown ?? []).reduce((sum, row) => sum + Math.round(Number(row.staffShare) * 100), 0);
  return { staffCommissionTotal: cents / 100, netAfterCommissions: (Math.round(Number(summary.netAmount) * 100) - cents) / 100 };
}

module.exports = { summarizeDay, summarizeCommissions, summarizePeriod, commissionReserve, closeAdjustmentTotals };
