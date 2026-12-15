// ADR 037. Movements arrive in chronological order within each lot. The lot,
// not the current catalogue or a later receipt, identifies the goods sold.
function soldCosts(movements) {
  const costs = new Map();
  const reversed = new Set(movements.filter(m => m.kind === 'entry_reversal').map(m => m.sourceMovementId));
  let lotId, balance, unitCost;
  const removed = new Map();
  for (const row of movements) {
    if (row.lotId !== lotId) {
      lotId = row.lotId;
      balance = 0;
      unitCost = undefined;
      removed.clear();
    }
    // A missing opening movement or a discontinuity cannot supply a known cost.
    if (balance !== row.balanceBefore) unitCost = null;
    balance = row.balanceAfter;
    if (row.stockDelta > 0 && !reversed.has(row.id)) {
      let incoming = null;
      if (row.kind === 'entry' && row.entryUnitCost != null) {
        incoming = Math.round(Number(row.entryUnitCost) * 100);
      } else if (['return_restock', 'consumption_correction'].includes(row.kind)) {
        incoming = removed.get(row.sourceMovementId) ?? null;
      }
      // Missing provenance stays unknown until depletion, including for lots
      // mixing multiple unit costs. A recorded zero is a legitimate cost.
      unitCost = unitCost === undefined || unitCost === incoming ? incoming : null;
    }
    if (row.kind === 'sale' || row.kind === 'consumption') removed.set(row.id, unitCost);
    if (row.kind === 'sale' && row.transactionItemId) {
      const sold = costs.get(row.transactionItemId) ?? {
        productId: row.productId, quantity: 0, costCents: 0, missingUnits: 0,
      };
      sold.quantity += row.quantity;
      const amount = unitCost * row.quantity;
      if (unitCost == null || !Number.isSafeInteger(amount + sold.costCents)) sold.missingUnits += row.quantity;
      else sold.costCents += amount;
      costs.set(row.transactionItemId, sold);
    }
    if (!balance) unitCost = undefined;
  }
  return costs;
}

module.exports = { soldCosts };
