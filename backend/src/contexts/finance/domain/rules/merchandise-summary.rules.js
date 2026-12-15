const cents = amount => Math.round(Number(amount) * 100);

function merchandiseSummary({ sales, units, missingUnits, cost, unclassified, possibleDuplicate, afterProfessionalShare }) {
  const reason = missingUnits ? 'missing_cost' : unclassified ? 'unclassified' : !units ? 'no_sales'
    : possibleDuplicate ? 'possible_duplicate' : 'complete';
  return {
    sales, units, missingUnits,
    cost: missingUnits ? null : cost,
    grossMargin: missingUnits ? null : (cents(sales) - cents(cost)) / 100,
    operatingResult: reason === 'complete' ? (cents(afterProfessionalShare) - cents(cost)) / 100 : null,
    reason,
  };
}

// Match the breakdown classification, but reconcile each receipt independently.
// Two discrepancies with opposite signs must not cancel each other out.
function summarizeSoldItems(receipts, costs, possibleDuplicate, afterProfessionalShare) {
  let sales = 0, units = 0, missingUnits = 0, cost = 0, unclassified = false;
  for (const receipt of receipts) {
    let allocated = 0;
    for (const item of receipt.items) {
      allocated += cents(item.total);
      if (item.itemKind !== 'product' && !item.productId) {
        if (item.itemKind !== 'service' && receipt.origin !== 'system_appointment_completed') unclassified = true;
        continue;
      }
      sales += cents(item.total);
      units += item.quantity;
      const sold = item.productId && costs.get(item.id);
      if (!sold || sold.quantity !== item.quantity || sold.productId !== item.productId) missingUnits += item.quantity;
      else {
        cost += sold.costCents;
        missingUnits += sold.missingUnits;
      }
    }
    if (allocated !== cents(receipt.total)) unclassified = true;
  }
  return merchandiseSummary({ sales: sales / 100, units, missingUnits, cost: cost / 100,
    unclassified, possibleDuplicate, afterProfessionalShare });
}

module.exports = { merchandiseSummary, summarizeSoldItems };
