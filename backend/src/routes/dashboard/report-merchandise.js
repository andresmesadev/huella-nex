const { soldCosts } = require('../../contexts/inventory/domain/sold-costs');
const { summarizeSoldItems } = require('../../contexts/finance/domain/rules/merchandise-summary.rules');
const { dateRange } = require('./report-period');

// Prisma promises are included in the same RepeatableRead snapshot as the
// financial aggregates. Restrict history to lots actually sold in this range.
function merchandiseQueries(db, tenantId, bounds) {
  const paid = { tenantId, status: 'active', paidAt: dateRange(bounds) };
  return [
    db.transaction.findMany({
      where: paid,
      select: { total: true, origin: true, items: {
        select: { id: true, itemKind: true, productId: true, quantity: true, total: true },
      } },
    }),
    db.inventoryMovement.findMany({
      where: { tenantId, lot: { is: { tenantId, movements: { some: {
        tenantId, kind: 'sale', saleItem: { is: { transaction: { is: paid } } },
      } } } } },
      select: { id: true, lotId: true, kind: true, productId: true, quantity: true, stockDelta: true,
        balanceBefore: true, balanceAfter: true, entryUnitCost: true, transactionItemId: true, sourceMovementId: true },
      orderBy: [{ lotId: 'asc' }, { occurredAt: 'asc' }, { operationId: 'asc' }, { ordinal: 'asc' }],
    }),
    db.expense.count({ where: { tenantId, status: 'active', date: dateRange(bounds),
      category: { in: ['inventory_purchases', 'supplies'] } } }),
  ];
}

function readMerchandise([receipts, movements, possiblePurchases], afterProfessionalShare) {
  return summarizeSoldItems(receipts, soldCosts(movements), possiblePurchases > 0, afterProfessionalShare);
}

module.exports = { merchandiseQueries, readMerchandise };
